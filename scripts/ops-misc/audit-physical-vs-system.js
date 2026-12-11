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

function q(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000
}

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const AlloyMixJob = require('../../backend/models/AlloyMixJob')

    const physAlloy = 109.1
    const physJewelry = 2315
    const sysAlloy = 73.6686
    const sysJewelry = 2189.53

    console.log('=== Physical vs System ===')
    console.log({
      physAlloy,
      sysAlloy,
      alloyGap_physMinusSys: q(physAlloy - sysAlloy),
      physJewelry,
      sysJewelry,
      jewelryGap_physMinusSys: q(physJewelry - sysJewelry),
      totalGap: q(physAlloy - sysAlloy + physJewelry - sysJewelry),
    })
    console.log('Note: alloyGap≈35.4 ≈ BMG-0008 remain 36.24')
    console.log('      jewelryGap≈125.5')

    const goldish = await InventoryItem.find({
      isDeleted: { $ne: true },
      $or: [
        { name: /gold|alloy|22k|18k|14k|jewelry|balance/i },
        { category: /gold/i },
      ],
    })
      .select('name quantity onHandQuantity pcs category')
      .lean()

    console.log('\n=== All gold-ish inventory rows ===')
    let sumGross = 0
    for (const it of goldish) {
      const qty = q(it.onHandQuantity != null ? it.onHandQuantity : it.quantity)
      if (Math.abs(qty) < 0.00005 && !(it.pcs > 0)) continue
      sumGross += qty
      console.log(`  ${it.name}: ${qty} pcs=${it.pcs || 0}`)
    }
    console.log('  SUM on-hand gold-ish:', q(sumGross))

    // Soft-deleted movements that might have removed stock incorrectly
    const bal = await InventoryItem.findOne({ name: 'Balance 22K Alloy', isDeleted: { $ne: true } }).lean()
    const jew = await InventoryItem.findOne({ name: '22k Gold Jewelry', isDeleted: { $ne: true } }).lean()

    const delBal = await StockMovement.find({ itemId: bal._id, isDeleted: true })
      .select('change reason createdAt isDeleted')
      .lean()
    const delJew = await StockMovement.find({ itemId: jew._id, isDeleted: true })
      .select('change reason createdAt isDeleted')
      .lean()
    console.log('\n=== Soft-deleted Balance moves ===', delBal.length)
    for (const m of delBal) console.log(`  ${m.createdAt?.toISOString?.()} ${q(m.change)} ${m.reason}`)
    console.log('=== Soft-deleted Jewelry moves ===', delJew.length)
    for (const m of delJew) console.log(`  ${m.createdAt?.toISOString?.()} ${q(m.change)} ${m.reason}`)

    // All closed jobs and where metal went
    const jobs = await AlloyMixJob.find({ mixCode: /^BMG-/i, isDeleted: { $ne: true } })
      .select('mixCode status targetGross remainingGross finishedProductName finishedProductId history purity parentJobId')
      .lean()

    console.log('\n=== Closed/finished destinations by mix ===')
    for (const job of [...jobs].sort((a, b) => String(a.mixCode).localeCompare(String(b.mixCode)))) {
      const transfers = (job.history || []).filter((h) =>
        /transfer_finished|Finished jewelry|Vault remain/i.test(`${h.action || ''} ${h.note || h.message || ''}`),
      )
      const last = transfers[transfers.length - 1]
      const note = last ? `${last.action}: ${last.note || last.message || ''}` : `(no transfer_finished) status=${job.status}`
      console.log(`  ${job.mixCode} → ${note}`)
    }

    // Reconstruct: if BMG-0008 remain had been +36.24 instead of +0
    console.log('\n=== If BMG-0008 remain had been +IN 36.24 (not +0) ===')
    console.log('  System Balance would be', q(sysAlloy + 36.24), '(phys≈109.1)')

    // Jewelry gap candidates
    const balIn = await StockMovement.find({
      itemId: bal._id,
      isDeleted: { $ne: true },
      change: { $gt: 0 },
      reason: /Finished jewelry transfer/i,
    })
      .select('change reason createdAt')
      .lean()
    console.log('\n=== Metal booked as Balance but labeled Finished jewelry transfer ===')
    let balAsFinish = 0
    for (const m of balIn) {
      balAsFinish += Number(m.change)
      console.log(`  +${q(m.change)} ${m.reason}`)
    }
    console.log('  Sum to Balance via "Finished jewelry" label:', q(balAsFinish))
    console.log('  If user counts those as jewelry physically:', q(sysJewelry + balAsFinish))

    // BMG-0002 specifically
    console.log('\n=== Gap arithmetic ===')
    console.log('  physJewelry - sysJewelry =', q(physJewelry - sysJewelry))
    console.log('  BMG-0002→Balance 536.95 (too big alone)')
    console.log('  BMG-0007→Balance 81.39')
    console.log('  BMG-0005→Balance 1089.93')
    console.log('  0002+0007 =', q(536.95 + 81.3886))
    console.log('  If only part of 0005 counted as jewelry...')
    console.log('  physAlloy - sysAlloy =', q(physAlloy - sysAlloy), '≈ 36.24 remain?')
  })
  process.exit(0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
