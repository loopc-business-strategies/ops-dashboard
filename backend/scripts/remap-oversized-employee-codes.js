/**
 * Remap oversized EMP codes (suffix > 999, e.g. EMP-5184152) to free EMP-001..EMP-999 slots.
 * Does NOT truncate in place. Default is dry-run; writes a mapping JSON artifact.
 *
 * Dry-run:
 *   node backend/scripts/remap-oversized-employee-codes.js --tenant=mg
 *
 * Apply (after reviewing mapping):
 *   I_UNDERSTAND=REMAP-OVERSIZED-EMPLOYEE-CODES \
 *     node backend/scripts/remap-oversized-employee-codes.js --tenant=mg --apply \
 *     --reason="Remap seven-digit EMP codes to free EMP-NNN"
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  formatEmployeeCode,
  parseEmployeeCodeSuffix,
  isCanonicalEmployeeCode,
  collectOccupiedSuffixes,
  MAX_SUFFIX,
} = require('../utils/employeeCode')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'REMAP-OVERSIZED-EMPLOYEE-CODES'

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
  const noQuery = q >= 0 ? raw.slice(0, q) : ''
  const query = q >= 0 ? raw.slice(q) : ''
  const slash = noQuery.lastIndexOf('/')
  if (slash < 0) return raw
  return `${noQuery.slice(0, slash + 1)}${dbName}${query}`
}

function isOversizedEmpCode(code) {
  const raw = String(code || '').trim()
  const match = raw.match(/^EMP-(\d+)$/i) || raw.match(/^(\d+)$/)
  if (!match) return false
  const digits = match[1]
  const n = Number(digits)
  return digits.length > 3 || n > MAX_SUFFIX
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
      throw new Error(`Refusing production remap without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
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

  const rows = await emp.find({}).project({
    name: 1,
    employeeCode: 1,
    isDeleted: 1,
    joiningDate: 1,
    createdAt: 1,
  }).toArray()

  const occupied = collectOccupiedSuffixes(rows.map((r) => r.employeeCode))
  const freeQueue = []
  for (let n = 1; n <= MAX_SUFFIX; n += 1) {
    if (!occupied.has(n)) freeQueue.push(n)
  }

  const oversized = rows
    .filter((r) => isOversizedEmpCode(r.employeeCode) && r.isDeleted !== true)
    .sort((a, b) => {
      const ja = a.joiningDate ? new Date(a.joiningDate).getTime() : 0
      const jb = b.joiningDate ? new Date(b.joiningDate).getTime() : 0
      if (ja !== jb) return ja - jb
      const ca = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const cb = b.createdAt ? new Date(b.createdAt).getTime() : 0
      if (ca !== cb) return ca - cb
      return String(a._id).localeCompare(String(b._id))
    })

  const mapping = []
  const skipped = []

  for (const row of oversized) {
    const from = String(row.employeeCode || '').trim()
    const nextN = freeQueue.shift()
    if (!nextN) {
      skipped.push({
        id: String(row._id),
        name: row.name,
        from,
        reason: 'no free EMP-001..EMP-999 slots remaining',
      })
      continue
    }
    const to = formatEmployeeCode(nextN)
    occupied.add(nextN)
    mapping.push({
      id: String(row._id),
      name: row.name,
      from,
      to,
      fromSuffix: parseEmployeeCodeSuffix(from),
      joiningDate: row.joiningDate || null,
      createdAt: row.createdAt || null,
    })
  }

  const outDir = path.join(__dirname, 'output')
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outFile = path.join(outDir, `remap-oversized-emp-codes-${tenant}-${stamp}.json`)
  const artifact = {
    tenant,
    mode: apply ? 'APPLY' : 'DRY-RUN',
    generatedAt: new Date().toISOString(),
    reason: reason || null,
    sourceNote: 'Seven-digit EMP codes come from max+1 allocation after a large numeric code entered the sequence; this remap assigns free EMP-001..999 without truncating.',
    mapping,
    skipped,
    counts: {
      totalEmployees: rows.length,
      oversizedActive: oversized.length,
      mapped: mapping.length,
      skipped: skipped.length,
      freeSlotsRemainingAfterPlan: freeQueue.length,
    },
  }
  fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2), 'utf8')
  console.log(`Wrote mapping: ${outFile}`)
  console.log(JSON.stringify(artifact.counts, null, 2))

  if (!apply) {
    console.log('Dry-run only. Review the mapping file, then re-run with --apply and I_UNDERSTAND.')
    await conn.close()
    return
  }

  for (const entry of mapping) {
    if (!isCanonicalEmployeeCode(entry.to)) {
      throw new Error(`Refusing non-canonical target ${entry.to}`)
    }
    const id = new mongoose.Types.ObjectId(entry.id)
    await emp.updateOne({ _id: id }, { $set: { employeeCode: entry.to } })
    for (const collName of DENORM_COLLECTIONS) {
      try {
        await conn.db.collection(collName).updateMany(
          { employeeId: id },
          { $set: { employeeCode: entry.to } },
        )
      } catch {
        // Collection may not exist for this tenant.
      }
    }
    entry.applied = true
  }

  fs.writeFileSync(outFile, JSON.stringify({ ...artifact, appliedAt: new Date().toISOString(), mapping }, null, 2), 'utf8')
  console.log(`Applied ${mapping.length} remaps. Updated mapping file.`)
  await conn.close()
}

run().catch(async (err) => {
  console.error(err)
  process.exit(1)
})
