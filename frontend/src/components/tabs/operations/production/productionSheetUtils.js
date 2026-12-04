import { LOOPC_PRODUCTION_DEPARTMENTS, matchLoopcDeptKey } from './loopcProductionDepartments'

export const SHEET_COLUMNS = [
  { key: 'date', label: 'Date', align: 'left', filter: null, sortable: true },
  { key: 'batch', label: 'Batch', align: 'left', filter: null, sortable: true },
  { key: 'metalIn', label: 'Metal IN', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'purity', label: 'Purity IN %', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'fineGold', label: 'Fine Gold IN', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'metalOut', label: 'Metal OUT', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'purityOut', label: 'Purity OUT %', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'fineGoldOut', label: 'Fine Gold OUT', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'metalLoss', label: 'Metal Loss', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'lossPct', label: 'Loss %', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'fineLoss', label: 'Fine Gold Loss', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'timeBatch', label: 'Time / Batch', align: 'right', filter: null, sortable: true, numeric: true },
  { key: 'batchStarted', label: 'Batch Start', align: 'left', filter: null, sortable: true },
  { key: 'batchOver', label: 'Batch Over', align: 'left', filter: null, sortable: true },
  { key: 'departmentManager', label: 'Department Manager', align: 'left', filter: null, sortable: true },
  { key: 'employee', label: 'Employee', align: 'left', filter: null, sortable: true },
]

export const STATUS_BUCKETS = {
  Running: ['IN_PROCESS', 'QC', 'REWORK', 'IN_TRANSIT'],
  Idle: ['CREATED', 'AWAITING_ISSUE', 'ISSUED', 'RECEIVED', 'WAITING', 'HOLD'],
  Completed: ['COMPLETED', 'RETURNED_TO_VAULT', 'CANCELLED', 'SPLIT', 'QC_FAILED', 'MERGED'],
}

export const EMPTY_FILTERS = {
  title: '',
  department: '',
  dateFrom: '',
  dateTo: '',
  datePreset: '',
  employee: '',
  departmentManager: '',
  batch: '',
  status: '',
  shift: '',
  search: '',
}

function toNum(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Like toNum, but a blank workbook cell (null / '') stays blank instead of becoming 0. */
function toNumOrBlank(value) {
  return value == null || value === '' ? null : toNum(value)
}

export function metalInValue(batch) {
  return toNum(batch?.processInputWeight ?? batch?.issuedWeight ?? batch?.initialWeight)
}

export function metalOutValue(batch) {
  return toNum(batch?.processOutputWeight ?? batch?.receivedWeight ?? batch?.currentWeight)
}

export function metalLossValue(batch) {
  const explicit = toNum(batch?.lossWeight)
  if (explicit != null) return explicit
  const inn = metalInValue(batch)
  const out = metalOutValue(batch)
  if (inn != null && out != null) return Math.max(0, inn - out)
  return toNum(batch?.scrapWeight)
}

export function statusBucket(status) {
  const s = String(status || '').toUpperCase()
  if (STATUS_BUCKETS.Running.includes(s)) return 'Running'
  if (STATUS_BUCKETS.Completed.includes(s)) return 'Completed'
  if (STATUS_BUCKETS.Idle.includes(s)) return 'Idle'
  return s || 'Idle'
}

export function shiftFromDate(value) {
  const d = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(d.getTime())) return ''
  const h = d.getHours()
  if (h >= 6 && h < 14) return 'Morning'
  if (h >= 14 && h < 22) return 'Afternoon'
  return 'Night'
}

export function formatDateDisplay(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (!Number.isFinite(d.getTime())) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

export function formatDateTimeDisplay(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (!Number.isFinite(d.getTime())) return '—'
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${formatDateDisplay(d)} ${hh}:${mi}`
}

/** Time only HH:MM (24h) for Batch Start / Batch Over display. */
export function formatTimeDisplay(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (!Number.isFinite(d.getTime())) return '—'
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mi}`
}

export function formatMinutes(mins) {
  if (mins == null || !Number.isFinite(mins) || mins < 0) return '—'
  if (mins < 60) return `${Math.round(mins)}m`
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  return m ? `${h}h ${m}m` : `${h}h`
}

/** Grams display: up to 4 dp so Loss 0.694 is not cut to 0.69. */
export function formatWeight(value) {
  if (value == null || !Number.isFinite(value)) return '—'
  const rounded = Math.round(Number(value) * 1e4) / 1e4
  return `${rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  })} g`
}

export function formatPurity(value) {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${Number(value.toFixed(2))}%`
}

/** Fine gold grams = Metal IN × purity % / 100 (same rounding as the API). */
export function computeFineGold(metalIn, purity) {
  if (metalIn == null || purity == null || !Number.isFinite(metalIn) || !Number.isFinite(purity)) return null
  return Math.round(metalIn * purity * 10) / 1000
}

/** Metal Loss as % of Metal IN, 2 decimals. */
export function computeLossPct(loss, metalIn) {
  if (loss == null || metalIn == null || !Number.isFinite(loss) || !Number.isFinite(metalIn) || metalIn <= 0) return null
  return Math.round((loss / metalIn) * 10000) / 100
}

/**
 * Fine Gold OUT, Fine Gold Loss and Loss % of a row. Without a Purity OUT the metal is taken to
 * leave at its Purity IN, and Fine Gold OUT is flagged as estimated.
 */
export function lossFigures(row) {
  const { metalIn, metalOut } = row
  const metalGain = metalIn != null && metalOut != null && metalOut > metalIn
    ? Math.round((metalOut - metalIn) * 1000) / 1000
    : null
  const lossPct = metalGain != null ? -computeLossPct(metalGain, metalIn) : computeLossPct(row.metalLoss, metalIn)
  let fineGoldOut = row.fineGoldOut ?? computeFineGold(row.metalOut, row.purityOut)
  let fineGoldOutEstimated = false
  if (fineGoldOut == null && row.purityOut == null) {
    fineGoldOut = computeFineGold(row.metalOut, row.purity)
    fineGoldOutEstimated = fineGoldOut != null
  }
  const fineIn = row.fineGold ?? computeFineGold(row.metalIn, row.purity)
  const fineLoss = fineIn != null && fineGoldOut != null ? Math.round((fineIn - fineGoldOut) * 1000) / 1000 : null
  return { lossPct, metalGain, fineGoldOut, fineGoldOutEstimated, fineLoss }
}

/** A batch still open after this long most likely lost its Metal Out. */
export const OVERDUE_BATCH_MINUTES = 12 * 60

/** Open vault remain after partial jewelry — intentionally no Metal Out. */
export function isOpenVaultRemainAfterJewelry(row) {
  const openRemain = row?.metalOut == null || row?.metalOut === ''
  if (!openRemain) return false
  const note = String(row?.breakdown || '')
  return /Finished jewelry/i.test(note)
    || /Jewelry\s+[\d.]+\s*g/i.test(note)
    || /Remain(?:\s+after\s+jewelry)?\s+[\d.]+/i.test(note)
}

export function isOverdueBatch(row) {
  if (isOpenVaultRemainAfterJewelry(row)) return false
  return Boolean(row?.batchStartedRaw) && !row?.batchOverRaw
    && row?.timeBatch != null && row.timeBatch > OVERDUE_BATCH_MINUTES
}

/** True when a loss % is above the department's loss limit. */
export function isOverLossLimit(lossPct, lossLimitPct) {
  return lossPct != null && lossLimitPct != null && lossPct > lossLimitPct
}

/** Match Gold Alloy / mix calc — 4 dp, no 3-dp cut-off on Loss totals. */
const roundGrams = (n) => Math.round(n * 10000) / 10000

/** Unique batch identity within one department table (Gold Alloy mix = one batch across visits). */
export function departmentBatchIdentity(row) {
  if (row?.fromGoldAlloy) {
    const code = String(row.batch || row.alloyMixCode || '').trim().toUpperCase()
    if (code && code !== '—') return `alloy:${code}`
  }
  const id = String(row?.id || '').trim()
  if (id) return `row:${id}`
  const batch = String(row?.batch || '').trim()
  return batch && batch !== '—' ? `batch:${batch}` : null
}

/** Unique batch identity for workbook summary (Gold Alloy counted once across departments). */
export function summaryBatchIdentity(row) {
  if (row?.fromGoldAlloy) {
    const code = String(row.batch || row.alloyMixCode || '').trim().toUpperCase()
    if (code && code !== '—') return `alloy:${code}`
  }
  const batch = String(row?.batch || '').trim()
  if (!batch || batch === '—') return null
  return `floor:${row.deptKey || ''}|${row.dateKey || ''}|${batch}`
}

/**
 * Department total row. Loss % and Fine Gold Loss use finished batches only (both Metal IN and OUT),
 * so a running batch's Metal IN does not dilute the loss. Avg time is over finished batches.
 * Gold Alloy: same mix code = 1 batch; each visit is a sequence (#1…#n).
 */
export function computeDepartmentTotals(rows) {
  const list = Array.isArray(rows) ? rows : []
  const num = (v) => v != null && Number.isFinite(v)
  const sum = (key, pick = list) => {
    const vals = pick.map((r) => r[key]).filter(num)
    return vals.length ? roundGrams(vals.reduce((a, b) => a + b, 0)) : null
  }
  const finished = list.filter((r) => num(r.metalIn) && num(r.metalOut))
  const withFineIn = list.filter((r) => num(r.metalIn) && num(r.fineGold))
  const withFineOut = list.filter((r) => num(r.metalOut) && num(r.purityOut) && num(r.fineGoldOut))
  const weightedPurity = (pick, weightKey, fineKey) => {
    const w = sum(weightKey, pick)
    const f = sum(fineKey, pick)
    return w && f != null ? Math.round((f / w) * 10000) / 100 : null
  }
  const times = list.filter((r) => r.batchOverRaw && num(r.timeBatch)).map((r) => r.timeBatch)
  const finishedLoss = sum('metalLoss', finished)
  const finishedIn = sum('metalIn', finished)
  const fineLossRows = finished.filter((r) => num(r.fineLoss))
  const batchIds = new Set(list.map(departmentBatchIdentity).filter(Boolean))
  const alloySequences = list.filter((r) => r.fromGoldAlloy).length
  return {
    batches: batchIds.size,
    alloySequences,
    visits: list.length,
    metalIn: sum('metalIn'),
    purity: weightedPurity(withFineIn, 'metalIn', 'fineGold'),
    fineGold: sum('fineGold'),
    metalOut: sum('metalOut'),
    purityOut: weightedPurity(withFineOut, 'metalOut', 'fineGoldOut'),
    fineGoldOut: sum('fineGoldOut'),
    fineGoldOutEstimated: list.some((r) => r.fineGoldOutEstimated),
    metalLoss: sum('metalLoss'),
    gains: list.filter((r) => r.metalGain != null).length,
    overdue: list.filter(isOverdueBatch).length,
    lossPct: computeLossPct(finishedLoss, finishedIn),
    fineLoss: fineLossRows.length ? sum('fineLoss', fineLossRows) : null,
    avgTime: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
    finishedBatches: times.length,
  }
}

/** Footer Batch cell: "1 batch · 6 sequences" when Gold Alloy visits share one mix. */
export function formatDepartmentBatchTotal(totals) {
  const t = totals || {}
  const n = Number(t.batches) || 0
  const seq = Number(t.alloySequences) || 0
  const batchLabel = `${n} ${n === 1 ? 'batch' : 'batches'}`
  if (seq <= 0) return batchLabel
  const seqLabel = `${seq} ${seq === 1 ? 'sequence' : 'sequences'}`
  return `${batchLabel} · ${seqLabel}`
}

/** Row fields still editable on workbook rows written by MG Floor approvals (none — sheet is view-only). */
export const MG_FLOOR_EDITABLE_KEYS = []

function batchDurationMinutes(batch) {
  const start = batch?.startedAt ? new Date(batch.startedAt) : null
  if (!start || !Number.isFinite(start.getTime())) return null
  const end = batch?.completedAt ? new Date(batch.completedAt) : new Date()
  if (!Number.isFinite(end.getTime())) return null
  const mins = (end.getTime() - start.getTime()) / 60000
  return mins >= 0 ? mins : null
}

function startOfDay(d) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function endOfDay(d) {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

/** Resolve date preset into from/to ISO date strings (yyyy-mm-dd). */
export function resolveDatePreset(preset, now = new Date()) {
  const today = startOfDay(now)
  if (preset === 'today') {
    return { dateFrom: isoDate(today), dateTo: isoDate(today) }
  }
  if (preset === 'yesterday') {
    const y = new Date(today)
    y.setDate(y.getDate() - 1)
    return { dateFrom: isoDate(y), dateTo: isoDate(y) }
  }
  if (preset === 'this_week') {
    const from = new Date(today)
    const day = from.getDay()
    const diff = day === 0 ? 6 : day - 1
    from.setDate(from.getDate() - diff)
    return { dateFrom: isoDate(from), dateTo: isoDate(today) }
  }
  if (preset === 'this_month') {
    const from = new Date(today.getFullYear(), today.getMonth(), 1)
    return { dateFrom: isoDate(from), dateTo: isoDate(today) }
  }
  return null
}

export function isoDate(d) {
  const x = d instanceof Date ? d : new Date(d)
  if (!Number.isFinite(x.getTime())) return ''
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

export function mapBatchToRow(batch) {
  const dateRaw = batch?.startedAt || batch?.createdAt || batch?.updatedAt
  const dateObj = dateRaw ? new Date(dateRaw) : null
  const duration = batchDurationMinutes(batch)
  const inn = metalInValue(batch)
  const out = metalOutValue(batch)
  const loss = metalLossValue(batch)
  const status = statusBucket(batch?.status)
  const deptKey = matchLoopcDeptKey(
    batch?.currentDepartment || batch?.currentProcess || batch?.department || batch?.process,
    batch?.status,
  )

  return {
    id: batch?._id || batch?.id || batch?.batchNumber,
    deptKey,
    employee: String(batch?.currentHolderName || '').trim() || '—',
    departmentManager: String(batch?.createdByName || '').trim() || '—',
    batch: String(batch?.batchNumber || '').trim() || '—',
    title: String(batch?.product || batch?.purpose || batch?.currentProcess || '').trim() || '—',
    metalIn: inn,
    metalOut: out,
    metalLoss: loss,
    metalInDisplay: formatWeight(inn),
    metalOutDisplay: formatWeight(out),
    metalLossDisplay: formatWeight(loss),
    timeBatch: duration,
    averageTime: duration,
    timeBatchDisplay: formatMinutes(duration),
    averageTimeDisplay: formatMinutes(duration),
    batchStarted: formatTimeDisplay(batch?.startedAt),
    batchOver: formatTimeDisplay(batch?.completedAt),
    batchStartedRaw: batch?.startedAt || null,
    batchOverRaw: batch?.completedAt || null,
    rating: batch?.rating != null && batch?.rating !== '' ? String(batch.rating) : '—',
    breakdown: String(batch?.breakdown || batch?.breakdownNotes || '').trim() || '—',
    requests: String(batch?.requests || batch?.requestNotes || batch?.notes || '').trim() || '—',
    status,
    statusRaw: batch?.status || '',
    date: formatDateDisplay(dateRaw),
    dateRaw: dateObj && Number.isFinite(dateObj.getTime()) ? dateObj : null,
    dateKey: dateObj && Number.isFinite(dateObj.getTime()) ? isoDate(dateObj) : '',
    shift: dateObj && Number.isFinite(dateObj.getTime()) ? shiftFromDate(dateObj) : '',
  }
}

export function applyGlobalFilters(rows, filters) {
  if (!filters) return rows
  const titleQ = String(filters.title || '').trim().toLowerCase()
  const batchQ = String(filters.batch || '').trim().toLowerCase()
  const searchQ = String(filters.search || '').trim().toLowerCase()
  const emp = String(filters.employee || '').trim().toLowerCase()
  const mgr = String(filters.departmentManager || '').trim().toLowerCase()
  const dept = String(filters.department || '').trim()
  const status = String(filters.status || '').trim()
  const shift = String(filters.shift || '').trim()
  let from = filters.dateFrom ? startOfDay(filters.dateFrom) : null
  let to = filters.dateTo ? endOfDay(filters.dateTo) : null
  if (from && !Number.isFinite(from.getTime())) from = null
  if (to && !Number.isFinite(to.getTime())) to = null

  return rows.filter((row) => {
    if (dept && row.deptKey !== dept) return false
    if (status && row.status !== status) return false
    if (shift && row.shift !== shift) return false
    if (emp && emp !== '—' && String(row.employee).toLowerCase() !== emp) return false
    if (mgr && mgr !== '—' && String(row.departmentManager).toLowerCase() !== mgr) return false
    if (titleQ && !String(row.title).toLowerCase().includes(titleQ)) return false
    if (batchQ && !String(row.batch).toLowerCase().includes(batchQ)) return false
    if (from || to) {
      if (!row.dateRaw) return false
      if (from && row.dateRaw < from) return false
      if (to && row.dateRaw > to) return false
    }
    if (searchQ) {
      const hay = `${row.employee} ${row.departmentManager} ${row.batch} ${row.title} ${row.status}`.toLowerCase()
      if (!hay.includes(searchQ)) return false
    }
    return true
  })
}

/** Narrow rows by a department-local date from/to (yyyy-mm-dd). */
export function applyDeptDateFilter(rows, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return rows
  let from = dateFrom ? startOfDay(dateFrom) : null
  let to = dateTo ? endOfDay(dateTo) : null
  if (from && !Number.isFinite(from.getTime())) from = null
  if (to && !Number.isFinite(to.getTime())) to = null
  if (!from && !to) return rows
  return rows.filter((row) => {
    if (!row.dateRaw) return false
    if (from && row.dateRaw < from) return false
    if (to && row.dateRaw > to) return false
    return true
  })
}

export function sortRows(rows, sortKey, sortDir) {
  if (!sortKey) return rows
  const col = SHEET_COLUMNS.find((c) => c.key === sortKey)
  const dir = sortDir === 'desc' ? -1 : 1
  const sorted = [...rows].sort((a, b) => {
    let av = a[sortKey]
    let bv = b[sortKey]
    if (col?.numeric || sortKey === 'averageTime') {
      av = av == null ? -Infinity : Number(av)
      bv = bv == null ? -Infinity : Number(bv)
      return (av - bv) * dir
    }
    if (sortKey === 'date') {
      av = a.dateRaw ? a.dateRaw.getTime() : 0
      bv = b.dateRaw ? b.dateRaw.getTime() : 0
      return (av - bv) * dir
    }
    if (sortKey === 'batchStarted') {
      av = a.batchStartedRaw ? new Date(a.batchStartedRaw).getTime() : 0
      bv = b.batchStartedRaw ? new Date(b.batchStartedRaw).getTime() : 0
      return (av - bv) * dir
    }
    if (sortKey === 'batchOver') {
      av = a.batchOverRaw ? new Date(a.batchOverRaw).getTime() : 0
      bv = b.batchOverRaw ? new Date(b.batchOverRaw).getTime() : 0
      return (av - bv) * dir
    }
    av = String(av ?? '').toLowerCase()
    bv = String(bv ?? '').toLowerCase()
    if (av < bv) return -1 * dir
    if (av > bv) return 1 * dir
    return 0
  })
  return sorted
}

export function applyColumnFilters(rows, columnFilters) {
  if (!columnFilters) return rows
  return rows.filter((row) => {
    for (const [key, value] of Object.entries(columnFilters)) {
      if (value == null || value === '') continue
      const q = String(value).trim().toLowerCase()
      if (!q) continue
      if (key === 'employee' || key === 'departmentManager' || key === 'status') {
        if (String(row[key]).toLowerCase() !== q) return false
      } else if (key === 'batch' || key === 'title' || key === 'rating' || key === 'breakdown' || key === 'requests') {
        if (!String(row[key]).toLowerCase().includes(q)) return false
      } else if (key === 'dateFrom') {
        const from = startOfDay(value)
        if (Number.isFinite(from.getTime()) && (!row.dateRaw || row.dateRaw < from)) return false
      } else if (key === 'dateTo') {
        const to = endOfDay(value)
        if (Number.isFinite(to.getTime()) && (!row.dateRaw || row.dateRaw > to)) return false
      }
    }
    return true
  })
}

/**
 * Gold Alloy metals for one mix across Vault + floor visits.
 * IN = Post Mix gross (first create). LOSS = floor Metal Out loss only (not Vault).
 * OUT = latest floor Metal Out, or Post Mix − loss when loss exists.
 */
export function alloyBatchMetals(rows) {
  const list = Array.isArray(rows) ? rows : []
  const fromKey = (r) => String(r?.transferFromDepartment || '').trim().toLowerCase()
  const isVault = (r) => String(r?.deptKey || '').toLowerCase() === 'vault_room'
  const byStart = (a, b) => {
    const ta = a?.batchStartedRaw ? new Date(a.batchStartedRaw).getTime() : 0
    const tb = b?.batchStartedRaw ? new Date(b.batchStartedRaw).getTime() : 0
    if (ta !== tb) return ta - tb
    return String(a?.id || '').localeCompare(String(b?.id || ''))
  }

  const vaultPosts = list
    .filter((r) => {
      const from = fromKey(r)
      return from === 'post_mix' || from === 'update_mix'
    })
    .sort(byStart)
  const post = vaultPosts[vaultPosts.length - 1] || null
  const vaults = list.filter(isVault).sort(byStart)
  const floor = list.filter((r) => r?.deptKey && !isVault(r))

  // Prefer latest Updated Mix vault weight over the original Post Mix.
  let metalIn = Number.isFinite(post?.metalIn) ? post.metalIn : null
  if (metalIn == null && vaults.length && Number.isFinite(vaults[0].metalIn)) {
    metalIn = vaults[0].metalIn
  }
  if (metalIn == null) {
    const ins = list.map((r) => r.metalIn).filter((n) => Number.isFinite(n))
    metalIn = ins.length ? Math.max(...ins) : 0
  }

  let metalLoss = 0
  floor.forEach((r) => {
    if (Number.isFinite(r.metalLoss) && r.metalLoss > 0) metalLoss += r.metalLoss
  })
  metalLoss = roundGrams(metalLoss)

  const floorOuts = floor
    .filter((r) => Number.isFinite(r.metalOut))
    .sort((a, b) => {
      const ta = a?.batchOverRaw ? new Date(a.batchOverRaw).getTime()
        : (a?.batchStartedRaw ? new Date(a.batchStartedRaw).getTime() : 0)
      const tb = b?.batchOverRaw ? new Date(b.batchOverRaw).getTime()
        : (b?.batchStartedRaw ? new Date(b.batchStartedRaw).getTime() : 0)
      return ta - tb
    })
  let metalOut = 0
  if (floorOuts.length) {
    metalOut = floorOuts[floorOuts.length - 1].metalOut
  } else if (metalLoss > 0 && Number.isFinite(metalIn)) {
    metalOut = Math.max(0, roundGrams(metalIn - metalLoss))
  }

  return {
    metalIn: Number.isFinite(metalIn) ? roundGrams(metalIn) : 0,
    metalOut: Number.isFinite(metalOut) ? roundGrams(metalOut) : 0,
    metalLoss,
  }
}

/** Top cards: metals counted once per batch (Gold Alloy = Post Mix IN, floor OUT/loss). */
export function computeSummary(rows) {
  const list = Array.isArray(rows) ? rows : []
  const deptsWithRows = new Set(list.map((r) => r.deptKey).filter(Boolean))
  const employees = new Set(
    list.map((r) => r.employee).filter((e) => e && e !== '—'),
  )
  const byBatch = new Map()
  list.forEach((r) => {
    const id = summaryBatchIdentity(r)
    if (!id) return
    const group = byBatch.get(id) || []
    group.push(r)
    byBatch.set(id, group)
  })

  let metalIn = 0
  let metalOut = 0
  let metalLoss = 0
  byBatch.forEach((group, id) => {
    if (String(id).startsWith('alloy:')) {
      const m = alloyBatchMetals(group)
      metalIn += m.metalIn
      metalOut += m.metalOut
      metalLoss += m.metalLoss
      return
    }
    group.forEach((r) => {
      if (Number.isFinite(r.metalIn)) metalIn += r.metalIn
      if (Number.isFinite(r.metalOut)) metalOut += r.metalOut
      if (Number.isFinite(r.metalLoss)) metalLoss += r.metalLoss
    })
  })

  return {
    totalDepartments: deptsWithRows.size || LOOPC_PRODUCTION_DEPARTMENTS.length,
    departmentsWithData: deptsWithRows.size,
    totalEmployees: employees.size,
    totalBatches: byBatch.size,
    totalMetalIn: roundGrams(metalIn),
    totalMetalOut: roundGrams(metalOut),
    totalMetalLoss: roundGrams(metalLoss),
  }
}

export function groupStatusLabel(rows) {
  if (!rows.length) return 'Empty'
  if (rows.some((r) => r.status === 'Running')) return 'Running'
  if (rows.every((r) => r.status === 'Completed')) return 'Completed'
  if (rows.some((r) => r.status === 'Idle')) return 'Idle'
  return rows[0].status || '—'
}

export function uniqueOptions(rows, key) {
  const set = new Set()
  rows.forEach((r) => {
    const v = r[key]
    if (v && v !== '—') set.add(String(v))
  })
  return [...set].sort((a, b) => a.localeCompare(b))
}

export async function fetchAllBatches(listBatches) {
  const pageSize = 200
  const all = []
  let skip = 0
  let hasMore = true
  let guard = 0
  while (hasMore && guard < 50) {
    guard += 1
    const res = await listBatches({ limit: pageSize, skip, includeCount: 1 })
    const list = res?.batches || res?.items || res?.data || (Array.isArray(res) ? res : [])
    const chunk = Array.isArray(list) ? list : []
    all.push(...chunk)
    hasMore = Boolean(res?.hasMore) && chunk.length > 0
    if (!hasMore && chunk.length === pageSize && typeof res?.total === 'number') {
      hasMore = all.length < res.total
    }
    skip += pageSize
    if (chunk.length < pageSize) hasMore = false
  }
  return all
}

function entryDurationMinutes(entry) {
  const start = entry?.batchStartedAt ? new Date(entry.batchStartedAt) : null
  if (!start || !Number.isFinite(start.getTime())) return null
  const end = entry?.batchOverAt ? new Date(entry.batchOverAt) : new Date()
  if (!Number.isFinite(end.getTime())) return null
  const mins = (end.getTime() - start.getTime()) / 60000
  return mins >= 0 ? mins : null
}

/** Map OperationsProductionEntry → sheet row shape. */
export function mapEntryToRow(entry) {
  const dateKey = String(entry?.date || '').trim()
  const dateObj = dateKey ? new Date(`${dateKey}T12:00:00`) : null
  const inn = toNumOrBlank(entry?.metalIn)
  const out = toNumOrBlank(entry?.metalOut)
  let loss = toNumOrBlank(entry?.metalLoss)
  if (loss == null && inn != null && out != null) loss = Math.max(0, inn - out)
  const duration = entryDurationMinutes(entry)
  const deptKey = String(entry?.departmentKey || '').trim() || null
  const purity = toNumOrBlank(entry?.purity)
  const fineGold = toNumOrBlank(entry?.fineGold)
  const purityOut = toNumOrBlank(entry?.purityOut)
  const figures = lossFigures({
    metalIn: inn,
    metalOut: out,
    metalLoss: loss,
    purity,
    fineGold,
    purityOut,
    fineGoldOut: toNumOrBlank(entry?.fineGoldOut),
  })

  const source = String(entry?.source || 'manual').trim()
  const alloyMixCode = String(entry?.alloyMixCode || '').trim().toUpperCase()
  const batchNumber = String(entry?.batchNumber || '').trim()
  const batchLabel = batchNumber || alloyMixCode || '—'
  const transferFromDepartment = String(entry?.transferFromDepartment || '').trim().toLowerCase()
  const transferToDepartment = String(entry?.transferToDepartment || '').trim().toLowerCase()

  return {
    ...figures,
    purityOut,
    id: entry?._id || entry?.id,
    deptKey,
    source,
    fromFloor: source === 'mg_floor' || source === 'gold_alloy',
    fromGoldAlloy: source === 'gold_alloy' || Boolean(alloyMixCode),
    alloyMixCode,
    transferFromDepartment,
    transferToDepartment,
    employee: String(entry?.employeeName || entry?.createdByName || '').trim() || '—',
    // Jewelry / auto vault rows often omit departmentManagerName — fall back to creator.
    departmentManager: String(
      entry?.departmentManagerName || entry?.createdByName || entry?.employeeName || '',
    ).trim() || '—',
    batch: batchLabel,
    title: '—',
    metalIn: inn,
    metalOut: out,
    metalLoss: loss,
    purity,
    fineGold,
    purityDisplay: formatPurity(purity),
    fineGoldDisplay: formatWeight(fineGold),
    metalInDisplay: formatWeight(inn),
    metalOutDisplay: formatWeight(out),
    metalLossDisplay: formatWeight(loss),
    timeBatch: duration,
    averageTime: duration,
    timeBatchDisplay: formatMinutes(duration),
    averageTimeDisplay: formatMinutes(duration),
    batchStarted: formatTimeDisplay(entry?.batchStartedAt),
    batchOver: formatTimeDisplay(entry?.batchOverAt),
    batchStartedRaw: entry?.batchStartedAt || null,
    batchOverRaw: entry?.batchOverAt || null,
    rating: entry?.rating != null && entry?.rating !== '' ? String(entry.rating) : '—',
    breakdown: String(entry?.breakdown || '').trim() || '—',
    requests: String(entry?.requests || '').trim() || '—',
    status: entry?.batchOverAt ? 'Completed' : (entry?.batchStartedAt ? 'Running' : 'Idle'),
    statusRaw: '',
    date: dateObj && Number.isFinite(dateObj.getTime()) ? formatDateDisplay(dateObj) : (dateKey || '—'),
    dateRaw: dateObj && Number.isFinite(dateObj.getTime()) ? dateObj : null,
    dateKey,
    shift: dateObj && Number.isFinite(dateObj.getTime()) ? shiftFromDate(dateObj) : '',
  }
}

/**
 * Number each Gold Alloy Ops visit 1…n for a mix code, start → finish across all departments.
 * Order: batch start time, then batch over, then id (stable).
 */
export function assignAlloyMoveSequences(rows) {
  const list = Array.isArray(rows) ? rows : []
  const byCode = new Map()
  list.forEach((row) => {
    if (!row?.fromGoldAlloy) return
    const code = String(row.alloyMixCode || row.batch || '').trim().toUpperCase()
    if (!code || code === '—') return
    const bucket = byCode.get(code) || []
    bucket.push(row)
    byCode.set(code, bucket)
  })

  const startedMs = (row) => {
    const t = row?.batchStartedRaw ? new Date(row.batchStartedRaw).getTime() : NaN
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
  }
  const overMs = (row) => {
    const t = row?.batchOverRaw ? new Date(row.batchOverRaw).getTime() : NaN
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
  }
  const idKey = (row) => String(row?.id || '')

  byCode.forEach((bucket) => {
    bucket.sort((a, b) => {
      const ds = startedMs(a) - startedMs(b)
      if (ds !== 0) return ds
      const de = overMs(a) - overMs(b)
      if (de !== 0) return de
      return idKey(a).localeCompare(idKey(b))
    })
    const total = bucket.length
    bucket.forEach((row, i) => {
      row.alloyMoveSeq = i + 1
      row.alloyMoveTotal = total
    })
  })

  return list
}

export async function fetchAllOperationsEntries(listEntries, params = {}) {
  const pageSize = 200
  const all = []
  let skip = 0
  let hasMore = true
  let guard = 0
  while (hasMore && guard < 50) {
    guard += 1
    const res = await listEntries({ ...params, limit: pageSize, skip, includeCount: 1 })
    const list = res?.entries || res?.items || res?.data || (Array.isArray(res) ? res : [])
    const chunk = Array.isArray(list) ? list : []
    all.push(...chunk)
    hasMore = Boolean(res?.hasMore) && chunk.length > 0
    if (!hasMore && chunk.length === pageSize && typeof res?.total === 'number') {
      hasMore = all.length < res.total
    }
    skip += pageSize
    if (chunk.length < pageSize) hasMore = false
  }
  return all
}

/** Build API payload from editable draft / row fields. */
export function rowToEntryPayload(row, departmentKey) {
  const blank = (v) => {
    const s = String(v ?? '').trim()
    return !s || s === '—' ? '' : s
  }

  if (row.fromFloor) {
    return Object.fromEntries(MG_FLOOR_EDITABLE_KEYS.map((key) => [key, blank(row[key])]))
  }

  const dateKey = String(row.dateKey || '').trim()
    || (row.dateRaw instanceof Date && Number.isFinite(row.dateRaw.getTime()) ? isoDate(row.dateRaw) : '')
    || isoDate(new Date())

  const inn = toNumOrBlank(row.metalIn)
  const out = toNumOrBlank(row.metalOut)
  let loss = toNumOrBlank(row.metalLoss)
  if (loss == null && inn != null && out != null) loss = Math.max(0, inn - out)
  const purity = toNumOrBlank(row.purity)

  return {
    departmentKey,
    batchNumber: blank(row.batch),
    metalIn: inn,
    metalOut: out,
    metalLoss: loss,
    purity,
    purityOut: toNumOrBlank(row.purityOut),
    employeeName: blank(row.employee),
    departmentManagerName: blank(row.departmentManager),
    batchStartedAt: row.batchStartedRaw || null,
    batchOverAt: row.batchOverRaw || null,
    rating: blank(row.rating),
    breakdown: blank(row.breakdown),
    requests: blank(row.requests),
    date: dateKey,
  }
}

export function emptyDraftRow(departmentKey) {
  const today = isoDate(new Date())
  return {
    id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    _isNew: true,
    deptKey: departmentKey,
    employee: '',
    departmentManager: '',
    batch: '',
    title: '',
    metalIn: null,
    metalOut: null,
    metalLoss: null,
    purity: null,
    fineGold: null,
    purityOut: null,
    fineGoldOut: null,
    fineGoldOutEstimated: false,
    metalGain: null,
    lossPct: null,
    fineLoss: null,
    purityDisplay: '—',
    fineGoldDisplay: '—',
    metalInDisplay: '—',
    metalOutDisplay: '—',
    metalLossDisplay: '—',
    timeBatch: null,
    averageTime: null,
    timeBatchDisplay: '—',
    averageTimeDisplay: '—',
    batchStarted: '—',
    batchOver: '—',
    batchStartedRaw: null,
    batchOverRaw: null,
    rating: '',
    breakdown: '',
    requests: '',
    status: 'Idle',
    statusRaw: '',
    date: formatDateDisplay(new Date()),
    dateRaw: new Date(),
    dateKey: today,
    shift: shiftFromDate(new Date()),
  }
}

