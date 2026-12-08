import type { MarginRow } from '@/src/api/dashboard'
import { computeMarginMetricsRaw } from '@/src/utils/metalMarginPolicy'

/** Beyond this size the metal position is too small for Margin % to mean anything (equity over 1,000x the margin). */
export const MARGIN_PERCENT_DISPLAY_LIMIT = 100000

/** Treat display-rounded 0.00 as zero equity (hide from Home margins card). */
export const DASHBOARD_ZERO_EQUITY_EPS = 0.005
/** Treat display-rounded 0.0% as zero margin. */
export const DASHBOARD_ZERO_MARGIN_EPS = 0.05

export function hasNonZeroEquity(row: { equity?: number } | null | undefined, eps = DASHBOARD_ZERO_EQUITY_EPS) {
  return Math.abs(Number(row?.equity || 0)) >= eps
}

export function hasNonZeroMargin(
  row: { marginPercent?: number } | null | undefined,
  eps = DASHBOARD_ZERO_MARGIN_EPS,
) {
  return Math.abs(Number(row?.marginPercent || 0)) >= eps
}

export type MarginListSort =
  | { key: 'equity'; dir: 'desc' | 'asc' }
  | { key: 'margin'; dir: 'desc' | 'asc' }

/**
 * Home Margins card: hide equity ≈ 0 (zero margin % alone still shows if equity is real).
 * Equity sort: desc = positive→negative, asc = negative→positive.
 * Margin sort: desc/asc by margin %.
 */
export function filterAndSortDashboardMarginRows<T extends { equity?: number; marginPercent?: number; name?: string }>(
  rows: T[] | null | undefined,
  sort: MarginListSort | 'desc' | 'asc' = 'desc',
  options: { hideZeroMargin?: boolean } = {},
): T[] {
  const hideZeroMargin = Boolean(options.hideZeroMargin)
  const filtered = (rows || []).filter((row) => {
    if (!hasNonZeroEquity(row)) return false
    if (hideZeroMargin && !hasNonZeroMargin(row)) return false
    return true
  })
  const normalized: MarginListSort =
    typeof sort === 'string' ? { key: 'equity', dir: sort } : sort
  const dir = normalized.dir === 'asc' ? 1 : -1
  filtered.sort((a, b) => {
    if (normalized.key === 'margin') {
      const av = Number.isFinite(Number(a?.marginPercent)) ? Number(a.marginPercent) : Number.NEGATIVE_INFINITY
      const bv = Number.isFinite(Number(b?.marginPercent)) ? Number(b.marginPercent) : Number.NEGATIVE_INFINITY
      if (av !== bv) return (av - bv) * dir
    } else {
      const av = Number(a?.equity || 0)
      const bv = Number(b?.equity || 0)
      if (av !== bv) return (av - bv) * dir
    }
    return String(a?.name || '').localeCompare(String(b?.name || ''))
  })
  return filtered
}

export function formatMarginPercent(value: number | null | undefined, decimals = 1): string {
  const pct = Number(value)
  if (value === null || value === undefined || !Number.isFinite(pct) || Math.abs(pct) >= MARGIN_PERCENT_DISPLAY_LIMIT) return '—'
  return `${pct.toFixed(decimals)}%`
}

export type MappedMarginRow = {
  name: string
  accountCode: string
  equity: number
  marginPercent: number
  goldPosition: number
  silverPosition: number
}

export function mapMarginRow(
  row: MarginRow,
  nameKey: 'customerName' | 'supplierName',
  options: {
    favorableCredit?: boolean
    goldPriceUSD?: number
    silverPriceUSD?: number
    liveRecalcEnabled?: boolean
    suppressMetalSpotMtm?: boolean
    marginRatePercent?: number | string
  } = {},
): MappedMarginRow {
  const goldPosition = Number(row?.goldPosition || 0)
  const silverPosition = Number(row?.silverPosition || 0)
  const goldValuationPosition = Number(row?.goldValuationPosition ?? goldPosition)
  const silverValuationPosition = Number(row?.silverValuationPosition ?? silverPosition)
  let rawNet = Number(row?.equity ?? row?.netCashFlow ?? 0)
  let marginAmount = Number(row?.marginAmount || 0)
  let marginPercent = row?.marginPercent

  const goldPriceUSD = Number(options.goldPriceUSD || 0)
  const silverPriceUSD = Number(options.silverPriceUSD || 0)
  const liveRecalcEnabled = Boolean(options.liveRecalcEnabled)

  if (liveRecalcEnabled && (goldPriceUSD > 0 || silverPriceUSD > 0)) {
    const frozenEquity = Number(row?.equity ?? row?.netCashFlow ?? 0)
    const frozenReval = Number(row?.marginRevaluation ?? 0)
    // equity = funds + revaluation ⇒ funds = equity - revaluation
    const totalFunds = frozenEquity - frozenReval
    const suppressMetalSpotMtm = Boolean(options.suppressMetalSpotMtm ?? row?.suppressMetalSpotMtm)
    const metrics = computeMarginMetricsRaw({
      totalFunds,
      goldPosition: goldValuationPosition,
      silverPosition: silverValuationPosition,
      goldPrice: goldPriceUSD,
      silverPrice: silverPriceUSD,
      suppressMetalSpotMtm,
      revaluationOverride: suppressMetalSpotMtm ? frozenReval : null,
      fundsMode: 'asIs',
      marginRatePercent: options.marginRatePercent ?? row?.marginRatePercent,
    })
    rawNet = metrics.equity
    marginAmount = metrics.margin
    marginPercent = metrics.marginPercent
  }

  // Signed ledger equity — do not abs customer credit balances.
  const net = rawNet
  const rawMargin = marginPercent ?? row?.marginPercent
  const resolvedMarginPercent = Number.isFinite(Number(rawMargin))
    ? Number(rawMargin)
    : marginAmount > 0
      ? (Math.abs(net) / marginAmount) * 100
      : 0

  const partyName = String(row?.[nameKey] || row?.name || '').trim()
  const accountName = String(row?.description || '').trim()
  const accountCode = String(row?.accountCode || '').trim()
  // Prefer ledger account name so codes like 1323 / "UZ EMP ADVANCE" are findable.
  const name = accountName || partyName || '-'

  return {
    name,
    accountCode,
    equity: net,
    marginPercent: resolvedMarginPercent,
    goldPosition,
    silverPosition,
  }
}
