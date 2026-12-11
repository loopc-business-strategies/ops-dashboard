/* eslint-disable no-console */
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

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const AlloyMixJob = require('../../backend/models/AlloyMixJob')
    const { catalogOnHandFromMovements } = require('../../backend/utils/catalogOnHandQuantity')

    const bal = await InventoryItem.findOne({ name: 'Balance 22K Alloy', isDeleted: { $ne: true } })
    const onHand = await catalogOnHandFromMovements(StockMovement, bal._id)
    console.log({ stored: bal.quantity, onHand })

    const moves = await StockMovement.find({ itemId: bal._id, isDeleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()
    for (const m of moves) {
      console.log(
        m.createdAt.toISOString(),
        m.change,
        '->',
        m.quantityAfter,
        String(m.reason || '').slice(0, 140),
      )
    }

    console.log('\n=== vs physical candidates ===')
    for (const p of [109.1, 109.78, 109.8, 109.75, 110]) {
      console.log(`phys ${p}: gap ${Number((p - onHand).toFixed(4))} (phys-sys)`)
    }

    // BMG remain closes that touched Balance
    const jobs = await AlloyMixJob.find({
      isDeleted: { $ne: true },
      'history.action': 'transfer_finished',
    }).lean()
    for (const j of jobs) {
      for (const h of j.history || []) {
        if (h.action !== 'transfer_finished') continue
        const note = String(h.note || '')
        if (/Balance|remain/i.test(note)) {
          console.log(j.mixCode, note, 'weight', h.weightGrams)
        }
      }
    }

    console.log('\nmath: pre-reconcile 73.6686 + 36.24 =', Number((73.6686 + 36.24).toFixed(4)))
    console.log('math: 109.1 + 0.68 =', Number((109.1 + 0.68).toFixed(4)))
    console.log('math: 73.6686 + 36.1114 =', Number((73.6686 + 36.1114).toFixed(4)))
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
