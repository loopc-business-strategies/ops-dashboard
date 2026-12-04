/**
 * Permanently purge specific HR employees and related HR history (all months).
 *
 * Soft UI delete only archives the Employee with deletedAt=now, so prior-month
 * ?asOf= lists still show them. This script hard-deletes allow-listed employees
 * and their HR child docs by employeeId / exact name where needed.
 *
 * Dry-run (default) — discover by target names, print counts, write backup JSON:
 *   node backend/scripts/purge-hr-employees-permanent.js --tenant=mg --dry-run
 *
 * Apply (IDs from dry-run only — never name-only mass delete):
 *   I_UNDERSTAND=PURGE-HR-EMPLOYEES-PERMANENT \
 *     node backend/scripts/purge-hr-employees-permanent.js --tenant=mg --apply \
 *     --ids=<id1>,<id2>
 *
 * Staging:
 *   APP_ENV=staging ... --apply --staging --ids=...
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'PURGE-HR-EMPLOYEES-PERMANENT'

/** Exact roster names (normalized compare). Apostrophe variants handled in normalizeName. */
const TARGET_NAMES = [
  'TOSHPO‘LATOV DOSTON',
  "TOSHPO'LATOV DOSTON",
  'TOSHPOLATOV DOSTON',
  'ANVARBEKOV NODIRBEK',
]

function readArg(name) {
  const prefix = `${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : ''
}

function hasFlag(name) {
  return process.argv.includes(name)
}

function withDbName(uri, dbName) {
  const raw = String(uri || '')
  if (!raw) return raw
  const q = raw.indexOf('?')
  const noQuery = q >= 0 ? raw.slice(0, q) : raw
  const query = q >= 0 ? raw.slice(q) : ''
  const slash = noQuery.lastIndexOf('/')
  if (slash < 0) return raw
  return `${noQuery.slice(0, slash + 1)}${dbName}${query}`
}

/** Collapse unicode apostrophes / spaces for name matching. */
function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201B\u2032`´‘’']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
}

const TARGET_NAME_KEYS = new Set(TARGET_NAMES.map(normalizeName))

function parseIds(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id))
}

function oidStrings(ids) {
  return ids.map((id) => String(id))
}

async function gatherRelated(db, employees) {
  const ids = employees.map((e) => e._id)
  const names = [...new Set(employees.map((e) => String(e.name || '').trim()).filter(Boolean))]
  const nameKeys = new Set(names.map(normalizeName))

  const attendanceById = await db.collection('attendancerecords').find({ employeeId: { $in: ids } }).toArray()
  const allAttendanceByName = names.length
    ? await db.collection('attendancerecords').find({ employeeName: { $in: names } }).toArray()
    : []
  const attendanceOrphans = allAttendanceByName.filter((r) => {
    const idOk = r.employeeId && ids.some((id) => String(id) === String(r.employeeId))
    if (idOk) return false
    return nameKeys.has(normalizeName(r.employeeName))
  })

  const payslips = await db.collection('payslips').find({ employeeId: { $in: ids } }).toArray()
  const salaryBalances = await db.collection('salarybalances').find({ employeeId: { $in: ids } }).toArray()
  const advances = await db.collection('employeeadvances').find({ employeeId: { $in: ids } }).toArray()
  const remarks = await db.collection('employeeremarks').find({ employeeId: { $in: ids } }).toArray()
  const assignments = await db.collection('employeesalaryassignments').find({ employeeId: { $in: ids } }).toArray()

  const payrollRuns = await db.collection('payrollruns').find({
    'lines.employeeId': { $in: ids },
  }).toArray()
  const payrollLines = []
  for (const run of payrollRuns) {
    for (const line of run.lines || []) {
      if (ids.some((id) => String(id) === String(line.employeeId))) {
        payrollLines.push({
          runId: run._id,
          year: run.year,
          month: run.month,
          line,
        })
      }
    }
  }

  const leaveRequests = names.length
    ? (await db.collection('leaverequests').find({ employeeName: { $in: names } }).toArray())
      .filter((r) => nameKeys.has(normalizeName(r.employeeName)))
    : []

  const financePayrolls = names.length
    ? (await db.collection('financepayrolls').find({ emp: { $in: names } }).toArray())
      .filter((r) => nameKeys.has(normalizeName(r.emp)))
    : []

  const codes = employees.map((e) => String(e.employeeCode || '').trim()).filter(Boolean)
  const linkedUsers = codes.length
    ? await db.collection('users').find({ employeeCode: { $in: codes } }).project({
      password: 0,
      passwordHash: 0,
    }).toArray()
    : []

  return {
    attendancerecords: [...attendanceById, ...attendanceOrphans],
    payslips,
    salarybalances: salaryBalances,
    employeeadvances: advances,
    employeeremarks: remarks,
    employeesalaryassignments: assignments,
    payrollrun_lines: payrollLines,
    payrollruns_touched: payrollRuns.map((r) => ({
      _id: r._id,
      year: r.year,
      month: r.month,
      lineCount: (r.lines || []).filter((l) => ids.some((id) => String(id) === String(l.employeeId))).length,
    })),
    leaverequests: leaveRequests,
    financepayrolls: financePayrolls,
    users_linked_by_employeeCode: linkedUsers,
  }
}

function summarizeRelated(related) {
  const out = {}
  for (const [key, val] of Object.entries(related)) {
    out[key] = Array.isArray(val) ? val.length : 0
  }
  return out
}

async function purgeOneEmployee(db, employee, session) {
  const id = employee._id
  const name = String(employee.name || '').trim()
  const opts = session ? { session } : {}
  const counts = {}

  // Remove id-linked + exact-name attendance rows for this employee
  const attRes = await db.collection('attendancerecords').deleteMany(
    {
      $or: [
        { employeeId: id },
        ...(name ? [{ employeeName: name }] : []),
      ],
    },
    opts,
  )
  counts.attendancerecords = attRes.deletedCount || 0

  counts.payslips = (await db.collection('payslips').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  counts.salarybalances = (await db.collection('salarybalances').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  counts.employeeadvances = (await db.collection('employeeadvances').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  counts.employeeremarks = (await db.collection('employeeremarks').deleteMany({ employeeId: id }, opts)).deletedCount || 0
  counts.employeesalaryassignments = (
    await db.collection('employeesalaryassignments').deleteMany({ employeeId: id }, opts)
  ).deletedCount || 0

  const pullRes = await db.collection('payrollruns').updateMany(
    { 'lines.employeeId': id },
    { $pull: { lines: { employeeId: id } } },
    opts,
  )
  counts.payrollruns_updated = pullRes.modifiedCount || 0

  if (name) {
    counts.leaverequests = (
      await db.collection('leaverequests').deleteMany({ employeeName: name }, opts)
    ).deletedCount || 0
    counts.financepayrolls = (
      await db.collection('financepayrolls').deleteMany({ emp: name }, opts)
    ).deletedCount || 0
  } else {
    counts.leaverequests = 0
    counts.financepayrolls = 0
  }

  counts.employees = (
    await db.collection('employees').deleteOne({ _id: id }, opts)
  ).deletedCount || 0

  return counts
}

async function run() {
  const tenant = String(readArg('--tenant') || 'mg').trim().toLowerCase()
  const apply = hasFlag('--apply')
  const staging = hasFlag('--staging')
  const idList = parseIds(readArg('--ids'))

  if (apply && hasFlag('--dry-run')) {
    console.error('Use either --dry-run or --apply, not both.')
    process.exit(1)
  }

  if (apply) {
    if (idList.length === 0) {
      throw new Error('--apply requires --ids=<ObjectId>,<ObjectId> from dry-run (never name-only).')
    }
    if (staging) {
      process.env.APP_ENV = 'staging'
      assertStagingMongoTargets([tenant])
      Object.assign(process.env, mapStagingMongoToProcessEnv(process.env))
    } else if (String(process.env.I_UNDERSTAND || '').trim() !== I_UNDERSTAND_TOKEN) {
      throw new Error(`Refusing production purge without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
    }
  }

  const baseUri = getTenantUri(tenant)
  if (!baseUri) {
    console.error(`No URI for tenant ${tenant}`)
    process.exit(1)
  }
  const uri = tenant === 'mg' ? withDbName(baseUri, LIVE_MG_DB) : baseUri
  console.error(`[${tenant}] ${redactMongoUri(uri)} mode=${apply ? 'APPLY' : 'DRY-RUN'}`)
  if (apply && !staging) {
    if (looksLikeNonProductionUri(uri)) {
      console.warn(`[warn] URI for ${tenant} looks non-production: ${redactMongoUri(uri)}`)
    } else {
      console.log(`[prod] target ${tenant}: ${redactMongoUri(uri)}`)
    }
  }

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 25000 }).asPromise()
  const db = conn.db

  let employees
  if (apply) {
    employees = await db.collection('employees').find({ _id: { $in: idList } }).toArray()
    if (employees.length !== idList.length) {
      const found = new Set(employees.map((e) => String(e._id)))
      const missing = idList.filter((id) => !found.has(String(id))).map(String)
      throw new Error(`Some --ids not found in employees: ${missing.join(', ')}`)
    }
    // Safety: only purge if each id matches a target name (or was soft-deleted target).
    for (const emp of employees) {
      const key = normalizeName(emp.name)
      if (!TARGET_NAME_KEYS.has(key)) {
        throw new Error(
          `Refusing to purge ${emp._id} (${emp.name}) — name is not in the approved TARGET_NAMES list.`,
        )
      }
    }
  } else {
    const all = await db.collection('employees').find({}).project({
      name: 1,
      employeeCode: 1,
      idNumber: 1,
      department: 1,
      joiningDate: 1,
      isDeleted: 1,
      deletedAt: 1,
      status: 1,
      phoneNumber: 1,
      salaryPayments: 1,
      rebateCollections: 1,
    }).toArray()
    employees = all.filter((e) => TARGET_NAME_KEYS.has(normalizeName(e.name)))
  }

  const related = await gatherRelated(db, employees)
  const perEmployee = []
  for (const emp of employees) {
    const id = String(emp._id)
    const name = String(emp.name || '').trim()
    perEmployee.push({
      _id: id,
      name: emp.name,
      employeeCode: emp.employeeCode || '',
      idNumber: emp.idNumber || '',
      department: emp.department || '',
      joiningDate: emp.joiningDate || null,
      isDeleted: emp.isDeleted === true,
      deletedAt: emp.deletedAt || null,
      status: emp.status || '',
      relatedCounts: {
        attendancerecords: related.attendancerecords.filter(
          (r) => String(r.employeeId || '') === id || normalizeName(r.employeeName) === normalizeName(name),
        ).length,
        payslips: related.payslips.filter((r) => String(r.employeeId) === id).length,
        salarybalances: related.salarybalances.filter((r) => String(r.employeeId) === id).length,
        employeeadvances: related.employeeadvances.filter((r) => String(r.employeeId) === id).length,
        employeeremarks: related.employeeremarks.filter((r) => String(r.employeeId) === id).length,
        employeesalaryassignments: related.employeesalaryassignments.filter((r) => String(r.employeeId) === id).length,
        payrollrun_lines: related.payrollrun_lines.filter((r) => String(r.line?.employeeId) === id).length,
        leaverequests: related.leaverequests.filter((r) => normalizeName(r.employeeName) === normalizeName(name)).length,
        financepayrolls: related.financepayrolls.filter((r) => normalizeName(r.emp) === normalizeName(name)).length,
      },
    })
  }

  const backupDir = path.join(__dirname, 'backups')
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = path.join(backupDir, `purge-hr-employees-${tenant}-${stamp}.json`)
  const backup = {
    tenant,
    database: conn.name,
    createdAt: new Date().toISOString(),
    mode: apply ? 'APPLY' : 'DRY-RUN',
    targetNames: TARGET_NAMES,
    employees,
    related,
    note: 'Users linked by employeeCode are reported only — not deleted by this script.',
  }
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf8')

  const report = {
    tenant,
    database: conn.name,
    mode: apply ? 'APPLY' : 'DRY-RUN',
    matchedEmployees: perEmployee,
    relatedTotals: summarizeRelated(related),
    backupPath,
    usersLinkedNotDeleted: related.users_linked_by_employeeCode.map((u) => ({
      _id: String(u._id),
      name: u.name,
      employeeCode: u.employeeCode,
      role: u.role,
    })),
  }

  if (!apply) {
    console.log(JSON.stringify(report, null, 2))
    console.error(`Dry-run only. Backup written to ${backupPath}`)
    console.error(
      `To apply: I_UNDERSTAND=${I_UNDERSTAND_TOKEN} node backend/scripts/purge-hr-employees-permanent.js --tenant=${tenant} --apply --ids=${oidStrings(employees.map((e) => e._id)).join(',')}`,
    )
    await conn.close()
    return
  }

  const deleted = []
  let usedTransaction = false
  const session = await conn.startSession()
  try {
    try {
      await session.withTransaction(async () => {
        usedTransaction = true
        for (const emp of employees) {
          deleted.push({
            _id: String(emp._id),
            name: emp.name,
            employeeCode: emp.employeeCode || '',
            counts: await purgeOneEmployee(db, emp, session),
          })
        }
      })
    } catch (txErr) {
      // Standalone / non-replica deployments may reject transactions.
      if (!/transaction|replica set|Transactions are not supported/i.test(String(txErr?.message || txErr))) {
        throw txErr
      }
      console.warn(`[warn] Transactions unavailable (${txErr.message}); falling back to sequential deletes.`)
      usedTransaction = false
      for (const emp of employees) {
        deleted.push({
          _id: String(emp._id),
          name: emp.name,
          employeeCode: emp.employeeCode || '',
          counts: await purgeOneEmployee(db, emp, null),
        })
      }
    }
  } finally {
    await session.endSession()
  }

  // Verify gone
  const stillThere = await db.collection('employees').find({ _id: { $in: idList } }).project({ name: 1 }).toArray()
  const verify = {
    employeesRemaining: stillThere,
    attendanceRemaining: await db.collection('attendancerecords').countDocuments({ employeeId: { $in: idList } }),
    payslipsRemaining: await db.collection('payslips').countDocuments({ employeeId: { $in: idList } }),
    salaryBalancesRemaining: await db.collection('salarybalances').countDocuments({ employeeId: { $in: idList } }),
  }

  const applyReport = {
    ...report,
    usedTransaction,
    deleted,
    verify,
  }
  console.log(JSON.stringify(applyReport, null, 2))
  console.error(`Backup at ${backupPath}`)
  if (stillThere.length) {
    console.error('ERROR: some employees still present after purge')
    process.exitCode = 2
  }
  await conn.close()
}

run().catch(async (err) => {
  console.error(err.message || err)
  process.exit(1)
})
