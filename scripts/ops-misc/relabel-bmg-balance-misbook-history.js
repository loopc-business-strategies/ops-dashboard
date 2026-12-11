/* eslint-disable no-console */
/**
 * History-only cleanup: BMG-0002 / 0005 / 0007 were stocked to Balance 22K Alloy
 * but labeled "Finished jewelry". Rewrite notes/reasons to Balance close wording.
 * Does NOT change stock quantities.
 *
 *   node scripts/ops-misc/relabel-bmg-balance-misbook-history.js
 *   node scripts/ops-misc/relabel-bmg-balance-misbook-history.js --apply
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
const CODES = ['BMG-0002', 'BMG-0005', 'BMG-0007']
const TAG = 'label corrected 2026-12-11 (was Finished jewelry → Balance)'

function rewriteNote(text) {
  const s = String(text || '')
  if (/label corrected 2026-12-11/i.test(s)) return null
  if (/^Closed to Balance 22K Alloy/i.test(s.trim())) return null
  // Only original mislabel: "Finished jewelry: Balance …"
  if (!/Finished jewelry\s*:\s*Balance 22K Alloy/i.test(s)) return null
  const m = s.match(/Balance 22K Alloy\s*\(([^)]+)\)/i)
  const qty = m ? m[1].trim() : ''
  const base = qty
    ? `Closed to Balance 22K Alloy (${qty}) · ${TAG}`
    : `Closed to Balance 22K Alloy · ${TAG}`
  const idx = s.search(/Finished jewelry\s*:/i)
  if (idx > 0) return `${s.slice(0, idx).trimEnd()} · ${base}`
  return base
}

function rewriteReason(text) {
  const s = String(text || '')
  if (/label corrected 2026-12-11/i.test(s)) return null
  if (/Balance alloy transfer/i.test(s)) return null
  if (!/Finished jewelry transfer/i.test(s) || !/Balance 22K Alloy/i.test(s)) return null
  return `${s.replace(/Finished jewelry transfer/ig, 'Balance alloy transfer').replace(/\s+$/, '')} · ${TAG}`
}

;(async () => {
  process.env.MONGO_URI_MG = withDbName(process.env.MONGO_URI_MG || getTenantUri('mg'), 'ops-dashboard')
  const connection = await connectTenant('mg')
  await runWithTenantConnection(connection, 'mg', async () => {
    const AlloyMixJob = require('../../backend/models/AlloyMixJob')
    const OperationsProductionEntry = require('../../backend/models/OperationsProductionEntry')
    const StockMovement = require('../../backend/models/StockMovement')
    const ProductionStockStatusEvent = require('../../backend/models/ProductionStockStatusEvent')

    console.log({ mode: APPLY ? 'APPLY' : 'DRY-RUN', codes: CODES })

    const jobs = await AlloyMixJob.find({
      mixCode: { $in: CODES },
      isDeleted: { $ne: true },
    })

    let jobEdits = 0
    for (const job of jobs) {
      let changed = false
      const history = Array.isArray(job.history) ? job.history : []
      for (const h of history) {
        if (h.action !== 'transfer_finished') continue
        const next = rewriteNote(h.note)
        if (next && next !== h.note) {
          console.log(`[job ${job.mixCode}] history.note`)
          console.log('  from:', h.note)
          console.log('  to:  ', next)
          h.note = next
          h.markModified?.('note')
          changed = true
          jobEdits += 1
        }
      }
      if (changed && APPLY) {
        job.markModified('history')
        await job.save()
      }
    }

    const ops = await OperationsProductionEntry.find({
      alloyMixCode: { $in: CODES },
      isDeleted: { $ne: true },
      breakdown: /Finished jewelry/i,
    })
    let opsEdits = 0
    for (const row of ops) {
      const next = rewriteNote(row.breakdown)
      if (!next || next === row.breakdown) continue
      console.log(`[ops ${row.alloyMixCode} ${row.departmentKey}] breakdown`)
      console.log('  from:', row.breakdown)
      console.log('  to:  ', next)
      if (APPLY) {
        row.breakdown = next
        await row.save()
      }
      opsEdits += 1
    }

    const moves = await StockMovement.find({
      isDeleted: { $ne: true },
      reason: /Finished jewelry transfer.*Balance 22K Alloy/i,
      $or: CODES.map((c) => ({ reason: new RegExp(c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })),
    })
    let moveEdits = 0
    for (const m of moves) {
      const next = rewriteReason(m.reason)
      if (!next || next === m.reason) continue
      console.log(`[move ${m.itemName} ${m.change}] reason`)
      console.log('  from:', m.reason)
      console.log('  to:  ', next)
      if (APPLY) {
        m.reason = next
        await m.save()
      }
      moveEdits += 1
    }

    const events = await ProductionStockStatusEvent.find({
      isDeleted: { $ne: true },
      reason: /Finished jewelry transfer.*(BMG-0002|BMG-0005|BMG-0007).*Balance/i,
    })
    let eventEdits = 0
    for (const e of events) {
      const next = rewriteReason(e.reason)
      if (!next || next === e.reason) continue
      console.log(`[statusEvent] reason`)
      console.log('  from:', e.reason)
      console.log('  to:  ', next)
      if (APPLY) {
        e.reason = next
        await e.save()
      }
      eventEdits += 1
    }

    console.log({ jobEdits, opsEdits, moveEdits, eventEdits })
    if (!APPLY) console.log('Dry-run only. Re-run with --apply to save.')
  })
  process.exit(0)
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
