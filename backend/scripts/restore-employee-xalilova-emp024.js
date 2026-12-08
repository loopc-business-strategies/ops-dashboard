/**
 * Restore accidentally archived XALILOVA MUNOJAT to EMP-024 (same Mongo _id).
 *
 * Dry-run:
 *   node backend/scripts/restore-employee-xalilova-emp024.js
 *
 * Apply:
 *   I_UNDERSTAND=RESTORE-XALILOVA-EMP-024 \
 *     node backend/scripts/restore-employee-xalilova-emp024.js --apply
 *
 * Aborts if EMP-024 is held by any other employee document.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const { buildEmployedAsOfFilter } = require('../utils/employeeEmployment')
const { redactMongoUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'RESTORE-XALILOVA-EMP-024'
const TARGET_ID = '6ae96ac208d2af76d2049b79'
const TARGET_CODE = 'EMP-024'
const TARGET_NAME = 'XALILOVA MUNOJAT'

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

function snapshot(doc) {
  if (!doc) return null
  return {
    _id: String(doc._id),
    name: doc.name,
    employeeCode: doc.employeeCode,
    isDeleted: doc.isDeleted,
    deletedAt: doc.deletedAt || null,
    deletedBy: doc.deletedBy || null,
    deletedByName: doc.deletedByName || '',
    deletionReason: doc.deletionReason || '',
    status: doc.status,
    joiningDate: doc.joiningDate || null,
  }
}

async function countAttendance(db, id) {
  try {
    return await db.collection('attendancerecords').countDocuments({ employeeId: id })
  } catch {
    return 0
  }
}

async function asOfIncludes(empColl, id, asOf) {
  const filter = buildEmployedAsOfFilter(asOf, { activeOnly: false })
  if (!filter) return false
  const hit = await empColl.findOne({ _id: id, ...filter }, { projection: { _id: 1, employeeCode: 1 } })
  return Boolean(hit)
}

async function run() {
  const apply = hasFlag('--apply')
  if (apply && hasFlag('--dry-run')) {
    console.error('Use either --dry-run or --apply, not both.')
    process.exit(1)
  }
  if (apply && String(process.env.I_UNDERSTAND || '').trim() !== I_UNDERSTAND_TOKEN) {
    throw new Error(`Refusing restore without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
  }

  const baseUri = getTenantUri('mg')
  if (!baseUri) {
    console.error('No URI for tenant mg')
    process.exit(1)
  }
  const uri = withDbName(baseUri, LIVE_MG_DB)
  console.error(`[mg] ${redactMongoUri(uri)} mode=${apply ? 'APPLY' : 'DRY-RUN'}`)

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 20000 }).asPromise()
  const emp = conn.db.collection('employees')
  const id = new mongoose.Types.ObjectId(TARGET_ID)

  const target = await emp.findOne({ _id: id })
  if (!target) {
    console.error(`Target employee ${TARGET_ID} not found`)
    await conn.close()
    process.exit(2)
  }
  if (String(target.name || '').trim().toUpperCase() !== TARGET_NAME) {
    console.error(`Name mismatch: expected ${TARGET_NAME}, got ${target.name}`)
    await conn.close()
    process.exit(3)
  }

  const codeHolders = await emp.find({
    employeeCode: { $regex: new RegExp(`^${TARGET_CODE}$`, 'i') },
  }).project({ _id: 1, name: 1, employeeCode: 1, isDeleted: 1 }).toArray()

  const conflict = codeHolders.filter((row) => String(row._id) !== TARGET_ID)
  const attendanceBefore = await countAttendance(conn.db, id)

  const before = snapshot(target)
  const plan = {
    tenant: 'mg',
    mode: apply ? 'APPLY' : 'DRY-RUN',
    generatedAt: new Date().toISOString(),
    targetId: TARGET_ID,
    restoreCode: TARGET_CODE,
    before,
    conflictHolders: conflict.map((r) => ({
      id: String(r._id),
      name: r.name,
      employeeCode: r.employeeCode,
      isDeleted: r.isDeleted,
    })),
    attendanceCountBefore: attendanceBefore,
    update: {
      employeeCode: TARGET_CODE,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      deletedByName: '',
      deletionReason: '',
      status: 'ACTIVE',
    },
  }

  if (conflict.length) {
    console.error(JSON.stringify({
      aborted: true,
      reason: `${TARGET_CODE} is already assigned to another employee`,
      conflictHolders: plan.conflictHolders,
    }, null, 2))
    const outDir = path.join(__dirname, 'output')
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const outFile = path.join(outDir, `restore-xalilova-emp024-aborted-${stamp}.json`)
    fs.writeFileSync(outFile, JSON.stringify(plan, null, 2), 'utf8')
    console.error(`Wrote abort artifact: ${outFile}`)
    await conn.close()
    process.exit(4)
  }

  if (!apply) {
    console.log(JSON.stringify({
      ...plan,
      note: 'Dry-run only. Re-run with --apply and I_UNDERSTAND=RESTORE-XALILOVA-EMP-024',
    }, null, 2))
    await conn.close()
    return
  }

  // Re-check immediately before write
  const holdersAgain = await emp.find({
    employeeCode: { $regex: new RegExp(`^${TARGET_CODE}$`, 'i') },
  }).project({ _id: 1, name: 1 }).toArray()
  const conflictAgain = holdersAgain.filter((row) => String(row._id) !== TARGET_ID)
  if (conflictAgain.length) {
    console.error(JSON.stringify({
      aborted: true,
      reason: `${TARGET_CODE} became assigned before apply`,
      conflictHolders: conflictAgain,
    }, null, 2))
    await conn.close()
    process.exit(4)
  }

  await emp.updateOne(
    { _id: id },
    {
      $set: {
        employeeCode: TARGET_CODE,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        deletedByName: '',
        deletionReason: '',
        status: 'ACTIVE',
      },
    },
  )

  const afterDoc = await emp.findOne({ _id: id })
  const after = snapshot(afterDoc)
  const emp024Count = await emp.countDocuments({ employeeCode: { $regex: /^EMP-024$/i } })
  const attendanceAfter = await countAttendance(conn.db, id)
  const inNov = await asOfIncludes(emp, id, '2026-11-30')
  const inDec = await asOfIncludes(emp, id, '2026-12-31')

  const verification = {
    isActive: afterDoc?.isDeleted !== true,
    employeeCode: afterDoc?.employeeCode,
    status: afterDoc?.status,
    emp024Unique: emp024Count === 1,
    attendanceUnchanged: attendanceBefore === attendanceAfter,
    attendanceCount: attendanceAfter,
    asOfNov2026: inNov,
    asOfDec2026: inDec,
  }

  const artifact = {
    ...plan,
    appliedAt: new Date().toISOString(),
    after,
    verification,
  }

  const outDir = path.join(__dirname, 'output')
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outFile = path.join(outDir, `restore-xalilova-emp024-${stamp}.json`)
  fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), 'utf8')
  console.log(JSON.stringify(artifact, null, 2))
  console.log(`Wrote artifact: ${outFile}`)

  const ok = verification.isActive
    && verification.employeeCode === TARGET_CODE
    && verification.status === 'ACTIVE'
    && verification.emp024Unique
    && verification.attendanceUnchanged
    && verification.asOfNov2026
    && verification.asOfDec2026

  await conn.close()
  if (!ok) {
    console.error('Verification failed')
    process.exit(5)
  }
  console.log('XALILOVA MUNOJAT restore OK')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
