/* eslint-disable no-console */
/**
 * Point BMG-0002 reasonBase at the active ledger Updated Mix reason so Gold Alloy
 * Posted mixes can resolve the closed job (ledger grams drifted: 538.63 → 537.02).
 *
 *   node scripts/ops-misc/fix-bmg0002-reasonbase.js
 *   node scripts/ops-misc/fix-bmg0002-reasonbase.js --apply
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../backend/.env.live-backup.local') })
require('../../backend/utils/configureAtlasDns')
const { getTenantUri } = require('../../backend/config/tenants')
const { connectTenant } = require('../../backend/db/tenantConnections')
const { runWithTenantConnection } = require('../../backend/db/tenantModelProxy')

function withDbName(uri, dbName) {
  const raw = String(uri || '')
  const q = raw.indexOf('?')
  const noQuery = q >= 0 ? raw.slice(0, q) : raw
  const query = q >= 0 ? raw.slice(q) : ''
  const slash = noQuery.lastIndexOf('/')
  if (slash < 0) return raw
  return `${noQuery.slice(0, slash + 1)}${dbName}${query}`
}

const APPLY = process.argv.includes('--apply')
const NEXT_REASON = 'Gold alloy mix (22K 537.02 g · updated)'

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const AlloyMixJob = require('../../backend/models/AlloyMixJob')
    const StockMovement = require('../../backend/models/StockMovement')
    const job = await AlloyMixJob.findOne({ mixCode: 'BMG-0002', isDeleted: { $ne: true } })
    if (!job) throw new Error('BMG-0002 not found')

    const activeReceive = await StockMovement.findOne({
      isDeleted: { $ne: true },
      reason: /Gold alloy mix \(22K .*g · updated\).*receive 22k alloyed gold/i,
      change: { $gt: 0 },
      createdAt: { $gte: new Date('2026-11-26'), $lte: new Date('2026-11-28') },
    })
      .sort({ createdAt: -1 })
      .lean()

    console.log({
      mode: APPLY ? 'APPLY' : 'DRY-RUN',
      currentReasonBase: job.reasonBase,
      nextReasonBase: NEXT_REASON,
      activeReceiveReason: activeReceive?.reason,
      activeReceiveChange: activeReceive?.change,
    })

    if (String(job.reasonBase || '') === NEXT_REASON) {
      console.log('Already aligned')
      process.exit(0)
    }
    if (!APPLY) {
      console.log('Dry-run only. Re-run with --apply to save.')
      process.exit(0)
    }
    job.reasonBase = NEXT_REASON
    await job.save()
    console.log('Updated BMG-0002 reasonBase →', NEXT_REASON)
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
