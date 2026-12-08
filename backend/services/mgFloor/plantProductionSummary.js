const OperationsProductionEntry = require('../../models/OperationsProductionEntry')

/** Longer unfinished-looking spans are forgotten Metal Outs, not real batch times. */
const MAX_BATCH_MINUTES = 48 * 60

const round = (value, places) => {
  const f = 10 ** places
  return Math.round(Number(value || 0) * f) / f
}

function todayKey(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function numOrNull(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function isGoldAlloyEntry(entry) {
  if (String(entry?.source || '').trim() === 'gold_alloy') return true
  const code = String(entry?.alloyMixCode || entry?.batchNumber || '').trim()
  return /^(?:BMG|AMX)-/i.test(code)
}

function mixCodeOf(entry) {
  return String(entry?.batchNumber || entry?.alloyMixCode || '').trim().toUpperCase()
}

function fromDeptKey(entry) {
  return String(entry?.transferFromDepartment || '').trim().toLowerCase()
}

function deptKeyOf(entry) {
  return String(entry?.departmentKey || '').trim().toLowerCase()
}

function byBatchStartAsc(a, b) {
  const ta = a?.batchStartedAt ? new Date(a.batchStartedAt).getTime() : 0
  const tb = b?.batchStartedAt ? new Date(b.batchStartedAt).getTime() : 0
  if (ta !== tb) return ta - tb
  return String(a?._id || a?.id || '').localeCompare(String(b?._id || b?.id || ''))
}

function metalLossOf(entry) {
  const explicit = numOrNull(entry?.metalLoss)
  if (explicit != null) return Math.max(0, explicit)
  const inn = numOrNull(entry?.metalIn)
  const out = numOrNull(entry?.metalOut)
  if (inn != null && out != null) return Math.max(0, inn - out)
  return null
}

function entryMinutes(entry) {
  if (!entry?.batchStartedAt || !entry?.batchOverAt) return null
  const start = new Date(entry.batchStartedAt)
  const end = new Date(entry.batchOverAt)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null
  const mins = (end.getTime() - start.getTime()) / 60000
  return mins >= 0 ? mins : null
}

function hasUsableTime(minutes) {
  return minutes != null && minutes > 0 && minutes <= MAX_BATCH_MINUTES
}

function pctDelta(today, baseline) {
  const t = Number(today)
  const b = Number(baseline)
  if (!Number.isFinite(t) || !Number.isFinite(b) || !(Math.abs(b) > 0)) return null
  return round(((t - b) / Math.abs(b)) * 100, 1)
}

/**
 * Plant-wide Gold Alloy metals for one mix — same idea as Ops
 * productionSheetUtils.alloyBatchMetals:
 * IN = latest Post/Update Mix vault weight; LOSS = floor dept losses only; OUT = latest floor OUT.
 */
function alloyBatchMetals(rows = []) {
  const list = Array.isArray(rows) ? rows : []
  const vaultPosts = list
    .filter((r) => {
      const from = fromDeptKey(r)
      return from === 'post_mix' || from === 'update_mix'
    })
    .sort(byBatchStartAsc)
  const post = vaultPosts[vaultPosts.length - 1] || null
  const vaults = list.filter((r) => deptKeyOf(r) === 'vault_room').sort(byBatchStartAsc)
  const floor = list.filter((r) => deptKeyOf(r) && deptKeyOf(r) !== 'vault_room')

  let metalIn = numOrNull(post?.metalIn)
  if (metalIn == null && vaults.length) metalIn = numOrNull(vaults[0].metalIn)
  if (metalIn == null) {
    const ins = list.map((r) => numOrNull(r.metalIn)).filter((n) => n != null)
    metalIn = ins.length ? Math.max(...ins) : 0
  }

  let metalLoss = 0
  floor.forEach((r) => {
    const loss = metalLossOf(r)
    if (loss != null && loss > 0) metalLoss += loss
  })
  metalLoss = round(metalLoss, 4)

  const floorOuts = floor
    .filter((r) => numOrNull(r.metalOut) != null)
    .sort((a, b) => {
      const ta = a?.batchOverAt
        ? new Date(a.batchOverAt).getTime()
        : a?.batchStartedAt
          ? new Date(a.batchStartedAt).getTime()
          : 0
      const tb = b?.batchOverAt
        ? new Date(b.batchOverAt).getTime()
        : b?.batchStartedAt
          ? new Date(b.batchStartedAt).getTime()
          : 0
      return ta - tb
    })
  let metalOut = 0
  if (floorOuts.length) {
    metalOut = numOrNull(floorOuts[floorOuts.length - 1].metalOut) || 0
  } else if (metalLoss > 0 && Number.isFinite(metalIn)) {
    metalOut = Math.max(0, round(metalIn - metalLoss, 4))
  }

  return {
    metalIn: Number.isFinite(metalIn) ? round(metalIn, 4) : 0,
    metalOut: Number.isFinite(metalOut) ? round(metalOut, 4) : 0,
    metalLoss,
  }
}

/**
 * Collapse Gold Alloy hops within one department (Production Dashboard
 * applyLoopcOpsEntries.collapseGoldAlloyDeptRows) — used for time so Vault
 * Post→return hops do not inflate minutes for the same mix in one dept.
 */
function collapseGoldAlloyDeptRows(rows = []) {
  const alloy = []
  const other = []
  for (const entry of rows) {
    if (isGoldAlloyEntry(entry)) alloy.push(entry)
    else other.push(entry)
  }
  if (!alloy.length) return rows

  const byMix = new Map()
  for (const entry of alloy) {
    const code = mixCodeOf(entry) || `row-${entry?._id || entry?.id || alloy.indexOf(entry)}`
    if (!byMix.has(code)) byMix.set(code, [])
    byMix.get(code).push(entry)
  }

  const collapsed = []
  for (const [code, visits] of byMix) {
    const sorted = [...visits].sort(byBatchStartAsc)
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const open = sorted.find((v) => !v.batchOverAt) || last
    const allClosed = sorted.every((v) => Boolean(v.batchOverAt))
    collapsed.push({
      ...open,
      batchNumber: code,
      alloyMixCode: code,
      source: 'gold_alloy',
      batchStartedAt: first.batchStartedAt || open.batchStartedAt || null,
      batchOverAt: allClosed ? last.batchOverAt || open.batchOverAt || null : null,
    })
  }
  return [...collapsed, ...other]
}

function batchIdentity(entry) {
  if (isGoldAlloyEntry(entry)) {
    const code = mixCodeOf(entry)
    if (code) return `alloy:${code}`
  }
  const batch = String(entry?.batchNumber || '').trim()
  if (batch) {
    return `floor:${deptKeyOf(entry)}|${String(entry?.date || '').trim()}|${batch}`
  }
  const id = String(entry?._id || entry?.id || '').trim()
  return id ? `row:${id}` : null
}

/**
 * Summarize one day's Ops workbook rows with plant-wide Gold Alloy collapse
 * (matches Operations Production top-card metals).
 */
function summarizeDayEntries(entries = []) {
  const list = Array.isArray(entries) ? entries : []
  const byBatch = new Map()
  for (const entry of list) {
    const id = batchIdentity(entry)
    if (!id) continue
    if (!byBatch.has(id)) byBatch.set(id, [])
    byBatch.get(id).push(entry)
  }

  let processed = 0
  let loss = 0
  let lossIn = 0
  let timeMinutes = 0
  let timedBatches = 0

  for (const [id, group] of byBatch) {
    if (String(id).startsWith('alloy:')) {
      const metals = alloyBatchMetals(group)
      if (metals.metalIn > 0) processed += metals.metalIn
      if (metals.metalLoss > 0 || (metals.metalIn > 0 && metals.metalOut >= 0 && group.some((r) => numOrNull(r.metalOut) != null || metalLossOf(r) != null))) {
        loss += metals.metalLoss
        if (metals.metalIn > 0) lossIn += metals.metalIn
      }

      // Time: collapse per mix+department, then sum finished visit durations.
      const byDept = new Map()
      for (const row of group) {
        const dk = deptKeyOf(row) || '_'
        if (!byDept.has(dk)) byDept.set(dk, [])
        byDept.get(dk).push(row)
      }
      for (const deptRows of byDept.values()) {
        for (const row of collapseGoldAlloyDeptRows(deptRows)) {
          const minutes = entryMinutes(row)
          if (hasUsableTime(minutes)) {
            timeMinutes += minutes
            timedBatches += 1
          }
        }
      }
      continue
    }

    for (const row of group) {
      const inn = numOrNull(row.metalIn)
      if (inn != null && inn > 0) processed += inn
      const rowLoss = metalLossOf(row)
      if (rowLoss != null && (inn != null || numOrNull(row.metalOut) != null)) {
        loss += rowLoss
        if (inn != null && inn > 0) lossIn += inn
      }
      const minutes = entryMinutes(row)
      if (hasUsableTime(minutes)) {
        timeMinutes += minutes
        timedBatches += 1
      }
    }
  }

  return {
    metalProcessed: round(processed, 3),
    metalLoss: round(loss, 3),
    lossIn: round(lossIn, 3),
    timeMinutes: Math.round(timeMinutes),
    timedBatches,
  }
}

/**
 * Plant-wide production snapshot for Nexa Home (all floor departments).
 * Metal processed / loss follow Ops Production plant summary (Gold Alloy counted once per mix).
 * Time collapses Gold Alloy hops per mix per department before summing.
 */
async function getPlantProductionSummary({ date } = {}) {
  const day = String(date || todayKey()).slice(0, 10)
  const entries = await OperationsProductionEntry.find({ departmentKey: { $ne: null } })
    .select(
      'departmentKey date metalIn metalOut metalLoss batchStartedAt batchOverAt source alloyMixCode batchNumber transferFromDepartment transferToDepartment',
    )
    .lean()

  const byDate = new Map()
  for (const entry of entries || []) {
    const d = String(entry?.date || '').trim()
    if (!d) continue
    if (!byDate.has(d)) byDate.set(d, [])
    byDate.get(d).push(entry)
  }

  const todaySummary = summarizeDayEntries(byDate.get(day) || [])

  const processedDays = []
  const lossDays = []
  const timeDays = []
  for (const [d, rows] of byDate) {
    const s = d === day ? todaySummary : summarizeDayEntries(rows)
    if (s.metalProcessed > 0) processedDays.push(s.metalProcessed)
    if (s.metalLoss > 0 || (s.lossIn > 0 && s.metalLoss >= 0)) lossDays.push(s.metalLoss)
    if (s.timeMinutes > 0) timeDays.push(s.timeMinutes)
  }

  const avgDailyProcessed =
    processedDays.length > 0
      ? processedDays.reduce((a, b) => a + b, 0) / processedDays.length
      : 0
  const avgDailyLoss =
    lossDays.length > 0 ? lossDays.reduce((a, b) => a + b, 0) / lossDays.length : 0
  const avgDailyMinutes =
    timeDays.length > 0 ? timeDays.reduce((a, b) => a + b, 0) / timeDays.length : 0

  const lossPctToday =
    todaySummary.lossIn > 0
      ? round((todaySummary.metalLoss / todaySummary.lossIn) * 100, 2)
      : null

  return {
    date: day,
    metalProcessedToday: todaySummary.metalProcessed,
    metalLossBookedToday: todaySummary.metalLoss,
    metalLossPctToday: lossPctToday,
    timeConsumedTodayMinutes: todaySummary.timeMinutes,
    batchesTimedToday: todaySummary.timedBatches,
    comparison: {
      metalProcessedDailyAvg: round(avgDailyProcessed, 3),
      metalLossDailyAvg: round(avgDailyLoss, 3),
      timeConsumedDailyAvgMinutes: Math.round(avgDailyMinutes),
      metalProcessedDeltaPct: pctDelta(todaySummary.metalProcessed, avgDailyProcessed),
      metalLossDeltaPct: pctDelta(todaySummary.metalLoss, avgDailyLoss),
      timeConsumedDeltaPct: pctDelta(todaySummary.timeMinutes, avgDailyMinutes),
      sampleDays: {
        processed: processedDays.length,
        loss: lossDays.length,
        time: timeDays.length,
      },
    },
  }
}

module.exports = {
  getPlantProductionSummary,
  summarizeDayEntries,
  alloyBatchMetals,
  collapseGoldAlloyDeptRows,
  isGoldAlloyEntry,
  todayKey,
  MAX_BATCH_MINUTES,
}
