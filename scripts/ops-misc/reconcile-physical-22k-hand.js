/* eslint-disable no-console */
/**
 * Option A: align Balance 22K Alloy + 22k Gold Jewelry on-hand to physical hand count.
 * Targets: Balance 109.1 g, Jewelry 2315 g (additive stock adjustments — both SKUs short).
 *
 * Usage:
 *   node scripts/ops-misc/reconcile-physical-22k-hand.js          # dry-run
 *   node scripts/ops-misc/reconcile-physical-22k-hand.js --apply  # post movements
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
const PHYS_ALLOY = 109.1
const PHYS_JEWELRY = 2315
const REASON_TAG = 'physical reconcile 2026-12-11 hand Balance 109.1 / Jewelry 2315'

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const { catalogOnHandFromMovements } = require('../../backend/utils/catalogOnHandQuantity')

    const bal = await InventoryItem.findOne({ name: 'Balance 22K Alloy', isDeleted: { $ne: true } })
    const jew = await InventoryItem.findOne({ name: '22k Gold Jewelry', isDeleted: { $ne: true } })
    if (!bal || !jew) throw new Error('Missing Balance 22K Alloy or 22k Gold Jewelry')

    const already = await StockMovement.findOne({
      isDeleted: { $ne: true },
      reason: new RegExp(REASON_TAG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    }).lean()
    if (already) {
      console.log('Already reconciled — existing movement:', already.reason, already.change)
      const balNow = await catalogOnHandFromMovements(StockMovement, bal._id)
      const jewNow = await catalogOnHandFromMovements(StockMovement, jew._id)
      console.log({ balNow, jewNow, targetAlloy: PHYS_ALLOY, targetJewelry: PHYS_JEWELRY })
      process.exit(0)
    }

    const balBefore = toQty(await catalogOnHandFromMovements(StockMovement, bal._id))
    const jewBefore = toQty(await catalogOnHandFromMovements(StockMovement, jew._id))
    const balDelta = toQty(PHYS_ALLOY - balBefore)
    const jewDelta = toQty(PHYS_JEWELRY - jewBefore)

    console.log({
      mode: APPLY ? 'APPLY' : 'DRY-RUN',
      balBefore,
      jewBefore,
      balDelta,
      jewDelta,
      balAfter: toQty(balBefore + balDelta),
      jewAfter: toQty(jewBefore + jewDelta),
    })

    if (Math.abs(balDelta) < 0.0001 && Math.abs(jewDelta) < 0.0001) {
      console.log('Already at targets — nothing to do')
      process.exit(0)
    }

    if (!APPLY) {
      console.log('Dry-run only. Re-run with --apply to post.')
      process.exit(0)
    }

    const actorId = already?.actorId || '69f833b58fdc6aceda8ee2fa'

    async function post(item, before, delta, reason) {
      if (Math.abs(delta) < 0.0001) return
      const after = toQty(before + delta)
      item.quantity = after
      await item.save()
      await StockMovement.create({
        itemId: item._id,
        itemName: item.name,
        change: delta,
        quantityBefore: before,
        quantityAfter: after,
        reason,
        actorId,
        actorName: 'system-repair',
      })
      console.log(`posted ${item.name}: ${before} ${delta >= 0 ? '+' : ''}${delta} → ${after}`)
    }

    await post(
      bal,
      balBefore,
      balDelta,
      `${REASON_TAG} — restore Balance (≈ BMG-0008 remain 36.24; system later consumed pool)`
    )
    await post(
      jew,
      jewBefore,
      jewDelta,
      `${REASON_TAG} — book finished jewelry never on Jewelry SKU (Balance/remain misbook gap)`
    )

    // Heal stored qty from movement chain
    for (const item of [bal, jew]) {
      const fresh = await InventoryItem.findById(item._id)
      const fromMoves = toQty(await catalogOnHandFromMovements(StockMovement, item._id))
      if (Math.abs(toQty(fresh.quantity) - fromMoves) > 0.0001) {
        fresh.quantity = fromMoves
        await fresh.save()
        console.log(`healed ${fresh.name} qty → ${fromMoves}`)
      } else {
        console.log(`ok ${fresh.name} = ${fromMoves}`)
      }
    }

    console.log('Done. Targets: Balance', PHYS_ALLOY, '| Jewelry', PHYS_JEWELRY)
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
