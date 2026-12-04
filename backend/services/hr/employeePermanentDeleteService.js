/**
 * Permanent HR employee purge by _id (tenant-scoped).
 * Preview writes a backup; execute requires that backupId.
 * Does not touch Users, Production/MG Floor, or ledgers.
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const mongoose = require('mongoose')
const { connectTenant } = require('../../db/tenantConnections')

const BACKUP_ROOT = path.join(__dirname, '../../uploads/hr-delete-backups')

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201B\u2032`´‘’']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
}

function toObjectId(id) {
  const raw = String(id || '').trim()
  if (!mongoose.Types.ObjectId.isValid(raw)) {
    const err = new Error('Invalid employee id.')
    err.status = 400
    throw err
  }
  return new mongoose.Types.ObjectId(raw)
}

async function getTenantDb(tenant) {
  const key = String(tenant || '').trim().toLowerCase()
  if (!key) {
    const err = new Error('Tenant required.')
    err.status = 400
    throw err
  }
  const connection = await connectTenant(key)
  const db = connection.db
  if (!db) {
    const err = new Error('Tenant database unavailable.')
    err.status = 500
    throw err
  }
  return { key, connection, db }
}

async function loadEmployee(db, employeeId) {
  const _id = toObjectId(employeeId)
  const employee = await db.collection('employees').findOne({ _id })
  if (!employee) {
    const err = new Error('Employee not found.')
    err.status = 404
    throw err
  }
  return employee
}

async function gatherRelated(db, employee) {
  const id = employee._id
  const name = String(employee.name || '').trim()
  const nameKey = normalizeName(name)

  const attendanceById = await db.collection('attendancerecords').find({ employeeId: id }).toArray()
  const attendanceByName = name
    ? await db.collection('attendancerecords').find({ employeeName: name }).toArray()
    : []
  const attendanceOrphans = attendanceByName.filter((r) => {
    if (r.employeeId && String(r.employeeId) === String(id)) return false
    return normalizeName(r.employeeName) === nameKey
  })
  // Dedupe by _id
  const attMap = new Map()
  for (const row of [...attendanceById, ...attendanceOrphans]) {
    attMap.set(String(row._id), row)
  }

  const payslips = await db.collection('payslips').find({ employeeId: id }).toArray()
  const salarybalances = await db.collection('salarybalances').find({ employeeId: id }).toArray()
  const employeeadvances = await db.collection('employeeadvances').find({ employeeId: id }).toArray()
  const employeeremarks = await db.collection('employeeremarks').find({ employeeId: id }).toArray()
  const employeesalaryassignments = await db.collection('employeesalaryassignments').find({ employeeId: id }).toArray()

  const payrollRuns = await db.collection('payrollruns').find({ 'lines.employeeId': id }).toArray()
  const payrollrun_lines = []
  for (const run of payrollRuns) {
    for (const line of run.lines || []) {
      if (String(line.employeeId) === String(id)) {
        payrollrun_lines.push({ runId: run._id, year: run.year, month: run.month, line })
      }
    }
  }

  const leaverequests = name
    ? (await db.collection('leaverequests').find({ employeeName: name }).toArray())
      .filter((r) => normalizeName(r.employeeName) === nameKey)
    : []

  const financepayrolls = name
    ? (await db.collection('financepayrolls').find({ emp: name }).toArray())
      .filter((r) => normalizeName(r.emp) === nameKey)
    : []

  const code = String(employee.employeeCode || '').trim()
  const users_linked_by_employeeCode = code
    ? await db.collection('users').find({ employeeCode: code }).project({ password: 0, passwordHash: 0 }).toArray()
    : []

  return {
    attendancerecords: [...attMap.values()],
    payslips,
    salarybalances,
    employeeadvances,
    employeeremarks,
    employeesalaryassignments,
    payrollrun_lines,
    payrollruns_touched: payrollRuns.map((r) => ({
      _id: r._id,
      year: r.year,
      month: r.month,
      lineCount: (r.lines || []).filter((l) => String(l.employeeId) === String(id)).length,
    })),
    leaverequests,
    financepayrolls,
    users_linked_by_employeeCode,
  }
}

function countMap(related) {
  const counts = {}
  for (const [key, val] of Object.entries(related)) {
    counts[key] = Array.isArray(val) ? val.length : 0
  }
  return counts
}

function buildUiCounts(counts) {
  const attendance = counts.attendancerecords || 0
  const payroll = (counts.payslips || 0)
    + (counts.payrollrun_lines || 0)
    + (counts.salarybalances || 0)
  const other = (counts.employeeadvances || 0)
    + (counts.employeeremarks || 0)
    + (counts.employeesalaryassignments || 0)
    + (counts.leaverequests || 0)
    + (counts.financepayrolls || 0)
  return {
    attendance,
    payroll,
    other,
    total: attendance + payroll + other,
  }
}

function employeeSummary(employee) {
  return {
    _id: String(employee._id),
    name: employee.name || '',
    employeeCode: employee.employeeCode || '',
    idNumber: employee.idNumber || '',
    department: employee.department || '',
    joiningDate: employee.joiningDate || null,
    isDeleted: employee.isDeleted === true,
    deletedAt: employee.deletedAt || null,
    status: employee.status || '',
  }
}

function backupDir(tenant) {
  return path.join(BACKUP_ROOT, String(tenant).toLowerCase())
}

function writeBackup({ tenant, employee, related, counts }) {
  const dir = backupDir(tenant)
  fs.mkdirSync(dir, { recursive: true })
  const backupId = `${String(employee._id)}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
  const filePath = path.join(dir, `${backupId}.json`)
  const payload = {
    backupId,
    tenant: String(tenant).toLowerCase(),
    createdAt: new Date().toISOString(),
    employee,
    related,
    counts,
  }
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8')
  return { backupId, filePath }
}

function readBackup(tenant, backupId) {
  const safe = String(backupId || '').replace(/[^a-zA-Z0-9_-]/g, '')
  if (!safe || safe !== String(backupId || '')) {
    const err = new Error('Invalid backup id.')
    err.status = 400
    throw err
  }
  const filePath = path.join(backupDir(tenant), `${safe}.json`)
  if (!fs.existsSync(filePath)) {
    const err = new Error('Backup not found. Run preview again before confirming delete.')
    err.status = 400
    throw err
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  return { filePath, payload: raw }
}

async function purgeEmployeeDocs(db, employee, session) {
  const id = employee._id
  const name = String(employee.name || '').trim()
  const opts = session ? { session } : {}
  const deleted = {}

  deleted.attendancerecords = (
    await db.collection('attendancerecords').deleteMany(
      {
        $or: [
          { employeeId: id },
          ...(name ? [{ employeeName: name }] : []),
        ],
      },
      opts,
    )
  ).deletedCount || 0

  deleted.payslips = (await db.collection('payslips').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  deleted.salarybalances = (await db.collection('salarybalances').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  deleted.employeeadvances = (await db.collection('employeeadvances').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  deleted.employeeremarks = (await db.collection('employeeremarks').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  deleted.employeesalaryassignments = (
    await db.collection('employeesalaryassignments').deleteMany({ employeeId: id }, opts)
  ).deletedCount || 0

  deleted.payrollruns_updated = (
    await db.collection('payrollruns').updateMany(
      { 'lines.employeeId': id },
      { $pull: { lines: { employeeId: id } } },
      opts,
    )
  ).modifiedCount || 0

  if (name) {
    deleted.leaverequests = (
      await db.collection('leaverequests').deleteMany({ employeeName: name }, opts)
    ).deletedCount || 0
    deleted.financepayrolls = (
      await db.collection('financepayrolls').deleteMany({ emp: name }, opts)
    ).deletedCount || 0
  } else {
    deleted.leaverequests = 0
    deleted.financepayrolls = 0
  }

  deleted.employees = (await db.collection('employees').deleteOne({ _id: id }, opts)).deletedCount || 0
  return deleted
}

/**
 * Preview permanent delete: gather related docs, write backup, return counts.
 */
async function previewPermanentDelete(tenant, employeeId) {
  const { key, db } = await getTenantDb(tenant)
  const employee = await loadEmployee(db, employeeId)
  const related = await gatherRelated(db, employee)
  const counts = countMap(related)
  const { backupId, filePath } = writeBackup({ tenant: key, employee, related, counts })
  return {
    backupId,
    backupPath: filePath,
    employee: employeeSummary(employee),
    counts,
    uiCounts: buildUiCounts(counts),
    usersLinkedNotDeleted: (related.users_linked_by_employeeCode || []).map((u) => ({
      _id: String(u._id),
      name: u.name,
      employeeCode: u.employeeCode,
      role: u.role,
    })),
  }
}

/**
 * Execute permanent delete after preview backupId confirmation.
 */
async function executePermanentDelete(tenant, employeeId, { backupId } = {}) {
  if (!backupId) {
    const err = new Error('backupId from preview is required.')
    err.status = 400
    throw err
  }
  const { key, connection, db } = await getTenantDb(tenant)
  const _id = toObjectId(employeeId)
  const { payload } = readBackup(key, backupId)
  if (String(payload?.employee?._id) !== String(_id)) {
    const err = new Error('Backup does not match this employee. Run preview again.')
    err.status = 400
    throw err
  }
  if (String(payload?.tenant || '').toLowerCase() !== key) {
    const err = new Error('Backup tenant mismatch.')
    err.status = 400
    throw err
  }

  const employee = await loadEmployee(db, employeeId)
  let usedTransaction = false
  let deleted

  const session = await connection.startSession()
  try {
    try {
      await session.withTransaction(async () => {
        usedTransaction = true
        deleted = await purgeEmployeeDocs(db, employee, session)
      })
    } catch (txErr) {
      if (!/transaction|replica set|Transactions are not supported/i.test(String(txErr?.message || txErr))) {
        throw txErr
      }
      usedTransaction = false
      deleted = await purgeEmployeeDocs(db, employee, null)
    }
  } finally {
    await session.endSession()
  }

  const remaining = await db.collection('employees').findOne({ _id })
  if (remaining) {
    const err = new Error('Employee still present after purge.')
    err.status = 500
    throw err
  }

  return {
    usedTransaction,
    employee: employeeSummary(employee),
    deleted,
    backupId,
  }
}

module.exports = {
  previewPermanentDelete,
  executePermanentDelete,
  gatherRelated,
  buildUiCounts,
  BACKUP_ROOT,
}
