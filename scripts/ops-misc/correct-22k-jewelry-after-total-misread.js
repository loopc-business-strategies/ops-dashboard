/* eslint-disable no-console */
/**
 * Correction: physical "2315 finished jewelry" was 18k + 22k combined,
 * not 22k alone. Prior reconcile wrongly set 22k Gold Jewelry = 2315.
 *
 * Target: 22k = 2315 - 18k on-hand (≈2146.12). Balance 22K Alloy stays 109.1.
 *
 *   node scripts/ops-misc/correct-22k-jewelry-after-total-misread.js
 *   node scripts/ops-misc/correct-22k-jewelry-after-total-misread.js --apply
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
const PHYS_FINISHED_TOTAL = 2315
const PHYS_ALLOY = 109.1
const REASON_TAG = 'correct 22k jewelry 2026-12-11 — 2315 was 18k+22k total not 22k alone'

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const { catalogOnHandFromMovements } = require('../../backend/utils/catalogOnHandQuantity')

    const jew22 = await InventoryItem.findOne({ name: '22k Gold Jewelry', isDeleted: { $ne: true } })
    const jew18 = await InventoryItem.findOne({ name: '18k Gold Jewelry', isDeleted: { $ne: true } })
    const bal = await InventoryItem.findOne({ name: 'Balance 22K Alloy', isDeleted: { $ne: true } })
    if (!jew22 || !jew18 || !bal) throw new Error('Missing 22k/18k jewelry or Balance item')

    const already = await StockMovement.findOne({
      isDeleted: { $ne: true },
      reason: new RegExp(REASON_TAG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    }).lean()
    if (already) {
      console.log('Already corrected:', already.reason, already.change)
      process.exit(0)
    }

    const jew22Before = toQty(await catalogOnHandFromMovements(StockMovement, jew22._id))
    const jew18Now = toQty(await catalogOnHandFromMovements(StockMovement, jew18._id))
    const balNow = toQty(await catalogOnHandFromMovements(StockMovement, bal._id))
    const target22 = toQty(PHYS_FINISHED_TOTAL - jew18Now)
    const delta22 = toQty(target22 - jew22Before)

    console.log({
      mode: APPLY ? 'APPLY' : 'DRY-RUN',
      physFinishedTotal: PHYS_FINISHED_TOTAL,
      jew18Now,
      jew22Before,
      target22,
      delta22,
      balNow,
      physAlloy: PHYS_ALLOY,
      afterTotalJewelry: toQty(target22 + jew18Now),
    })

    if (Math.abs(balNow - PHYS_ALLOY) > 0.05) {
      console.warn('WARNING: Balance is not ~109.1 — leave Balance alone in this script')
    }

    if (Math.abs(delta22) < 0.0001) {
      console.log('22k already at target')
      process.exit(0)
    }

    if (!APPLY) {
      console.log('Dry-run only. Re-run with --apply to post.')
      process.exit(0)
    }

    const actorId = '69f833b58fdc6aceda8ee2fa'
    const after = toQty(jew22Before + delta22)
    jew22.quantity = after
    await jew22.save()
    await StockMovement.create({
      itemId: jew22._id,
      itemName: jew22.name,
      change: delta22,
      quantityBefore: jew22Before,
      quantityAfter: after,
      reason: `${REASON_TAG} (18k ${jew18Now} g; set 22k → ${target22})`,
      actorId,
      actorName: 'system-repair',
    })
    console.log(`posted 22k Gold Jewelry: ${jew22Before} ${delta22} → ${after}`)
    console.log('Balance unchanged:', balNow)
    console.log('Finished jewelry total now:', toQty(after + jew18Now), '(target', PHYS_FINISHED_TOTAL, ')')
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
