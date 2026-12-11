import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../../context/AuthContext'
import { inventoryApi } from '../../../api/erp-accounting/inventory'
import { useAlloyMixJobs } from '../../production-dashboard/useAlloyMixJobs'
import { DASHBOARD_DEPARTMENTS } from '../../production-dashboard/departmentConfig'
import { mgFloorAlloyMixApi } from '../../../api/mgFloorAlloyMix'
import { mgFloorBatchEntriesApi } from '../../../api/mgFloorBatchEntries'
import { OPS_C as C } from './operationsTabTokens'
import { B, Badge } from './operationsTabUI'
import {
  blankMetalOutLine,
  buildMetalOutPayload,
  clockNow,
  finishedMetalOutLineFromJob,
  hasActiveMetalOut,
  isAlloyMixBatchCode,
  localDateKey,
  groupMetalOutSelectOptions,
  metalOutProductOptions,
} from './allocateMetalOut'

/**
 * Operations › Allocate (MG): same alloy-mix custody controls as the Floor tablet —
 * allocate to another department, Approve / Reject incoming receives, and Metal Out
 * (typed OUT batch for Floor Manager approval) per department.
 */
export default function TabAllocate({ showToast, tenantKey = 'mg' }) {
  const { token } = useAuth()
  const { jobs, byDepartment, loading, error, refresh, allocate } = useAlloyMixJobs({
    enabled: true,
    tenantKey,
  })
  const [deptFilter, setDeptFilter] = useState('all')
  const [busyId, setBusyId] = useState('')
  const [allocating, setAllocating] = useState(null)
  const [allocWeight, setAllocWeight] = useState('')
  const [metalOutJob, setMetalOutJob] = useState(null)
  const [metalOutLines, setMetalOutLines] = useState([])
  const [outEntries, setOutEntries] = useState([])
  const [inventoryProducts, setInventoryProducts] = useState([])
  const [localError, setLocalError] = useState('')
  const [addMetalJob, setAddMetalJob] = useState(null)
  const [addMetalProductId, setAddMetalProductId] = useState('')
  const [addMetalGross, setAddMetalGross] = useState('')
  const [addMetalPurity, setAddMetalPurity] = useState('')
  const [finishedJob, setFinishedJob] = useState(null)
  const [finishedMode, setFinishedMode] = useState('existing')
  const [finishedProductId, setFinishedProductId] = useState('')
  const [finishedNewName, setFinishedNewName] = useState('')
  const [finishedNewSku, setFinishedNewSku] = useState('')
  const [finishedNewCategory, setFinishedNewCategory] = useState('Finished Jewelry')
  const [finishedGross, setFinishedGross] = useState('')
  const [finishedPcs, setFinishedPcs] = useState('')
  const [finishedNote, setFinishedNote] = useState('')

  const pendingIncoming = useMemo(
    () => (jobs || []).filter((j) => j.status === 'pending_receive' || j.pendingReceive),
    [jobs],
  )

  const metalCatalog = useMemo(
    () => metalOutProductOptions(inventoryProducts),
    [inventoryProducts],
  )

  const departments = useMemo(() => {
    if (deptFilter === 'all') return DASHBOARD_DEPARTMENTS
    return DASHBOARD_DEPARTMENTS.filter((d) => d.key === deptFilter)
  }, [deptFilter])

  const destOptionsFor = (fromKey) => DASHBOARD_DEPARTMENTS.filter((d) => d.key !== fromKey)

  const loadOutEntries = useCallback(async () => {
    try {
      const today = localDateKey()
      const res = await mgFloorBatchEntriesApi.list({
        direction: 'OUT',
        entryDate: today,
        limit: 200,
      })
      setOutEntries(Array.isArray(res?.entries) ? res.entries : [])
    } catch {
      setOutEntries([])
    }
  }, [])

  useEffect(() => {
    loadOutEntries()
  }, [loadOutEntries, jobs])

  useEffect(() => {
    if (!token) {
      setInventoryProducts([])
      return undefined
    }
    let cancelled = false
    inventoryApi.getInventoryProducts(token, { limit: 500 })
      .then((data) => {
        if (!cancelled) setInventoryProducts(Array.isArray(data?.products) ? data.products : [])
      })
      .catch(() => {
        if (!cancelled) setInventoryProducts([])
      })
    return () => { cancelled = true }
  }, [token])

  const openAllocate = (job) => {
    setMetalOutJob(null)
    setAddMetalJob(null)
    setAllocating(job)
    setAllocWeight(String(job.targetGross ?? ''))
    setLocalError('')
  }

  const closeAllocate = () => {
    if (busyId) return
    setAllocating(null)
    setAllocWeight('')
    setLocalError('')
  }

  const openMetalOut = (job) => {
    setAllocating(null)
    setAddMetalJob(null)
    const now = clockNow()
    const alloyOut = isAlloyMixBatchCode(job?.mixCode)
    const withTime = alloyOut
      ? [finishedMetalOutLineFromJob(job, { time: now })]
      : [blankMetalOutLine('Gold Bar'), blankMetalOutLine('pure copper')]
        .map((row) => ({ ...row, time: row.time || now }))
    setMetalOutJob(job)
    setMetalOutLines(withTime)
    setLocalError('')
  }

  const closeMetalOut = () => {
    if (busyId) return
    setMetalOutJob(null)
    setMetalOutLines([])
    setLocalError('')
  }

  const openAddMetal = (job) => {
    setAllocating(null)
    setMetalOutJob(null)
    setAddMetalJob(job)
    setAddMetalProductId('')
    setAddMetalGross('')
    setAddMetalPurity('')
    setLocalError('')
  }

  const closeAddMetal = (force = false) => {
    if (busyId && !force) return
    setAddMetalJob(null)
    setAddMetalProductId('')
    setAddMetalGross('')
    setAddMetalPurity('')
    setLocalError('')
  }

  /** Same as Gold Alloy Post Mix: purity as fraction (1), not percent (100). */
  const toPurityFraction = (raw) => {
    const n = Number(String(raw ?? '').replace(',', '.'))
    if (!Number.isFinite(n) || n <= 0) return ''
    if (n > 1.2 && n <= 100) return String(Math.round((n / 100) * 1e6) / 1e6)
    if (n > 100) return String(Math.round((n / 1000) * 1e6) / 1e6)
    return String(n)
  }

  const onPickAddMetalProduct = (productId) => {
    setAddMetalProductId(productId)
    const opt = metalCatalog.find((p) => p.id === productId)
    // metalOutProductOptions stores catalog as % for Metal Out; Add metal uses fraction.
    setAddMetalPurity(toPurityFraction(opt?.purity) || '')
  }

  const submitAddMetal = async () => {
    if (!addMetalJob) return
    if (!addMetalProductId) {
      setLocalError('Select a metal product')
      return
    }
    const gross = Number(String(addMetalGross).replace(',', '.'))
    if (!Number.isFinite(gross) || gross <= 0) {
      setLocalError('Enter gross greater than zero')
      return
    }
    const purityRaw = String(addMetalPurity || '').trim()
    let purityNum = purityRaw ? Number(purityRaw.replace(',', '.')) : null
    if (purityRaw) {
      if (!Number.isFinite(purityNum) || purityNum <= 0) {
        setLocalError('Enter purity as a fraction (e.g. 1 or 0.999)')
        return
      }
      const asFrac = toPurityFraction(purityNum)
      purityNum = asFrac ? Number(asFrac) : null
      if (purityNum == null || purityNum > 1) {
        setLocalError('Purity cannot be more than 1')
        return
      }
    }
    const productName = metalCatalog.find((p) => p.id === addMetalProductId)?.name || 'metal'
    const mixCode = addMetalJob.mixCode || 'MIX'
    const mixId = addMetalJob.id
    setBusyId(mixId)
    setLocalError('')
    try {
      const res = await mgFloorAlloyMixApi.addMetal(mixId, {
        productId: addMetalProductId,
        gross,
        ...(purityNum != null ? { purity: purityNum } : {}),
      })
      const nextGross = res?.job?.targetGross
      setBusyId('')
      closeAddMetal(true)
      await refresh?.()
      showToast?.(
        'Metal added',
        `${productName} +${gross} g → ${mixCode}`
        + (nextGross != null ? ` · now ${nextGross} g` : ''),
      )
      return
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Add metal failed'
      setLocalError(msg)
      showToast?.('Add metal failed', msg)
    } finally {
      setBusyId('')
    }
  }

  const openFinishedTransfer = (job) => {
    setAllocating(null)
    setMetalOutJob(null)
    setAddMetalJob(null)
    setFinishedJob(job)
    setFinishedMode('existing')
    setFinishedProductId('')
    setFinishedNewName('')
    setFinishedNewSku('')
    setFinishedNewCategory('Finished Jewelry')
    setFinishedGross(job?.targetGross != null ? String(Number(job.targetGross)) : '')
    setFinishedPcs('')
    setFinishedNote('')
    setLocalError('')
  }

  const closeFinishedTransfer = (force = false) => {
    if (busyId && !force) return
    setFinishedJob(null)
    setLocalError('')
  }

  const submitFinishedTransfer = async () => {
    if (!finishedJob) return
    const gross = Number(String(finishedGross).replace(',', '.'))
    if (!Number.isFinite(gross) || gross <= 0) {
      setLocalError('Enter transfer weight (g) greater than 0')
      return
    }
    const maxGross = Number(finishedJob.targetGross || 0)
    if (maxGross > 0 && gross > maxGross + 0.0005) {
      setLocalError(`Weight cannot exceed vault available (${maxGross} g)`)
      return
    }
    const pcsNum = finishedPcs === '' ? 0 : Math.max(0, Math.round(Number(finishedPcs) || 0))
    const payload = {
      gross,
      pcs: pcsNum,
      note: finishedNote.trim(),
    }
    if (finishedMode === 'new') {
      if (!finishedNewName.trim()) {
        setLocalError('Enter a name for the new finished jewelry product')
        return
      }
      payload.newProduct = {
        name: finishedNewName.trim(),
        sku: finishedNewSku.trim(),
        category: finishedNewCategory.trim() || 'Finished Jewelry',
      }
    } else {
      if (!finishedProductId) {
        setLocalError('Select an existing finished jewelry product or switch to + Create New Product')
        return
      }
      payload.productId = finishedProductId
    }
    const mixId = finishedJob.id
    const mixCode = finishedJob.mixCode || 'MIX'
    setBusyId(mixId)
    setLocalError('')
    try {
      const res = await mgFloorAlloyMixApi.transferFinished(mixId, payload)
      closeFinishedTransfer(true)
      await refresh?.()
      if (token) {
        inventoryApi.getInventoryProducts(token, { limit: 500 })
          .then((data) => setInventoryProducts(Array.isArray(data?.products) ? data.products : []))
          .catch(() => {})
      }
      const prodName = res?.product?.name || payload.newProduct?.name || 'Inventory'
      const sameProduct = String(finishedJob.finishedProductId || '') === String(payload.productId || '')
      showToast?.(
        sameProduct ? 'Vault remain closed' : 'Transferred to inventory',
        sameProduct
          ? `${mixCode} → ${prodName} (${gross} g remain closed; stock already on Balance)`
          : `${mixCode} → ${prodName} (+${gross} g${pcsNum ? `, ${pcsNum} pcs` : ''})`,
      )
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Transfer to Finished Jewelry failed'
      setLocalError(msg)
      showToast?.('Transfer failed', msg)
    } finally {
      setBusyId('')
    }
  }

  const updateMetalOutLine = (index, patch) => {
    setMetalOutLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  const submitAllocate = async (toDepartment) => {
    if (!allocating || !toDepartment) return
    const available = Number(allocating.targetGross) || 0
    const typed = Number(allocWeight)
    const moveWeight = Number.isFinite(typed) && typed > 0 ? typed : available
    if (moveWeight > available + 0.0005) {
      setLocalError(`Only ${available} g available`)
      return
    }
    const fromCode = allocating.mixCode || 'MIX'
    const destLabel = DASHBOARD_DEPARTMENTS.find((d) => d.key === toDepartment)?.label || toDepartment
    setBusyId(allocating.id)
    setLocalError('')
    try {
      const result = await allocate(allocating.id, {
        toDepartment,
        ...(moveWeight + 0.0005 < available ? { weight: moveWeight } : {}),
      })
      setAllocating(null)
      setAllocWeight('')
      const wait = result?.pendingReceive ? ' — waiting for receive Approve' : ''
      if (result?.partial && result?.childJob) {
        showToast?.(
          'Allocated',
          `Split ${moveWeight} g → ${destLabel} as ${result.childJob.mixCode}`
          + ` · ${fromCode} keeps ${result.parentJob?.targetGross ?? '—'} g${wait}`,
        )
      } else {
        showToast?.('Allocated', `${fromCode} (${moveWeight} g) → ${destLabel}${wait}`)
      }
    } catch (err) {
      setLocalError(err?.response?.data?.message || err?.message || 'Allocate failed')
    } finally {
      setBusyId('')
    }
  }

  const submitMetalOut = async () => {
    if (!metalOutJob) return
    const { error: prepError, body } = buildMetalOutPayload({
      job: metalOutJob,
      lines: metalOutLines,
    })
    if (prepError || !body) {
      setLocalError(prepError || 'Invalid Metal Out')
      return
    }
    setBusyId(metalOutJob.id)
    setLocalError('')
    try {
      await mgFloorBatchEntriesApi.submit(body)
      setMetalOutJob(null)
      setMetalOutLines([])
      await loadOutEntries()
      showToast?.(
        'Metal Out sent',
        `${body.batchLabel} · ${body.department} — waiting for Floor Manager approval`,
      )
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Metal Out failed'
      setLocalError(msg)
      showToast?.('Metal Out failed', msg)
    } finally {
      setBusyId('')
    }
  }

  const onReceive = async (job, decision) => {
    setBusyId(job.id)
    setLocalError('')
    try {
      await mgFloorAlloyMixApi.receive(job.id, { decision })
      await refresh({ soft: true })
      showToast?.(
        decision === 'APPROVED' ? 'Receive approved' : 'Receive rejected',
        job.mixCode || 'MIX',
      )
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Receive failed'
      setLocalError(msg)
      showToast?.('Receive failed', msg)
    } finally {
      setBusyId('')
    }
  }

  const today = localDateKey()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 800, color: C.t1 }}>Allocate</div>
          <div style={{ fontSize: 12.5, color: C.t4, marginTop: 2, maxWidth: 720 }}>
            After Post Mix, allocate batches department-wise, Approve / Reject incoming receives,
            and send Metal Out (same as MG Floor tablet) for Floor Manager approval.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            style={{
              height: 34, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
              background: C.inp, color: C.t1, fontWeight: 600, fontSize: 12.5,
            }}
            aria-label="Filter department"
          >
            <option value="all">All departments</option>
            {DASHBOARD_DEPARTMENTS.map((d) => (
              <option key={d.key} value={d.key}>{d.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => { refresh(); loadOutEntries() }}
            className={B.ghost}
            disabled={loading}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error || localError ? (
        <div role="alert" style={{
          padding: '10px 12px', borderRadius: 8, background: 'rgba(255,71,87,.08)',
          border: '1px solid rgba(255,71,87,.25)', color: C.red, fontSize: 12.5, fontWeight: 600,
        }}
        >
          {localError || error}
        </div>
      ) : null}

      <section style={{
        background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14,
      }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: C.t1 }}>Incoming requests</div>
          <Badge s={pendingIncoming.length ? `Pending · ${pendingIncoming.length}` : 'None pending'} />
        </div>
        {!pendingIncoming.length ? (
          <div style={{ fontSize: 12.5, color: C.t4 }}>
            No incoming receives right now. After you Allocate to a department, Approve / Reject appear here.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pendingIncoming.map((job) => {
              const from = job.pendingFromDepartment
                || DASHBOARD_DEPARTMENTS.find((d) => d.key !== job.currentDepartment)?.key
              const fromLabel = DASHBOARD_DEPARTMENTS.find((d) => d.key === from)?.label || from || '—'
              const toLabel = DASHBOARD_DEPARTMENTS.find((d) => d.key === job.currentDepartment)?.label
                || job.currentDepartment
              return (
                <div
                  key={job.id || job.mixCode}
                  style={{
                    display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
                    justifyContent: 'space-between', padding: '10px 12px', borderRadius: 10,
                    background: C.card2, border: `1px solid ${C.border2}`,
                  }}
                >
                  <div style={{ minWidth: 200 }}>
                    <div style={{ fontWeight: 800, color: C.t1 }}>
                      {job.mixCode || 'MIX'}
                      {job.karat ? ` · ${job.karat}K` : ''}
                    </div>
                    <div style={{ fontSize: 12, color: C.t4, marginTop: 2 }}>
                      {fromLabel} → {toLabel}
                      {' · '}
                      {Number(job.targetGross || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className={B.pri}
                      disabled={Boolean(busyId)}
                      onClick={() => onReceive(job, 'APPROVED')}
                    >
                      {busyId === job.id ? '…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      className={B.ghost}
                      disabled={Boolean(busyId)}
                      onClick={() => onReceive(job, 'REJECTED')}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {departments.map((dept) => {
        const deptJobs = (byDepartment[dept.key] || []).filter(
          (j) => j.status !== 'pending_receive' && !j.pendingReceive,
        )
        return (
          <section
            key={dept.key}
            style={{
              background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: C.t1 }}>{dept.label}</div>
              <Badge s={`${deptJobs.length} open`} />
            </div>
            {!deptJobs.length ? (
              <div style={{ fontSize: 12.5, color: C.t4 }}>No open mixes in this department.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {deptJobs.map((job) => {
                  const canAlloc = job.canAllocate !== false
                  const outSent = hasActiveMetalOut(outEntries, {
                    batchLabel: job.mixCode,
                    entryDate: today,
                    department: job.currentDepartment || dept.key,
                  })
                  return (
                    <div
                      key={job.id || job.mixCode}
                      style={{
                        display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
                        justifyContent: 'space-between', padding: '10px 12px', borderRadius: 10,
                        background: C.card2, border: `1px solid ${C.border2}`,
                      }}
                    >
                      <div style={{ minWidth: 220 }}>
                        <div style={{ fontWeight: 800, color: C.t1 }}>
                          {job.mixCode || 'MIX'}
                          {job.karat ? ` · ${job.karat}K` : ''}
                          {job.hasOpenFloorDescendants ? (
                            <span style={{ fontWeight: 600, color: C.t4, marginLeft: 6 }}>· split on floor</span>
                          ) : null}
                          {outSent ? (
                            <span style={{ fontWeight: 600, color: C.orange, marginLeft: 6 }}>· Metal Out pending</span>
                          ) : null}
                        </div>
                        <div style={{ fontSize: 12, color: C.t4, marginTop: 2 }}>
                          {Number(job.targetGross || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                          {job.finishedProductName ? ` · ${job.finishedProductName}` : ''}
                        </div>
                        {Array.isArray(job.inputComponents) && job.inputComponents.length ? (
                          <div style={{ fontSize: 11.5, color: C.t4, marginTop: 4 }}>
                            {job.inputComponents
                              .map((c) => `${c.name || c.label}: ${Number(c.gross || 0)} g`)
                              .join(' · ')}
                          </div>
                        ) : null}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {dept.key === 'vault_room' ? (
                          <>
                            <button
                              type="button"
                              className={B.sec}
                              disabled={Boolean(busyId) || Boolean(job.hasOpenFloorDescendants)}
                              title={job.hasOpenFloorDescendants
                                ? 'Cannot add metal while a split is still on the floor'
                                : 'Add created stock metal onto this vault mix'}
                              onClick={() => openAddMetal(job)}
                            >
                              Add metal
                            </button>
                            <button
                              type="button"
                              className={B.sec}
                              disabled={Boolean(busyId) || Boolean(job.hasOpenFloorDescendants)}
                              title={job.hasOpenFloorDescendants
                                ? 'Cannot transfer to finished jewelry while a split is still on the floor'
                                : 'Transfer full or partial vault batch into Finished Jewelry & Inventory'}
                              onClick={() => openFinishedTransfer(job)}
                            >
                              To Finished Jewelry
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className={B.sec}
                            disabled={Boolean(busyId) || outSent}
                            title={outSent ? 'Metal Out already sent for FM approval today' : 'Send Metal Out like MG Floor tablet'}
                            onClick={() => openMetalOut(job)}
                          >
                            Metal Out
                          </button>
                        )}
                        {canAlloc ? (
                          <button
                            type="button"
                            className={B.pri}
                            disabled={Boolean(busyId)}
                            onClick={() => openAllocate(job)}
                          >
                            Allocate
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )
      })}

      {allocating ? (
        <div
          role="dialog"
          aria-label={`Allocate ${allocating.mixCode || 'mix'}`}
          style={{
            position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={closeAllocate}
          onKeyDown={(e) => { if (e.key === 'Escape') closeAllocate() }}
        >
          <div
            style={{
              width: 'min(440px, 100%)', background: '#fff', borderRadius: 14, padding: 16,
              border: `1px solid ${C.border}`, boxShadow: '0 18px 40px rgba(15,23,42,.2)',
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ color: C.t1 }}>{allocating.mixCode || 'MIX'}</strong>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={closeAllocate}>Close</button>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
              Weight (g)
              <input
                type="number"
                min="0"
                step="0.001"
                value={allocWeight}
                disabled={Boolean(busyId)}
                onChange={(e) => setAllocWeight(e.target.value)}
                style={{
                  height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                  background: C.inp, fontWeight: 600,
                }}
              />
            </label>
            {localError ? (
              <p role="alert" style={{ color: C.red, fontSize: 12, fontWeight: 600, marginTop: 8 }}>{localError}</p>
            ) : null}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              {destOptionsFor(allocating.currentDepartment).map((dest) => (
                <button
                  key={dest.key}
                  type="button"
                  className={B.sec}
                  disabled={Boolean(busyId)}
                  onClick={() => submitAllocate(dest.key)}
                >
                  {busyId === allocating.id ? '…' : dest.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {metalOutJob ? (
        <div
          role="dialog"
          aria-label={`Metal Out ${metalOutJob.mixCode || 'mix'}`}
          style={{
            position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={closeMetalOut}
          onKeyDown={(e) => { if (e.key === 'Escape') closeMetalOut() }}
        >
          <div
            style={{
              width: 'min(640px, 100%)', background: '#fff', borderRadius: 14, padding: 16,
              border: `1px solid ${C.border}`, boxShadow: '0 18px 40px rgba(15,23,42,.2)',
              maxHeight: '90vh', overflow: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div>
                <strong style={{ color: C.t1 }}>Metal Out · {metalOutJob.mixCode || 'MIX'}</strong>
                <div style={{ fontSize: 12, color: C.t4, marginTop: 2 }}>
                  {DASHBOARD_DEPARTMENTS.find((d) => d.key === metalOutJob.currentDepartment)?.label
                    || metalOutJob.currentDepartment}
                  {' · '}
                  {isAlloyMixBatchCode(metalOutJob.mixCode)
                    ? 'Finished product from Post Mix — Gross (g) + Time; purity/share matches View mix. Use + Add metal for extra lines (summed into overall Gross).'
                    : 'Sends for Floor Manager approval (same as MG Floor tablet)'}
                </div>
              </div>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={closeMetalOut}>Close</button>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: '1.35fr 1fr 1fr 0.9fr auto',
              gap: 8,
              alignItems: 'center',
              padding: '8px 10px',
              marginBottom: 8,
              borderRadius: 8,
              background: '#FFF7ED',
              border: '1px solid #FED7AA',
            }}
            >
              {[
                ['Metal', 'left'],
                ['Quantity (g)', 'center'],
                ['Purity', 'center'],
                ['Time', 'center'],
              ].map(([label, align]) => (
                <span
                  key={label}
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    color: '#9A3412',
                    textAlign: align,
                  }}
                >
                  {label}
                </span>
              ))}
              <span />
            </div>
            {metalOutLines.map((row, index) => {
              // Only the Post Mix finished row stays locked; additional metals are editable.
              const alloyLocked = Boolean(row.lockedMetal || row.lockedPurity)
              const usedNames = metalOutLines
                .map((r, i) => (i === index ? '' : String(r.metal || '').trim()))
                .filter(Boolean)
              const selectOptions = metalOutProductOptions(inventoryProducts, { excludeNames: usedNames })
              const metalGroups = groupMetalOutSelectOptions(selectOptions)
              const fieldStyle = {
                width: '100%',
                minHeight: 44,
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                padding: '0 10px',
                background: '#FFFFFF',
                color: C.t1,
                fontSize: 15,
                fontWeight: 700,
                textAlign: 'center',
                boxSizing: 'border-box',
              }
              const lockedStyle = {
                ...fieldStyle,
                background: '#F8FAFC',
                borderColor: '#E2E8F0',
                color: C.t2,
              }
              return (
                <div
                  key={`out-line-${index}`}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.35fr 1fr 1fr 0.9fr auto',
                    gap: 8,
                    marginBottom: 8,
                    alignItems: 'center',
                    paddingBottom: 8,
                    borderBottom: `1px solid ${C.border}`,
                  }}
                >
                  {alloyLocked ? (
                    <input
                      value={row.metal}
                      disabled
                      readOnly
                      aria-label={`Metal row ${index + 1}`}
                      style={{ ...lockedStyle, textAlign: 'left', fontSize: 14 }}
                    />
                  ) : (
                    <select
                      value={row.metal || ''}
                      disabled={Boolean(busyId)}
                      onChange={(e) => {
                        const name = e.target.value
                        const opt = selectOptions.find((p) => p.name === name)
                          || metalCatalog.find((p) => p.name === name)
                        updateMetalOutLine(index, {
                          metal: name,
                          purity: opt?.purity != null ? opt.purity : '',
                          ...(!String(row.time || '').trim() ? { time: clockNow() } : {}),
                        })
                      }}
                      aria-label={`Metal row ${index + 1}`}
                      style={{ ...fieldStyle, textAlign: 'left', fontSize: 14 }}
                    >
                      <option value="">Select metal…</option>
                      {row.metal && !selectOptions.some((p) => p.name === row.metal) ? (
                        <option value={row.metal}>{row.metal}</option>
                      ) : null}
                      {metalGroups.map((group) => (
                        <optgroup key={group.key} label={group.label}>
                          {group.items.map((opt) => (
                            <option key={opt.id} value={opt.name}>{opt.name}</option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={row.qty}
                    disabled={Boolean(busyId)}
                    onChange={(e) => updateMetalOutLine(index, { qty: e.target.value })}
                    placeholder="0.000"
                    aria-label={`Quantity (g) row ${index + 1}`}
                    style={fieldStyle}
                  />
                  {alloyLocked && Array.isArray(row.compositionParts) && row.compositionParts.length ? (
                    <div
                      aria-label={`Purity row ${index + 1}`}
                      title={row.purityValue != null
                        ? `Post Mix share (finished fine gold ${row.purityValue}%)`
                        : 'Post Mix Gold / Copper share'}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        alignItems: 'stretch',
                        minWidth: 0,
                      }}
                    >
                      {row.compositionParts.map((part) => (
                        <span
                          key={`${part.label}-${part.shareText || part.share}`}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-end',
                            padding: '3px 8px',
                            borderRadius: 6,
                            border: '1px solid #E2E8F0',
                            background: part.label === 'finished' ? '#FFFBEB' : '#F8FAFC',
                            color: C.t2,
                            lineHeight: 1.15,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 800, color: C.t1, fontVariantNumeric: 'tabular-nums' }}>
                            {part.shareText != null ? part.shareText : part.share}
                          </span>
                          <span style={{ fontSize: 9, fontWeight: 700, color: '#94A3B8', textTransform: 'lowercase' }}>
                            {part.label}
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={row.purity}
                      disabled={Boolean(busyId) || alloyLocked}
                      readOnly={alloyLocked}
                      onChange={(e) => updateMetalOutLine(index, { purity: e.target.value })}
                      placeholder="e.g. 91.6"
                      aria-label={`Purity row ${index + 1}`}
                      style={alloyLocked ? lockedStyle : fieldStyle}
                    />
                  )}
                  <input
                    value={row.time}
                    disabled={Boolean(busyId)}
                    onChange={(e) => updateMetalOutLine(index, { time: e.target.value })}
                    placeholder="HH:MM"
                    aria-label={`Time row ${index + 1}`}
                    style={{
                      ...fieldStyle,
                      background: '#F3F4F6',
                      borderColor: '#E5E7EB',
                      color: C.t2,
                    }}
                  />
                  {alloyLocked ? (
                    <span aria-hidden style={{ width: 36 }} />
                  ) : (
                    <button
                      type="button"
                      className={B.ghost}
                      disabled={Boolean(busyId) || metalOutLines.length <= 1}
                      onClick={() => setMetalOutLines((rows) => rows.filter((_, i) => i !== index))}
                      aria-label="Remove line"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )
            })}

            {(() => {
              const overallGross = metalOutLines.reduce((sum, row) => sum + (Number(row.qty) || 0), 0)
              return overallGross > 0 ? (
                <div style={{
                  marginTop: 4,
                  marginBottom: 4,
                  fontSize: 13,
                  fontWeight: 800,
                  color: C.t1,
                  textAlign: 'right',
                  fontVariantNumeric: 'tabular-nums',
                }}
                >
                  Overall Gross: {overallGross.toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                </div>
              ) : null
            })()}

            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={B.ghost}
                disabled={Boolean(busyId) || metalOutLines.length >= 8 || !metalCatalog.length}
                title={!metalCatalog.length ? 'No inventory products loaded' : 'Add another created metal'}
                onClick={() => setMetalOutLines((rows) => [...rows, { ...blankMetalOutLine(), time: clockNow() }])}
              >
                + Add metal
              </button>
              <button
                type="button"
                className={B.pri}
                disabled={Boolean(busyId)}
                onClick={submitMetalOut}
              >
                {busyId === metalOutJob.id ? 'Sending…' : 'Send Metal Out'}
              </button>
            </div>
            {localError ? (
              <p role="alert" style={{ color: C.red, fontSize: 12, fontWeight: 600, marginTop: 8 }}>{localError}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {addMetalJob ? (
        <div
          role="dialog"
          aria-label={`Add metal ${addMetalJob.mixCode || 'mix'}`}
          style={{
            position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={() => closeAddMetal()}
          onKeyDown={(e) => { if (e.key === 'Escape') closeAddMetal() }}
        >
          <div
            style={{
              width: 'min(440px, 100%)', background: '#fff', borderRadius: 14, padding: 16,
              border: `1px solid ${C.border}`, boxShadow: '0 18px 40px rgba(15,23,42,.2)',
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div>
                <strong style={{ color: C.t1 }}>Add metal · {addMetalJob.mixCode || 'MIX'}</strong>
                <div style={{ fontSize: 12, color: C.t4, marginTop: 2 }}>
                  Vault Room · {Number(addMetalJob.targetGross || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                  {addMetalJob.finishedProductName ? ` · ${addMetalJob.finishedProductName}` : ''}
                </div>
              </div>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={() => closeAddMetal()}>Close</button>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3, marginBottom: 10 }}>
              Metal (created stock product)
              <select
                value={addMetalProductId}
                disabled={Boolean(busyId)}
                onChange={(e) => onPickAddMetalProduct(e.target.value)}
                style={{
                  height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                  background: C.inp, fontWeight: 600,
                }}
              >
                <option value="">Select metal…</option>
                {groupMetalOutSelectOptions(metalCatalog).map((group) => (
                  <optgroup key={group.key} label={group.label}>
                    {group.items.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3, marginBottom: 10 }}>
              Gross (g)
              <input
                type="number"
                min="0"
                step="0.001"
                value={addMetalGross}
                disabled={Boolean(busyId)}
                onChange={(e) => setAddMetalGross(e.target.value)}
                style={{
                  height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                  background: C.inp, fontWeight: 600,
                }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
              Purity
              <input
                type="number"
                min="0"
                max="1"
                step="0.0001"
                value={addMetalPurity}
                disabled={Boolean(busyId)}
                onChange={(e) => setAddMetalPurity(e.target.value)}
                placeholder="e.g. 1"
                title="Same as Gold Alloy Post Mix — fraction (1 = fine), not percent"
                style={{
                  height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                  background: C.inp, fontWeight: 600,
                }}
              />
            </label>
            {localError ? (
              <p role="alert" style={{ color: C.red, fontSize: 12, fontWeight: 600, marginTop: 8 }}>{localError}</p>
            ) : null}
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className={B.pri}
                disabled={Boolean(busyId)}
                onClick={submitAddMetal}
              >
                {busyId === addMetalJob.id ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={() => closeAddMetal()}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {finishedJob ? (
        <div
          role="dialog"
          aria-label={`Transfer ${finishedJob.mixCode || 'mix'} to Finished Jewelry`}
          style={{
            position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={() => closeFinishedTransfer()}
          onKeyDown={(e) => { if (e.key === 'Escape') closeFinishedTransfer() }}
        >
          <div
            style={{
              background: '#fff', borderRadius: 12, width: '100%', maxWidth: 480,
              padding: 18, boxShadow: '0 20px 45px rgba(15,23,42,.25)',
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div>
                <strong style={{ color: C.t1 }}>To Finished Jewelry · {finishedJob.mixCode || 'MIX'}</strong>
                <div style={{ fontSize: 12, color: C.t4, marginTop: 2 }}>
                  Vault available: {Number(finishedJob.targetGross || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })} g
                  {finishedJob.karat ? ` · ${finishedJob.karat}K` : ''}
                </div>
              </div>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={() => closeFinishedTransfer()}>Close</button>
            </div>

            <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
              <button
                type="button"
                className={finishedMode === 'existing' ? B.pri : B.ghost}
                disabled={Boolean(busyId)}
                onClick={() => { setFinishedMode('existing'); setLocalError('') }}
              >
                Existing Product
              </button>
              <button
                type="button"
                className={finishedMode === 'new' ? B.pri : B.ghost}
                disabled={Boolean(busyId)}
                onClick={() => { setFinishedMode('new'); setLocalError('') }}
              >
                + Create New Product
              </button>
            </div>

            {finishedMode === 'existing' ? (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3, marginBottom: 10 }}>
                Inventory product (jewelry SKU, or mix product for vault remain only)
                <select
                  value={finishedProductId}
                  disabled={Boolean(busyId)}
                  onChange={(e) => setFinishedProductId(e.target.value)}
                  style={{
                    height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                    background: C.inp, fontWeight: 600,
                  }}
                >
                  <option value="">Select product…</option>
                  {inventoryProducts
                    .filter((p) => {
                      if (p.isDeleted) return false
                      const mixId = String(finishedJob.finishedProductId || '')
                      const id = String(p._id || p.id || '')
                      // Mix finished product stays selectable for same-product vault remain (+0).
                      if (mixId && id === mixId) return true
                      const type = String(p.type || '').toLowerCase()
                      const name = String(p.name || '')
                      if (type === 'wip') return false
                      if (/\bbalance\b/i.test(name) && /\balloy\b/i.test(name)) return false
                      if (/alloy\s*mix/i.test(name)) return false
                      return true
                    })
                    .slice()
                    .sort((a, b) => {
                      // Prefer the mix finished product (e.g. Balance 22K Alloy remain return) first.
                      const mixId = String(finishedJob.finishedProductId || '')
                      const aId = String(a._id || a.id || '')
                      const bId = String(b._id || b.id || '')
                      if (mixId && aId === mixId) return -1
                      if (mixId && bId === mixId) return 1
                      return String(a.name || '').localeCompare(String(b.name || ''))
                    })
                    .map((p) => {
                      const isMixProduct = String(p._id || p.id) === String(finishedJob.finishedProductId || '')
                      return (
                        <option key={p._id || p.id} value={p._id || p.id}>
                          {p.name}{p.sku ? ` (${p.sku})` : ''}
                          {isMixProduct ? ' · vault remain / same mix product' : ''}
                          {p.type === 'finished_good' ? ' · Finished' : ''}
                        </option>
                      )
                    })}
                </select>
              </label>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
                  Product Name
                  <input
                    type="text"
                    value={finishedNewName}
                    disabled={Boolean(busyId)}
                    onChange={(e) => setFinishedNewName(e.target.value)}
                    placeholder="e.g. 22K Gold Bangles"
                    style={{
                      height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                      background: C.inp, fontWeight: 600,
                    }}
                  />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
                    SKU (optional)
                    <input
                      type="text"
                      value={finishedNewSku}
                      disabled={Boolean(busyId)}
                      onChange={(e) => setFinishedNewSku(e.target.value)}
                      placeholder="e.g. FJ-22K-BGL"
                      style={{
                        height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                        background: C.inp, fontWeight: 600,
                      }}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
                    Category
                    <input
                      type="text"
                      value={finishedNewCategory}
                      disabled={Boolean(busyId)}
                      onChange={(e) => setFinishedNewCategory(e.target.value)}
                      placeholder="Finished Jewelry"
                      style={{
                        height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                        background: C.inp, fontWeight: 600,
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
                Transfer Weight (g)
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={finishedGross}
                  disabled={Boolean(busyId)}
                  onChange={(e) => setFinishedGross(e.target.value)}
                  style={{
                    height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                    background: C.inp, fontWeight: 600,
                  }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3 }}>
                Pieces (optional)
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={finishedPcs}
                  disabled={Boolean(busyId)}
                  onChange={(e) => setFinishedPcs(e.target.value)}
                  placeholder="0"
                  style={{
                    height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                    background: C.inp, fontWeight: 600,
                  }}
                />
              </label>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 700, color: C.t3, marginBottom: 10 }}>
              Note (optional)
              <input
                type="text"
                value={finishedNote}
                disabled={Boolean(busyId)}
                onChange={(e) => setFinishedNote(e.target.value)}
                placeholder="e.g. QC passed, ready for showroom"
                style={{
                  height: 36, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px',
                  background: C.inp, fontWeight: 600,
                }}
              />
            </label>

            {localError ? (
              <p role="alert" style={{ color: C.red, fontSize: 12, fontWeight: 600, marginTop: 8 }}>{localError}</p>
            ) : null}
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className={B.pri}
                disabled={Boolean(busyId)}
                onClick={submitFinishedTransfer}
              >
                {busyId === finishedJob.id ? 'Transferring…' : 'Transfer to Inventory'}
              </button>
              <button type="button" className={B.ghost} disabled={Boolean(busyId)} onClick={() => closeFinishedTransfer()}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
