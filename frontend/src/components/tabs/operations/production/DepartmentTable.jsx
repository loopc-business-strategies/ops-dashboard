import { useEffect, useMemo, useState } from 'react'
import { useVirtualTableRows } from '../../../../hooks/useVirtualTableRows'
import {
  MG_FLOOR_EDITABLE_KEYS,
  SHEET_COLUMNS,
  computeDepartmentTotals,
  formatDepartmentBatchTotal,
  computeFineGold,
  formatMinutes,
  formatPurity,
  formatWeight,
  isOverLossLimit,
  isOverdueBatch,
  isoDate,
  lossFigures,
  sortRows,
} from './productionSheetUtils'

const TABLE_VIEWPORT_H = 360

const pane = {
  border: '1px solid #94A3B8',
  borderRadius: '0 0 0.375rem 0.375rem',
  background: '#FFFFFF',
  overflow: 'hidden',
}

const scrollBox = {
  maxHeight: TABLE_VIEWPORT_H,
  overflowY: 'auto',
  overflowX: 'hidden',
}

/** Fit every column in the viewport — no horizontal scroll; clip overflow inside cells. */
const table = {
  width: '100%',
  tableLayout: 'fixed',
  borderCollapse: 'separate',
  borderSpacing: 0,
  fontSize: '0.8rem',
  color: '#0F172A',
}

const thBase = {
  position: 'sticky',
  top: 0,
  zIndex: 2,
  background: '#E2E8F0',
  borderBottom: '1px solid #94A3B8',
  borderRight: '1px solid #CBD5E1',
  padding: '0.32rem 0.22rem',
  fontWeight: 700,
  whiteSpace: 'normal',
  lineHeight: 1.2,
  hyphens: 'auto',
  textAlign: 'left',
  userSelect: 'none',
  overflow: 'hidden',
}

const tdBase = {
  borderBottom: '1px solid #E2E8F0',
  borderRight: '1px solid #E2E8F0',
  padding: '0.28rem 0.22rem',
  whiteSpace: 'nowrap',
  verticalAlign: 'middle',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: 0,
}

const inputStyle = {
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  border: '1px solid #CBD5E1',
  borderRadius: 4,
  padding: '0.2rem 0.25rem',
  fontSize: '0.78rem',
  fontFamily: 'inherit',
  color: '#0F172A',
  background: '#FFFFFF',
}

const btnBase = {
  border: '1px solid #94A3B8',
  borderRadius: 4,
  padding: '0.15rem 0.32rem',
  fontSize: '0.7rem',
  fontWeight: 700,
  cursor: 'pointer',
  background: '#F8FAFC',
  color: '#0F172A',
  marginRight: 0,
  flexShrink: 0,
}

const actionsTh = {
  ...thBase,
  width: '9%',
  whiteSpace: 'nowrap',
}

const actionsTd = {
  ...tdBase,
  width: '9%',
  maxWidth: 'none',
  textOverflow: 'clip',
  overflow: 'hidden',
}

/** Compact header labels so columns fit with readable body text. */
const SHORT_HEADERS = {
  date: 'Date',
  batch: 'Batch',
  metalIn: 'IN',
  purity: 'Pur IN',
  fineGold: 'FG IN',
  metalOut: 'OUT',
  purityOut: 'Pur OUT',
  fineGoldOut: 'FG OUT',
  metalLoss: 'Loss',
  lossPct: 'Loss%',
  fineLoss: 'FG Loss',
  timeBatch: 'Time',
  batchStarted: 'Start',
  batchOver: 'Over',
  departmentManager: 'Mgr',
  employee: 'Emp',
}

const footerBar = {
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
  padding: '0.45rem 0.65rem',
  borderTop: '1px solid #CBD5E1',
  background: '#F8FAFC',
}

const floorBadge = {
  flexShrink: 0,
  padding: '0.05rem 0.3rem',
  borderRadius: 999,
  background: '#FFEDD5',
  border: '1px solid #FDBA74',
  color: '#9A3412',
  fontSize: '0.62rem',
  fontWeight: 800,
  whiteSpace: 'nowrap',
  lineHeight: 1.2,
}

/** Compact chips — square radius, not blue/green pills. */
const transferChipBase = {
  flexShrink: 0,
  padding: '0.1rem 0.38rem',
  borderRadius: 4,
  fontSize: '0.6rem',
  fontWeight: 700,
  letterSpacing: '0.03em',
  whiteSpace: 'nowrap',
  lineHeight: 1.25,
}

const fromDeptBadge = {
  ...transferChipBase,
  background: '#F1F5F9',
  border: '1px solid #CBD5E1',
  color: '#334155',
}

const toDeptBadge = {
  ...transferChipBase,
  background: '#FFF7ED',
  border: '1px solid #FDBA74',
  color: '#C2410C',
}

const mixOriginBadge = {
  ...transferChipBase,
  background: '#FAFAF9',
  border: '1px solid #D6D3D1',
  color: '#44403C',
}

const nowHereBadge = {
  ...transferChipBase,
  background: '#FFFBEB',
  border: '1px solid #F59E0B',
  color: '#B45309',
  fontWeight: 800,
}

const addMetalNoteStyle = {
  ...transferChipBase,
  background: '#ECFDF5',
  border: '1px solid #6EE7B7',
  color: '#047857',
  fontWeight: 700,
  maxWidth: 220,
  whiteSpace: 'normal',
  lineHeight: 1.25,
}

const currentCustodyRow = {
  background: 'linear-gradient(90deg, #FDE68A 0%, #FEF3C7 32%, #FFFBEB 100%)',
  boxShadow: 'inset 4px 0 0 #D97706',
  outline: '1px solid #FBBF24',
  outlineOffset: '-1px',
}

const TRANSFER_FROM_LABELS = {
  post_mix: 'Post Mix',
  update_mix: 'Updated Mix',
  vault_room: 'Vault',
  melting: 'Melting',
  rolling: 'Rolling',
  bangle_area: 'Bangle Area',
  stamping: 'Stamping',
  pendent_section: 'Pendent',
  welding_area: 'Welding',
  assembly: 'Assembly',
  qc: 'QC',
  finished_goods: 'Finished Goods',
}

function transferFromLabel(key) {
  const k = String(key || '').trim().toLowerCase()
  if (!k) return ''
  if (TRANSFER_FROM_LABELS[k]) return TRANSFER_FROM_LABELS[k]
  return k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Stack code + badge so BMG-0001 stays fully visible in the narrow fixed table. */
const batchCellWrap = {
  display: 'inline-flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 2,
  maxWidth: '100%',
  minWidth: 0,
  verticalAlign: 'middle',
  lineHeight: 1.2,
}

const batchCodeRow = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  maxWidth: '100%',
  minWidth: 0,
}

const batchText = {
  display: 'block',
  fontWeight: 800,
  fontVariantNumeric: 'tabular-nums',
  letterSpacing: '0.01em',
  whiteSpace: 'nowrap',
  overflow: 'visible',
  maxWidth: '100%',
}

/** Start→finish step chip (#1…#n) — compact marker next to mix code. */
const moveSeqChipBase = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  minWidth: '1.4rem',
  height: '1.15rem',
  padding: '0 0.3rem',
  borderRadius: 5,
  fontSize: '0.68rem',
  fontWeight: 800,
  fontVariantNumeric: 'tabular-nums',
  letterSpacing: '0.02em',
  lineHeight: 1,
}

const moveSeqChipPast = {
  ...moveSeqChipBase,
  background: '#292524',
  border: '1px solid #1C1917',
  color: '#FAFAF9',
}

const moveSeqChipHere = {
  ...moveSeqChipBase,
  background: '#D97706',
  border: '1px solid #B45309',
  color: '#FFFBEB',
  boxShadow: '0 0 0 1px rgba(251, 191, 36, 0.35)',
}

/** Prefer readable Batch over squeezing every other column equally. */
const batchTh = {
  ...thBase,
  width: '7.5%',
  minWidth: '5.5rem',
}

const batchTd = {
  ...tdBase,
  width: '7.5%',
  minWidth: '5.5rem',
  maxWidth: 'none',
  overflow: 'visible',
  textOverflow: 'clip',
  whiteSpace: 'normal',
}

/** Loss needs room for floor grams + "Alloy loss 0.6 g" AML line. */
const lossTh = {
  ...thBase,
  width: '8%',
  minWidth: '6.25rem',
}

const lossTd = {
  ...tdBase,
  width: '8%',
  minWidth: '6.25rem',
  maxWidth: 'none',
  overflow: 'visible',
  textOverflow: 'clip',
  whiteSpace: 'normal',
}

const alloyLossLine = {
  display: 'block',
  fontSize: '0.68rem',
  fontWeight: 800,
  color: '#9A3412',
  lineHeight: 1.2,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  wordBreak: 'break-word',
  textAlign: 'right',
}

const actionsRow = {
  display: 'flex',
  flexWrap: 'nowrap',
  alignItems: 'center',
  gap: 3,
  maxWidth: '100%',
  overflow: 'hidden',
}

const totalTd = {
  ...tdBase,
  position: 'sticky',
  bottom: 0,
  zIndex: 1,
  background: '#E2E8F0',
  borderTop: '2px solid #94A3B8',
  fontWeight: 800,
}

const overLimitStyle = { color: '#B91C1C', fontWeight: 800 }

const EDITABLE_KEYS = new Set([
  'date',
  'batch',
  'metalIn',
  'purity',
  'metalOut',
  'purityOut',
  'batchStarted',
  'batchOver',
  'departmentManager',
  'employee',
])

const GAIN_TITLE = 'Metal OUT is more than Metal IN — check the weights'

function metalLossCell(row) {
  const floor = row.metalGain == null
    ? (row.metalLossDisplay ?? formatWeight(row.metalLoss))
    : <span style={overLimitStyle} title={GAIN_TITLE}>Gain +{formatWeight(row.metalGain)}</span>
  if (!row.alloyLossLabel && !row.alloyLossHead) return floor
  const lossTitle = row.alloyLossCumulative
    ? `Batch total Metal Loss so far (path) — ${row.alloyLossLabel || row.alloyLossHead}`
    : `Gold Alloy Update metal loss (AML) — ${row.alloyLossLabel || row.alloyLossHead}`
  // Prefer stacked lines: total / Alloy loss … / Au …  Cu …
  const head = row.alloyLossHead || null
  const metals = row.alloyLossMetals || null
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, lineHeight: 1.2, maxWidth: '100%' }}>
      <span style={{ fontVariantNumeric: 'tabular-nums' }} title={row.alloyLossCumulative ? 'Cumulative Metal Loss for this mix' : undefined}>
        {floor}
      </span>
      {head || metals ? (
        <>
          {head ? <span style={alloyLossLine} title={lossTitle}>{head}</span> : null}
          {metals ? <span style={{ ...alloyLossLine, whiteSpace: 'nowrap' }} title={lossTitle}>{metals}</span> : null}
        </>
      ) : (
        <span style={alloyLossLine} title={lossTitle}>{row.alloyLossLabel}</span>
      )}
    </span>
  )
}

function timeBatchCell(row) {
  const text = formatMinutes(row.timeBatch)
  if (!isOverdueBatch(row)) return text
  return (
    <span style={overLimitStyle} title="Still open after 12 hours — was the Metal Out sent?">
      {text} · Metal Out missing?
    </span>
  )
}

function lossPctCell(lossPct, lossLimitPct) {
  if (lossPct == null) return '—'
  if (lossPct < 0) return <span style={overLimitStyle} title={GAIN_TITLE}>{`${lossPct}%`}</span>
  if (!isOverLossLimit(lossPct, lossLimitPct)) return `${lossPct}%`
  return (
    <span style={overLimitStyle} title={`Above the ${lossLimitPct}% loss limit`}>
      {`${lossPct}%`}
    </span>
  )
}

function fineGoldOutCell(value, estimated) {
  if (value == null) return '—'
  if (!estimated) return formatWeight(value)
  return <span title="Purity OUT not recorded — worked out with Purity IN">≈ {formatWeight(value)}</span>
}

function fineLossCell(value) {
  if (value == null) return '—'
  if (value >= 0) return formatWeight(value)
  return (
    <span style={overLimitStyle} title="Fine gold OUT is more than IN — check the purities">
      {formatWeight(value)}
    </span>
  )
}

function cellDisplay(row, key, lossLimitPct = null) {
  if (key === 'purityOut') return formatPurity(row.purityOut)
  if (key === 'fineGoldOut') return fineGoldOutCell(row.fineGoldOut, row.fineGoldOutEstimated)
  if (key === 'lossPct') return lossPctCell(row.lossPct, lossLimitPct)
  if (key === 'fineLoss') return fineLossCell(row.fineLoss)
  if (key === 'batch' && row.fromFloor) {
    if (row.fromGoldAlloy) {
      const mixLabel = row.alloyMixCode || row.batch || '—'
      const moveSeq = Number(row.alloyMoveSeq)
      const moveTotal = Number(row.alloyMoveTotal)
      const hasMoveSeq = Number.isFinite(moveSeq) && moveSeq > 0
      const aml = row.alloyLossLabel ? ` · ${row.alloyLossLabel}` : ''
      const fromKey = String(row.transferFromDepartment || '').trim().toLowerCase()
      const toKey = String(row.transferToDepartment || '').trim().toLowerCase()
      const fromText = fromKey ? transferFromLabel(fromKey) : ''
      const toText = toKey ? transferFromLabel(toKey) : ''
      const mixOrigin = fromKey === 'post_mix' || fromKey === 'update_mix'
      const fromTitle = fromText
        ? (mixOrigin ? `IN from ${fromText}` : `Received from ${fromText}`)
        : ''
      const toTitle = toText ? `Sent to ${toText}` : ''
      const hereTitle = row.alloyCurrentHere
        ? `Batch is here now (${transferFromLabel(row.alloyCurrentDept || row.deptKey)})`
        : ''
      const pathTitle = hasMoveSeq
        ? (Number.isFinite(moveTotal) && moveTotal > 0
          ? `Move ${moveSeq} of ${moveTotal} (start → finish)`
          : `Move ${moveSeq} (start → finish)`)
        : ''
      return (
        <span
          style={batchCellWrap}
          title={[`Gold Alloy mix ${mixLabel}${aml} — metal fields are read-only`, pathTitle, fromTitle, toTitle, hereTitle].filter(Boolean).join(' · ')}
        >
          <span style={batchCodeRow}>
            {hasMoveSeq ? (
              <span
                style={row.alloyCurrentHere ? moveSeqChipHere : moveSeqChipPast}
                aria-label={pathTitle || `Move ${moveSeq}`}
              >
                {`#${moveSeq}`}
              </span>
            ) : null}
            <span style={batchText}>{row.batch || mixLabel}</span>
          </span>
          {row.alloyCurrentHere ? (
            <span style={nowHereBadge}>Now here</span>
          ) : null}
          {fromText ? (
            <span style={mixOrigin ? mixOriginBadge : fromDeptBadge}>
              {mixOrigin ? fromText : `from ${fromText}`}
            </span>
          ) : null}
          {!fromText ? (() => {
            // Sticky vault remain heals may clear transferFrom so old reconcile
            // does not reinflate IN; recover "from Rolling" from the breakdown note.
            const note = String(row.breakdown || '')
            const fromInNote = note.match(/\bfrom\s+(Rolling|Melting|Assembly|Welding|QC|Bangle Area|Stamping|Pendent)\b/i)
            if (!fromInNote) return null
            return (
              <span style={fromDeptBadge}>
                {`from ${fromInNote[1]}`}
              </span>
            )
          })() : null}
          {toText ? (
            <span style={toDeptBadge}>
              {`to ${toText}`}
            </span>
          ) : null}
          {(() => {
            const note = String(row.breakdown || '').trim()
            if (!note || note === '—') return null
            if (/^Add metal:/i.test(note)) {
              return (
                <span style={addMetalNoteStyle} title={note}>
                  {note}
                </span>
              )
            }
            // Open vault remain after partial jewelry only — never show on closed FG exits.
            const openRemain = row.metalOut == null || row.metalOut === ''
            if (
              openRemain
              && (/Finished jewelry/i.test(note) || /Remain(?:\s+after\s+jewelry)?\s+[\d.]+/i.test(note))
            ) {
              const jewelryMatch = note.match(/Finished jewelry:[^(]*\(([\d.]+)\s*g/i)
                || note.match(/Jewelry\s+([\d.]+)\s*g/i)
              const jewelryG = jewelryMatch ? Number(jewelryMatch[1]) : null
              const remainG = Number(row.metalIn)
              const remainLabel = Number.isFinite(remainG) && remainG > 0
                ? `Remain ${remainG.toLocaleString('en-US', { maximumFractionDigits: 4 })} g`
                : null
              const jewelryLabel = Number.isFinite(jewelryG) && jewelryG > 0
                ? `Jewelry ${jewelryG.toLocaleString('en-US', { maximumFractionDigits: 4 })} g`
                : null
              const short = [jewelryLabel, remainLabel].filter(Boolean).join(' · ')
                || 'After jewelry'
              return (
                <span style={addMetalNoteStyle} title={note}>
                  {short}
                </span>
              )
            }
            return null
          })()}
        </span>
      )
    }
    return (
      <span style={batchCellWrap} title="From an approved MG Floor batch — metal, times and names are read-only">
        <span style={batchText}>{row.batch ?? '—'}</span>
        <span style={floorBadge}>MG Floor</span>
      </span>
    )
  }
  if (key === 'metalIn') return row.metalInDisplay
  if (key === 'purity') return formatPurity(row.purity)
  if (key === 'fineGold') return formatWeight(row.fineGold)
  if (key === 'metalOut') return row.metalOutDisplay
  if (key === 'metalLoss') return metalLossCell(row)
  if (key === 'timeBatch') return timeBatchCell(row)
  return row[key] ?? '—'
}

function toDatetimeLocal(value) {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromDatetimeLocal(value) {
  if (!value) return null
  const d = new Date(value)
  return Number.isFinite(d.getTime()) ? d.toISOString() : null
}

function computeLoss(inn, out) {
  if (inn == null || out == null) return null
  if (!Number.isFinite(inn) || !Number.isFinite(out)) return null
  return Math.max(0, inn - out)
}

function durationFrom(startIso, endIso) {
  if (!startIso) return null
  const start = new Date(startIso)
  if (!Number.isFinite(start.getTime())) return null
  const end = endIso ? new Date(endIso) : new Date()
  if (!Number.isFinite(end.getTime())) return null
  const mins = (end.getTime() - start.getTime()) / 60000
  return mins >= 0 ? mins : null
}

function patchDraft(prev, patch) {
  const next = { ...prev, ...patch }
  if (patch.metalIn !== undefined || patch.metalOut !== undefined) {
    const inn = next.metalIn == null || next.metalIn === '' ? null : Number(next.metalIn)
    const out = next.metalOut == null || next.metalOut === '' ? null : Number(next.metalOut)
    next.metalIn = Number.isFinite(inn) ? inn : null
    next.metalOut = Number.isFinite(out) ? out : null
    next.metalLoss = computeLoss(next.metalIn, next.metalOut)
    next.metalInDisplay = formatWeight(next.metalIn)
    next.metalOutDisplay = formatWeight(next.metalOut)
    next.metalLossDisplay = formatWeight(next.metalLoss)
  }
  if (patch.purity !== undefined) {
    const p = next.purity == null || next.purity === '' ? null : Number(next.purity)
    next.purity = Number.isFinite(p) ? p : null
  }
  if (patch.purityOut !== undefined) {
    const p = next.purityOut == null || next.purityOut === '' ? null : Number(next.purityOut)
    next.purityOut = Number.isFinite(p) ? p : null
  }
  if (patch.metalIn !== undefined || patch.purity !== undefined) {
    next.fineGold = computeFineGold(next.metalIn, next.purity)
  }
  if (['metalIn', 'metalOut', 'purity', 'purityOut'].some((k) => patch[k] !== undefined)) {
    Object.assign(next, lossFigures({ ...next, fineGoldOut: null }))
  }
  if (patch.batchStartedRaw !== undefined || patch.batchOverRaw !== undefined) {
    const mins = durationFrom(next.batchStartedRaw, next.batchOverRaw)
    next.timeBatch = mins
    next.timeBatchDisplay = formatMinutes(mins)
  }
  if (patch.dateKey !== undefined) {
    const d = patch.dateKey ? new Date(`${patch.dateKey}T12:00:00`) : null
    next.dateRaw = d && Number.isFinite(d.getTime()) ? d : null
    if (next.dateRaw) {
      const dd = String(next.dateRaw.getDate()).padStart(2, '0')
      const mm = String(next.dateRaw.getMonth() + 1).padStart(2, '0')
      next.date = `${dd}/${mm}/${next.dateRaw.getFullYear()}`
    }
  }
  return next
}

/**
 * Excel-style department table with sticky headers and independent scroll.
 * When editable: view mode by default; Edit unlocks inputs; Save / Del in Actions.
 */
export default function DepartmentTable({
  rows,
  editable = false,
  savingId = null,
  onSaveRow,
  onDeleteRow,
  onAddRow,
  lossLimitPct = null,
}) {
  const [sortKey, setSortKey] = useState('date')
  const [sortDir, setSortDir] = useState('desc')
  const [drafts, setDrafts] = useState({})
  const [editingIds, setEditingIds] = useState(() => new Set())

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev }
      const ids = new Set((rows || []).map((r) => String(r.id)))
      Object.keys(next).forEach((id) => {
        if (!ids.has(id)) delete next[id]
      })
      return next
    })
    setEditingIds((prev) => {
      const next = new Set()
      ;(rows || []).forEach((r) => {
        const id = String(r.id)
        if (r._isNew || prev.has(id)) next.add(id)
      })
      return next
    })
  }, [rows])

  const sorted = useMemo(
    () => sortRows(rows || [], sortKey, sortDir),
    [rows, sortKey, sortDir],
  )

  const { scrollRef, enabled, virtualItems, paddingTop, paddingBottom } = useVirtualTableRows(
    sorted.length,
    { estimateSize: 42, threshold: editable ? 9999 : 60, overscan: 10 },
  )

  const toggleSort = (key) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir(key === 'employee' || key === 'batch' || key === 'departmentManager' ? 'asc' : 'desc')
    }
  }

  const isEditing = (row) => editingIds.has(String(row.id)) || Boolean(row._isNew)

  const getDraft = (row) => {
    const id = String(row.id)
    return drafts[id] || row
  }

  const setField = (row, patch) => {
    const id = String(row.id)
    setDrafts((prev) => ({
      ...prev,
      [id]: patchDraft(prev[id] || row, patch),
    }))
  }

  const startEdit = (row) => {
    const id = String(row.id)
    setEditingIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setDrafts((prev) => (prev[id] ? prev : { ...prev, [id]: { ...row } }))
  }

  const handleSave = async (row) => {
    if (!onSaveRow) return
    const draft = getDraft(row)
    await onSaveRow(draft)
    const id = String(row.id)
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setEditingIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  const colSpan = SHEET_COLUMNS.length + (editable ? 1 : 0)

  const totals = useMemo(() => computeDepartmentTotals(rows || []), [rows])

  const totalCell = (key) => {
    const t = totals
    if (key === 'date') return 'Total'
    if (key === 'batch') return formatDepartmentBatchTotal(t)
    if (key === 'metalLoss' && t.gains) {
      return (
        <>
          {formatWeight(t.metalLoss)}
          <span style={overLimitStyle} title={GAIN_TITLE}> · {t.gains} gain{t.gains === 1 ? '' : 's'}</span>
        </>
      )
    }
    if (key === 'metalIn' || key === 'fineGold' || key === 'metalOut' || key === 'metalLoss') return formatWeight(t[key])
    if (key === 'purity' || key === 'purityOut') return formatPurity(t[key])
    if (key === 'fineGoldOut') return fineGoldOutCell(t.fineGoldOut, t.fineGoldOutEstimated)
    if (key === 'lossPct') return lossPctCell(t.lossPct, lossLimitPct)
    if (key === 'fineLoss') return fineLossCell(t.fineLoss)
    if (key === 'timeBatch') {
      const avg = t.avgTime == null ? '—' : (
        <span title={`Average of ${t.finishedBatches} finished ${t.finishedBatches === 1 ? 'batch' : 'batches'}`}>
          Avg {formatMinutes(t.avgTime)}
        </span>
      )
      if (!t.overdue) return avg
      return (
        <>
          {avg}
          <span style={overLimitStyle} title="Batches still open after 12 hours — was the Metal Out sent?">
            {' · '}{t.overdue} open over 12h
          </span>
        </>
      )
    }
    return ''
  }

  const renderEditableCell = (row, col) => {
    const draft = getDraft(row)
    const key = col.key

    if (row.fromFloor && !MG_FLOOR_EDITABLE_KEYS.includes(key)) {
      return cellDisplay(draft, key, lossLimitPct)
    }

    if (key === 'fineGoldOut' || key === 'lossPct' || key === 'fineLoss' || key === 'metalLoss' || key === 'timeBatch') {
      return cellDisplay(draft, key, lossLimitPct)
    }

    if (key === 'fineGold') {
      return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatWeight(draft.fineGold)}</span>
    }

    if (!EDITABLE_KEYS.has(key)) {
      return cellDisplay(draft, key, lossLimitPct)
    }

    if (key === 'purity' || key === 'purityOut') {
      return (
        <input
          type="number"
          min="0"
          max="100"
          step="0.01"
          aria-label={key === 'purity' ? 'Purity IN %' : 'Purity OUT %'}
          style={{ ...inputStyle, textAlign: 'right' }}
          value={draft[key] == null ? '' : draft[key]}
          onChange={(e) => {
            const v = e.target.value
            setField(row, { [key]: v === '' ? null : v })
          }}
        />
      )
    }

    if (key === 'date') {
      return (
        <input
          type="date"
          style={inputStyle}
          value={draft.dateKey || isoDate(new Date())}
          onChange={(e) => setField(row, { dateKey: e.target.value })}
        />
      )
    }

    if (key === 'metalIn' || key === 'metalOut') {
      return (
        <input
          type="number"
          min="0"
          step="0.0001"
          style={{ ...inputStyle, textAlign: 'right' }}
          value={draft[key] == null ? '' : draft[key]}
          onChange={(e) => {
            const v = e.target.value
            setField(row, { [key]: v === '' ? null : v })
          }}
        />
      )
    }

    if (key === 'batchStarted') {
      return (
        <input
          type="datetime-local"
          style={inputStyle}
          value={toDatetimeLocal(draft.batchStartedRaw)}
          onChange={(e) => setField(row, { batchStartedRaw: fromDatetimeLocal(e.target.value) })}
        />
      )
    }

    if (key === 'batchOver') {
      return (
        <input
          type="datetime-local"
          style={inputStyle}
          value={toDatetimeLocal(draft.batchOverRaw)}
          onChange={(e) => setField(row, { batchOverRaw: fromDatetimeLocal(e.target.value) })}
        />
      )
    }

    const fieldMap = {
      batch: 'batch',
      departmentManager: 'departmentManager',
      employee: 'employee',
    }
    const field = fieldMap[key]
    const raw = draft[field]
    const display = raw === '—' ? '' : (raw ?? '')

    return (
      <input
        type="text"
        style={inputStyle}
        value={display}
        onChange={(e) => setField(row, { [field]: e.target.value })}
      />
    )
  }

  const renderRow = (row, idx) => {
    const busy = savingId != null && String(savingId) === String(row.id)
    const editing = editable && isEditing(row)
    const displayRow = editing ? getDraft(row) : row
    const rowBg = row._isNew || editing
      ? '#FFFBEB'
      : row.alloyCurrentHere
        ? undefined
        : (idx % 2 ? '#F8FAFC' : '#FFFFFF')

    return (
      <tr
        key={row.id || idx}
        data-alloy-current={row.alloyCurrentHere ? 'true' : undefined}
        title={row.alloyCurrentHere
          ? `BMG is currently in ${transferFromLabel(row.alloyCurrentDept || row.deptKey)}`
          : undefined}
        style={row.alloyCurrentHere
          ? currentCustodyRow
          : { background: rowBg }}
      >
        {SHEET_COLUMNS.map((col) => {
          const text = editing ? null : cellDisplay(displayRow, col.key, lossLimitPct)
          const longTextKeys = new Set([
            'date', 'batch', 'batchStarted', 'batchOver',
            'departmentManager', 'employee',
          ])
          const tip = !editing && longTextKeys.has(col.key) && (typeof text === 'string' || typeof text === 'number')
            ? String(text)
            : undefined
          const isBatchCol = col.key === 'batch'
          const isLossCol = col.key === 'metalLoss'
          return (
            <td
              key={col.key}
              title={tip}
              style={{
                ...(isBatchCol ? batchTd : isLossCol ? lossTd : tdBase),
                textAlign: col.align || 'left',
                fontWeight: isBatchCol ? 700 : 500,
                fontVariantNumeric: col.numeric || isBatchCol ? 'tabular-nums' : undefined,
              }}
            >
              {editing ? renderEditableCell(row, col) : text}
            </td>
          )
        })}
        {editable ? (
          <td style={actionsTd}>
            <div style={actionsRow}>
              <button
                type="button"
                style={{ ...btnBase, background: '#DBEAFE', borderColor: '#93C5FD' }}
                disabled={busy || editing}
                onClick={() => startEdit(row)}
              >
                Edit
              </button>
              <button
                type="button"
                style={{ ...btnBase, background: '#DCFCE7', borderColor: '#86EFAC' }}
                disabled={busy || !editing}
                onClick={() => handleSave(row)}
              >
                {busy ? '…' : 'Save'}
              </button>
              <button
                type="button"
                style={{ ...btnBase, background: '#FEE2E2', borderColor: '#FECACA', color: '#991B1B' }}
                disabled={busy || row.fromFloor}
                title={row.fromFloor ? 'Rows from approved MG Floor batches cannot be deleted' : undefined}
                onClick={() => onDeleteRow?.(row)}
              >
                Del
              </button>
            </div>
          </td>
        ) : null}
      </tr>
    )
  }

  return (
    <div style={pane}>
      <div ref={scrollRef} style={scrollBox}>
        <table style={table}>
          <thead>
            <tr>
              {SHEET_COLUMNS.map((col) => (
                <th
                  key={col.key}
                  title={col.label}
                  style={{
                    ...(col.key === 'batch' ? batchTh : col.key === 'metalLoss' ? lossTh : thBase),
                    textAlign: col.align || 'left',
                    cursor: col.sortable ? 'pointer' : 'default',
                  }}
                  onClick={() => col.sortable && toggleSort(col.key)}
                >
                  {SHORT_HEADERS[col.key] || col.label}
                  {col.sortable ? (
                    <span style={{ marginLeft: 2, opacity: sortKey === col.key ? 1 : 0.35, fontSize: '0.65rem' }}>
                      {sortKey === col.key ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                    </span>
                  ) : null}
                </th>
              ))}
              {editable ? (
                <th style={actionsTh}>Actions</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {!sorted.length ? (
              <tr>
                <td style={tdBase} colSpan={colSpan}>
                  No production rows for this department.
                </td>
              </tr>
            ) : enabled && virtualItems ? (
              <>
                {paddingTop > 0 ? (
                  <tr><td colSpan={colSpan} style={{ height: paddingTop, padding: 0, border: 0 }} /></tr>
                ) : null}
                {virtualItems.map((v) => renderRow(sorted[v.index], v.index))}
                {paddingBottom > 0 ? (
                  <tr><td colSpan={colSpan} style={{ height: paddingBottom, padding: 0, border: 0 }} /></tr>
                ) : null}
              </>
            ) : (
              sorted.map((row, idx) => renderRow(row, idx))
            )}
          </tbody>
          {sorted.length ? (
            <tfoot>
              <tr data-testid="department-total-row">
                {SHEET_COLUMNS.map((col) => (
                  <td
                    key={col.key}
                    style={{
                      ...totalTd,
                      ...(col.key === 'metalLoss' ? { minWidth: '6.25rem', overflow: 'visible', whiteSpace: 'normal' } : {}),
                      textAlign: col.align || 'left',
                      fontVariantNumeric: col.numeric ? 'tabular-nums' : undefined,
                    }}
                  >
                    {totalCell(col.key)}
                  </td>
                ))}
                {editable ? <td style={totalTd} /> : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {editable ? (
        <div style={footerBar}>
          <button
            type="button"
            style={{ ...btnBase, background: '#DBEAFE', borderColor: '#93C5FD', marginRight: 0 }}
            onClick={() => onAddRow?.()}
          >
            + Add row
          </button>
        </div>
      ) : null}
    </div>
  )
}
