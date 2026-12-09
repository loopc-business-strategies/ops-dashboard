// ==========================================
// FILE: backend/routes/employees.js
// WHAT THIS DOES:
//   CRUD endpoints for HR employee records.
//
// ROUTES:
//   GET    /api/hr/employees       ← list all employees
//   GET    /api/hr/employees/:id   ← get one employee
//   POST   /api/hr/employees       ← create new employee
//   PUT    /api/hr/employees/:id   ← update employee
//   GET    /api/hr/employees/:id/permanent-delete-preview ← backup + impact counts
//   POST   /api/hr/employees/:id/permanent-delete ← hard-delete employee + HR history
//   DELETE /api/hr/employees/:id   ← soft-delete employee (recoverable; API compat)
//   GET    /api/hr/employees/activity ← HR activity log (who added/edited/deleted)
//   GET/PUT /api/hr/employees/:id/salary-assignment  (LoopC structured payroll)
// ==========================================

const crypto   = require('crypto')
const express  = require('express')
const QRCode   = require('qrcode')
const Employee = require('../models/Employee')
const EmployeeRemark = require('../models/EmployeeRemark')
const EmployeeSalaryAssignment = require('../models/EmployeeSalaryAssignment')
const PayslipShare = require('../models/PayslipShare')
const { protect } = require('../middleware/auth')
const { requireHrUnlocked } = require('../middleware/requireHrUnlocked')
const { Joi, validateBody, validateParams } = require('../middleware/validate')
const { auditLog } = require('../middleware/audit')
const { requireStructuredPayroll } = require('../middleware/structuredPayrollGate')
const {
  canManageEmployees,
  canWriteFinanceModule,
  buildEmployeeReadFilter,
  normalize,
} = require('../services/permissions/moduleAccessPolicy')
const { normalizeComponents } = require('../services/payroll/payrollCalculationService')
const {
  applyEmployeeIdentityNormalizedFields,
  findEmployeeIdentityConflict,
  duplicateEmployeeError,
  archivedEmployeeError,
  isDuplicateKeyError,
  duplicateFieldFromMongoError,
} = require('../utils/employeeIdentity')
const { buildEmployedAsOfFilter, parseAsOfQuery } = require('../utils/employeeEmployment')
const { softDeleteById } = require('../utils/softDelete')
const {
  allocateNextEmployeeCode,
  resolveEmployeeCodeForCreate,
  parseEmployeeCodeSuffix,
  isCanonicalEmployeeCode,
  normalizeEmployeeCodeFormat,
  releaseEmployeeCodeOnArchive,
  restoreOrAllocateOnReactivate,
} = require('../utils/employeeCode')
const { syncEmployeeCodeDenorm } = require('../utils/syncEmployeeCodeDenorm')
const {
  previewPermanentDelete,
  executePermanentDelete,
} = require('../services/hr/employeePermanentDeleteService')
const AuditLog = require('../models/AuditLog')
const { parseOffsetPagination } = require('../utils/pagination')
const { persistUploadedFile, discardUploadedTempFile } = require('../services/uploadFileStore')
const { createDiskUpload, resolveUploadDir } = require('../services/erpAccounting/uploadMiddleware')
const { getTenantsForApi } = require('../config/tenantRegistry')

const PAYSLIP_SHARE_FOLDER = 'payslip-shares'
const PAYSLIP_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000

const payslipShareUpload = createDiskUpload({
  dir: resolveUploadDir('PAYSLIP_SHARE_UPLOAD_DIR', PAYSLIP_SHARE_FOLDER),
  prefix: 'payslip',
  maxBytes: 5 * 1024 * 1024,
  allowedMimeTypes: ['application/pdf'],
  typeError: 'Only PDF files are allowed for payslip shares',
})

function buildPayslipShareUrl(req, tenant, token) {
  const portalHost = getTenantsForApi().find((row) => row.key === tenant)?.portalHost
  if (portalHost) {
    return `https://${portalHost}/api/public/payslip-shares/${token}?company=${encodeURIComponent(tenant)}`
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
  const proto = forwardedProto || req.protocol || 'https'
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim()
  const host = forwardedHost || req.get('host')
  const base = `${proto}://${host}`.replace(/\/$/, '')
  return `${base}/api/public/payslip-shares/${token}?company=${encodeURIComponent(tenant)}`
}

const router = express.Router()

const EMPLOYEE_ACTIVITY_FIELDS = [
  'name', 'idNumber', 'employeeCode', 'phoneNumber', 'department', 'joiningDate',
  'position', 'status', 'salaryAgreed', 'salaryCardNumber', 'lastIncrement', 'rebate',
  'floorDepartment',
]

function employeeDocNo(employee) {
  return String(employee?.employeeCode || employee?.idNumber || employee?._id || '').trim()
}

function snapshotEmployeeFields(employee) {
  if (!employee) return {}
  const src = typeof employee.toObject === 'function' ? employee.toObject() : employee
  const out = {}
  for (const key of EMPLOYEE_ACTIVITY_FIELDS) {
    const val = src[key]
    out[key] = val instanceof Date ? val.toISOString() : (val ?? null)
  }
  return out
}

function diffEmployeeFields(before, after) {
  const prev = snapshotEmployeeFields(before)
  const next = snapshotEmployeeFields(after)
  const changes = {}
  for (const key of EMPLOYEE_ACTIVITY_FIELDS) {
    const a = prev[key] == null ? '' : String(prev[key])
    const b = next[key] == null ? '' : String(next[key])
    if (a !== b) changes[key] = { from: prev[key], to: next[key] }
  }
  return Object.keys(changes).length ? changes : null
}

async function logEmployeeActivity(req, {
  action,
  employee = null,
  detail = '',
  changes = null,
  resource = 'Employee',
  resourceId = null,
} = {}) {
  const id = resourceId || employee?._id || null
  await auditLog(req, {
    resource,
    resourceId: id,
    action,
    detail,
    changes,
    module: 'hr',
    documentNo: employeeDocNo(employee),
  })
}

const employeeIdParam = Joi.object({ id: Joi.string().hex().length(24).required() })
const remarkBodySchema = Joi.object({
  text: Joi.string().trim().min(1).max(2000).required(),
})

const STATUS_VALUES = ['ACTIVE', 'INACTIVE', 'ON_LEAVE', 'TERMINATED']

const optionalProfileFields = {
  address:      Joi.string().trim().allow('').max(300).optional(),
  phoneNumber:  Joi.string().trim().allow('').max(30).optional(),
  department:   Joi.string().trim().allow('').max(80).optional(),
  rating:       Joi.number().integer().min(1).max(5).optional(),
  email:        Joi.string().trim().email({ tlds: { allow: false } }).allow('').max(160).optional(),
  photoUrl:     Joi.string().trim().allow('').max(500).optional(),
  emergencyContactName:  Joi.string().trim().allow('').max(120).optional(),
  emergencyContactPhone: Joi.string().trim().allow('').max(30).optional(),
  joiningDate:  Joi.alternatives().try(Joi.date().iso(), Joi.string().trim().allow('').max(40), Joi.valid(null)).optional(),
  position:     Joi.string().trim().allow('').max(120).optional(),
  managerName:  Joi.string().trim().allow('').max(120).optional(),
  shift:        Joi.string().trim().allow('').max(80).optional(),
  status:       Joi.string().valid(...STATUS_VALUES).optional(),
  contractRef:  Joi.string().trim().allow('').max(120).optional(),
  salaryRef:    Joi.string().trim().allow('').max(120).optional(),
  salaryAgreed: Joi.alternatives().try(Joi.number().min(0), Joi.valid(null), Joi.string().trim().allow('')).optional(),
  salaryCardNumber: Joi.string().trim().allow('').max(40).optional(),
  lastIncrement: Joi.alternatives().try(Joi.date().iso(), Joi.string().trim().allow('').max(40), Joi.valid(null)).optional(),
  rebate:       Joi.alternatives().try(Joi.number().min(0), Joi.valid(null), Joi.string().trim().allow('')).optional(),
  remarks:      Joi.string().trim().allow('').max(1000).optional(),
  floorDepartment: Joi.string().trim().allow('').max(80).optional(),
}

const employeeCodeJoi = Joi.string().trim().allow('').max(40).custom((value, helpers) => {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const normalized = normalizeEmployeeCodeFormat(raw)
  if (!normalized || !isCanonicalEmployeeCode(normalized)) {
    return helpers.error('any.invalid')
  }
  return normalized
}).messages({
  'any.invalid': 'Employee code must be EMP-001 through EMP-999',
})

const createEmployeeSchema = Joi.object({
  name:         Joi.string().trim().min(2).max(120).required(),
  idNumber:     Joi.string().trim().min(1).max(60).required(),
  employeeCode: employeeCodeJoi.optional(),
  ...optionalProfileFields,
})

const updateEmployeeSchema = Joi.object({
  name:         Joi.string().trim().min(2).max(120).optional(),
  idNumber:     Joi.string().trim().min(1).max(60).optional(),
  employeeCode: employeeCodeJoi.optional().custom((value, helpers) => {
    if (!String(value || '').trim()) return helpers.error('any.invalid')
    return value
  }),
  ...optionalProfileFields,
}).min(1)

const componentSchema = Joi.object({
  code: Joi.string().trim().min(1).max(40).required(),
  label: Joi.string().trim().allow('').max(120).optional(),
  amount: Joi.number().min(0).required(),
})

const salaryAssignmentBody = Joi.object({
  earnings: Joi.array().items(componentSchema).default([]),
  deductions: Joi.array().items(componentSchema).default([]),
  employerContributions: Joi.array().items(componentSchema).default([]),
  effectiveFrom: Joi.alternatives().try(Joi.date().iso(), Joi.string().isoDate()).optional(),
  notes: Joi.string().trim().allow('').max(500).optional(),
})

function pickEmployeePayload(body) {
  const fields = [
    'name', 'idNumber', 'employeeCode', 'address', 'phoneNumber', 'department', 'rating',
    'email', 'photoUrl', 'emergencyContactName', 'emergencyContactPhone', 'joiningDate',
    'position', 'managerName', 'shift', 'status', 'contractRef', 'salaryRef',
    'salaryAgreed', 'salaryCardNumber', 'lastIncrement', 'rebate', 'remarks', 'floorDepartment',
  ]
  const dateFields = new Set(['joiningDate', 'lastIncrement'])
  const moneyFields = new Set(['salaryAgreed', 'rebate'])
  const out = {}
  for (const key of fields) {
    if (body[key] !== undefined) {
      if (dateFields.has(key)) {
        if (body[key] === '' || body[key] === null) out[key] = null
        else out[key] = new Date(body[key])
      } else if (moneyFields.has(key)) {
        if (body[key] === '' || body[key] === null) out[key] = null
        else {
          const n = Number(body[key])
          out[key] = Number.isFinite(n) ? n : null
        }
      } else {
        out[key] = body[key]
      }
    }
  }
  return applyEmployeeIdentityNormalizedFields(out)
}

const checkedPhoneIndexDbs = new Set()

/**
 * Drop any legacy unique index on phone fields once per tenant DB so shared phone numbers are allowed.
 */
async function ensureNonUniquePhoneIndex(TenantEmployee) {
  const dbName = TenantEmployee?.db?.name || 'default'
  if (checkedPhoneIndexDbs.has(dbName)) return
  checkedPhoneIndexDbs.add(dbName)
  try {
    const indexes = await TenantEmployee.collection.indexes()
    for (const idx of indexes) {
      if (!idx.unique || !idx.key || !idx.name) continue
      const keys = Object.keys(idx.key)
      const isPhoneUnique = keys.some((k) => k === 'phoneNormalized' || k === 'phoneNumber')
      if (isPhoneUnique) {
        await TenantEmployee.collection.dropIndex(idx.name)
      }
    }
  } catch {
    // Collection may not exist yet or index already dropped.
  }
}

async function rejectIfIdentityConflict(res, TenantEmployee, payload, excludeId = null) {
  await ensureNonUniquePhoneIndex(TenantEmployee)
  const conflict = await findEmployeeIdentityConflict(TenantEmployee, {
    idNumberNormalized: payload.idNumberNormalized || '',
    excludeId,
  })
  if (!conflict) return false
  if (conflict.archived) {
    res.status(409).json(archivedEmployeeError(conflict.field, conflict.employee._id))
  } else {
    res.status(409).json(duplicateEmployeeError(conflict.field, conflict.employee._id))
  }
  return true
}

async function sendDuplicateKeyResponse(res, err, TenantEmployee = null) {
  const field = duplicateFieldFromMongoError(err)
  if (field === 'employeeCode') {
    return res.status(400).json({ success: false, message: 'An employee with this code already exists.' })
  }
  if (field === 'idNumber' || field === 'phoneNumber') {
    let existingId = null
    const keyValue = err?.keyValue || {}
    if (TenantEmployee) {
      const q = { isDeleted: { $ne: true } }
      if (keyValue.idNumberNormalized) q.idNumberNormalized = keyValue.idNumberNormalized
      else if (keyValue.phoneNormalized) q.phoneNormalized = keyValue.phoneNormalized
      if (q.idNumberNormalized || q.phoneNormalized) {
        const found = await TenantEmployee.findOne(q).select('_id').lean()
        existingId = found?._id || null
      }
    }
    return res.status(409).json(duplicateEmployeeError(field, existingId))
  }
  return res.status(400).json({ success: false, message: 'An employee with this identity already exists.' })
}

// GET all employees (default: active only; ?asOf=YYYY-MM-DD = employed on that date)
router.get('/', protect, async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const filter = buildEmployeeReadFilter(req.user)
    if (filter === null) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    const page  = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 200))
    const skip  = (page - 1) * limit

    const asOf = parseAsOfQuery(req.query.asOf)
    const activeOnly = String(req.query.activeOnly || '') === '1'
    let listFilter
    if (asOf) {
      const asOfFilter = buildEmployedAsOfFilter(asOf, { activeOnly })
      if (!asOfFilter) {
        return res.status(400).json({ success: false, message: 'Invalid asOf date. Use YYYY-MM-DD.' })
      }
      listFilter = { $and: [filter, asOfFilter] }
    } else {
      listFilter = { $and: [filter, { isDeleted: { $ne: true } }] }
    }

    const [allEmployees, total] = await Promise.all([
      TenantEmployee.find(listFilter).select('-__v').lean(),
      TenantEmployee.countDocuments(listFilter),
    ])
    allEmployees.sort((a, b) => {
      const sa = parseEmployeeCodeSuffix(a.employeeCode)
      const sb = parseEmployeeCodeSuffix(b.employeeCode)
      if (sa !== sb) return sa - sb
      return String(a.employeeCode || '').localeCompare(String(b.employeeCode || ''), undefined, { sensitivity: 'base' })
    })
    const employees = allEmployees.slice(skip, skip + limit)
    res.json({
      success: true,
      count: employees.length,
      total,
      page,
      limit,
      asOf: asOf || null,
      employees,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// Next EMP code (includes archived) — must be before /:id
// GET /api/hr/employees/activity — who added / edited / deleted employees (and related HR actions)
router.get('/activity', protect, async (req, res) => {
  try {
    const readFilter = buildEmployeeReadFilter(req.user)
    if (readFilter === null) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    const { page, limit, skip } = parseOffsetPagination(req.query, 50, 200)
    const action = String(req.query.action || '').trim()
    const q = String(req.query.q || '').trim()

    const query = {
      $and: [
        {
          $or: [
            { module: 'hr' },
            { resource: { $in: ['Employee', 'EmployeeSalaryAssignment', 'EmployeeRemark'] } },
          ],
        },
      ],
    }
    if (action) query.$and.push({ action })
    if (q) {
      query.$and.push({
        $or: [
          { detail: { $regex: q, $options: 'i' } },
          { actorName: { $regex: q, $options: 'i' } },
          { documentNo: { $regex: q, $options: 'i' } },
          { action: { $regex: q, $options: 'i' } },
          { resource: { $regex: q, $options: 'i' } },
        ],
      })
    }

    const [items, total] = await Promise.all([
      AuditLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(query),
    ])

    res.json({
      success: true,
      items,
      pagination: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
      filters: {
        actions: [
          'create',
          'update',
          'delete',
          'reactivate',
          'remark_added',
          'rebate_updated',
          'salary_paid_updated',
          'employee_qr_generated',
          'employee_qr_revoked',
          'employee_qr_bulk_generated',
          'salary_assignment_created',
          'salary_assignment_updated',
        ],
      },
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.get('/next-code', protect, async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }
    const employeeCode = await allocateNextEmployeeCode(TenantEmployee)
    res.json({ success: true, employeeCode })
  } catch (err) {
    if (err?.code === 'EMP_CODE_POOL_EXHAUSTED') {
      return res.status(409).json({ success: false, message: err.message })
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// Create a time-limited public payslip PDF share link (Telegram / WhatsApp)
router.post('/payslip-shares', protect, requireHrUnlocked, payslipShareUpload.single('pdf'), async (req, res) => {
  try {
    if (buildEmployeeReadFilter(req.user) === null) {
      discardUploadedTempFile(req.file)
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'PDF file is required.' })
    }

    const year = Number(req.body?.year)
    const month = Number(req.body?.month)
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      discardUploadedTempFile(req.file)
      return res.status(400).json({ success: false, message: 'Valid year is required.' })
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      discardUploadedTempFile(req.file)
      return res.status(400).json({ success: false, message: 'Valid month is required.' })
    }

    const employeeName = String(req.body?.employeeName || '').trim().slice(0, 160)
    const employeeCode = String(req.body?.employeeCode || '').trim().slice(0, 80)
    const employeeIdRaw = String(req.body?.employeeId || '').trim()
    const employeeId = /^[a-fA-F0-9]{24}$/.test(employeeIdRaw) ? employeeIdRaw : null
    const originalName = String(req.body?.fileName || req.file.originalname || 'payslip.pdf')
      .trim()
      .slice(0, 160) || 'payslip.pdf'

    await persistUploadedFile({
      folder: PAYSLIP_SHARE_FOLDER,
      file: req.file,
      metadata: {
        kind: 'payslip-share',
        year,
        month,
        employeeCode,
      },
    })

    const token = crypto.randomBytes(24).toString('hex')
    const expiresAt = new Date(Date.now() + PAYSLIP_SHARE_TTL_MS)
    const TenantShare = await PayslipShare.getTenantModel(req.tenant)
    await TenantShare.create({
      token,
      folder: PAYSLIP_SHARE_FOLDER,
      fileName: req.file.filename,
      originalName,
      employeeId,
      employeeName,
      employeeCode,
      year,
      month,
      expiresAt,
      createdBy: req.user._id,
    })

    const shareUrl = buildPayslipShareUrl(req, req.tenant, token)
    res.status(201).json({
      success: true,
      data: { token, shareUrl, expiresAt },
    })
  } catch (err) {
    discardUploadedTempFile(req.file)
    console.error('Create payslip share error:', err)
    res.status(500).json({ success: false, message: err.message || 'Server error.' })
  }
})

// GET one employee (active by default; ?includeArchived=1 for archived)
router.get('/:id', protect, validateParams(employeeIdParam), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const filter = buildEmployeeReadFilter(req.user)
    if (filter === null) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    const includeArchived = String(req.query.includeArchived || '') === '1'
    const q = { _id: req.params.id, ...filter }
    if (!includeArchived) q.isDeleted = { $ne: true }

    const employee = await TenantEmployee.findOne(q).lean()
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })
    res.json({ success: true, employee })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// POST create employee (archived same ID → reactivate + merge form payload)
router.post('/', protect, requireHrUnlocked, validateBody(createEmployeeSchema), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Only super admin or HR department head can create employees.' })
    }

    const payload = pickEmployeePayload(req.body)
    if (!payload.name || !payload.idNumber) {
      return res.status(400).json({ success: false, message: 'Name and ID number are required.' })
    }

    payload.isDeleted = false
    await ensureNonUniquePhoneIndex(TenantEmployee)
    const conflict = await findEmployeeIdentityConflict(TenantEmployee, {
      idNumberNormalized: payload.idNumberNormalized || '',
    })
    if (conflict && !conflict.archived) {
      return res.status(409).json(duplicateEmployeeError(conflict.field, conflict.employee._id))
    }

    if (conflict && conflict.archived) {
      const employee = await TenantEmployee.findById(conflict.employee._id)
      if (!employee) {
        return res.status(404).json({ success: false, message: 'Employee not found.' })
      }

      const requestedCode = String(payload.employeeCode || '').trim()
      if (requestedCode) {
        payload.employeeCode = await resolveEmployeeCodeForCreate(
          TenantEmployee,
          requestedCode,
          employee._id,
        )
      } else if (isCanonicalEmployeeCode(employee.employeeCode)) {
        payload.employeeCode = employee.employeeCode
      } else {
        // Soft-delete may have renamed to ARCH-…; restore original EMP if free.
        payload.employeeCode = await restoreOrAllocateOnReactivate(TenantEmployee, employee)
      }

      Object.keys(payload).forEach((key) => {
        if (payload[key] !== undefined) employee[key] = payload[key]
      })
      employee.isDeleted = false
      employee.deletedAt = null
      employee.deletedBy = null
      employee.deletedByName = ''
      employee.deletionReason = ''
      if (employee.status === 'TERMINATED') employee.status = 'ACTIVE'

      try {
        await employee.save()
      } catch (err) {
        if (isDuplicateKeyError(err) && duplicateFieldFromMongoError(err) === 'employeeCode') {
          employee.employeeCode = await resolveEmployeeCodeForCreate(TenantEmployee, '', employee._id)
          await employee.save()
        } else if (isDuplicateKeyError(err)) {
          return sendDuplicateKeyResponse(res, err, TenantEmployee)
        } else {
          throw err
        }
      }

      await logEmployeeActivity(req, {
        action: 'reactivate',
        employee,
        detail: `Reactivated ${employee.name} (${employee.employeeCode || employee._id}) via create`,
        changes: snapshotEmployeeFields(employee),
      })

      return res.status(200).json({ success: true, reactivated: true, employee })
    }

    const maxAttempts = 12
    let lastErr = null
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      payload.employeeCode = await resolveEmployeeCodeForCreate(TenantEmployee, payload.employeeCode)
      const rawQrToken = `mgemp_${crypto.randomBytes(24).toString('hex')}`
      const qrIssuedAt = new Date()
      payload.qrTokenHash = crypto.createHash('sha256').update(rawQrToken).digest('hex')
      payload.qrIssuedAt = qrIssuedAt
      try {
        const employee = await TenantEmployee.create(payload)
        const qrDataUrl = await QRCode.toDataURL(rawQrToken, { width: 280, margin: 2 })
        await logEmployeeActivity(req, {
          action: 'create',
          employee,
          detail: `Added ${employee.name} (${employee.employeeCode || employee._id})`,
          changes: snapshotEmployeeFields(employee),
        })
        return res.status(201).json({
          success: true,
          employee,
          qrToken: rawQrToken,
          qrDataUrl,
          qrIssuedAt: qrIssuedAt.toISOString(),
        })
      } catch (err) {
        lastErr = err
        if (isDuplicateKeyError(err) && duplicateFieldFromMongoError(err) === 'employeeCode') {
          payload.employeeCode = ''
          continue
        }
        if (isDuplicateKeyError(err)) {
          return sendDuplicateKeyResponse(res, err, TenantEmployee)
        }
        throw err
      }
    }
    if (isDuplicateKeyError(lastErr)) {
      return sendDuplicateKeyResponse(res, lastErr, TenantEmployee)
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  } catch (err) {
    if (err?.code === 'EMP_CODE_POOL_EXHAUSTED') {
      return res.status(409).json({ success: false, message: err.message })
    }
    if (isDuplicateKeyError(err)) {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      return sendDuplicateKeyResponse(res, err, TenantEmployee)
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// Reactivate archived employee
router.post('/:id/reactivate', protect, requireHrUnlocked, validateParams(employeeIdParam), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Only super admin or HR department head can reactivate employees.' })
    }

    const employee = await TenantEmployee.findById(req.params.id)
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    if (req.user.role !== 'super_admin' && normalize(employee.department) !== 'hr') {
      return res.status(403).json({ success: false, message: 'HR department head can only reactivate HR employees.' })
    }

    if (employee.isDeleted !== true) {
      return res.status(400).json({ success: false, message: 'Employee is already active.' })
    }

    employee.employeeCode = await restoreOrAllocateOnReactivate(TenantEmployee, employee)
    employee.isDeleted = false
    employee.deletedAt = null
    employee.deletedBy = null
    employee.deletedByName = ''
    employee.deletionReason = ''
    if (employee.status === 'TERMINATED') employee.status = 'ACTIVE'
    await employee.save()

    await logEmployeeActivity(req, {
      action: 'reactivate',
      employee,
      detail: `Reactivated ${employee.name} (${employee.employeeCode || employee._id})`,
      changes: snapshotEmployeeFields(employee),
    })

    res.json({ success: true, employee })
  } catch (err) {
    if (err?.code === 'EMP_CODE_POOL_EXHAUSTED') {
      return res.status(409).json({ success: false, message: err.message })
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// PUT update employee
router.put('/:id', protect, requireHrUnlocked, validateParams(employeeIdParam), validateBody(updateEmployeeSchema), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Only super admin or HR department head can update employees.' })
    }

    const existingEmployee = await TenantEmployee.findById(req.params.id)
    if (!existingEmployee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    if (req.user.role !== 'super_admin' && normalize(existingEmployee.department) !== 'hr') {
      return res.status(403).json({ success: false, message: 'HR department head can only update HR employees.' })
    }

    const payload = pickEmployeePayload(req.body)
    if (await rejectIfIdentityConflict(res, TenantEmployee, payload, existingEmployee._id)) return

    const before = existingEmployee.toObject()
    const employee = await TenantEmployee.findByIdAndUpdate(req.params.id, payload, { returnDocument: 'after', runValidators: true })
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    const changes = diffEmployeeFields(before, employee)
    await logEmployeeActivity(req, {
      action: 'update',
      employee,
      detail: `Updated ${employee.name} (${employee.employeeCode || employee._id})`,
      changes,
    })

    res.json({ success: true, employee })
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      return sendDuplicateKeyResponse(res, err, TenantEmployee)
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

const permanentDeleteBody = Joi.object({
  confirm: Joi.boolean().valid(true).required(),
  backupId: Joi.string().trim().min(8).max(120).required(),
})

async function assertCanPermanentlyDeleteEmployee(req, employeeLike) {
  if (!canManageEmployees(req.user)) {
    const err = new Error('Only super admin or HR department head can delete employees.')
    err.status = 403
    throw err
  }
  if (req.user.role !== 'super_admin' && normalize(employeeLike?.department) !== 'hr') {
    const err = new Error('HR department head can only delete HR employees.')
    err.status = 403
    throw err
  }
}

// Preview permanent delete — backup + counts (no writes to employee docs)
router.get('/:id/permanent-delete-preview', protect, validateParams(employeeIdParam), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const employee = await TenantEmployee.findById(req.params.id).lean()
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found.' })
    }
    await assertCanPermanentlyDeleteEmployee(req, employee)

    const preview = await previewPermanentDelete(req.tenant, req.params.id)
    res.json({ success: true, ...preview })
  } catch (err) {
    const status = err.status || 500
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// Confirm permanent delete — requires backupId from preview
router.post(
  '/:id/permanent-delete',
  protect,
  requireHrUnlocked,
  validateParams(employeeIdParam),
  validateBody(permanentDeleteBody),
  async (req, res) => {
    try {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      const employee = await TenantEmployee.findById(req.params.id).lean()
      if (!employee) {
        return res.status(404).json({ success: false, message: 'Employee not found.' })
      }
      await assertCanPermanentlyDeleteEmployee(req, employee)

      const result = await executePermanentDelete(req.tenant, req.params.id, {
        backupId: req.body.backupId,
      })

      await logEmployeeActivity(req, {
        action: 'permanent_delete',
        employee,
        detail: `Permanently deleted ${employee.name} (${employee.employeeCode || employee._id}) and HR history`,
        changes: {
          ...snapshotEmployeeFields(employee),
          deletedCounts: result.deleted,
          backupId: result.backupId,
        },
      })

      res.json({
        success: true,
        message: 'Employee permanently deleted.',
        permanentDeleted: true,
        ...result,
      })
    } catch (err) {
      const status = err.status || 500
      res.status(status).json({ success: false, message: err.message || 'Server error.' })
    }
  },
)

// DELETE employee — soft-delete so records stay recoverable (reactivate / recreate-by-id)
// HR UI uses permanent-delete endpoints above; this remains for API compatibility.
router.delete('/:id', protect, requireHrUnlocked, validateParams(employeeIdParam), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Only super admin or HR department head can delete employees.' })
    }

    const employee = await TenantEmployee.findById(req.params.id)
    if (!employee || employee.isDeleted === true) {
      return res.status(404).json({ success: false, message: 'Employee not found.' })
    }

    if (req.user.role !== 'super_admin' && normalize(employee.department) !== 'hr') {
      return res.status(403).json({ success: false, message: 'HR department head can only delete HR employees.' })
    }

    const softDeleted = await softDeleteById(
      TenantEmployee,
      req.params.id,
      req,
      req.body?.reason || 'Employee removed',
    )
    if (!softDeleted) {
      return res.status(404).json({ success: false, message: 'Employee not found.' })
    }

    // Free EMP-NNN for reuse while keeping history on this MongoDB _id.
    const archivedCode = await releaseEmployeeCodeOnArchive(TenantEmployee, employee)

    // Revoke personal QR and mark terminated so archived badges cannot still scan/login.
    await TenantEmployee.updateOne(
      { _id: employee._id },
      {
        $set: { status: 'TERMINATED', qrIssuedAt: null },
        $unset: { qrTokenHash: 1 },
      },
      { strict: false },
    )

    if (archivedCode) {
      await syncEmployeeCodeDenorm(req.tenant, employee._id, archivedCode).catch(() => {})
    }

    await logEmployeeActivity(req, {
      action: 'delete',
      employee,
      detail: `Deleted ${employee.name} (${employee.employeeCode || employee._id})`,
      changes: {
        ...snapshotEmployeeFields(employee),
        ...(archivedCode ? { employeeCodeArchivedAs: archivedCode } : {}),
      },
    })

    res.json({ success: true, message: 'Employee deleted.', softDeleted: true, archivedEmployeeCode: archivedCode || null })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

const rebateCollectedSchema = Joi.object({
  year: Joi.number().integer().min(2000).max(2100).required(),
  month: Joi.number().integer().min(1).max(12).required(),
  collected: Joi.boolean().required(),
  amount: Joi.number().min(0).optional(),
  collectedAt: Joi.alternatives().try(Joi.date().iso(), Joi.string().isoDate(), Joi.valid(null, '')).optional(),
})

const SALARY_STATUS_VALUES = ['unpaid', 'paid']
const salaryPaidSchema = Joi.object({
  year: Joi.number().integer().min(2000).max(2100).required(),
  month: Joi.number().integer().min(1).max(12).required(),
  // "processing" accepted for legacy clients, then stored as unpaid
  status: Joi.string().valid('unpaid', 'paid', 'processing').optional(),
  /** @deprecated use status — paid true→paid, false→unpaid */
  paid: Joi.boolean().optional(),
  paidAt: Joi.alternatives().try(Joi.date().iso(), Joi.string().isoDate(), Joi.valid(null, '')).optional(),
}).or('status', 'paid')

function payrollMonthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`
}

function toMoneyAmount(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100) / 100
}

function parseCollectedAt(value) {
  if (value === null || value === undefined || value === '') return new Date()
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? new Date() : d
}

// PATCH mark rebate collected for a payroll month (amount + date)
router.patch(
  '/:id/rebate-collected',
  protect,
  requireHrUnlocked,
  validateParams(employeeIdParam),
  validateBody(rebateCollectedSchema),
  async (req, res) => {
    try {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      if (!canManageEmployees(req.user)) {
        return res.status(403).json({ success: false, message: 'Only super admin or HR staff can update rebate status.' })
      }

      const employee = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

      const key = payrollMonthKey(req.body.year, req.body.month)
      const months = Array.isArray(employee.rebateCollectedMonths)
        ? employee.rebateCollectedMonths.map(String)
        : []
      const collections = Array.isArray(employee.rebateCollections)
        ? employee.rebateCollections.map((c) => ({
          month: String(c.month || ''),
          amount: toMoneyAmount(c.amount),
          collectedAt: c.collectedAt || null,
        })).filter((c) => c.month)
        : []

      if (req.body.collected) {
        const agreed = Number(employee.rebate)
        const defaultAmount = Number.isFinite(agreed) && agreed > 0 ? agreed : 0
        const amount = req.body.amount === undefined || req.body.amount === null
          ? toMoneyAmount(defaultAmount)
          : toMoneyAmount(req.body.amount)
        const collectedAt = parseCollectedAt(req.body.collectedAt)
        const nextCollections = collections.filter((c) => c.month !== key)
        nextCollections.push({ month: key, amount, collectedAt })
        employee.rebateCollections = nextCollections
        employee.rebateCollectedMonths = months.includes(key) ? months : [...months, key]
      } else {
        employee.rebateCollections = collections.filter((c) => c.month !== key)
        employee.rebateCollectedMonths = months.filter((k) => k !== key)
      }

      await employee.save()

      await logEmployeeActivity(req, {
        action: 'rebate_updated',
        employee,
        detail: `${req.body.collected ? 'Marked' : 'Cleared'} rebate for ${employee.name} (${employee.employeeCode || employee._id}) · ${key}`,
        changes: {
          month: key,
          collected: Boolean(req.body.collected),
        },
      })

      res.json({ success: true, employee })
    } catch (err) {
      res.status(500).json({ success: false, message: 'Server error.' })
    }
  },
)

// PATCH set salary status for a payroll month: unpaid | processing | paid
router.patch(
  '/:id/salary-paid',
  protect,
  requireHrUnlocked,
  validateParams(employeeIdParam),
  validateBody(salaryPaidSchema),
  async (req, res) => {
    try {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      if (!canManageEmployees(req.user)) {
        return res.status(403).json({ success: false, message: 'Only super admin or HR staff can update salary paid status.' })
      }

      const employee = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

      let status = String(req.body.status || '').trim().toLowerCase()
      // Legacy "processing" collapses to unpaid (removed from UI).
      if (status === 'processing') status = 'unpaid'
      if (!SALARY_STATUS_VALUES.includes(status)) {
        status = req.body.paid === true ? 'paid' : 'unpaid'
      }

      const key = payrollMonthKey(req.body.year, req.body.month)
      const payments = Array.isArray(employee.salaryPayments)
        ? employee.salaryPayments.map((p) => {
          let st = String(p.status || '').toLowerCase()
          if (st === 'processing') st = 'unpaid'
          if (!SALARY_STATUS_VALUES.includes(st)) st = p.paidAt ? 'paid' : 'unpaid'
          return {
            month: String(p.month || ''),
            status: st,
            paidAt: p.paidAt || null,
          }
        }).filter((p) => p.month)
        : []

      const nextPayments = payments.filter((p) => p.month !== key)
      nextPayments.push({
        month: key,
        status,
        paidAt: status === 'paid' ? parseCollectedAt(req.body.paidAt) : null,
      })
      employee.salaryPayments = nextPayments
      employee.salaryPaidMonths = nextPayments
        .filter((p) => p.status === 'paid')
        .map((p) => p.month)

      await employee.save()

      await logEmployeeActivity(req, {
        action: 'salary_paid_updated',
        employee,
        detail: `Marked salary ${status} for ${employee.name} (${employee.employeeCode || employee._id}) · ${key}`,
        changes: {
          month: key,
          status,
        },
      })

      res.json({ success: true, employee })
    } catch (err) {
      res.status(500).json({ success: false, message: 'Server error.' })
    }
  },
)

// ─── Append-only employee remarks log ───

router.get('/:id/remarks', protect, validateParams(employeeIdParam), async (req, res) => {
  try {
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const filter = buildEmployeeReadFilter(req.user)
    if (filter === null) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    const employee = await TenantEmployee.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
      ...filter,
    }).lean()
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    const TenantRemark = await EmployeeRemark.getTenantModel(req.tenant)
    const remarks = await TenantRemark.find({ employeeId: employee._id })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()

    res.json({ success: true, count: remarks.length, remarks })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.post('/:id/remarks', protect, requireHrUnlocked, validateParams(employeeIdParam), validateBody(remarkBodySchema), async (req, res) => {
  try {
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'Only super admin or HR department head can add remarks.' })
    }

    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const employee = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    if (req.user.role !== 'super_admin' && normalize(employee.department) !== 'hr') {
      return res.status(403).json({ success: false, message: 'HR department head can only add remarks for HR employees.' })
    }

    const TenantRemark = await EmployeeRemark.getTenantModel(req.tenant)
    const remark = await TenantRemark.create({
      employeeId: employee._id,
      employeeName: employee.name || '',
      text: String(req.body.text).trim(),
      createdById: req.user._id,
      createdByName: req.user.name || '',
    })

    await logEmployeeActivity(req, {
      action: 'remark_added',
      employee,
      resource: 'EmployeeRemark',
      resourceId: remark._id,
      detail: `Remark on ${employee.name} (${employee.employeeCode || employee._id})`,
      changes: { text: remark.text },
    })

    res.status(201).json({ success: true, remark })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ─── LoopC salary assignment (also available under /api/finance/payroll-v2) ───

router.get('/:id/salary-assignment', protect, validateParams(employeeIdParam), async (req, res) => {
  if (!requireStructuredPayroll(req, res)) return
  try {
    if (!canManageEmployees(req.user) && !canWriteFinanceModule(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }
    const TenantAssignment = await EmployeeSalaryAssignment.getTenantModel(req.tenant)
    const assignment = await TenantAssignment.findOne({
      employeeId: req.params.id,
      isActive: true,
      isDeleted: { $ne: true },
    }).lean()
    res.json({ success: true, data: assignment || null })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.put('/:id/salary-assignment', protect, requireHrUnlocked, validateParams(employeeIdParam), validateBody(salaryAssignmentBody), async (req, res) => {
  if (!requireStructuredPayroll(req, res)) return
  try {
    if (!canManageEmployees(req.user) && !canWriteFinanceModule(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const employee = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' })

    const TenantAssignment = await EmployeeSalaryAssignment.getTenantModel(req.tenant)
    const existing = await TenantAssignment.findOne({
      employeeId: employee._id,
      isActive: true,
      isDeleted: { $ne: true },
    })

    const payload = {
      earnings: normalizeComponents(req.body.earnings),
      deductions: normalizeComponents(req.body.deductions),
      employerContributions: normalizeComponents(req.body.employerContributions),
      effectiveFrom: req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date(),
      notes: req.body.notes || '',
      createdById: req.user._id,
      createdByName: req.user.name,
      isActive: true,
      isDeleted: false,
    }

    let assignment
    if (existing) {
      existing.isActive = false
      await existing.save()
      assignment = await TenantAssignment.create({
        ...payload,
        employeeId: employee._id,
        version: (existing.version || 1) + 1,
      })
    } else {
      assignment = await TenantAssignment.create({
        ...payload,
        employeeId: employee._id,
        version: 1,
      })
    }

    await logEmployeeActivity(req, {
      action: existing ? 'salary_assignment_updated' : 'salary_assignment_created',
      employee,
      resource: 'EmployeeSalaryAssignment',
      resourceId: assignment._id,
      detail: `Salary assignment for ${employee.name} (${employee.employeeCode || employee._id})`,
    })

    res.json({ success: true, data: assignment })
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: 'Active salary assignment conflict. Retry.' })
    }
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// PERSONAL EMPLOYEE QR BADGES (additive — never deletes or overwrites employee data)
// ==========================================
const hashEmployeeQrToken = (raw) =>
  crypto.createHash('sha256').update(String(raw || '').trim()).digest('hex')

const bulkQrBodySchema = Joi.object({
  onlyMissing: Joi.boolean().default(true),
})

// POST /api/hr/employees/qr/bulk-generate — generate QR badges for all active employees (default: only those without one)
router.post('/qr/bulk-generate', protect, requireHrUnlocked, validateBody(bulkQrBodySchema), async (req, res) => {
  try {
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to generate employee QR badges.' })
    }
    const { onlyMissing = true } = req.body || {}
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const filter = {
      isDeleted: { $ne: true },
      status: { $ne: 'TERMINATED' },
    }
    if (onlyMissing) {
      filter.qrIssuedAt = null
    }
    const employees = await TenantEmployee.find(filter)
    employees.sort((a, b) => {
      const sa = parseEmployeeCodeSuffix(a.employeeCode)
      const sb = parseEmployeeCodeSuffix(b.employeeCode)
      if (sa !== sb) return sa - sb
      return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
    })
    const issuedAt = new Date()
    const badges = []

    for (const emp of employees) {
      const rawToken = `mgemp_${crypto.randomBytes(24).toString('hex')}`
      emp.qrTokenHash = hashEmployeeQrToken(rawToken)
      emp.qrIssuedAt = issuedAt
      await emp.save({ validateBeforeSave: false })
      const qrDataUrl = await QRCode.toDataURL(rawToken, { width: 220, margin: 2 })
      badges.push({
        id: emp._id,
        name: emp.name,
        employeeCode: emp.employeeCode || '',
        department: emp.department || '',
        floorDepartment: emp.floorDepartment || '',
        qrToken: rawToken,
        qrDataUrl,
        qrIssuedAt: issuedAt.toISOString(),
      })
    }

    await logEmployeeActivity(req, {
      action: 'employee_qr_bulk_generated',
      detail: `Generated ${badges.length} employee QR badge(s) (onlyMissing=${onlyMissing})`,
      changes: { count: badges.length, onlyMissing },
    })

    res.json({
      success: true,
      count: badges.length,
      badges,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// POST /api/hr/employees/:id/qr — generate (or regenerate) a single employee's QR badge
router.post('/:id/qr', protect, requireHrUnlocked, validateParams(employeeIdParam), async (req, res) => {
  try {
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to generate employee QR badges.' })
    }
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const emp = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' })
    }
    const rawToken = `mgemp_${crypto.randomBytes(24).toString('hex')}`
    const issuedAt = new Date()
    emp.qrTokenHash = hashEmployeeQrToken(rawToken)
    emp.qrIssuedAt = issuedAt
    await emp.save({ validateBeforeSave: false })
    const qrDataUrl = await QRCode.toDataURL(rawToken, { width: 280, margin: 2 })

    await logEmployeeActivity(req, {
      action: 'employee_qr_generated',
      employee: emp,
      detail: `Generated QR badge for ${emp.name} (${emp.employeeCode || emp._id})`,
    })

    res.json({
      success: true,
      qrToken: rawToken,
      qrDataUrl,
      qrIssuedAt: issuedAt.toISOString(),
      employee: {
        id: emp._id,
        name: emp.name,
        employeeCode: emp.employeeCode || '',
        department: emp.department || '',
        floorDepartment: emp.floorDepartment || '',
      },
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// DELETE /api/hr/employees/:id/qr — revoke a single employee's QR badge
router.delete('/:id/qr', protect, requireHrUnlocked, validateParams(employeeIdParam), async (req, res) => {
  try {
    if (!canManageEmployees(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to revoke employee QR badges.' })
    }
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const emp = await TenantEmployee.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' })
    }
    emp.qrTokenHash = undefined
    emp.qrIssuedAt = null
    await emp.save({ validateBeforeSave: false })

    await logEmployeeActivity(req, {
      action: 'employee_qr_revoked',
      employee: emp,
      detail: `Revoked QR badge for ${emp.name} (${emp.employeeCode || emp._id})`,
    })

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

module.exports = router
