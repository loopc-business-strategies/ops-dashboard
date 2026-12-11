/* eslint-disable no-console */
/**
 * Full impact audit: inventory, BMG finishes, ops metal loss, AML ledger.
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

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const InventoryItem = require('../../backend/models/InventoryItem')
    const StockMovement = require('../../backend/models/StockMovement')
    const AlloyMixJob = require('../../backend/models/AlloyMixJob')
    const OperationsProductionEntry = require('../../backend/models/OperationsProductionEntry')
    const ChartOfAccount = require('../../backend/models/ChartOfAccount')
    const AccountMapping = require('../../backend/models/AccountMapping')
    const Ledger = require('../../backend/models/Ledger')
    const Transaction = require('../../backend/models/Transaction')
    const { catalogOnHandFromMovements } = require('../../backend/utils/catalogOnHandQuantity')
    const { ALLOY_METAL_LOSS_MAPPING_TYPE } = require('../../backend/services/erpAccounting/alloyMixService')

    console.log('=== 1. INVENTORY (hand targets) ===')
    const names = ['Balance 22K Alloy', '22k Gold Jewelry', '18k Gold Jewelry']
    const inv = {}
    for (const name of names) {
      const item = await InventoryItem.findOne({ name, isDeleted: { $ne: true } })
      const onHand = item ? toQty(await catalogOnHandFromMovements(StockMovement, item._id)) : null
      inv[name] = { stored: item?.quantity, onHand, pcs: item?.pcs }
      console.log(name, inv[name])
    }
    const finishedTotal = toQty((inv['22k Gold Jewelry']?.onHand || 0) + (inv['18k Gold Jewelry']?.onHand || 0))
    console.log({
      finishedTotal_22k_plus_18k: finishedTotal,
      expectFinished: 2315,
      finishedOk: Math.abs(finishedTotal - 2315) < 0.02,
      balanceOk: Math.abs((inv['Balance 22K Alloy']?.onHand || 0) - 109.78) < 0.02,
    })

    console.log('\n=== 2. OPEN / RECENT ALLOY MIX JOBS ===')
    const jobs = await AlloyMixJob.find({ isDeleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()
    const open = jobs.filter((j) => !['closed', 'reversed'].includes(String(j.status || '')))
    console.log('open/non-closed count among last 20:', open.length)
    for (const j of jobs.slice(0, 15)) {
      const last = (j.history || []).slice(-1)[0]
      console.log({
        code: j.mixCode,
        status: j.status,
        dept: j.currentDepartment,
        targetGross: j.targetGross,
        karat: j.karat,
        finished: j.finishedProductName,
        lastAction: last?.action,
        lastNote: String(last?.note || '').slice(0, 100),
      })
    }

    console.log('\n=== 3. TRANSFER_FINISHED DESTINATIONS (misbook audit) ===')
    let jewelryOk = 0
    let balanceMisbook = 0
    let remainZero = 0
    for (const j of await AlloyMixJob.find({ isDeleted: { $ne: true }, 'history.action': 'transfer_finished' }).lean()) {
      for (const h of j.history || []) {
        if (h.action !== 'transfer_finished') continue
        const note = String(h.note || '')
        if (/Vault remain closed/i.test(note)) remainZero += 1
        else if (/Closed to Balance 22K Alloy/i.test(note)) {
          console.log('BALANCE_CLOSE_OK', j.mixCode, note)
        } else if (/Finished jewelry/i.test(note) && /Balance 22K Alloy/i.test(note)) {
          balanceMisbook += 1
          console.log('MISBOOK', j.mixCode, note)
        } else if (/Jewelry|jewellery|Finished jewelry/i.test(note)) jewelryOk += 1
        else console.log('OTHER', j.mixCode, note)
      }
    }
    console.log({ jewelryOk, balanceMisbook_historical: balanceMisbook, remainZero })

    console.log('\n=== 4. OPS PRODUCTION — metal loss sums by dept (gold_alloy) ===')
    const ops = await OperationsProductionEntry.find({
      source: 'gold_alloy',
      isDeleted: { $ne: true },
    }).lean()
    const byDept = {}
    let lossSum = 0
    let openVault = 0
    for (const r of ops) {
      const d = r.departmentKey || '?'
      if (!byDept[d]) byDept[d] = { rows: 0, metalIn: 0, metalOut: 0, metalLoss: 0, open: 0 }
      byDept[d].rows += 1
      byDept[d].metalIn = toQty(byDept[d].metalIn + Number(r.metalIn || 0))
      byDept[d].metalOut = toQty(byDept[d].metalOut + Number(r.metalOut || 0))
      const loss = Number(r.metalLoss || 0)
      byDept[d].metalLoss = toQty(byDept[d].metalLoss + loss)
      lossSum = toQty(lossSum + loss)
      if (r.metalOut == null) {
        byDept[d].open += 1
        if (d === 'vault_room') openVault += 1
      }
    }
    console.log(byDept)
    console.log({ totalOpsMetalLoss: lossSum, openVaultRows: openVault })

    console.log('\n=== 5. ALLOY METAL LOSS MAPPING + LEDGER ===')
    const mapping = await AccountMapping.findOne({
      mappingType: ALLOY_METAL_LOSS_MAPPING_TYPE,
      isActive: true,
    }).lean()
    const debit = mapping?.debitAccountId
      ? await ChartOfAccount.findById(mapping.debitAccountId).lean()
      : null
    const credit = mapping?.creditAccountId
      ? await ChartOfAccount.findById(mapping.creditAccountId).lean()
      : null
    console.log({
      mappingType: mapping?.mappingType,
      debit: debit ? `${debit.accountCode} ${debit.accountName}` : null,
      credit: credit ? `${credit.accountCode} ${credit.accountName}` : null,
    })

    // Ledger rows mentioning alloy / metal loss / BMG
    const lossLedgers = await Ledger.find({
      isDeleted: { $ne: true },
      $or: [
        { description: /metal loss|alloy|AML|BMG-/i },
        { accountId: debit?._id },
      ],
    })
      .sort({ date: -1, createdAt: -1 })
      .limit(40)
      .lean()

    let debitTotal = 0
    let creditTotal = 0
    const byAcct = {}
    for (const row of lossLedgers) {
      const amt = Number(row.debit || 0) - Number(row.credit || 0)
      if (debit && String(row.accountId) === String(debit._id)) {
        debitTotal = toQty(debitTotal + Number(row.debit || 0))
        creditTotal = toQty(creditTotal + Number(row.credit || 0))
      }
      const key = String(row.accountCode || row.accountId)
      if (!byAcct[key]) byAcct[key] = { debit: 0, credit: 0, n: 0 }
      byAcct[key].debit = toQty(byAcct[key].debit + Number(row.debit || 0))
      byAcct[key].credit = toQty(byAcct[key].credit + Number(row.credit || 0))
      byAcct[key].n += 1
    }
    console.log('recent loss-related ledger sample (10):')
    for (const row of lossLedgers.slice(0, 10)) {
      console.log({
        date: row.date,
        code: row.accountCode,
        name: row.accountName,
        debit: row.debit,
        credit: row.credit,
        desc: String(row.description || '').slice(0, 100),
      })
    }
    if (debit) {
      const allDebitRows = await Ledger.find({
        isDeleted: { $ne: true },
        accountId: debit._id,
      }).lean()
      let d = 0
      let c = 0
      for (const r of allDebitRows) {
        d += Number(r.debit || 0)
        c += Number(r.credit || 0)
      }
      console.log('Metal Loss account totals:', {
        code: debit.accountCode,
        name: debit.accountName,
        debitSum: toQty(d),
        creditSum: toQty(c),
        netDebit: toQty(d - c),
        rows: allDebitRows.length,
      })
    }

    console.log('\n=== 6. RECONCILE MOVEMENTS (our repairs) ===')
    const repairs = await StockMovement.find({
      isDeleted: { $ne: true },
      reason: /physical reconcile|correct 22k|correct Balance 2026-12-11/i,
    })
      .sort({ createdAt: 1 })
      .lean()
    for (const m of repairs) {
      console.log(m.createdAt.toISOString(), m.itemName, m.change, '->', m.quantityAfter, String(m.reason).slice(0, 90))
    }

    console.log('\n=== 7. STOCK vs STORED QTY DRIFT (gold items) ===')
    const goldish = await InventoryItem.find({
      isDeleted: { $ne: true },
      name: /gold|Balance 22K|22k|18k/i,
    }).lean()
    for (const item of goldish) {
      const fromMoves = toQty(await catalogOnHandFromMovements(StockMovement, item._id))
      const stored = toQty(item.quantity)
      if (Math.abs(fromMoves - stored) > 0.0001) {
        console.log('DRIFT', item.name, { stored, fromMoves, gap: toQty(fromMoves - stored) })
      }
    }
    console.log('drift check done')

    // Finished goods ops vs inventory jewelry
    console.log('\n=== 8. FINISHED GOODS OPS METAL IN (gold_alloy) ===')
    const fg = ops.filter((r) => r.departmentKey === 'finished_goods')
    let fgIn = 0
    for (const r of fg) fgIn = toQty(fgIn + Number(r.metalIn || 0))
    console.log({
      finishedGoodsOpsRows: fg.length,
      finishedGoodsMetalInSum: fgIn,
      inv22k: inv['22k Gold Jewelry']?.onHand,
      inv18k: inv['18k Gold Jewelry']?.onHand,
      note: 'FG ops sum includes Balance/remain closes labeled finished — not equal to jewelry SKUs',
    })
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
