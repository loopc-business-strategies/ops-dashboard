/**
 * Release EMP-NNN codes still held by soft-deleted employees (pre-ARCH soft-deletes).
 * Renames to ARCH-EMP-NNN-{shortId}; does not renumber active employees or delete history.
 *
 * Dry-run:
 *   node backend/scripts/release-archived-emp-codes.js --tenant=mg
 *
 * Apply:
 *   I_UNDERSTAND=RELEASE-ARCHIVED-EMP-CODES \
 *     node backend/scripts/release-archived-emp-codes.js --tenant=mg --apply \
 *     --reason="Release EMP-NNN held by soft-deleted MG employees for reuse"
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  archiveEmployeeCodeLabel,
  allocateNextEmployeeCode,
  isCanonicalEmployeeCode,
} = require('../utils/employeeCode')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'RELEASE-ARCHIVED-EMP-CODES'

const DENORM_COLLECTIONS = [
  'payslips',
  'payrollruns',
  'salarybalances',
  'employeeadvances',
  'payslipshares',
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

async function uniqueArchLabel(empColl, fromCode, employeeId) {
  let archived = archiveEmployeeCodeLabel(fromCode, employeeId)
  let attempts = 0
  while (await empColl.findOne({
    _id: { $ne: employeeId },
    employeeCode: new RegExp(`^${archived.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
  })) {
    attempts += 1
    archived = archiveEmployeeCodeLabel(`${fromCode}-${attempts}`, employeeId)
    if (attempts > 20) break
  }
  return archived
}

async function run() {
  const tenant = String(readArg('--tenant') || 'mg').trim().toLowerCase()
  const apply = hasFlag('--apply')
  const staging = hasFlag('--staging')
  const reason = String(readArg('--reason') || '').trim()

  if (apply && hasFlag('--dry-run')) {
    console.error('Use either --dry-run or --apply, not both.')
    process.exit(1)
  }

  if (apply) {
    if (reason.length < 10) {
      throw new Error('--reason with at least 10 characters is required for --apply')
    }
    if (staging) {
      process.env.APP_ENV = 'staging'
      assertStagingMongoTargets([tenant])
      Object.assign(process.env, mapStagingMongoToProcessEnv(process.env))
    } else if (String(process.env.I_UNDERSTAND || '').trim() !== I_UNDERSTAND_TOKEN) {
      throw new Error(`Refusing production release without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
    }
  }

  const baseUri = getTenantUri(tenant)
  if (!baseUri) {
    console.error(`No URI for tenant ${tenant}`)
    process.exit(1)
  }
  const uri = tenant === 'mg' ? withDbName(baseUri, LIVE_MG_DB) : baseUri
  if (apply && !staging) {
    if (looksLikeNonProductionUri(uri)) {
      console.warn(`[warn] URI for ${tenant} looks non-production: ${redactMongoUri(uri)}`)
    } else {
      console.log(`[prod] target ${tenant}: ${redactMongoUri(uri)}`)
    }
  }
  console.error(`[${tenant}] ${redactMongoUri(uri)} mode=${apply ? 'APPLY' : 'DRY-RUN'}`)

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 20000 }).asPromise()
  const emp = conn.db.collection('employees')

  const stuck = await emp.find({
    isDeleted: true,
    employeeCode: { $regex: /^EMP-\d{3}$/i },
  }).project({
    name: 1,
    employeeCode: 1,
    deletedAt: 1,
    deletionReason: 1,
  }).toArray()

  const mapping = []
  const smokeHardDeletes = []

  for (const row of stuck) {
    const from = String(row.employeeCode || '').trim()
    if (!isCanonicalEmployeeCode(from)) continue

    // Leftover verification smoke rows: hard-delete (no real HR history intended).
    if (/^EMP-REUSE-SMOKE/i.test(String(row.name || ''))) {
      smokeHardDeletes.push({
        id: String(row._id),
        name: row.name,
        from,
        action: 'hard-delete-smoke',
      })
      continue
    }

    const to = await uniqueArchLabel(emp, from, row._id)
    mapping.push({
      id: String(row._id),
      name: row.name,
      from,
      to,
      deletedAt: row.deletedAt || null,
      action: 'arch-rename',
    })
  }

  const Model = {
    find: () => ({
      select: () => ({
        lean: async () => emp.find({}).project({ employeeCode: 1 }).toArray(),
      }),
    }),
  }
  const nextBefore = await allocateNextEmployeeCode(Model)

  const outDir = path.join(__dirname, 'output')
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outFile = path.join(outDir, `release-archived-emp-codes-${tenant}-${stamp}.json`)
  const artifact = {
    tenant,
    mode: apply ? 'APPLY' : 'DRY-RUN',
    generatedAt: new Date().toISOString(),
    reason: reason || null,
    sourceNote: 'Soft-deleted employees deleted before ARCH rename still hold EMP-NNN; renaming frees codes for smallest-available allocation without changing active staff or Mongo _ids.',
    nextAllocateBefore: nextBefore,
    mapping,
    smokeHardDeletes,
    counts: {
      stuckCanonical: stuck.length,
      toRename: mapping.length,
      smokeHardDeletes: smokeHardDeletes.length,
    },
  }
  fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), 'utf8')
  console.log(`Wrote mapping: ${outFile}`)
  console.log(JSON.stringify({ ...artifact.counts, nextAllocateBefore: nextBefore }, null, 2))

  if (!apply) {
    console.log('Dry-run only. Review the mapping file, then re-run with --apply and I_UNDERSTAND.')
    await conn.close()
    return
  }

  for (const entry of smokeHardDeletes) {
    await emp.deleteOne({ _id: new mongoose.Types.ObjectId(entry.id) })
    entry.applied = true
  }

  for (const entry of mapping) {
    const id = new mongoose.Types.ObjectId(entry.id)
    const exists = await emp.findOne({
      _id: { $ne: id },
      employeeCode: new RegExp(`^${entry.to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    })
    if (exists) {
      throw new Error(`Target ARCH code already in use: ${entry.to}`)
    }
    await emp.updateOne({ _id: id }, { $set: { employeeCode: entry.to } })
    for (const collName of DENORM_COLLECTIONS) {
      try {
        await conn.db.collection(collName).updateMany(
          { employeeId: id },
          { $set: { employeeCode: entry.to } },
        )
      } catch {
        // Collection may not exist.
      }
    }
    entry.applied = true
  }

  const nextAfter = await allocateNextEmployeeCode(Model)
  fs.writeFileSync(outFile, JSON.stringify({
    ...artifact,
    appliedAt: new Date().toISOString(),
    mapping,
    smokeHardDeletes,
    nextAllocateAfter: nextAfter,
  }, null, 2), 'utf8')
  console.log(`Applied ${mapping.length} ARCH renames + ${smokeHardDeletes.length} smoke deletes.`)
  console.log(`nextAllocateAfter=${nextAfter}`)
  await conn.close()
}

run().catch(async (err) => {
  console.error(err)
  process.exit(1)
})
