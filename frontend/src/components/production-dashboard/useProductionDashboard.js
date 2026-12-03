import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { productionControlApi } from '../../api/productionControl'
import { mgFloorBatchEntriesApi } from '../../api/mgFloorBatchEntries'
import { mgFloorAttendanceApi } from '../../api/mgFloorAttendance'
import hrAPI from '../../api/hr'
import { useAuth } from '../../context/AuthContext'
import { getTenantBranding } from '../../config/tenantBranding'
import { buildDashboardModel, dayKey, addDays } from './buildDashboardModel'
import { applyLoopcOpsEntriesToModel } from './applyLoopcOpsEntries'
import { matchDashboardDeptKey } from './departmentConfig'
import {
  floorLoadErrorMessage,
  hasFloorLoadSignal,
  opsEntriesPublishPatch,
  settleApi,
} from './opsPayload'
import { subscribeRealtimeEvents } from '../../utils/realtimeEventsBus'

export {
  floorLoadErrorMessage,
  hasFloorLoadSignal,
  opsEntriesPublishPatch,
  settleApi,
} from './opsPayload'

function attendanceRowsFrom(attendanceRes) {
  if (!attendanceRes) return null
  const rows = attendanceRes.attendance
    || attendanceRes.rows
    || (Array.isArray(attendanceRes) ? attendanceRes : null)
  return Array.isArray(rows) ? rows : null
}

/** Unique OPEN tablet logins — matches MG Floor tablet "Employees - N". */
export function countOpenFloorAttendance(attendanceRes) {
  const rows = attendanceRowsFrom(attendanceRes)
  if (!rows) return null
  const ids = new Set()
  for (const row of rows) {
    if (String(row.status || 'OPEN').toUpperCase() === 'CLOSED') continue
    const key = String(row.userId || row.name || '').trim()
    if (key) ids.add(key)
  }
  return ids.size
}

/**
 * OPEN tablet logins grouped by dashboard department key.
 * @returns {Record<string, number>|null}
 */
export function summarizeOpenFloorAttendanceByDept(attendanceRes) {
  const rows = attendanceRowsFrom(attendanceRes)
  if (!rows) return null
  const byDept = new Map()
  for (const row of rows) {
    if (String(row.status || 'OPEN').toUpperCase() === 'CLOSED') continue
    const deptKey = matchDashboardDeptKey(row.floorDepartment)
    if (!deptKey) continue
    const userKey = String(row.userId || row.name || '').trim()
    if (!userKey) continue
    if (!byDept.has(deptKey)) byDept.set(deptKey, new Set())
    byDept.get(deptKey).add(userKey)
  }
  const out = {}
  for (const [key, set] of byDept.entries()) out[key] = set.size
  return out
}

function patchDeptCardsWithAttendance(cards, byDept) {
  if (!Array.isArray(cards)) return cards
  return cards.map((c) => ({
    ...c,
    employeeCount: byDept[c.key] ?? 0,
  }))
}

function fetchOpenFloorAttendance(signal) {
  return settleApi(
    'mg-floor/attendance',
    mgFloorAttendanceApi.list({ status: 'OPEN', limit: 500 }, { signal }),
  )
}

function attendancePayload(attendanceRes) {
  if (!attendanceRes) return {}
  const floorAttendanceOpenCount = countOpenFloorAttendance(attendanceRes)
  return {
    floorAttendanceOpen: attendanceRes,
    ...(floorAttendanceOpenCount != null ? { floorAttendanceOpenCount } : {}),
  }
}

/** Sum department-performance rows into a period totals object. */
export function summarizeDeptPerf(res) {
  const rows = res?.rows || res?.report?.rows || []
  if (!Array.isArray(rows) || !rows.length) return null
  const totals = rows.reduce(
    (acc, r) => {
      const weightOut = Number(r.weight) || 0
      const loss = Number(r.loss) || 0
      const scrap = Number(r.scrap) || 0
      acc.jobs += Number(r.jobs) || 0
      acc.completed += Number(r.completed) || 0
      acc.pending += Number(r.pending) || 0
      acc.weightOut += weightOut
      acc.scrap += scrap
      acc.loss += loss
      acc.weightIn += weightOut + loss + scrap
      return acc
    },
    { jobs: 0, completed: 0, pending: 0, weightIn: 0, weightOut: 0, scrap: 0, loss: 0 },
  )
  return totals
}

function rangeDates(fromOffsetDays, lengthDays) {
  const end = addDays(new Date(), -fromOffsetDays)
  const start = addDays(end, -(lengthDays - 1))
  return {
    fromDate: dayKey(start),
    toDate: dayKey(end),
  }
}

function monthRanges() {
  const now = new Date()
  const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0)
  const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1)
  return {
    thisMonth: { fromDate: dayKey(thisMonthStart), toDate: dayKey(now) },
    lastMonth: { fromDate: dayKey(lastMonthStart), toDate: dayKey(lastMonthEnd) },
  }
}

function errMsg(err, fallback) {
  return err?.response?.data?.message || err?.message || fallback
}

const PRIOR_OPS_PAGE_SIZE = 500
const PRIOR_OPS_MAX_PAGES = 4

/** LoopC prior-days ops entries (up to yesterday), paged past the API's 500-row cap. */
async function fetchPriorOpsEntries(signal) {
  const dateTo = dayKey(addDays(new Date(), -1))
  const entries = []
  for (let page = 0; page < PRIOR_OPS_MAX_PAGES; page += 1) {
    const res = await settleApi(
      `operations-entries-prior:p${page}`,
      productionControlApi.listOperationsEntries(
        { dateTo, limit: PRIOR_OPS_PAGE_SIZE, skip: page * PRIOR_OPS_PAGE_SIZE },
        { signal },
      ),
    )
    if (!res) return page === 0 ? null : { entries }
    const rows = res.entries || res.items || []
    if (Array.isArray(rows)) entries.push(...rows)
    if (!res.hasMore || signal?.aborted) break
  }
  return { entries }
}

/**
 * MG prior-days workbook rows (up to yesterday), same paged fetch as LoopC.
 * Needed so still-open gold-alloy paths (e.g. BMG from several days ago) reach
 * carry-over and show Metal IN/OUT/Loss on every department — not only the LIVE chip.
 */
function fetchMgPriorOpsEntries(signal) {
  return fetchPriorOpsEntries(signal)
}

/**
 * Progressive Production Dashboard loader + floor actions.
 */
export function useProductionDashboard({ refreshMs = 240000 } = {}) {
  const { company, user } = useAuth()
  const tenantKey = String(
    getTenantBranding(user?.company || company)?.key
    || user?.company
    || company
    || '',
  ).trim().toLowerCase()
  const isLoopc = tenantKey === 'loopc'
  // MG: today's workbook rows (filled by approved MG Floor batches) drive the cards and KPIs.
  const isMg = tenantKey === 'mg'
  const usesWorkbook = isLoopc || isMg
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [model, setModel] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [connection, setConnection] = useState('OFFLINE')
  const [periodLoading, setPeriodLoading] = useState({ month: false })
  const [stockLedger, setStockLedger] = useState([])
  const [stockLedgerLoading, setStockLedgerLoading] = useState(false)
  const [metalMovements, setMetalMovements] = useState([])
  const [selectedDeptKey, setSelectedDeptKey] = useState(null)
  const [selectedBatchId, setSelectedBatchId] = useState(null)
  const [batchDetail, setBatchDetail] = useState(null)
  const [deptDetail, setDeptDetail] = useState(null)
  const abortRef = useRef(null)
  const softTimerRef = useRef(null)
  const payloadRef = useRef({})
  const monthLoadedRef = useRef(false)

  const assemble = useCallback((payload) => {
    const me = payload.meRes
      ? { ...(payload.meRes.user || {}), productionRole: payload.meRes.productionRole || payload.meRes.user?.productionRole }
      : user
    const passes = payload.passesRes?.passes || payload.passesRes?.data || (Array.isArray(payload.passesRes) ? payload.passesRes : [])
    const processes = payload.processesRes?.processes || payload.processesRes?.data || (Array.isArray(payload.processesRes) ? payload.processesRes : [])
    const movements = payload.metalMovements
      || payload.movementsRes?.movements
      || (Array.isArray(payload.movementsRes) ? payload.movementsRes : [])
    const base = buildDashboardModel({
      summaryRes: payload.summaryRes,
      boardRes: payload.boardRes,
      widgetsRes: payload.widgetsRes,
      flowRes: payload.flowRes,
      deptsRes: payload.deptsRes,
      shiftRes: payload.shiftRes,
      floorSessions: payload.floorSessions,
      todayReport: payload.todayReport,
      yesterdayReport: payload.yesterdayReport,
      weekReports: [],
      lastWeekReports: [],
      monthReports: [],
      lastMonthReports: [],
      weekSummary: payload.weekSummary || null,
      lastWeekSummary: payload.lastWeekSummary || null,
      monthSummary: payload.monthSummary || null,
      lastMonthSummary: payload.lastMonthSummary || null,
      employees: payload.employeesRes,
      passes,
      processes,
      me,
      stockOverview: payload.stockOverview,
      alertsRes: payload.alertsRes,
      weightVarianceRes: payload.weightVarianceRes,
      metalMovements: movements,
    })
    let model = base
    if (usesWorkbook) {
      model = applyLoopcOpsEntriesToModel(
        base,
        payload.opsEntries || [],
        payload.opsEntriesAll || null,
        {
          keepModelWhenEmpty: isMg,
          carryOverOpen: isMg,
          timeAverages: isMg ? payload.timeAverages || null : null,
          lossLimits: isMg ? payload.lossLimits || null : null,
          departmentManagers: isMg ? payload.departmentManagers || null : null,
        },
      )
    }
    // MG TV: prefer open tablet attendance for header + per-dept card counts
    // (Idle / no ops rows must not blank Employees while people are logged in).
    if (isMg && payload.floorAttendanceOpen != null) {
      const byDept = summarizeOpenFloorAttendanceByDept(payload.floorAttendanceOpen) || {}
      const n = payload.floorAttendanceOpenCount != null
        ? Number(payload.floorAttendanceOpenCount)
        : countOpenFloorAttendance(payload.floorAttendanceOpen)
      model = {
        ...model,
        deptCards: patchDeptCardsWithAttendance(model.deptCards, byDept),
        liveDeptCards: patchDeptCardsWithAttendance(model.liveDeptCards, byDept),
        ...(Number.isFinite(n) ? {
          compactKpis: {
            ...(model.compactKpis || {}),
            employees: n,
          },
          employeeKpi: {
            ...(model.employeeKpi || {}),
            total: n,
            active: n,
          },
        } : {}),
      }
    } else if (isMg && payload.floorAttendanceOpenCount != null) {
      const n = Number(payload.floorAttendanceOpenCount)
      if (Number.isFinite(n)) {
        model = {
          ...model,
          compactKpis: {
            ...(model.compactKpis || {}),
            employees: n,
          },
          employeeKpi: {
            ...(model.employeeKpi || {}),
            total: n,
            active: n,
          },
        }
      }
    }
    return model
  }, [user, usesWorkbook, isMg])

  const publish = useCallback((partial) => {
    payloadRef.current = { ...payloadRef.current, ...partial }
    setModel(assemble(payloadRef.current))
    setLastUpdated(new Date())
    if (partial.metalMovements || partial.movementsRes) {
      const moves = partial.metalMovements
        || partial.movementsRes?.movements
        || (Array.isArray(partial.movementsRes) ? partial.movementsRes : null)
      if (moves) setMetalMovements(moves)
    }
  }, [assemble])

  const refreshLedgerAndStock = useCallback(async (signal) => {
    setStockLedgerLoading(true)
    const [stockMoveRes, movementsRes, stockOverview, weightVarianceRes, floorSessions, alertsRes, passesRes] = await Promise.all([
      productionControlApi.reportStockMovement({ limit: 120 }, { signal }).catch(() => null),
      productionControlApi.listMovements({ limit: 80 }, { signal }).catch(() => null),
      productionControlApi.getStockOverview({ signal }).catch(() => null),
      productionControlApi.reportWeightVariance({ limit: 100 }, { signal }).catch(() => null),
      productionControlApi.listFloorSessions({ status: 'OPEN' }, { signal }).catch(() => null),
      productionControlApi.listAlerts({ limit: 20, status: 'OPEN' }, { signal }).catch(() => null),
      productionControlApi.listPasses({ limit: 50 }, { signal }).catch(() => null),
    ])
    if (signal?.aborted) return
    const ledger = stockMoveRes?.report?.ledger || stockMoveRes?.ledger || []
    setStockLedger(Array.isArray(ledger) ? ledger : [])
    setStockLedgerLoading(false)
    publish({
      stockOverview,
      weightVarianceRes,
      floorSessions,
      alertsRes,
      passesRes,
      movementsRes,
      metalMovements: movementsRes?.movements || [],
    })
  }, [publish])

  const loadCore = useCallback(async ({ soft = false } = {}) => {
    if (abortRef.current) abortRef.current.abort()
    const ac = new AbortController()
    abortRef.current = ac
    if (!soft) {
      setLoading(true)
      setError(null)
    }
    try {
      const today = dayKey()
      let opsEntriesRes = null
      let opsEntriesAllRes = null
      let floorAttendanceRes = null
      const failedCritical = []

      // Phase A: critical workbook + attendance BEFORE PCC live-floor stampede.
      if (usesWorkbook || isMg) {
        const phaseA = []
        if (usesWorkbook) {
          phaseA.push(
            settleApi(
              'operations-entries',
              productionControlApi.listOperationsEntries(
                { date: today, limit: 500 },
                { signal: ac.signal },
              ),
            ),
          )
          phaseA.push(
            isMg ? fetchMgPriorOpsEntries(ac.signal) : fetchPriorOpsEntries(ac.signal),
          )
        }
        if (isMg) phaseA.push(fetchOpenFloorAttendance(ac.signal))

        const phaseAResults = await Promise.all(phaseA)
        if (ac.signal.aborted) return

        let idx = 0
        if (usesWorkbook) {
          opsEntriesRes = phaseAResults[idx++]
          opsEntriesAllRes = phaseAResults[idx++]
        }
        if (isMg) floorAttendanceRes = phaseAResults[idx++]

        // One late retry for still-null critical calls (transient / prior contention).
        const retryJobs = []
        if (usesWorkbook && opsEntriesRes == null) {
          retryJobs.push(
            settleApi(
              'operations-entries:retry',
              productionControlApi.listOperationsEntries(
                { date: today, limit: 500 },
                { signal: ac.signal },
              ),
            ),
          )
        }
        if (usesWorkbook && opsEntriesAllRes == null) {
          retryJobs.push(
            isMg ? fetchMgPriorOpsEntries(ac.signal) : fetchPriorOpsEntries(ac.signal),
          )
        }
        if (isMg && floorAttendanceRes == null) {
          retryJobs.push(fetchOpenFloorAttendance(ac.signal))
        }
        if (retryJobs.length) {
          const retryResults = await Promise.all(retryJobs)
          if (ac.signal.aborted) return
          let r = 0
          if (usesWorkbook && opsEntriesRes == null) opsEntriesRes = retryResults[r++]
          if (usesWorkbook && opsEntriesAllRes == null) opsEntriesAllRes = retryResults[r++]
          if (isMg && floorAttendanceRes == null) floorAttendanceRes = retryResults[r++]
        }

        if (usesWorkbook && opsEntriesRes == null) failedCritical.push('operations-entries')
        if (usesWorkbook && opsEntriesAllRes == null) failedCritical.push('operations-entries-prior')
        if (isMg && floorAttendanceRes == null) failedCritical.push('mg-floor/attendance')

        publish({
          ...(usesWorkbook ? opsEntriesPublishPatch(opsEntriesRes, opsEntriesAllRes) : {}),
          ...(isMg ? attendancePayload(floorAttendanceRes) : {}),
        })

        const criticalSignal = hasFloorLoadSignal({
          summaryRes: null,
          boardRes: null,
          widgetsRes: null,
          opsEntriesRes,
          opsEntriesAllRes,
          floorAttendanceRes: isMg ? floorAttendanceRes : null,
          isMg,
        })
        if (criticalSignal) setError(null)
        else setError(floorLoadErrorMessage(failedCritical))
        if (!soft) setLoading(false)
      }

      // Phase B: secondary PCC / stock / managers (must not starve critical floor data).
      const [
        summaryRes,
        boardRes,
        widgetsRes,
        shiftRes,
        flowRes,
        todayReport,
        meRes,
        yesterdayReport,
        deptsRes,
        floorSessions,
        employeesRes,
        passesRes,
        processesRes,
        stockOverview,
        alertsRes,
        weightVarianceRes,
        movementsRes,
        timeAveragesRes,
        lossLimitsRes,
        departmentManagersRes,
      ] = await Promise.all([
        settleApi('live-floor/summary', productionControlApi.getLiveFloorSummary({ signal: ac.signal })),
        settleApi('live-floor/board', productionControlApi.getLiveFloorBoard({ signal: ac.signal })),
        settleApi('live-floor/widgets', productionControlApi.getLiveFloorWidgets({ signal: ac.signal })),
        settleApi('current-shift', productionControlApi.getCurrentShift({ signal: ac.signal })),
        settleApi('flow', productionControlApi.getFlow({ signal: ac.signal })),
        settleApi('report-daily', productionControlApi.reportDaily({ date: today }, { signal: ac.signal })),
        settleApi('production-me', productionControlApi.me({ signal: ac.signal })),
        settleApi(
          'report-daily-yesterday',
          productionControlApi.reportDaily({ date: dayKey(addDays(new Date(), -1)) }, { signal: ac.signal }),
        ),
        settleApi('departments', productionControlApi.listDepartments({ signal: ac.signal })),
        settleApi(
          'floor-sessions',
          productionControlApi.listFloorSessions({ status: 'OPEN' }, { signal: ac.signal }),
        ),
        settleApi('hr-employees', hrAPI.getEmployees()),
        settleApi('passes', productionControlApi.listPasses({ limit: 50 }, { signal: ac.signal })),
        settleApi('processes', productionControlApi.listProcesses({ limit: 50 }, { signal: ac.signal })),
        settleApi('stock-overview', productionControlApi.getStockOverview({ signal: ac.signal })),
        settleApi(
          'alerts',
          productionControlApi.listAlerts({ limit: 20, status: 'OPEN' }, { signal: ac.signal }),
        ),
        settleApi(
          'weight-variance',
          productionControlApi.reportWeightVariance({ limit: 100 }, { signal: ac.signal }),
        ),
        settleApi('movements', productionControlApi.listMovements({ limit: 80 }, { signal: ac.signal })),
        isMg ? settleApi('mg-time-averages', mgFloorBatchEntriesApi.timeAverages()) : null,
        isMg ? settleApi('mg-loss-limits', mgFloorBatchEntriesApi.lossLimits()) : null,
        isMg ? settleApi('mg-department-managers', mgFloorBatchEntriesApi.departmentManagers()) : null,
      ])
      if (ac.signal.aborted) return

      publish({
        summaryRes,
        boardRes,
        widgetsRes,
        shiftRes,
        flowRes,
        todayReport,
        meRes,
        ...(timeAveragesRes?.averages ? { timeAverages: timeAveragesRes.averages } : {}),
        ...(lossLimitsRes?.limits ? { lossLimits: lossLimitsRes.limits } : {}),
        ...(departmentManagersRes?.managers ? { departmentManagers: departmentManagersRes.managers } : {}),
        yesterdayReport,
        deptsRes,
        floorSessions,
        employeesRes,
        passesRes,
        processesRes,
        stockOverview,
        alertsRes,
        weightVarianceRes,
        movementsRes,
        metalMovements: movementsRes?.movements || [],
      })

      // Clear Partial data only on real floor signal (ops / attendance / live-floor) — never stock alone.
      const payload = payloadRef.current || {}
      const floorSignal = hasFloorLoadSignal({
        summaryRes: payload.summaryRes ?? summaryRes,
        boardRes: payload.boardRes ?? boardRes,
        widgetsRes: payload.widgetsRes ?? widgetsRes,
        opsEntriesRes: payload.opsEntries != null ? { entries: payload.opsEntries } : opsEntriesRes,
        opsEntriesAllRes: payload.opsEntriesAll != null ? { entries: payload.opsEntriesAll } : opsEntriesAllRes,
        floorAttendanceRes: isMg ? (payload.floorAttendanceOpen ?? floorAttendanceRes) : null,
        isMg,
      })
      if (floorSignal) setError(null)
      else if (!(usesWorkbook || isMg)) setError(floorLoadErrorMessage(['live-floor']))
      if (!soft && !(usesWorkbook || isMg)) setLoading(false)

      setStockLedgerLoading(true)
      const stockMoveRes = await settleApi(
        'stock-movement',
        productionControlApi.reportStockMovement({ limit: 120 }, { signal: ac.signal }),
      )
      if (!ac.signal.aborted) {
        const ledger = stockMoveRes?.report?.ledger || stockMoveRes?.ledger || []
        setStockLedger(Array.isArray(ledger) ? ledger : [])
        setStockLedgerLoading(false)
      }

      const thisWeekRange = rangeDates(0, 7)
      const lastWeekRange = rangeDates(7, 7)
      const [thisWeekPerf, lastWeekPerf] = await Promise.all([
        settleApi(
          'dept-perf-week',
          productionControlApi.reportDepartmentPerformance(thisWeekRange, { signal: ac.signal }),
        ),
        settleApi(
          'dept-perf-last-week',
          productionControlApi.reportDepartmentPerformance(lastWeekRange, { signal: ac.signal }),
        ),
      ])
      if (ac.signal.aborted) return
      publish({
        weekSummary: summarizeDeptPerf(thisWeekPerf),
        lastWeekSummary: summarizeDeptPerf(lastWeekPerf),
      })
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED' || ac.signal.aborted) return
      setError(err?.response?.data?.message || err?.message || 'Failed to load Production Dashboard')
      if (!soft) setLoading(false)
    }
  }, [publish, isLoopc, isMg, usesWorkbook])

  const softRefreshFloor = useCallback(async () => {
    const ac = new AbortController()
    try {
      // Critical floor data first so soft polls do not starve ops/attendance behind live-floor.
      let opsEntriesRes = null
      let opsEntriesAllRes = null
      let floorAttendanceRes = null
      if (usesWorkbook || isMg) {
        const critical = []
        if (usesWorkbook) {
          critical.push(
            settleApi(
              'soft:operations-entries',
              productionControlApi.listOperationsEntries(
                { date: dayKey(), limit: 500 },
                { signal: ac.signal },
              ),
            ),
          )
          critical.push(
            isMg ? fetchMgPriorOpsEntries(ac.signal) : fetchPriorOpsEntries(ac.signal),
          )
        }
        if (isMg) critical.push(fetchOpenFloorAttendance(ac.signal))
        const criticalResults = await Promise.all(critical)
        let i = 0
        if (usesWorkbook) {
          opsEntriesRes = criticalResults[i++]
          opsEntriesAllRes = criticalResults[i++]
        }
        if (isMg) floorAttendanceRes = criticalResults[i++]
        publish({
          ...(usesWorkbook ? opsEntriesPublishPatch(opsEntriesRes, opsEntriesAllRes) : {}),
          ...(isMg ? attendancePayload(floorAttendanceRes) : {}),
        })
      }

      const [summaryRes, boardRes, widgetsRes, shiftRes] = await Promise.all([
        settleApi('soft:live-floor/summary', productionControlApi.getLiveFloorSummary({ signal: ac.signal })),
        settleApi('soft:live-floor/board', productionControlApi.getLiveFloorBoard({ signal: ac.signal })),
        settleApi('soft:live-floor/widgets', productionControlApi.getLiveFloorWidgets({ signal: ac.signal })),
        settleApi('soft:current-shift', productionControlApi.getCurrentShift({ signal: ac.signal })),
      ])
      publish({
        ...(summaryRes != null ? { summaryRes } : {}),
        ...(boardRes != null ? { boardRes } : {}),
        ...(widgetsRes != null ? { widgetsRes } : {}),
        ...(shiftRes != null ? { shiftRes } : {}),
      })

      const payload = payloadRef.current || {}
      if (hasFloorLoadSignal({
        summaryRes: payload.summaryRes,
        boardRes: payload.boardRes,
        widgetsRes: payload.widgetsRes,
        opsEntriesRes: payload.opsEntries != null ? { entries: payload.opsEntries } : null,
        opsEntriesAllRes: payload.opsEntriesAll != null ? { entries: payload.opsEntriesAll } : null,
        floorAttendanceRes: isMg ? payload.floorAttendanceOpen : null,
        isMg,
      })) {
        setError(null)
      }
    } catch (err) {
      console.warn('[pd-floor]', {
        label: 'softRefreshFloor',
        message: err?.message || 'soft refresh failed',
      })
    }
  }, [publish, isLoopc, isMg, usesWorkbook])

  const softRefreshStock = useCallback(async () => {
    try {
      const stockOverview = await productionControlApi.getStockOverview().catch(() => null)
      if (stockOverview) publish({ stockOverview })
    } catch {
      /* ignore soft stock refresh errors */
    }
  }, [publish])

  const afterWrite = useCallback(async () => {
    await softRefreshFloor()
    await refreshLedgerAndStock()
  }, [softRefreshFloor, refreshLedgerAndStock])

  const withAction = useCallback(async (fn) => {
    setActionBusy(true)
    setActionError(null)
    try {
      const result = await fn()
      await afterWrite()
      return result
    } catch (err) {
      const message = errMsg(err, 'Action failed')
      setActionError(message)
      throw err
    } finally {
      setActionBusy(false)
    }
  }, [afterWrite])

  const selectBatch = useCallback(async (batchId) => {
    setSelectedBatchId(batchId || null)
    setBatchDetail(null)
    if (!batchId) return null
    try {
      const [batchRes, traceRes] = await Promise.all([
        productionControlApi.getBatch(batchId).catch(() => null),
        productionControlApi.getTraceability({ batchId }).catch(() => null),
      ])
      const batch = batchRes?.batch || batchRes
      const detail = {
        batch,
        trace: traceRes?.trace || traceRes?.report || traceRes || null,
        movements: (metalMovements || []).filter(
          (m) => String(m.batchId) === String(batchId)
            || String(m.batchNumber) === String(batch?.batchNumber || ''),
        ),
      }
      setBatchDetail(detail)
      return detail
    } catch (err) {
      setActionError(errMsg(err, 'Failed to load batch'))
      return null
    }
  }, [metalMovements])

  const viewDepartment = useCallback(async (deptKey) => {
    if (!deptKey) {
      setDeptDetail(null)
      return null
    }
    setSelectedDeptKey(deptKey)
    try {
      const res = await productionControlApi.getDepartment(deptKey).catch(() => null)
      const detail = res?.department || res || { key: deptKey }
      setDeptDetail(detail)
      return detail
    } catch (err) {
      setActionError(errMsg(err, 'Failed to load department'))
      return null
    }
  }, [])

  const actions = useMemo(() => ({
    selectDepartment: (key) => {
      setSelectedDeptKey(key || null)
      if (!key) setDeptDetail(null)
    },
    clearDepartment: () => {
      setSelectedDeptKey(null)
      setDeptDetail(null)
    },
    viewDepartment,
    selectBatch,
    metalTransfer: ({ batchId, fromDepartment, toDepartment, weight, receiveWeight, mode }) => withAction(async () => {
      if (mode === 'receive' || mode === 'in') {
        const open = (payloadRef.current.passesRes?.passes || [])
          .find((p) => {
            const st = String(p.status || '').toUpperCase()
            if (!['ISSUED', 'IN_TRANSIT', 'APPROVED'].includes(st)) return false
            if (batchId && String(p.batchId) !== String(batchId)) return false
            if (toDepartment && String(p.toDepartment || '').toLowerCase() !== String(toDepartment).toLowerCase()) return false
            return true
          })
        if (!open?._id && !open?.id) throw new Error('No open pass to receive for this department/batch')
        const passId = open._id || open.id
        return productionControlApi.receivePass(passId, {
          receivedWeight: Number(receiveWeight ?? weight),
        })
      }
      const { pass } = await productionControlApi.createPass({
        batchId,
        fromDepartment: fromDepartment || undefined,
        toDepartment,
        weight: Number(weight),
      })
      const passId = pass._id || pass.id
      try {
        await productionControlApi.approvePass(passId)
      } catch {
        /* approve may already be done or not required for role */
      }
      await productionControlApi.issuePass(passId, {})
      return pass
    }),
    receiveOpenPass: ({ passId, receivedWeight }) => withAction(async () => (
      productionControlApi.receivePass(passId, { receivedWeight: Number(receivedWeight) })
    )),
    operatorIn: ({ employeeId } = {}) => withAction(async () => (
      productionControlApi.floorLogin({ employeeId: employeeId || undefined })
    )),
    operatorOut: () => withAction(async () => (
      productionControlApi.floorLogout({})
    )),
    issueMetal: ({ batchId, inventoryItemId, weight, purpose }) => withAction(async () => (
      productionControlApi.issueFromVault(batchId, {
        inventoryItemId: inventoryItemId || undefined,
        weight: Number(weight),
        purpose: purpose || 'Dashboard vault issue',
      })
    )),
    createBatchForIssue: ({ metalType, purity, targetWeight, inventoryItemId }) => withAction(async () => (
      productionControlApi.createBatch({
        metalType: metalType || 'Gold',
        purity: purity || '',
        initialWeight: Number(targetWeight),
        inventoryItemId: inventoryItemId || undefined,
      })
    )),
    acknowledgeAlert: (id) => withAction(async () => productionControlApi.acknowledgeAlert(id)),
    resolveAlert: (id) => withAction(async () => productionControlApi.resolveAlert(id)),
    listAwaitingBatches: async () => {
      const res = await productionControlApi.listBatches({ status: 'AWAITING_ISSUE', limit: 40 }).catch(() => null)
      const created = await productionControlApi.listBatches({ status: 'CREATED', limit: 40 }).catch(() => null)
      const a = res?.batches || res?.data || []
      const b = created?.batches || created?.data || []
      const map = new Map()
      ;[...a, ...b].forEach((row) => map.set(String(row._id || row.id), row))
      return [...map.values()]
    },
  }), [withAction, viewDepartment, selectBatch])

  const ensurePeriod = useCallback(async (period) => {
    if (period !== 'month') return
    if (monthLoadedRef.current) return
    if (periodLoading.month) return
    setPeriodLoading((p) => ({ ...p, month: true }))
    try {
      const { thisMonth, lastMonth } = monthRanges()
      const [thisMonthPerf, lastMonthPerf] = await Promise.all([
        productionControlApi.reportDepartmentPerformance(thisMonth).catch(() => null),
        productionControlApi.reportDepartmentPerformance(lastMonth).catch(() => null),
      ])
      monthLoadedRef.current = true
      publish({
        monthSummary: summarizeDeptPerf(thisMonthPerf),
        lastMonthSummary: summarizeDeptPerf(lastMonthPerf),
      })
    } finally {
      setPeriodLoading((p) => ({ ...p, month: false }))
    }
  }, [periodLoading.month, publish])

  useEffect(() => {
    loadCore({ soft: false })
    return () => {
      if (abortRef.current) abortRef.current.abort()
    }
  }, [loadCore])

  useEffect(() => {
    if (!refreshMs || refreshMs < 5000) return undefined
    const id = setInterval(() => {
      softRefreshFloor()
      softRefreshStock()
    }, refreshMs)
    return () => clearInterval(id)
  }, [softRefreshFloor, softRefreshStock, refreshMs])

  useEffect(() => {
    let socket
    let cancelled = false
    ;(async () => {
      try {
        const { io } = await import('socket.io-client')
        const { API_ORIGIN } = await import('../../api/client')
        if (cancelled) return
        socket = io(`${API_ORIGIN}/production`, {
          withCredentials: true,
          transports: ['websocket', 'polling'],
          auth: { token: 'browser-session' },
          reconnection: true,
          reconnectionAttempts: Infinity,
        })
        socket.on('connect', () => {
          setConnection('LIVE')
          socket.emit('subscribe:tenant', company || user?.company || undefined)
        })
        socket.on('disconnect', () => setConnection('OFFLINE'))
        socket.io.on('reconnect_attempt', () => setConnection('RECONNECTING'))
        socket.io.on('reconnect', () => setConnection('LIVE'))
        socket.on('production:update', () => {
          if (softTimerRef.current) clearTimeout(softTimerRef.current)
          softTimerRef.current = setTimeout(() => softRefreshFloor(), 300)
        })
      } catch {
        setConnection('OFFLINE')
      }
    })()
    return () => {
      cancelled = true
      if (softTimerRef.current) clearTimeout(softTimerRef.current)
      try { socket?.disconnect() } catch { /* ignore */ }
    }
  }, [company, user?.company, softRefreshFloor])

  // Same nudge over SSE: on the hosted web app /socket.io is not proxied, /api/realtime/events is.
  useEffect(() => {
    if (!tenantKey) return undefined
    const unsubscribe = subscribeRealtimeEvents(tenantKey, 'production:update', () => {
      if (softTimerRef.current) clearTimeout(softTimerRef.current)
      softTimerRef.current = setTimeout(() => softRefreshFloor(), 300)
    })
    return () => {
      unsubscribe()
      if (softTimerRef.current) clearTimeout(softTimerRef.current)
    }
  }, [tenantKey, softRefreshFloor])

  return {
    loading,
    error,
    actionError,
    actionBusy,
    clearActionError: () => setActionError(null),
    model,
    lastUpdated,
    connection,
    periodLoading,
    stockLedger,
    stockLedgerLoading,
    metalMovements,
    selectedDeptKey,
    selectedBatchId,
    batchDetail,
    deptDetail,
    actions,
    ensurePeriod,
    refresh: () => {
      monthLoadedRef.current = false
      return loadCore({ soft: false })
    },
    softRefresh: () => softRefreshFloor(),
  }
}
