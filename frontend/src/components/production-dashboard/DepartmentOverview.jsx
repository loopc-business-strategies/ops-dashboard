import { useMemo, useState } from 'react'
import { formatGrams } from './formatters'
import { resolveDeptCardDisplay } from './deptCardDisplay'
import { minutesDown } from './useUnfixedBreakdowns'
import { DASHBOARD_DEPARTMENTS } from './departmentConfig'
import {
  formatAlloyMetalLossLabel,
  formatAlloyMetalLossParts,
} from '../tabs/operations/alloyMetalLossDisplay'
import {
  DeptIcon,
  IconBriefcase,
  IconEmployees,
  IconMetalIn,
  IconMetalOut,
  IconLossWarn,
  IconPlay,
  IconFlag,
} from './PdIcons'

function statusClass(status) {
  return String(status || 'Idle').toLowerCase().replace(/\s+/g, '-')
}

function toneClass(key) {
  return `pd-dept-card--tone-${String(key || '').replace(/_/g, '-')}`
}

function formatLoss(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  const n = Math.round(Number(v) * 1e4) / 1e4
  // At least 2 dp (16.60); up to 4 so alloy 0.794 is not cut to 0.79.
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })
}

/** One batch's loss in grams; above the department's loss limit it turns red and shows its %. */
function LossRow({ row }) {
  const hasMetals = Array.isArray(row.alloyMetalRows) && row.alloyMetalRows.length > 0
  return (
    <li
      className={`pd-dept-loss-item${row.overLimit ? ' pd-dept-loss-row--over' : ''}${hasMetals ? ' pd-dept-loss-item--detailed' : ''}`}
      title={row.alloyLossLabel || (row.lossPct != null ? `${row.lossPct}% of Metal In` : undefined)}
    >
      <div className="pd-dept-loss-item-head">
        <span className="pd-dept-loss-batch-code">{row.label}</span>
        {!hasMetals ? (
          <strong>
            {formatLoss(row.loss)}
            {row.overLimit ? <small className="pd-dept-loss-pct">{row.lossPct}%</small> : null}
          </strong>
        ) : null}
      </div>
      {hasMetals ? (
        <div className="pd-dept-loss-table" role="table" aria-label={`${row.label} metal breakdown`}>
          {row.alloyMetalRows.map((m, i) => (
            <div key={`${row.label}-m-${i}`} className="pd-dept-loss-table-row" role="row">
              <span role="cell">{m.name}</span>
              <span role="cell" className="pd-dept-loss-table-loss">{m.loss != null ? `${formatLoss(m.loss)} g` : '—'}</span>
            </div>
          ))}
          <strong className="pd-dept-loss-batch-total">
            {formatLoss(row.loss)}
            {row.overLimit ? <small className="pd-dept-loss-pct">{row.lossPct}%</small> : null}
          </strong>
        </div>
      ) : null}
    </li>
  )
}

function LossLimitChip({ card }) {
  if (card.lossLimitPct == null) return null
  const over = card.lossOverLimitCount || 0
  return (
    <span
      className={`pd-dept-loss-limit${over ? ' pd-dept-loss-limit--over' : ''}`}
      role={over ? 'alert' : undefined}
      title={`Loss limit ${card.lossLimitPct}% of Metal In`}
    >
      {over ? `${over} over ${card.lossLimitPct}%` : `Limit ${card.lossLimitPct}%`}
    </span>
  )
}

function displayOrDash(value) {
  if (value == null || value === '') return '—'
  return value
}

function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

function BatchProgressBar({ startedLabel, overLabel, percent }) {
  const hasPct = percent != null && Number.isFinite(Number(percent))
  const pct = hasPct ? Math.max(0, Math.min(100, Number(percent) || 0)) : 0
  return (
    <div className="pd-batch-progress" aria-label={hasPct ? `Batch progress ${pct}%` : 'Batch progress'}>
      <div className="pd-batch-progress-end pd-batch-progress-end--start">
        <span className="pd-batch-progress-ico pd-batch-progress-ico--play" aria-hidden>
          <IconPlay size={12} />
        </span>
        <div className="pd-batch-progress-meta">
          <span className="pd-batch-progress-caption">Batch Started</span>
          <strong className="pd-batch-progress-time">{displayOrDash(startedLabel)}</strong>
        </div>
      </div>

      <div className="pd-batch-progress-track-wrap">
        <div className="pd-batch-progress-track">
          <div className="pd-batch-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="pd-batch-progress-pct">{hasPct ? `${pct}%` : '—'}</span>
      </div>

      <div className="pd-batch-progress-end pd-batch-progress-end--over">
        <span className="pd-batch-progress-ico pd-batch-progress-ico--flag" aria-hidden>
          <IconFlag size={14} />
        </span>
        <div className="pd-batch-progress-meta pd-batch-progress-meta--end">
          <span className="pd-batch-progress-caption">Batch Over</span>
          <strong className="pd-batch-progress-time">{displayOrDash(overLabel)}</strong>
        </div>
      </div>
    </div>
  )
}

function formatStockQty(value) {
  const n = Number(value || 0)
  if (!Number.isFinite(n)) return '0'
  return n.toLocaleString(undefined, { maximumFractionDigits: 3 })
}

/** Short unit for headers: grams → g, kilogram → kg, etc. */
function stockUnitAbbrev(unit) {
  const raw = String(unit || '').trim().toLowerCase()
  if (!raw) return 'g'
  if (raw === 'g' || raw === 'gram' || raw === 'grams') return 'g'
  if (raw === 'kg' || raw === 'kilo' || raw === 'kilos' || raw === 'kilogram' || raw === 'kilograms') return 'kg'
  if (raw === 'mg' || raw === 'milligram' || raw === 'milligrams') return 'mg'
  if (raw === 'oz' || raw === 'ounce' || raw === 'ounces') return 'oz'
  if (raw === 'pcs' || raw === 'pc' || raw === 'piece' || raw === 'pieces') return 'pcs'
  return raw
}

function groupStockUnitAbbrev(items = []) {
  const counts = new Map()
  for (const item of items) {
    const key = stockUnitAbbrev(item?.unit)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let best = 'g'
  let bestCount = 0
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key
      bestCount = count
    }
  }
  return best
}

function VaultStockColumn({ groups, unit }) {
  if (!groups?.length) return null
  return (
    <div className="pd-vault-stock-col">
      <div className="pd-vault-stock-head" aria-hidden>
        <span>Item</span>
        <span>{`Gross(${unit})`}</span>
        <span>{`Pure(${unit})`}</span>
      </div>
      {groups.map((group) => (
        <section key={group.category} className="pd-vault-stock-section">
          <h4 className="pd-vault-stock-cat">{group.category}</h4>
          <div className="pd-vault-stock-list">
            {group.items.map((item) => (
              <div key={item.id} className="pd-vault-stock-row">
                <span title={item.name}>{item.name}</span>
                <span title={`${item.grossQty} ${item.unit || unit}`}>{formatStockQty(item.grossQty)}</span>
                <span title={`${item.pureQty} ${item.unit || unit}`}>{formatStockQty(item.pureQty)}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function VaultStock({ inventory }) {
  if (!inventory || inventory.loading) {
    return <p className="pd-vault-stock-note">Loading stock…</p>
  }
  if (inventory.error) {
    return <p className="pd-vault-stock-note" role="alert">{inventory.error}</p>
  }
  if (!inventory.groups?.length) {
    return <p className="pd-vault-stock-note">No stock on hand</p>
  }
  const groups = inventory.groups
  const unit = groupStockUnitAbbrev(groups.flatMap((g) => g.items || []))
  const left = []
  const right = []
  groups.forEach((group, index) => {
    if (index % 2 === 0) left.push(group)
    else right.push(group)
  })
  return (
    <div className={`pd-vault-stock${right.length ? '' : ' pd-vault-stock--single'}`}>
      <VaultStockColumn groups={left} unit={unit} />
      <VaultStockColumn groups={right} unit={unit} />
    </div>
  )
}

function AlloyMixChip({ jobs = [] }) {
  if (!jobs.length) return null
  const grams = jobs.reduce((sum, j) => sum + (Number(j.targetGross) || 0), 0)
  const title = jobs
    .map((j) => {
      const base = `${j.batchNumber || j.mixCode || 'MIX'} · ${j.karat || '?'}K · ${j.targetGross ?? '—'} g`
      const aml = formatAlloyMetalLossLabel(j)
      return aml ? `${base}\n${aml}` : base
    })
    .join('\n')
  return (
    <span
      className="pd-status-pill pd-status-pill--alloy"
      title={title}
    >
      MIX ×{jobs.length}
      {grams > 0 ? ` · ${Number(grams).toLocaleString(undefined, { maximumFractionDigits: 1 })}g` : ''}
    </span>
  )
}

function AlloyMixList({
  jobs = [],
  departmentKey = '',
  onAllocateMix = null,
}) {
  const [allocating, setAllocating] = useState(null)
  const [weight, setWeight] = useState('')
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const destOptions = useMemo(
    () => DASHBOARD_DEPARTMENTS.filter((d) => d.key !== departmentKey),
    [departmentKey],
  )

  if (!jobs.length && !success && !error) return null

  const openAllocate = (job, event) => {
    event?.stopPropagation?.()
    setAllocating(job)
    setWeight(String(job.targetGross ?? ''))
    setError('')
    setSuccess('')
  }

  const closeAllocate = (event) => {
    event?.stopPropagation?.()
    if (busyId) return
    setAllocating(null)
    setWeight('')
    setError('')
  }

  const submitAllocate = async (toDepartment, event) => {
    event?.stopPropagation?.()
    if (!allocating || !onAllocateMix || !toDepartment) return
    const available = Number(allocating.targetGross) || 0
    const typed = Number(weight)
    const moveWeight = Number.isFinite(typed) && typed > 0 ? typed : available
    if (moveWeight > available + 0.0005) {
      setError(`Only ${available} g available`)
      return
    }
    const fromCode = allocating.mixCode || 'MIX'
    const destLabel = destOptions.find((d) => d.key === toDepartment)?.label || toDepartment
    setBusyId(allocating.id)
    setError('')
    try {
      const result = await onAllocateMix(allocating.id, {
        toDepartment,
        ...(moveWeight + 0.0005 < available ? { weight: moveWeight } : {}),
      })
      setAllocating(null)
      setWeight('')
      const wait = result?.pendingReceive ? ' — waiting for receive Approve on tablet' : ''
      if (result?.partial && result?.childJob) {
        setSuccess(
          `Split ${moveWeight} g → ${destLabel} as ${result.childJob.mixCode}`
          + ` · ${fromCode} keeps ${result.parentJob?.targetGross ?? '—'} g${wait}`,
        )
      } else {
        setSuccess(`Allocated ${fromCode} (${moveWeight} g) → ${destLabel}${wait}`)
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Allocate failed')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="pd-alloy-mix-panel" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {jobs.length ? (
        <ul className="pd-alloy-mix-list" aria-label="Open alloy mixes">
          {jobs.map((job) => {
            const awaitingReceive = job.status === 'pending_receive' || job.pendingReceive
            const status = String(job.status || '').trim().toLowerCase()
            const runningHere = !awaitingReceive
              && status !== 'closed'
              && (status === 'in_department' || status === 'in_vault' || Boolean(job.currentDepartment))
            const canAlloc = typeof onAllocateMix === 'function'
              && !awaitingReceive
              && job.canAllocate !== false
            return (
            <li
              key={job.id || job.mixCode}
              className={runningHere ? 'pd-alloy-mix-list__item pd-alloy-mix-list__item--running' : 'pd-alloy-mix-list__item'}
              data-alloy-running={runningHere ? 'true' : undefined}
            >
              <span className="pd-alloy-mix-code">
                {runningHere ? (
                  <span className="pd-alloy-mix-running-badge" title="Batch is here now">
                    <span className="pd-alloy-mix-live-dot" aria-hidden />
                    Live
                  </span>
                ) : null}
                <span className="pd-alloy-mix-code-id">{job.batchNumber || job.mixCode || 'MIX'}</span>
                {awaitingReceive
                  ? <span className="pd-alloy-mix-wait">awaiting receive</span>
                  : job.hasOpenFloorDescendants
                    ? <span className="pd-alloy-mix-wait">split on floor</span>
                    : null}
              </span>
              <div className="pd-alloy-mix-stats">
                <strong className="pd-alloy-mix-weight">
                  {job.karat ? `${job.karat}K ` : ''}
                  {Number(job.targetGross || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                </strong>
              </div>
              {canAlloc ? (
                <button
                  type="button"
                  className="pd-btn pd-btn--sm pd-alloy-mix-alloc"
                  disabled={Boolean(busyId)}
                  onClick={(e) => openAllocate(job, e)}
                >
                  Allocate
                </button>
              ) : null}
            </li>
            )
          })}
        </ul>
      ) : null}
      {success ? <p className="pd-alloy-mix-toast pd-alloy-mix-toast--ok" role="status">{success}</p> : null}
      {error && !allocating ? <p className="pd-alloy-mix-toast pd-alloy-mix-toast--err" role="alert">{error}</p> : null}
      {allocating ? (
        <div className="pd-alloy-mix-alloc-modal" role="dialog" aria-label={`Allocate ${allocating.mixCode || 'mix'}`}>
          <div className="pd-alloy-mix-alloc-head">
            <strong>{allocating.mixCode || 'MIX'}</strong>
            <button type="button" className="pd-btn pd-btn--ghost pd-btn--sm" onClick={closeAllocate} disabled={Boolean(busyId)}>
              Close
            </button>
          </div>
          {Array.isArray(allocating.inputComponents) && allocating.inputComponents.length ? (
            <p className="pd-alloy-mix-inputs">
              {allocating.inputComponents
                .map((c) => `${c.name || c.label}: ${Number(c.gross || 0)} g`)
                .join(' · ')}
            </p>
          ) : null}
          <label className="pd-alloy-mix-alloc-weight">
            <span>Weight (g)</span>
            <input
              type="number"
              min="0"
              step="0.001"
              value={weight}
              disabled={Boolean(busyId)}
              onChange={(e) => setWeight(e.target.value)}
            />
          </label>
          {error ? <p className="pd-alloy-mix-toast pd-alloy-mix-toast--err" role="alert">{error}</p> : null}
          <div className="pd-alloy-mix-dests">
            {destOptions.map((dest) => (
              <button
                key={dest.key}
                type="button"
                className="pd-btn pd-btn--sm"
                disabled={Boolean(busyId)}
                onClick={(e) => submitAllocate(dest.key, e)}
              >
                {busyId === allocating.id ? '…' : dest.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function DeptCard({
  card,
  batchMonitorRows,
  employeeRatings,
  selected,
  onSelect,
  suppressDemo = false,
  loopcMode = false,
  currentBatchTimes = false,
  callCount = 0,
  breakdown = false,
  down = null,
  onMarkFixed,
  vaultInventory = null,
  alloyMixJobs = [],
  alloyJobsByCode = {},
  onAllocateMix = null,
}) {
  const calling = !breakdown && callCount > 0
  const machineDown = !breakdown && !calling && Boolean(down)
  const downMinutes = down ? minutesDown(down) : null
  const downFor = downMinutes != null ? formatMinutes(downMinutes) : ''
  const ui = resolveDeptCardDisplay(card, batchMonitorRows, employeeRatings, { suppressDemo, loopcMode, currentBatchTimes })
  const isVault = ui.key === 'vault_room'
  const tone = statusClass(ui.status)
  const mixes = Array.isArray(alloyMixJobs) ? alloyMixJobs : []
  const hasLiveMix = mixes.some((job) => {
    const awaiting = job.status === 'pending_receive' || job.pendingReceive
    const st = String(job.status || '').trim().toLowerCase()
    return !awaiting && st !== 'closed' && (st === 'in_department' || st === 'in_vault' || Boolean(job.currentDepartment))
  })
  const lossRows = (ui.lossRows || []).map((row) => {
    const code = String(row.label || '')
      .replace(/\s*\(yesterday\)\s*/i, '')
      .trim()
      .toUpperCase()
    const job = alloyJobsByCode?.[code]
    if (!job) return row
    const jobGross = Number(job.metalLossGross)
    const rowLoss = Number(row.loss)
    if (!(Number.isFinite(rowLoss) && rowLoss > 0)) return row

    let effectiveJob = job
    const isExactJobLoss = Number.isFinite(jobGross) && jobGross > 0 && Math.abs(rowLoss - jobGross) <= 0.0005
    if (!isExactJobLoss) {
      // Proportionally split this department's loss across the batch's metals (inputComponents or metalLossByMetal).
      const basis = Array.isArray(job.inputComponents) && job.inputComponents.length
        ? job.inputComponents.map((c) => ({
            stockCode: c.stockCode || '',
            name: c.name || c.label || c.role || c.metalType || 'Metal',
            label: c.label || c.name || '',
            weight: Number(c.gross) || 0,
          }))
        : Array.isArray(job.metalLossByMetal) && job.metalLossByMetal.length
          ? job.metalLossByMetal.map((m) => ({
              stockCode: m.stockCode || '',
              name: m.name || m.label || m.metalType || 'Metal',
              label: m.label || m.name || '',
              weight: Number(m.lossGross) || 0,
            }))
          : []
      const totalBasis = basis.reduce((s, b) => s + Math.max(0, b.weight), 0)
      if (totalBasis > 0) {
        effectiveJob = {
          ...job,
          metalLossGross: rowLoss,
          metalLossByMetal: basis
            .filter((b) => b.weight > 0)
            .map((b) => ({
              stockCode: b.stockCode,
              name: b.name,
              label: b.label,
              lossGross: Number(((rowLoss * b.weight) / totalBasis).toFixed(4)),
            })),
        }
      }
    }
    const parts = formatAlloyMetalLossParts(effectiveJob)
    if (!parts?.head) return row
    const grossByKey = new Map()
    if (Array.isArray(job.inputComponents)) {
      for (const c of job.inputComponents) {
        const g = Number(c.gross) || 0
        for (const k of [c.stockCode, c.name, c.role]) {
          const norm = String(k || '').trim().toUpperCase()
          if (norm) grossByKey.set(norm, g)
        }
      }
    }
    const alloyMetalRows = Array.isArray(effectiveJob.metalLossByMetal)
      ? effectiveJob.metalLossByMetal
          .filter((m) => Number(m?.lossGross) > 0)
          .map((m) => {
            const keys = [m.name, m.label, m.stockCode].map((k) => String(k || '').trim().toUpperCase()).filter(Boolean)
            const matchedKey = keys.find((k) => grossByKey.has(k))
            const gross = matchedKey ? grossByKey.get(matchedKey) : null
            return {
              name: String(m.name || m.label || m.stockCode || 'Metal').trim(),
              gross,
              loss: Number(m.lossGross),
            }
          })
      : []
    const grossMixLine = Array.isArray(job.inputComponents) && job.inputComponents.length
      ? `Gross: ${job.inputComponents.map((c) => `${c.name || c.metalType} ${Number(c.gross || 0)}g`).join(' · ')}`
      : ''
    return {
      ...row,
      alloyLossHead: parts.head,
      alloyLossMetals: parts.metalsLine,
      alloyGrossLine: grossMixLine,
      alloyMetalRows,
      alloyLossLabel: [formatAlloyMetalLossLabel(effectiveJob), grossMixLine].filter(Boolean).join(' — '),
    }
  })

  return (
    <article
      className={`pd-dept-card ${toneClass(ui.key)} pd-dept-card--${tone}${ui.isAssembly ? ' pd-dept-card--assembly' : ''}${isVault ? ' pd-dept-card--vault-stock' : ''}${selected ? ' pd-dept-card--selected' : ''}${calling ? ' pd-dept-card--calling' : ''}${breakdown ? ' pd-dept-card--breakdown' : ''}${hasLiveMix ? ' pd-dept-card--live-mix' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(card.key)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect?.(card.key)
        }
      }}
      aria-pressed={selected}
      data-live-mix={hasLiveMix ? 'true' : undefined}
    >
      <div className="pd-dept-card-head">
        <span className="pd-dept-icon-wrap" aria-hidden>
          <DeptIcon deptKey={ui.key} size={22} />
        </span>
        <div className="pd-dept-title-block">
          <h3 className="pd-dept-name">{ui.name}</h3>
          {ui.subtitle ? <p className="pd-dept-subtitle">{ui.subtitle}</p> : null}
        </div>
        {breakdown ? (
          <span
            className="pd-status-pill pd-status-pill--breakdown"
            role="alert"
            title="Breakdown reported from the tablet — acknowledge from BREAKDOWN at the top"
          >
            <span className="pd-status-dot" aria-hidden />
            BREAKDOWN
          </span>
        ) : calling ? (
          <span
            className="pd-status-pill pd-status-pill--calling"
            role="alert"
            title="Operator is calling the Floor Manager — acknowledge from CALL F.M at the top"
          >
            <span className="pd-status-dot" aria-hidden />
            CALL F.M{callCount > 1 ? ` ×${callCount}` : ''}
          </span>
        ) : machineDown ? (
          <span className="pd-status-pill pd-status-pill--down" title="Breakdown acknowledged — machine not fixed yet">
            <span className="pd-status-dot" aria-hidden />
            MACHINE DOWN
          </span>
        ) : !isVault && mixes.length > 0 ? (
          <AlloyMixList
            jobs={mixes}
            departmentKey={ui.key}
            onAllocateMix={onAllocateMix}
          />
        ) : (
          <>
            {String(ui.status || '').trim().toLowerCase() !== 'completed' ? (
              <span className={`pd-status-pill pd-status-pill--${tone}`}>
                <span className="pd-status-dot" aria-hidden />
                {ui.status || 'Idle'}
              </span>
            ) : null}
            <AlloyMixChip jobs={mixes} />
          </>
        )}
      </div>

      {down ? (
        <div className="pd-dept-down">
          <span>
            Down {downFor}
            {down.acknowledgedByName ? ` · seen by ${down.acknowledgedByName}` : ''}
          </span>
          {onMarkFixed ? (
            <button
              type="button"
              className="pd-btn pd-btn--sm pd-dept-down-fix"
              onClick={(e) => { e.stopPropagation(); onMarkFixed(down) }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              Mark fixed
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Scrollable mid section — keeps footer (batch / vault balance) from being clipped */}
      <div className="pd-dept-card-body">
      <div className="pd-dept-people" title="Logged-in employees on this department tablet">
        <div className="pd-dept-people-side">
          <span className="pd-dept-people-ico" aria-hidden>
            <IconEmployees size={14} />
          </span>
          <span className="pd-dept-people-label">Employees</span>
          <strong className="pd-dept-people-manager">
            {ui.employeeCount == null ? '—' : ui.employeeCount}
          </strong>
        </div>
      </div>
      {/* Metal IN/OUT + batch history on every dept card (incl. Vault) for gold-alloy visits. */}
      <div className="pd-dept-metrics">
        <div className="pd-dept-metric pd-dept-metric--in">
          <div className="pd-dept-metric-head">
            <span className="pd-dept-metric-ico" aria-hidden>
              <IconMetalIn size={16} />
            </span>
            <span className="pd-dept-metric-label">Metal IN</span>
          </div>
          <strong className="pd-dept-metric-value">
            {ui.metalIn == null ? '—' : formatGrams(ui.metalIn)}
          </strong>
        </div>
        <div className="pd-dept-metric pd-dept-metric--out">
          <div className="pd-dept-metric-head">
            <span className="pd-dept-metric-ico" aria-hidden>
              <IconMetalOut size={16} />
            </span>
            <span className="pd-dept-metric-label">Metal OUT</span>
          </div>
          <strong className="pd-dept-metric-value">
            {ui.metalOut == null ? '—' : formatGrams(ui.metalOut)}
          </strong>
        </div>
        <div className="pd-dept-metric pd-dept-metric--batches">
          <div className="pd-dept-batches-head">
            <span className="pd-dept-stat-icon pd-dept-stat-icon--batches" aria-hidden>
              <IconBriefcase size={14} />
            </span>
            <span className="pd-dept-metric-label">Batches</span>
            <strong className="pd-dept-batches-count">{displayOrDash(ui.batches)}</strong>
          </div>
          {loopcMode && ui.timeRows?.length ? (
            <>
              {ui.timeRows.map((r) => (
                <div key={`${ui.key}-time-${r.index}`} className="pd-dept-batches-row">
                  <span>{r.label}</span>
                  <strong>{displayOrDash(r.timeLabel)}</strong>
                </div>
              ))}
              <div className="pd-dept-batches-row">
                <span>Avg. Time</span>
                <strong>{displayOrDash(ui.avgTimeLabel)}</strong>
              </div>
              <div className="pd-dept-batches-row">
                <span>Total Avg Time</span>
                <strong>{displayOrDash(ui.timeTotalAvgLabel)}</strong>
              </div>
            </>
          ) : (
            <div className="pd-dept-batches-row pd-dept-batches-row--inline">
              <span>Time / Batch</span>
              <strong>{displayOrDash(ui.timePerBatchLabel)}</strong>
              <span className="pd-dept-batches-sep" aria-hidden>·</span>
              <span>Avg. Time</span>
              <strong>{displayOrDash(ui.avgTimeLabel)}</strong>
            </div>
          )}
        </div>
      </div>

      <div className="pd-dept-loss-block">
        <div className="pd-dept-loss-head">
          <span className="pd-dept-loss-icon" aria-hidden>
            <IconLossWarn size={14} />
          </span>
          <span>Metal Loss (g)</span>
          <LossLimitChip card={card} />
        </div>
        {(() => {
          const lossVals = lossRows.map((r) => Number(r.loss)).filter((n) => Number.isFinite(n))
          const totalLossToday = lossVals.length
            ? Math.round(lossVals.reduce((sum, n) => sum + n, 0) * 1e4) / 1e4
            : null
          return (
            <div className="pd-dept-loss-summary">
              <div className="pd-dept-loss-summary-item">
                <span>Total Today</span>
                <strong>{totalLossToday != null ? `${formatLoss(totalLossToday)} g` : '—'}</strong>
              </div>
              <div className="pd-dept-loss-summary-item">
                <span>Avg</span>
                <strong>{ui.lossTodayAvg != null ? `${formatLoss(ui.lossTodayAvg)} g` : '—'}</strong>
              </div>
            </div>
          )
        })()}
        <ul className="pd-dept-loss-list">
          {loopcMode ? (
            lossRows.length || ui.lossTodayAvg != null || ui.lossTotalAvg != null ? (
              <>
                {lossRows.map((r) => <LossRow key={`${ui.key}-loss-${r.index}`} row={r} />)}
                <li className="pd-dept-loss-avg">
                  <span>Today Avg</span>
                  <strong>{formatLoss(ui.lossTodayAvg)}</strong>
                </li>
                <li className="pd-dept-loss-avg">
                  <span>Total Avg</span>
                  <strong>{formatLoss(ui.lossTotalAvg)}</strong>
                </li>
              </>
            ) : (
              <li>
                <span>—</span>
                <strong>—</strong>
              </li>
            )
          ) : lossRows.length ? (
            <>
              {lossRows.map((r) => <LossRow key={`${ui.key}-loss-${r.index}`} row={r} />)}
            </>
          ) : (
            <li>
              <span>—</span>
              <strong>—</strong>
            </li>
          )}
        </ul>
      </div>

      {isVault ? <VaultStock inventory={vaultInventory} /> : null}
      </div>

      {!isVault && card.longRunning ? (
        <p className="pd-dept-long-batch" role="status">
          Batch {card.longRunning.batchNumber} running long · {formatMinutes(card.longRunning.elapsedMin)}
          {' '}(usual {formatMinutes(card.longRunning.usualMin)})
        </p>
      ) : null}

      {!isVault ? (
        <div className="pd-dept-avg-footer">
          <div className="pd-dept-avg-item">
            <span>Today&apos;s Avg</span>
            <strong>{ui.lossTodayAvg != null ? `${formatLoss(ui.lossTodayAvg)} g` : '—'}</strong>
          </div>
          <div className="pd-dept-avg-item">
            <span>Overall Avg</span>
            <strong>{ui.lossTotalAvg != null ? `${formatLoss(ui.lossTotalAvg)} g` : '—'}</strong>
          </div>
        </div>
      ) : null}

      {!isVault ? (
        <BatchProgressBar
          startedLabel={card.currentBatchCarriedOver && ui.batchStartedLabel ? `${ui.batchStartedLabel} (yesterday)` : ui.batchStartedLabel}
          overLabel={ui.batchOverLabel}
          percent={ui.progressPercent}
        />
      ) : null}
    </article>
  )
}

function renderDeptCard(card, props) {
  const {
    batchMonitorRows,
    employeeRatings,
    selectedDeptKey,
    onSelectDept,
    suppressDemo,
    loopcMode,
    currentBatchTimes,
    callingDepts,
    breakdownDepts,
    downDepts,
    onMarkFixed,
    vaultInventory,
    alloyMixByDept,
    alloyJobsByCode,
    onAllocateMix,
  } = props
  return (
    <DeptCard
      key={card.key}
      card={card}
      batchMonitorRows={batchMonitorRows}
      employeeRatings={employeeRatings}
      selected={selectedDeptKey === card.key}
      onSelect={onSelectDept}
      suppressDemo={suppressDemo}
      loopcMode={loopcMode}
      currentBatchTimes={currentBatchTimes}
      callCount={callingDepts[card.key] || 0}
      breakdown={Boolean(breakdownDepts[card.key])}
      down={downDepts[card.key] || null}
      onMarkFixed={onMarkFixed}
      vaultInventory={card.key === 'vault_room' ? vaultInventory : null}
      alloyMixJobs={alloyMixByDept?.[card.key] || []}
      alloyJobsByCode={alloyJobsByCode}
      onAllocateMix={onAllocateMix}
    />
  )
}

export default function DepartmentOverview({
  cards,
  assemblyTables: _assemblyTables,
  batchMonitorRows,
  employeeRatings,
  selectedDeptKey,
  onSelectDept,
  onMetalInOut: _onMetalInOut,
  onOperatorInOut: _onOperatorInOut,
  onViewDepartment: _onViewDepartment,
  onViewAll: _onViewAll,
  permissions: _permissions,
  suppressDemo = false,
  loopcMode = false,
  currentBatchTimes = false,
  callingDepts = {},
  breakdownDepts = {},
  downDepts = {},
  onMarkFixed,
  vaultInventory = null,
  alloyMixByDept = {},
  onAllocateMix = null,
  kpi = null,
}) {
  const list = cards || []
  const alloyJobsByCode = useMemo(() => {
    const map = {}
    Object.values(alloyMixByDept || {}).forEach((jobs) => {
      for (const job of Array.isArray(jobs) ? jobs : []) {
        const code = String(job?.mixCode || '').trim().toUpperCase()
        if (code) map[code] = job
        const batch = String(job?.batchNumber || '').trim().toUpperCase()
        if (batch && !map[batch]) map[batch] = job
      }
    })
    return map
  }, [alloyMixByDept])
  const cardProps = {
    batchMonitorRows,
    employeeRatings,
    selectedDeptKey,
    onSelectDept,
    suppressDemo,
    loopcMode,
    currentBatchTimes,
    callingDepts,
    breakdownDepts,
    downDepts,
    onMarkFixed,
    vaultInventory,
    alloyMixByDept,
    alloyJobsByCode,
    onAllocateMix,
  }
  const vaultCard = list.find((card) => card.key === 'vault_room') || null
  const productionCards = list.filter(
    (card) => card.key !== 'vault_room' && card.key !== 'stamping',
  )
  const topProduction = productionCards.slice(0, 3)
  const bottomProduction = productionCards.slice(3)

  if (!list.length) {
    return (
      <section className="pd-dept-row" aria-label="Department status">
        <div className="pd-panel pd-dept-status">
          <p className="pd-empty">No departments configured</p>
        </div>
      </section>
    )
  }

  if (vaultCard) {
    return (
      <section className="pd-dept-row pd-dept-row--vault-board" aria-label="Department status">
        <div className="pd-vault-board">
          <div className="pd-vault-slot">
            {renderDeptCard(vaultCard, cardProps)}
          </div>
          <div className="pd-vault-board-kpi">
            {kpi}
          </div>
          <div className="pd-dept-grid pd-dept-grid--top3">
            {topProduction.map((card) => renderDeptCard(card, cardProps))}
          </div>
          <div className="pd-dept-grid pd-dept-grid--bottom3">
            {bottomProduction.map((card) => renderDeptCard(card, cardProps))}
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="pd-dept-row" aria-label="Department status">
      <div className="pd-panel pd-dept-status">
        {kpi}
        <div className="pd-dept-grid">
          {list.filter((card) => card.key !== 'stamping').map((card) => renderDeptCard(card, cardProps))}
        </div>
      </div>
    </section>
  )
}
