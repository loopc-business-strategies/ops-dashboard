/* eslint-disable no-console */
/**
 * Align Balance 22K Alloy to physical ~109.78 (was set to 109.1 from earlier hand figure).
 *   node scripts/ops-misc/correct-balance-to-10978.js
 *   node scripts/ops-misc/correct-balance-to-10978.js --apply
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

function toQty(n) {
  return Math.round(Number(n || 0) * 10000) / 10000
}

const APPLY = process.argv.includes('--apply')
const TARGET = 109.78
const REASON_TAG = 'correct Balance 2026-12-11 hand ~109.78 (was 109.1)'

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const { catalogOnHandFromMovements } = require('../../backend/utils/catalogOnHandQuantity')

    const bal = await InventoryItem.findOne({ name: 'Balance 22K Alloy', isDeleted: { $ne: true } })
    if (!bal) throw new Error('Balance 22K Alloy not found')

    const already = await StockMovement.findOne({
      isDeleted: { $ne: true },
      reason: new RegExp(REASON_TAG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    }).lean()
    if (already) {
      console.log('Already corrected:', already.change, '->', already.quantityAfter)
      process.exit(0)
    }

    const before = toQty(await catalogOnHandFromMovements(StockMovement, bal._id))
    const delta = toQty(TARGET - before)
    console.log({ mode: APPLY ? 'APPLY' : 'DRY-RUN', before, target: TARGET, delta })

    if (Math.abs(delta) < 0.0001) {
      console.log('Already at target')
      process.exit(0)
    }
    if (!APPLY) {
      console.log('Dry-run only. Re-run with --apply to post.')
      process.exit(0)
    }

    const after = toQty(before + delta)
    bal.quantity = after
    await bal.save()
    await StockMovement.create({
      itemId: bal._id,
      itemName: bal.name,
      change: delta,
      quantityBefore: before,
      quantityAfter: after,
      reason: REASON_TAG,
      actorId: '69f833b58fdc6aceda8ee2fa',
      actorName: 'system-repair',
    })
    console.log(`posted Balance: ${before} ${delta >= 0 ? '+' : ''}${delta} → ${after}`)
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
