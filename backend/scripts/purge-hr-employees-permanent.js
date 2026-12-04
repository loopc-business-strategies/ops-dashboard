/**
 * CLI wrapper around employeePermanentDeleteService (any employee by _id).
 *
 * Dry-run preview + backup (no delete):
 *   node backend/scripts/purge-hr-employees-permanent.js --tenant=mg --ids=<id1>,<id2>
 *
 * Apply:
 *   I_UNDERSTAND=PURGE-HR-EMPLOYEES-PERMANENT \
 *     node backend/scripts/purge-hr-employees-permanent.js --tenant=mg --apply --ids=<id1>,<id2>
 *
 * Prefer the HR UI Delete button (preview modal → confirm) for day-to-day use.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  mapStagingMongoToProcessEnv,
  assertStagingMongoTargets,
} = require('../utils/stagingMongoSafety')
const { looksLikeNonProductionUri, redactMongoUri } = require('../utils/migrationSafety')
const {
  previewPermanentDelete,
  executePermanentDelete,
} = require('../services/hr/employeePermanentDeleteService')
const { connectTenant } = require('../db/tenantConnections')
const { runWithTenantConnection } = require('../db/tenantModelProxy')

const I_UNDERSTAND_TOKEN = 'PURGE-HR-EMPLOYEES-PERMANENT'
const LIVE_MG_DB = 'ops-dashboard'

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

function parseIds(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

async function run() {
  const tenant = String(readArg('--tenant') || 'mg').trim().toLowerCase()
  const apply = hasFlag('--apply')
  const staging = hasFlag('--staging')
  const ids = parseIds(readArg('--ids'))

  if (!ids.length) {
    throw new Error('Required: --ids=<ObjectId>,<ObjectId> (never name-only mass delete).')
  }
  if (apply && hasFlag('--dry-run')) {
    throw new Error('Use either --dry-run or --apply, not both.')
  }
  if (apply) {
    if (staging) {
      process.env.APP_ENV = 'staging'
      assertStagingMongoTargets([tenant])
      Object.assign(process.env, mapStagingMongoToProcessEnv(process.env))
    } else if (String(process.env.I_UNDERSTAND || '').trim() !== I_UNDERSTAND_TOKEN) {
      throw new Error(`Refusing production purge without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
    }
  }

  // Ensure tenant connection exists for createTenantModel / connectTenant
  const baseUri = getTenantUri(tenant)
  if (!baseUri) throw new Error(`No URI for tenant ${tenant}`)
  if (tenant === 'mg') {
    // Match live MG DB name used by other HR scripts when connecting via tenants config.
    process.env.MONGO_URI_MG = withDbName(baseUri, LIVE_MG_DB)
  }
  console.error(`[${tenant}] ${redactMongoUri(getTenantUri(tenant))} mode=${apply ? 'APPLY' : 'DRY-RUN'}`)
  if (apply && !staging && !looksLikeNonProductionUri(getTenantUri(tenant))) {
    console.log(`[prod] target ${tenant}`)
  }

  const connection = await connectTenant(tenant)
  const results = []

  await runWithTenantConnection(connection, tenant, async () => {
    for (const id of ids) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error(`Invalid id: ${id}`)
      }
      const preview = await previewPermanentDelete(tenant, id)
      if (!apply) {
        results.push({ mode: 'DRY-RUN', ...preview })
        continue
      }
      const executed = await executePermanentDelete(tenant, id, { backupId: preview.backupId })
      results.push({ mode: 'APPLY', preview, executed })
    }
  })

  console.log(JSON.stringify({ tenant, apply, results }, null, 2))
  if (!apply) {
    console.error(`Dry-run only. Pass --apply with I_UNDERSTAND=${I_UNDERSTAND_TOKEN} to delete.`)
  }
  await connection.close()
}

run().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})
