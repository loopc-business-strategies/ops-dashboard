import { computeMarginMetricsRaw } from './metalMarginPolicy'
import { formatAmount } from '../../../utils/money'
import { isMarginPercentDisplayable } from './marginFormatters'

function fmtSigned(val, currencyCode) {
  const n = Number(val || 0)
  const formatted = formatAmount(Math.abs(n), { currencyCode })
  if (n > 0) return `+${formatted}`
  if (n < 0) return `-${formatted}`
  return formatted
}

function fmtMoney(val, currencyCode) {
  return formatAmount(val, { currencyCode })
}

function fmtPosition(val) {
  return Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
}

/**
 * Map a dashboard margin API row with optional live spot MTM recalc.
 * Mirrors mobile marginWidgetHelpers + metalMarginPolicy suppression rules.
 */
export function mapErpLiveMarginRow(row, nameKey, options = {}) {
  const goldPosition = Number(row?.goldPosition || 0)
  const silverPosition = Number(row?.silverPosition || 0)
  const goldValuationPosition = Number(row?.goldValuationPosition ?? goldPosition)
  const silverValuationPosition = Number(row?.silverValuationPosition ?? silverPosition)
  let rawNet = Number(row?.equity ?? row?.netCashFlow ?? 0)
  let marginAmount = Number(row?.marginAmount || 0)
  let rawExcess = Number(row?.marginExcess ?? (rawNet - marginAmount))
  let marginPercent = row?.marginPercent

  const goldPriceUSD = Number(options.goldPriceUSD || 0)
  const silverPriceUSD = Number(options.silverPriceUSD || 0)
  const marginLiveRecalc = Boolean(options.marginLiveRecalc)

  if (marginLiveRecalc && (goldPriceUSD > 0 || silverPriceUSD > 0)) {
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
    rawExcess = metrics.excess
    marginPercent = metrics.marginPercent
  }

  // Signed ledger equity — do not abs customer credit balances.
  const net = rawNet
  const excess = rawExcess
  const status = String(row?.status || (net > 0 ? 'POSITIVE' : net < 0 ? 'NEGATIVE' : 'NEUTRAL')).toUpperCase()
  const rawMargin = marginPercent ?? row?.marginPercent
  marginPercent = Number.isFinite(Number(rawMargin)) ? Number(rawMargin) : (marginAmount > 0 ? (net / marginAmount) * 100 : 0)

  const currencyCode = options.baseCurrencyCode || options.currencyCode || ''
  const partyName = String(row?.[nameKey] || row?.name || '').trim()
  const accountName = String(row?.description || '').trim()
  const accountCode = String(row?.accountCode || '').trim()
  return {
    name: accountName || partyName || '-',
    accountCode,
    description: accountName || partyName || '',
    equity: net,
    equityFmt: fmtSigned(net, currencyCode),
    status,
    marginAmount,
    marginAmountFmt: fmtMoney(marginAmount, currencyCode),
    excess,
    excessFmt: fmtSigned(excess, currencyCode),
    goldPosition,
    silverPosition,
    marginFmt: isMarginPercentDisplayable(marginPercent) ? `${Number(marginPercent).toFixed(2)} %` : '—',
    marginPercent,
  }
}

export { fmtPosition, fmtMoney, fmtSigned }
