/**
 * Free EMP-NNN held by soft-deleted employees by renaming to ARCH-EMP-NNN-{idTail}.
 * Default is dry-run; writes a mapping JSON artifact.
 *
 * Dry-run:
 *   node backend/scripts/release-archived-employee-codes.js --tenant=mg
 *
 * Apply:
 *   I_UNDERSTAND=RELEASE-ARCHIVED-EMPLOYEE-CODES \
 *     node backend/scripts/release-archived-employee-codes.js --tenant=mg --apply \
 *     --reason="Release archived EMP codes for reuse"
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  isCanonicalEmployeeCode,
  normalizeEmployeeCodeFormat,
  allocateNextEmployeeCode,
  releaseEmployeeCodeOnArchive,
} = require('../utils/employeeCode')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'RELEASE-ARCHIVED-EMPLOYEE-CODES'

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

  const Model = {
    find: (q = {}) => ({
      select: () => ({
        lean: async () => emp.find(q).project({ employeeCode: 1 }).toArray(),
      }),
    }),
    findOne: (q) => ({
      select: () => ({
        lean: async () => emp.findOne(q, { projection: { _id: 1 } }),
      }),
    }),
    updateOne: async (filter, update) => emp.updateOne(filter, update),
  }

  const archived = await emp.find({ isDeleted: true }).project({
    name: 1,
    employeeCode: 1,
    deletedAt: 1,
  }).toArray()

  const mapping = []
  for (const row of archived) {
    const from = String(row.employeeCode || '').trim()
    let canonical = ''
    try {
      if (isCanonicalEmployeeCode(from) || /^(?:EMP-)?\d{1,3}$/i.test(from)) {
        canonical = normalizeEmployeeCodeFormat(from)
      }
    } catch {
      canonical = ''
    }
    if (!canonical) continue
    const idTail = String(row._id).slice(-6)
    const to = `ARCH-${canonical}-${idTail}`.slice(0, 40)
    mapping.push({
      id: String(row._id),
      name: row.name,
      from,
      to,
      deletedAt: row.deletedAt || null,
      action: 'arch-rename',
    })
  }

  const nextAllocateBefore = await allocateNextEmployeeCode(Model)

  const outDir = path.join(__dirname, 'output')
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outFile = path.join(outDir, `release-archived-emp-codes-${tenant}-${stamp}.json`)
  const artifact = {
    tenant,
    mode: apply ? 'APPLY' : 'DRY-RUN',
    generatedAt: new Date().toISOString(),
    reason: reason || null,
    sourceNote: 'Soft-deleted employees still holding EMP-NNN; renaming frees codes for smallest-available allocation without changing active staff or Mongo _ids.',
    nextAllocateBefore,
    mapping,
    counts: {
      archivedTotal: archived.length,
      toRelease: mapping.length,
    },
  }
  fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), 'utf8')
  console.log(`Wrote mapping: ${outFile}`)
  console.log(JSON.stringify({ ...artifact.counts, nextAllocateBefore }, null, 2))

  if (!apply) {
    console.log('Dry-run only. Review the mapping file, then re-run with --apply and I_UNDERSTAND.')
    await conn.close()
    return
  }

  for (const entry of mapping) {
    const row = archived.find((r) => String(r._id) === entry.id)
    const archivedCode = await releaseEmployeeCodeOnArchive(Model, row)
    entry.to = archivedCode
    entry.applied = true
  }

  const nextAllocateAfter = await allocateNextEmployeeCode(Model)
  fs.writeFileSync(outFile, JSON.stringify({
    ...artifact,
    appliedAt: new Date().toISOString(),
    nextAllocateAfter,
    mapping,
  }, null, 2), 'utf8')
  console.log(`Released ${mapping.length} archived EMP codes. nextAllocateAfter=${nextAllocateAfter}`)
  await conn.close()
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
