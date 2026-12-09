const crypto = require('crypto')
const express = require('express')
const { protect } = require('../middleware/auth')
const { requireHrUnlocked } = require('../middleware/requireHrUnlocked')
const AttendanceRecord = require('../models/AttendanceRecord')
const LeaveRequest = require('../models/LeaveRequest')
const Employee = require('../models/Employee')
const { Joi, validateBody, validateParams } = require('../middleware/validate')
const {
  canManageAttendance,
  canReviewLeave,
  scopedAttendanceDepartment,
  canTouchAttendanceDepartment,
  isSuperAdmin,
  isManagement,
  isHrStaff,
  normalize,
  escapeRegex,
} = require('../services/permissions/moduleAccessPolicy')
const { daysInMonth } = require('../services/payroll/payrollCalculationService')
const { buildEmployedAsOfFilter, isEmployedOnDate } = require('../utils/employeeEmployment')

const WORKED_STATUSES = ['present', 'late', 'wfh']

const router = express.Router()

const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'leave', 'wfh', 'holiday']
const LEAVE_TYPES = ['personal', 'sick', 'annual', 'emergency', 'maternity', 'paternity', 'unpaid', 'other']
const LEAVE_DECISIONS = ['approved', 'rejected']

const recordIdParam = Joi.object({ id: Joi.string().hex().length(24).required() })

const attendanceRecordSchema = Joi.object({
  employeeId:   Joi.string().hex().length(24).allow('', null).optional(),
  userId:       Joi.string().hex().length(24).allow('', null).optional(),
  employeeName: Joi.string().trim().min(1).max(120).required(),
  department:   Joi.string().trim().min(1).max(80).required(),
  date:         Joi.string().isoDate().optional(),
  status:       Joi.string().valid(...ATTENDANCE_STATUSES).optional(),
  checkIn:      Joi.string().trim().allow('').max(10).optional(),
  checkOut:     Joi.string().trim().allow('').max(10).optional(),
  shift:        Joi.string().trim().allow('').max(50).optional(),
  notes:        Joi.string().trim().allow('').max(500).optional(),
})

const leaveRequestSchema = Joi.object({
  startDate:    Joi.string().isoDate().required(),
  endDate:      Joi.string().isoDate().required(),
  reason:       Joi.string().trim().allow('').max(1000).optional(),
  leaveType:    Joi.string().valid(...LEAVE_TYPES).optional(),
  employeeName: Joi.string().trim().allow('').max(120).optional(),
  department:   Joi.string().trim().allow('').max(80).optional(),
})

const leaveDecisionSchema = Joi.object({
  status:     Joi.string().valid(...LEAVE_DECISIONS).required(),
  reviewNote: Joi.string().trim().allow('').max(500).optional(),
})

const isSuper = isSuperAdmin
const scopedDepartment = scopedAttendanceDepartment
const canTouchDepartment = canTouchAttendanceDepartment

const dayKey = (date = new Date()) => {
  const d = new Date(date)
  const year = d.getFullYear()
  const month = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Persist / compare attendance dates as YYYY-MM-DD only (not ISO datetimes). */
const toDateKey = (value) => {
  const raw = String(value || '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10)
  if (!raw) return dayKey()
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return dayKey()
  return dayKey(d)
}


const daysBetweenInclusive = (start, end) => {
  const ms = 24 * 60 * 60 * 1000
  const a = new Date(start)
  const b = new Date(end)
  a.setHours(0, 0, 0, 0)
  b.setHours(0, 0, 0, 0)
  return Math.max(1, Math.round((b - a) / ms) + 1)
}

router.get('/records', protect, async (req, res) => {
  try {
    const { date = dayKey(), department = 'all', status = 'all', search = '', limit = 400 } = req.query
    const dateKey = toDateKey(date)

    // Match YYYY-MM-DD and legacy ISO datetime strings for the same calendar day (do not delete/alter rows).
    const query = { date: new RegExp(`^${escapeRegex(dateKey)}`) }
    const deptScope = scopedDepartment(req.user)

    if (deptScope) {
      query.department = new RegExp(`^${escapeRegex(deptScope)}$`, 'i')
    } else if (department !== 'all') {
      query.department = new RegExp(`^${escapeRegex(String(department))}$`, 'i')
    }

    if (status !== 'all') {
      query.status = String(status)
    }

    if (search) {
      query.employeeName = new RegExp(escapeRegex(String(search)), 'i')
    }

    // Non-HR department_user / external see only their own name; HR staff manage company-wide.
    if ((req.user.role === 'department_user' || req.user.role === 'external') && !isHrStaff(req.user)) {
      query.employeeName = new RegExp(`^${escapeRegex(req.user.name)}$`, 'i')
    }

    const records = await AttendanceRecord.find(query).sort({ employeeName: 1 }).limit(Number(limit) || 400).lean()
    res.json({
      success: true,
      count: records.length,
      date: dateKey,
      // Normalize date in the response only — do not rewrite stored rows.
      records: records.map((r) => ({ ...r, date: toDateKey(r.date) })),
    })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.get('/summary', protect, async (req, res) => {
  try {
    const date = toDateKey(req.query.date || dayKey())
    const deptScope = scopedDepartment(req.user)

    const employeeFilter = {}
    if (deptScope) employeeFilter.department = new RegExp(`^${escapeRegex(deptScope)}$`, 'i')

    const recordFilter = { date: new RegExp(`^${escapeRegex(date)}`) }
    if (deptScope) recordFilter.department = new RegExp(`^${escapeRegex(deptScope)}$`, 'i')

    // Attendance summary matches Attendance Log mark roster: active employees only.
    const asOfFilter = buildEmployedAsOfFilter(date, { activeOnly: true }) || { isDeleted: { $ne: true } }
    const [employees, records] = await Promise.all([
      Employee.find({ ...employeeFilter, ...asOfFilter })
        .select('name department joiningDate isDeleted deletedAt')
        .lean(),
      AttendanceRecord.find(recordFilter).lean(),
    ])
    let scopedEmployees = employees.filter((e) => isEmployedOnDate(e, date) && e.isDeleted !== true)
    let scopedRecords = records

    if (!scopedEmployees.length) {
      scopedEmployees = [{ _id: null, name: req.user.name, department: req.user.department || '' }]
    }

    if ((req.user.role === 'department_user' || req.user.role === 'external') && !isHrStaff(req.user)) {
      scopedEmployees = scopedEmployees.filter((e) => normalize(e.name) === normalize(req.user.name))
      scopedRecords = scopedRecords.filter((r) => normalize(r.employeeName) === normalize(req.user.name))
    }

    const recordByName = new Map(scopedRecords.map((r) => [normalize(r.employeeName), r]))

    const rows = scopedEmployees.map((employee) => {
      const rec = recordByName.get(normalize(employee.name))
      return {
        id: employee._id || employee.name,
        name: employee.name,
        department: employee.department || '',
        status: rec?.status || 'absent',
        checkIn: rec?.checkIn || '-',
        shift: rec?.shift || 'Shift 1',
      }
    })

    const total = rows.length || 1
    const present = rows.filter((r) => r.status === 'present').length
    const absent = rows.filter((r) => r.status === 'absent').length
    const onLeave = rows.filter((r) => r.status === 'leave').length
    const late = rows.filter((r) => r.status === 'late').length

    const byDepartment = Object.values(rows.reduce((acc, r) => {
      const key = normalize(r.department) || 'unassigned'
      if (!acc[key]) {
        acc[key] = { dept: key, present: 0, total: 0 }
      }
      acc[key].total += 1
      if (['present', 'late', 'wfh'].includes(r.status)) acc[key].present += 1
      return acc
    }, {})).map((d) => ({ ...d, pct: d.total ? Math.round((d.present / d.total) * 100) : 0 }))

    res.json({
      success: true,
      summary: {
        date,
        total,
        present,
        absent,
        onLeave,
        late,
        percent: Math.round((present / total) * 100),
      },
      rows,
      byDepartment,
    })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.get('/month-stats', protect, async (req, res) => {
  try {
    const now = new Date()
    const year = Number(req.query.year) || now.getFullYear()
    const month = Number(req.query.month) || (now.getMonth() + 1)

    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ success: false, message: 'Invalid year or month.' })
    }

    const calendarDays = daysInMonth(year, month)
    const monthPad = `${month}`.padStart(2, '0')
    const monthStart = `${year}-${monthPad}-01`
    const monthEndFull = `${year}-${monthPad}-${`${calendarDays}`.padStart(2, '0')}`
    const today = dayKey()
    const endDate = today < monthStart ? monthStart : (today > monthEndFull ? monthEndFull : today)

    // Match YYYY-MM-DD and legacy ISO datetime strings for this month; filter with toDateKey below.
    const query = {
      date: new RegExp(`^${year}-${monthPad}-`),
      status: { $in: WORKED_STATUSES },
    }

    const deptScope = scopedDepartment(req.user)
    if (deptScope) {
      query.department = new RegExp(`^${escapeRegex(deptScope)}$`, 'i')
    }

    if ((req.user.role === 'department_user' || req.user.role === 'external') && !isHrStaff(req.user)) {
      query.employeeName = new RegExp(`^${escapeRegex(req.user.name)}$`, 'i')
    }

    const records = await AttendanceRecord.find(query)
      .select('employeeId employeeName date status')
      .lean()

    // Employment window (join + archive) so payroll worked days match as-of eligibility.
    const empById = new Map()
    const empByName = new Map()
    try {
      const TenantEmployee = await Employee.getTenantModel(req.tenant)
      const employeeIds = [...new Set(
        records.map((r) => (r.employeeId ? String(r.employeeId) : '')).filter(Boolean),
      )]
      const employeeNames = [...new Set(
        records.map((r) => String(r.employeeName || '').trim()).filter(Boolean),
      )]
      const or = []
      if (employeeIds.length) {
        or.push({ _id: { $in: employeeIds } })
      }
      if (employeeNames.length) {
        or.push({ name: { $in: employeeNames } })
      }
      if (or.length) {
        const employees = await TenantEmployee.find({ $or: or })
          .select('_id name joiningDate isDeleted deletedAt')
          .lean()
        for (const emp of employees) {
          empById.set(String(emp._id), emp)
          const nameKey = normalize(emp.name)
          if (nameKey) empByName.set(nameKey, emp)
        }
      }
    } catch {
      // If employee lookup fails, fall back to unfiltered date counts.
    }

    // Unique worked dates per employee (prefer employeeId, fall back to name)
    const byId = new Map()
    const byName = new Map()

    for (const rec of records) {
      const dateKey = toDateKey(rec.date)
      if (!dateKey) continue
      // Skip ISO leftovers outside the YYYY-MM-DD window after normalize
      if (dateKey < monthStart || dateKey > endDate) continue
      const id = rec.employeeId ? String(rec.employeeId) : ''
      const nameKey = normalize(rec.employeeName)
      const emp = (id && empById.get(id)) || (nameKey && empByName.get(nameKey)) || null
      // Do not count attendance outside employment (pre-join or after archive)
      if (emp && !isEmployedOnDate(emp, dateKey)) continue
      if (id) {
        if (!byId.has(id)) byId.set(id, { employeeId: id, employeeName: rec.employeeName || '', dates: new Set() })
        const entry = byId.get(id)
        entry.dates.add(dateKey)
        if (!entry.employeeName && rec.employeeName) entry.employeeName = rec.employeeName
      } else if (nameKey) {
        if (!byName.has(nameKey)) byName.set(nameKey, { employeeId: null, employeeName: rec.employeeName || '', dates: new Set() })
        byName.get(nameKey).dates.add(dateKey)
      }
    }

    const stats = [
      ...[...byId.values()].map((e) => ({
        employeeId: e.employeeId,
        employeeName: e.employeeName,
        workedDays: e.dates.size,
      })),
      ...[...byName.values()].map((e) => ({
        employeeId: e.employeeId,
        employeeName: e.employeeName,
        workedDays: e.dates.size,
      })),
    ]

    res.json({
      success: true,
      year,
      month,
      calendarDays,
      from: monthStart,
      to: endDate,
      stats,
    })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.get('/me', protect, async (req, res) => {
  try {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)

    const nameRegex = new RegExp(`^${escapeRegex(req.user.name)}$`, 'i')
    const [records, todayRecord] = await Promise.all([
      AttendanceRecord.find({
        employeeName: nameRegex,
        createdAt: { $gte: monthStart },
      }).sort({ createdAt: -1 }).lean(),
      AttendanceRecord.findOne({
        employeeName: nameRegex,
        date: dayKey(),
      }).lean(),
    ])

    const presentDays = records.filter((r) => WORKED_STATUSES.includes(r.status)).length
    const leaveDays = records.filter((r) => r.status === 'leave').length
    const totalDays = Math.max(records.length, 1)

    res.json({
      success: true,
      me: {
        presentDays,
        leaveDays,
        totalDays,
        attendancePct: Math.round((presentDays / totalDays) * 100),
        todayStatus: todayRecord?.status || 'absent',
        todayCheckIn: todayRecord?.checkIn || '-',
      },
    })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.post('/records', protect, requireHrUnlocked, validateBody(attendanceRecordSchema), async (req, res) => {
  try {
    if (!canManageAttendance(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to mark attendance.' })
    }

    const { employeeId, userId, employeeName, department, date = dayKey(), status = 'present', checkIn = '', checkOut = '', shift = 'Shift 1', notes = '' } = req.body

    if (!employeeName || !department) {
      return res.status(400).json({ success: false, message: 'Employee name and department are required.' })
    }

    if (!canTouchDepartment(req.user, department)) {
      return res.status(403).json({ success: false, message: 'You can only mark attendance for your department.' })
    }

    const dateKey = toDateKey(date)

    if (employeeId) {
      try {
        const TenantEmployee = await Employee.getTenantModel(req.tenant)
        const emp = await TenantEmployee.findById(employeeId)
          .select('joiningDate isDeleted deletedAt')
          .lean()
        if (emp && !isEmployedOnDate(emp, dateKey)) {
          return res.status(400).json({
            success: false,
            message: 'Cannot mark attendance for a date outside this employee employment period.',
          })
        }
      } catch {
        // If lookup fails, continue; upsert still proceeds for legacy name-only marks.
      }
    }

    const payload = {
      employeeId: employeeId || null,
      userId: userId || null,
      employeeName: String(employeeName).trim(),
      department: String(department).trim().toLowerCase(),
      date: dateKey,
      status,
      checkIn,
      checkOut,
      shift,
      notes,
      markedById: req.user._id,
      markedByName: req.user.name,
    }

    const record = await AttendanceRecord.findOneAndUpdate(
      { date: payload.date, employeeName: payload.employeeName },
      payload,
      { returnDocument: 'after', upsert: true, runValidators: true }
    )

    res.json({ success: true, record })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

const qrAttendanceScanSchema = Joi.object({
  qrToken: Joi.string().trim().min(16).max(256).required(),
  mode: Joi.string().valid('auto', 'check_in', 'check_out').default('auto'),
  date: Joi.string().trim().max(32).optional(),
  shift: Joi.string().trim().max(40).default('Shift 1'),
  notes: Joi.string().trim().allow('').max(500).default(''),
})

function formatHHMM(d = new Date()) {
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

// POST /api/attendance/qr-scan — clock-in or clock-out an employee via their personal QR badge
router.post('/qr-scan', protect, requireHrUnlocked, validateBody(qrAttendanceScanSchema), async (req, res) => {
  try {
    if (!canManageAttendance(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to scan attendance.' })
    }

    const { qrToken, mode = 'auto', date = dayKey(), shift = 'Shift 1', notes = '' } = req.body
    const tokenHash = crypto.createHash('sha256').update(String(qrToken || '').trim()).digest('hex')
    const TenantEmployee = await Employee.getTenantModel(req.tenant)
    const emp = await TenantEmployee.findOne({ qrTokenHash: tokenHash, isDeleted: { $ne: true } }).lean()

    if (!emp) {
      return res.status(401).json({ success: false, message: 'Invalid or revoked employee QR badge.' })
    }
    if (emp.status === 'TERMINATED' || emp.status === 'INACTIVE') {
      return res.status(403).json({ success: false, message: `Employee ${emp.name} is ${emp.status}.` })
    }

    const dateKey = toDateKey(date)
    const nowTime = formatHHMM(new Date())
    const empDept = String(emp.department || 'hr').trim().toLowerCase()

    const existing = await AttendanceRecord.findOne({
      date: dateKey,
      $or: [{ employeeId: emp._id }, { employeeName: emp.name }],
    }).lean()

    let action = 'check_in'
    let checkIn = existing?.checkIn || ''
    let checkOut = existing?.checkOut || ''

    if (mode === 'check_in') {
      checkIn = nowTime
      action = 'check_in'
    } else if (mode === 'check_out') {
      checkOut = nowTime
      action = 'check_out'
    } else {
      // auto: first scan of day = check-in, next scan = check-out
      if (!existing || !existing.checkIn) {
        checkIn = nowTime
        action = 'check_in'
      } else if (!existing.checkOut) {
        checkOut = nowTime
        action = 'check_out'
      } else {
        checkOut = nowTime
        action = 'check_out_updated'
      }
    }

    const payload = {
      employeeId: emp._id,
      userId: existing?.userId || null,
      employeeName: String(emp.name).trim(),
      department: empDept,
      date: dateKey,
      status: existing?.status && existing.status !== 'absent' ? existing.status : 'present',
      checkIn,
      checkOut,
      shift: existing?.shift || shift,
      notes: notes || existing?.notes || 'QR scan',
      markedById: req.user._id,
      markedByName: req.user.name,
    }

    const filter = existing
      ? { _id: existing._id }
      : { date: dateKey, employeeName: payload.employeeName }

    const record = await AttendanceRecord.findOneAndUpdate(
      filter,
      payload,
      { returnDocument: 'after', upsert: true, runValidators: true },
    )

    res.json({
      success: true,
      action,
      time: nowTime,
      employee: {
        id: emp._id,
        name: emp.name,
        employeeCode: emp.employeeCode || '',
        department: empDept,
      },
      record,
    })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.get('/leave', protect, async (req, res) => {
  try {
    const { status = 'all', limit = 100 } = req.query
    const query = {}

    if (status !== 'all') query.status = String(status)

    if (isSuper(req.user) || isManagement(req.user) || isHrStaff(req.user)) {
      // global read
    } else if (req.user.role === 'department_head') {
      query.department = new RegExp(`^${escapeRegex(req.user.department)}$`, 'i')
    } else {
      query.employeeName = new RegExp(`^${escapeRegex(req.user.name)}$`, 'i')
    }

    const requests = await LeaveRequest.find(query).sort({ createdAt: -1 }).limit(Number(limit) || 100)
    res.json({ success: true, count: requests.length, requests })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.post('/leave', protect, validateBody(leaveRequestSchema), async (req, res) => {
  try {
    if (isManagement(req.user)) {
      return res.status(403).json({ success: false, message: 'Management accounts cannot submit leave requests.' })
    }

    const { startDate, endDate, reason = '', leaveType = 'personal', employeeName, department } = req.body

    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, message: 'Start and end date are required.' })
    }

    const resolvedName = (employeeName || req.user.name || '').trim()
    const resolvedDept = normalize(department || req.user.department)

    if (!resolvedName || !resolvedDept) {
      return res.status(400).json({ success: false, message: 'Employee name and department are required.' })
    }

    if (
      (req.user.role === 'department_user' || req.user.role === 'external')
      && !isHrStaff(req.user)
      && normalize(req.user.name) !== normalize(resolvedName)
    ) {
      return res.status(403).json({ success: false, message: 'You can only submit leave for your own profile.' })
    }

    const request = await LeaveRequest.create({
      requesterUserId: req.user._id,
      employeeName: resolvedName,
      department: resolvedDept,
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      days: daysBetweenInclusive(startDate, endDate),
      reason,
      leaveType,
      status: 'pending',
    })

    res.status(201).json({ success: true, request })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.put('/leave/:id/decision', protect, requireHrUnlocked, validateParams(recordIdParam), validateBody(leaveDecisionSchema), async (req, res) => {
  try {
    if (!canReviewLeave(req.user)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to review leave requests.' })
    }

    const { status, reviewNote = '' } = req.body
    if (!['approved', 'rejected'].includes(String(status))) {
      return res.status(400).json({ success: false, message: 'Status must be approved or rejected.' })
    }

    const leaveRequest = await LeaveRequest.findById(req.params.id)
    if (!leaveRequest) {
      return res.status(404).json({ success: false, message: 'Leave request not found.' })
    }

    if (!isSuper(req.user) && !isHrStaff(req.user) && normalize(leaveRequest.department) !== normalize(req.user.department)) {
      return res.status(403).json({ success: false, message: 'You can only review requests from your department.' })
    }

    leaveRequest.status = String(status)
    leaveRequest.reviewedById = req.user._id
    leaveRequest.reviewedByName = req.user.name
    leaveRequest.reviewNote = String(reviewNote)
    leaveRequest.reviewedAt = new Date()
    await leaveRequest.save()

    res.json({ success: true, request: leaveRequest })
  } catch {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

module.exports = router

