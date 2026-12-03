/**
 * Mark auto-provisioned MG Floor shadow users (from HR employee QR login) as floorOnly
 * so they no longer appear in Admin → Users.
 *
 * Dry-run (default):
 *   node backend/scripts/mark-floor-only-shadow-users.js --tenant=mg
 *
 * Apply:
 *   I_UNDERSTAND=MARK-FLOOR-ONLY \
 *     node backend/scripts/mark-floor-only-shadow-users.js --apply --tenant=mg
 *
 * Staging:
 *   APP_ENV=staging STAGING_MONGO_URI_MG=… \
 *     node backend/scripts/mark-floor-only-shadow-users.js --apply --staging --tenant=mg
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const User = require('../models/User')
const { getTenantUri } = require('../config/tenants')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')

function readArg(name) {
  const prefix = `${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : ''
}

function hasFlag(name) {
  return process.argv.includes(name)
}

const SHADOW_EMAIL = /^floor\.[^@]+@.+\.local$/i

async function markTenant(tenant, { apply }) {
  const uri = getTenantUri(tenant)
  if (!uri) return { tenant, skipped: true, reason: 'no uri' }

  if (!hasFlag('--staging') && looksLikeNonProductionUri(uri)) {
    console.warn(`[warn] URI for ${tenant} looks non-production: ${redactMongoUri(uri)}`)
  } else {
    console.log(`[${hasFlag('--staging') ? 'staging' : 'prod'}] ${tenant}: ${redactMongoUri(uri)}`)
  }

  const Model = await User.getTenantModel(tenant)
  const candidates = await Model.find({
    isDeleted: { $ne: true },
    floorOnly: { $ne: true },
    $or: [
      { email: SHADOW_EMAIL },
      {
        role: 'department_user',
        department: 'operations',
        productionRole: 'operator',
        email: SHADOW_EMAIL,
      },
    ],
  })
    .select('name email role department productionRole employeeCode floorOnly lastLogin')
    .lean()

  console.log(`[${tenant}] candidates: ${candidates.length}`)
  for (const u of candidates) {
    console.log(` - ${u.name} | ${u.email} | code=${u.employeeCode || '-'} | lastLogin=${u.lastLogin || '-'}`)
  }

  if (!apply) {
    return { tenant, dryRun: true, count: candidates.length, names: candidates.map((u) => u.name) }
  }

  const res = await Model.updateMany(
    { _id: { $in: candidates.map((u) => u._id) } },
    { $set: { floorOnly: true } },
  )
  return { tenant, applied: true, matched: res.matchedCount ?? res.n, modified: res.modifiedCount ?? res.nModified }
}

async function main() {
  if (hasFlag('--staging')) {
    mapStagingMongoToProcessEnv()
    assertStagingMongoTargets()
  }

  const apply = hasFlag('--apply')
  if (apply && process.env.I_UNDERSTAND !== 'MARK-FLOOR-ONLY') {
    console.error('Refusing --apply without I_UNDERSTAND=MARK-FLOOR-ONLY')
    process.exit(1)
  }

  const tenant = (readArg('--tenant') || 'mg').toLowerCase()
  const result = await markTenant(tenant, { apply })
  console.log(JSON.stringify(result, null, 2))
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
