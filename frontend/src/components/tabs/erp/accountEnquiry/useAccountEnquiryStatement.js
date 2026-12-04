import { useMemo } from 'react'
import { toMoney, formatAmount } from '../../../../utils/money'
import { resolveEffectiveSpotPrices } from '../../../../utils/liveMetalRates'
import { erpTabNeedsLiveMetalRates } from '../erpTabUtils'
import { useErpLiveMetalSpotPrices } from '../useErpLiveMetalSpotPrices'
import {
  accumulateUnfixedVoucherRevaluationByMetal,
  buildAccountSummaryPositionMetals,
  buildStatementCurrencyOptions,
  buildStatementMetalOptions,
  calculateAccountSummaryMetrics,
  normalizeStatementCurrencyCode,
  matchesStatementMetal,
  resolveMetalCodeFromStockName,
  resolveStatementDisplayCurrency,
  resolveConvertibleStatementDisplayCurrency,
  resolveStatementMetalBalance,
  resolveStatementMetalCode,
  isMetalStatementEntry,
  resolveUnfixedOpenWeight,
  resolveVisibleStatementClosingBalance,
  sortStatementNewestFirst,
  STATEMENT_DISPLAY_AMOUNT_FIELDS,
  stampStatementDisplayRunningBalances,
  stampStatementRunningBalances,
  sumStatementDisplayFxAdjustments,
  sumStatementSignedAmounts,
  withStatementDisplayAmounts,
  withoutStatementExchangeAdjustments,
} from '../statementHelpers'
import {
  resolveMarginRatePercent,
  shouldSuppressSpotMetalMtmForAccountEnquiry,
} from '../metalMarginPolicy'
import {
  buildAccountEnquiryLiveMetrics,
  hasAccountEnquiryMetalExposure,
  resolveAccountEnquiryBookedRevaluation,
  resolveEnquiryValuationBalances,
} from './buildAccountEnquiryLiveMetrics'

function resolveFixStatus(entry) {
  const explicit = String(entry?.metalFixStatus || '').trim().toLowerCase()
  if (explicit === 'fixed' || explicit === 'unfixed') return explicit
  const text = `${String(entry?.description || '')} ${String(entry?.referenceType || '')}`.toLowerCase()
  if (/non[\s-_]?fix|unfix|unfixed/.test(text)) return 'unfixed'
  if (/fixing|fixed|price[\s-_]?fix/.test(text)) return 'fixed'
  return 'unknown'
}

function resolveDealSide(entry) {
  const explicit = String(entry?.metalDealType || entry?.sourceTransactionType || '').toLowerCase().trim()
  if (explicit === 'sale' || explicit === 'purchase' || explicit === 'metal_receipt' || explicit === 'metal_payment') return explicit
  const referenceType = String(entry?.referenceType || '').toLowerCase().trim()
  if (referenceType === 'sale' || referenceType === 'purchase' || referenceType === 'metal_receipt' || referenceType === 'metal_payment') return referenceType
  return ''
}

function isLikelyMongoId(value) {
  return /^[a-f0-9]{24}$/i.test(String(value || '').trim())
}

function resolveStatementReceiptNo(entry = {}) {
  const parsedDocNo = (() => {
    const text = `${String(entry.description || '')} ${String(entry.notes || '')}`
    const match = text.match(/\b((?:Pay|Rec|Pur|Sal|MRec|MPay|BnkJV|JV|Jv)[/-]\d{4}[/-]\d{1,6})\b/i)
    return String(match?.[1] || '').trim()
  })()
  const sourceNo = String(entry.sourceTransactionNumber || '').trim()
  if (sourceNo && !isLikelyMongoId(sourceNo)) return sourceNo
  if (parsedDocNo) return parsedDocNo
  return '-'
}

export function combineVoucherStatementRows(entries = []) {
  const grouped = new Map()
  const orderedKeys = []
  entries.forEach((entry, index) => {
    const dealSide = resolveDealSide(entry)
    const sourceId = String(entry?.sourceTransactionId || '').trim()
    const receiptNo = resolveStatementReceiptNo(entry)
    // Each fixing-deal line is its own buy or sell, so deal lines are never merged.
    const isDirectDealLine = String(entry?.referenceType || '').toLowerCase() === 'direct_deal'
    const canGroup = sourceId && !isDirectDealLine && ['sale', 'purchase', 'metal_receipt', 'metal_payment'].includes(dealSide)
    // Mixed metal_payment/receipt lines (e.g. alloy loss gold+silver) must stay separate —
    // grouping only by voucher id re-sums Pure WT (15.336 + 3.834 → 19.17).
    const metalCodeKey = String(entry?.metalCode || '').trim().toUpperCase()
    const isMetalTransferDeal = dealSide === 'metal_receipt' || dealSide === 'metal_payment'
    const key = canGroup
      ? (isMetalTransferDeal && metalCodeKey ? `tx:${sourceId}:${metalCodeKey}` : `tx:${sourceId}`)
      : `row:${entry?._id || index}`
    if (!grouped.has(key)) {
      grouped.set(key, {
        ...entry,
        _id: key,
        statementRowIds: [entry?._id].filter(Boolean),
        debitAmount: 0,
        creditAmount: 0,
        signedAmount: 0,
        ...Object.fromEntries(STATEMENT_DISPLAY_AMOUNT_FIELDS
          .filter((field) => entry?.[field] !== undefined)
          .map((field) => [field, 0])),
        sourceTransactionType: entry?.sourceTransactionType || dealSide || entry?.referenceType || '',
        metalDealType: entry?.metalDealType || dealSide,
        referenceType: dealSide || entry?.referenceType || '',
        offsetAccountCode: '',
        offsetAccountName: '',
        receiptNo,
        metalSignedWeight: 0,
        unfixedVoucherAmount: 0,
      })
      orderedKeys.push(key)
    }
    const row = grouped.get(key)
    row.debitAmount += Number(entry?.debitAmount || 0)
    row.creditAmount += Number(entry?.creditAmount || 0)
    row.signedAmount += Number(entry?.signedAmount || 0)
    STATEMENT_DISPLAY_AMOUNT_FIELDS.forEach((field) => {
      if (entry?.[field] !== undefined) row[field] = Number(row[field] || 0) + Number(entry[field] || 0)
    })
    row.statementRowIds = Array.from(new Set([...(row.statementRowIds || []), entry?._id].filter(Boolean)))
    const incomingVoucherAmount = Number(entry?.unfixedVoucherAmount || 0)
    if (Number.isFinite(incomingVoucherAmount) && Math.abs(incomingVoucherAmount) > Math.abs(Number(row.unfixedVoucherAmount || 0))) {
      row.unfixedVoucherAmount = incomingVoucherAmount
    }
    const entryType = String(entry?.referenceType || '').toLowerCase()
    if (entryType === dealSide || (!row.offsetAccountCode && entry?.offsetAccountCode)) {
      row.offsetAccountCode = entry?.offsetAccountCode || row.offsetAccountCode
      row.offsetAccountName = entry?.offsetAccountName || row.offsetAccountName
    }
    if (!row.sourceTransactionNumber && entry?.sourceTransactionNumber) row.sourceTransactionNumber = entry.sourceTransactionNumber
    if (!row.notes && entry?.notes) row.notes = entry.notes
    if (!row.lineNarration && entry?.lineNarration) row.lineNarration = entry.lineNarration
    if (!row.metalFixStatus && entry?.metalFixStatus) row.metalFixStatus = entry.metalFixStatus
    if (!row.metalCode && entry?.metalCode) row.metalCode = entry.metalCode
    if (!row.isMetalTrade && entry?.isMetalTrade) row.isMetalTrade = entry.isMetalTrade
    const incomingMetalW = Number(entry?.metalSignedWeight || 0)
    if (Number.isFinite(incomingMetalW) && incomingMetalW !== 0) {
      const cur = Number(row.metalSignedWeight || 0)
      if (!cur) {
        row.metalSignedWeight = incomingMetalW
      } else {
        const maxAbs = Math.max(Math.abs(cur), Math.abs(incomingMetalW))
        const sameWithinGram = maxAbs > 0 && (Math.abs(cur - incomingMetalW) / maxAbs) < 1e-5
        if (!sameWithinGram) {
          row.metalSignedWeight = cur + incomingMetalW
        }
      }
    }
  })
  return orderedKeys.map((key) => {
    const row = grouped.get(key)
    // Statement rows are base-currency amounts before display conversion.
    row.debitAmount = toMoney(row.debitAmount)
    row.creditAmount = toMoney(row.creditAmount)
    row.signedAmount = toMoney(row.signedAmount)
    STATEMENT_DISPLAY_AMOUNT_FIELDS.forEach((field) => {
      if (row[field] !== undefined) row[field] = toMoney(row[field])
    })
    row.unfixedVoucherAmount = toMoney(row.unfixedVoucherAmount || 0)
    return row
  })
}

/** Unfixed voucher rows plus the fixing rows that close them. */
function countsTowardUnfixedMetal(entry) {
  return resolveFixStatus(entry) === 'unfixed' || Boolean(entry?.isVoucherFixing)
}

function deriveStatementUnfixedMetalBalances(entries) {
  return entries.reduce((acc, entry) => {
    if (!countsTowardUnfixedMetal(entry)) return acc
    if (!isMetalStatementEntry(entry)) return acc
    const w = Number(entry.metalSignedWeight || 0)
    if (!Number.isFinite(w) || w === 0) return acc
    const mc = resolveStatementMetalCode(entry)
    if (mc === 'XAG') acc.silver += w
    else if (mc === 'COPPER') acc.copper += w
    else if (mc === 'CADMIUM') acc.cadmium += w
    else if (mc === 'OTHER' || mc === 'XPT' || mc === 'XPD') acc.other += w
    else if (mc && mc !== '-') acc.gold += w
    return acc
  }, { gold: 0, silver: 0, copper: 0, cadmium: 0, other: 0 })
}

/**
 * Pure WT running grams per metal row (newest-first list). `apiClosing` = full-account metal
 * balance after the newest row. Without it, the closing is the sum of the visible rows only,
 * which is wrong for the 5-row preview.
 */
function buildPureWeightRunningBalancesByEntryKey(entries, selectedMetalCode, { apiClosing = null } = {}) {
  const selected = String(selectedMetalCode || '').trim().toUpperCase()
  const isMetalRowForPureWt = (entry) => isMetalStatementEntry(entry) && resolveStatementMetalCode(entry) === selected
  let closing = Number.isFinite(apiClosing)
    ? apiClosing
    : entries.reduce((sum, entry) => {
      if (!isMetalRowForPureWt(entry)) return sum
      return sum + Number(entry.metalSignedWeight || 0)
    }, 0)
  const map = new Map()
  for (const entry of entries) {
    if (!isMetalRowForPureWt(entry)) continue
    map.set(entry._id, closing)
    closing -= Number(entry.metalSignedWeight || 0)
  }
  return map
}

/**
 * Spot price per gram at which net equity reaches zero.
 * `ledgerNet` is Debit-positive; `valuationGrams` is positive in the customer's favour.
 * Null when cash and metal are on the same side, because no price brings equity to zero.
 */
export function resolveBreakEvenPricePerGram(ledgerNet, valuationGrams) {
  const grams = Number(valuationGrams || 0)
  if (!Number.isFinite(grams) || Math.abs(grams) < 0.000001) return null
  const price = Number(ledgerNet || 0) / grams
  return Number.isFinite(price) && price > 0 ? price : null
}

/** Cash on Hand statement keeps real cash movements; FX gain/loss posts stay off the grid. */
const STRICT_CASH_STATEMENT_TYPES = new Set([
  'payment',
  'receipt',
  'sale',
  'purchase',
  'journal',
  'jv',
  'bank_jv',
  'bank-jv',
])

export function isStrictCashStatementType(type) {
  return STRICT_CASH_STATEMENT_TYPES.has(String(type || '').toLowerCase().trim())
}

const DEFAULT_STATEMENT_REFERENCE_TYPES = [
  'bank_jv',
  'direct_deal',
  'expense',
  'inventory',
  'invoice',
  'journal',
  'metal_payment',
  'metal_receipt',
  'payment',
  'payroll',
  'purchase',
  'receipt',
  'sale',
  'vendor_payment',
]

const DEFAULT_STATEMENT_DEPARTMENTS = [
  'finance',
  'hr',
  'management',
  'operations',
  'production',
  'sales',
]

export function parseStatementDateBound(value, isEnd = false) {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T${isEnd ? '23:59:59.999' : '00:00:00.000'}Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  if (isEnd) parsed.setUTCHours(23, 59, 59, 999)
  return parsed
}

export function prepareStatementEntriesForExport({
  rawEntries = [],
  accountEnquiryData = null,
  statementFilters = {},
  statementMetalCommodityEnabled = true,
  statementDisplayCurrency = 'USD',
  baseCurrencyCode = 'USD',
  convertStatementDisplayAmount = (v) => Number(v || 0),
} = {}) {
  const safeRaw = Array.isArray(rawEntries) ? rawEntries : []
  const isCashOnHandEnquiry = String(accountEnquiryData?.account?.accountCode || '').trim() === '1000'
  const ledgerNetBalance = Number(accountEnquiryData?.balances?.netBalance ?? 0)

  const combined = combineVoucherStatementRows(
    safeRaw.map((entry) => withStatementDisplayAmounts(entry, {
      displayCurrency: statementDisplayCurrency,
      baseCurrency: baseCurrencyCode,
      convert: convertStatementDisplayAmount,
      relatedEntries: safeRaw,
    })),
  ).sort(sortStatementNewestFirst)

  // Preserve server runningBalance on the newest row when a dated window is fetched;
  // otherwise seed from full-history ledgerNetBalance.
  const serverNewestBalance = Number(combined[0]?.runningBalance)
  const seedClosingBalance = (statementFilters?.endDate && Number.isFinite(serverNewestBalance))
    ? serverNewestBalance
    : ledgerNetBalance
  stampStatementRunningBalances(combined, seedClosingBalance)

  const entriesForView = isCashOnHandEnquiry
    ? withoutStatementExchangeAdjustments(combined)
    : combined

  const startBound = parseStatementDateBound(statementFilters?.startDate, false)
  const endBound = parseStatementDateBound(statementFilters?.endDate, true)

  const filtered = entriesForView.filter((entry) => {
    if (isCashOnHandEnquiry) {
      const sourceType = String(entry?.sourceTransactionType || '').toLowerCase().trim()
      const referenceType = String(entry?.referenceType || '').toLowerCase().trim()
      const effectiveType = sourceType || referenceType
      if (!isStrictCashStatementType(effectiveType)) return false
    }
    const entryDate = entry.date ? new Date(entry.date) : null
    if (startBound && (!entryDate || entryDate < startBound)) return false
    if (endBound && (!entryDate || entryDate > endBound)) return false
    if (statementFilters?.referenceType && String(entry.referenceType || '') !== statementFilters.referenceType) return false
    if (statementFilters?.department && String(entry.department || '') !== statementFilters.department) return false
    if (statementFilters?.fixStatus) {
      const fixStatus = resolveFixStatus(entry)
      if (statementFilters.fixStatus === 'fixed' && fixStatus !== 'fixed') return false
      if (statementFilters.fixStatus === 'unfixed' && fixStatus !== 'unfixed') return false
      if (statementFilters.fixStatus === 'unknown' && fixStatus !== 'unknown') return false
    }
    if (statementFilters?.foreignCurrency) {
      const entryCurrency = normalizeStatementCurrencyCode(entry.currency)
      const selectedCurrency = normalizeStatementCurrencyCode(statementFilters.foreignCurrency)
      if (entryCurrency !== selectedCurrency) return false
    }
    if (statementMetalCommodityEnabled && statementFilters?.metalCommodity) {
      const metalCode = resolveStatementMetalCode(entry)
      const isMetalRow = isMetalStatementEntry(entry)
        || Boolean(String(entry?.metalCode || '').trim())
        || (metalCode !== '-' && Number(entry?.metalSignedWeight || 0) !== 0)
      if (isMetalRow && !matchesStatementMetal(entry, statementFilters.metalCommodity)) return false
    }
    return true
  })

  const visibleClosingBalance = isCashOnHandEnquiry
    ? (Number.isFinite(seedClosingBalance) ? seedClosingBalance : sumStatementSignedAmounts(filtered))
    : resolveVisibleStatementClosingBalance({
      filteredEntries: filtered,
      allEntriesCount: combined.length,
      ledgerNetBalance: seedClosingBalance,
    })
  stampStatementRunningBalances(filtered, visibleClosingBalance)
  stampStatementDisplayRunningBalances(
    filtered,
    convertStatementDisplayAmount(visibleClosingBalance) + sumStatementDisplayFxAdjustments(filtered),
  )

  return {
    rawEntries: safeRaw,
    filteredEntries: filtered,
  }
}

/**
 * Statement merge, MTM/revaluation, and display helpers for account enquiry.
 */
export function useAccountEnquiryStatement({
  activeTab,
  showEnquiryModal,
  accountEnquiryData,
  statementFilters,
  statementMetalCommodityEnabled,
  metalRates,
  erpBaseCurrencyCode,
  currencies,
  inventoryStockTypeOptions,
  convertJvAmount,
}) {
  const enquiryComputationEnabled = activeTab === 'enquiry' || showEnquiryModal
  const rawStatementEntries = enquiryComputationEnabled ? (accountEnquiryData?.statement?.entries || []) : []
  const needsLiveMetalForRender = enquiryComputationEnabled || erpTabNeedsLiveMetalRates(activeTab)
  const { snapshot: liveMetalSnapshot } = useErpLiveMetalSpotPrices()

  const effectiveSpotPrices = useMemo(() => resolveEffectiveSpotPrices({
    liveSnapshot: needsLiveMetalForRender ? liveMetalSnapshot : null,
    enquiryGold: enquiryComputationEnabled ? accountEnquiryData?.metals?.goldPrice : 0,
    enquirySilver: enquiryComputationEnabled ? accountEnquiryData?.metals?.silverPrice : 0,
    fallbackGold: metalRates.goldPrice,
    fallbackSilver: metalRates.silverPrice,
  }), [
    needsLiveMetalForRender,
    liveMetalSnapshot,
    enquiryComputationEnabled,
    accountEnquiryData?.metals?.goldPrice,
    accountEnquiryData?.metals?.silverPrice,
    metalRates.goldPrice,
    metalRates.silverPrice,
  ])

  const goldPriceUSD = effectiveSpotPrices.goldPriceUSD
  const silverPriceUSD = effectiveSpotPrices.silverPriceUSD
  const enquiryLiveRecalcEnabled = enquiryComputationEnabled && (goldPriceUSD > 0 || silverPriceUSD > 0)

  const ledgerNet = accountEnquiryData ? Number(accountEnquiryData.balances?.netBalance || 0) : 0
  // Total Balance display = ledger. Margin equity metrics use Credit-positive (−ledgerNet) below.
  const totalFunds = ledgerNet
  const modalStatementCurrency = erpBaseCurrencyCode
  const rawUnfixedMetalDedupeKeys = new Set()
  const rawUnfixedStatementMetalHint = rawStatementEntries.reduce((acc, entry) => {
    if (!countsTowardUnfixedMetal(entry)) return acc
    if (!isMetalStatementEntry(entry)) return acc
    const w = Number(entry.metalSignedWeight || 0)
    if (!Number.isFinite(w) || w === 0) return acc
    const tx = String(entry?.sourceTransactionId || '').trim()
    if (tx) {
      const dedupeKey = `${tx}:${Math.round(w * 1e6)}`
      if (rawUnfixedMetalDedupeKeys.has(dedupeKey)) return acc
      rawUnfixedMetalDedupeKeys.add(dedupeKey)
    }
    const mc = resolveStatementMetalCode(entry)
    if (mc === 'XAG') acc.silver += w
    else if (mc === 'COPPER') acc.copper += w
    else if (mc === 'CADMIUM') acc.cadmium += w
    else if (mc === 'OTHER' || mc === 'XPT' || mc === 'XPD') acc.other += w
    else if (mc && mc !== '-') acc.gold += w
    return acc
  }, { gold: 0, silver: 0, copper: 0, cadmium: 0, other: 0 })

  const resolvePreferredStatementMetalCode = (
    entries = [],
    hint = rawUnfixedStatementMetalHint,
  ) => {
    const explicitMetal = entries.find((entry) => {
      const metalCode = String(entry?.metalCode || '').trim().toUpperCase()
      return metalCode === 'XAU' || metalCode === 'XAG' || metalCode === 'COPPER' || metalCode === 'XCU'
    })
    if (explicitMetal?.metalCode) {
      const code = String(explicitMetal.metalCode).trim().toUpperCase()
      return code === 'XCU' ? 'COPPER' : code
    }
    const goldAbs = Math.abs(Number(accountEnquiryData?.metals?.goldBalance || 0)) || Math.abs(hint.gold || 0)
    const silverAbs = Math.abs(Number(accountEnquiryData?.metals?.silverBalance || 0)) || Math.abs(hint.silver || 0)
    return silverAbs > goldAbs ? 'XAG' : 'XAU'
  }

  // Account Summary defaults to Gold filter; Pure WT uses that metal only.
  const statementSelectedMetalCode = statementFilters.metalCommodity
    ? resolveMetalCodeFromStockName(statementFilters.metalCommodity)
    : 'XAU'
  const spotMetalQuoteCurrency = normalizeStatementCurrencyCode(
    accountEnquiryData?.metals?.priceCurrency || 'USD',
  ).trim().toUpperCase()
  const statementDisplayCurrency = resolveConvertibleStatementDisplayCurrency({
    requestedCurrency: resolveStatementDisplayCurrency({
      showAmountIn: statementFilters.showAmountIn,
      accountCurrency: accountEnquiryData?.account?.currency,
      baseCurrency: modalStatementCurrency,
    }),
    ledgerCurrency: modalStatementCurrency,
    sourceCurrencies: [spotMetalQuoteCurrency],
    convert: convertJvAmount,
  })
  const baseCurrencyCode = erpBaseCurrencyCode
  const statementFilterCurrencyOptions = buildStatementCurrencyOptions({
    includeAll: true,
    currencies,
    accountCurrency: accountEnquiryData?.account?.currency,
    rateCurrency: accountEnquiryData?.balances?.rateCurrency,
    baseCurrency: baseCurrencyCode,
    modalCurrency: modalStatementCurrency,
  })
  const statementDisplayCurrencyOptions = buildStatementCurrencyOptions({
    includeAll: false,
    currencies,
    accountCurrency: accountEnquiryData?.account?.currency,
    rateCurrency: accountEnquiryData?.balances?.rateCurrency,
    baseCurrency: baseCurrencyCode,
    modalCurrency: modalStatementCurrency,
  })
  const statementMetalOptions = buildStatementMetalOptions(inventoryStockTypeOptions)

  const convertStatementDisplayAmount = (value) => {
    const numeric = Number(value || 0)
    if (!Number.isFinite(numeric)) return 0
    const converted = convertJvAmount(numeric, modalStatementCurrency, statementDisplayCurrency)
    return Number.isFinite(converted) ? converted : numeric
  }

  const convertMetalSpotDisplayAmount = (value) => {
    const numeric = Number(value || 0)
    if (!Number.isFinite(numeric)) return 0
    const converted = convertJvAmount(numeric, spotMetalQuoteCurrency, statementDisplayCurrency)
    return Number.isFinite(converted) ? converted : numeric
  }

  const formatStatementValue = (value, digits = 2, options = {}) => {
    const num = Number(value || 0)
    // Money cells (default digits=2): currency-aware. Pass { fixed: true } for % / non-money.
    if (digits === 2 && !options.fixed) {
      return formatAmount(num, { currencyCode: statementDisplayCurrency })
    }
    return num.toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  }

  const formatStatementNullableValue = (value, digits = 2, options = {}) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '-'
    const num = Number(value || 0)
    // Pure WT grams: show exact stored value (0.019), not 2-dp rounding (0.02).
    if (options.exactGrams) {
      return num.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 6,
      })
    }
    return num.toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  }

  const getSignedColor = (value) => {
    const num = Number(value || 0)
    return num >= 0 ? '#111827' : '#c0392b'
  }

  const isCashOnHandEnquiry = String(accountEnquiryData?.account?.accountCode || '').trim() === '1000'
  const resolveMetalCode = resolveStatementMetalCode

  const statementEntries = combineVoucherStatementRows(
    rawStatementEntries.map((entry) => withStatementDisplayAmounts(entry, {
      displayCurrency: statementDisplayCurrency,
      baseCurrency: baseCurrencyCode,
      convert: convertStatementDisplayAmount,
      relatedEntries: rawStatementEntries,
    })),
  ).sort(sortStatementNewestFirst)
  stampStatementRunningBalances(
    statementEntries,
    Number(accountEnquiryData?.balances?.netBalance ?? 0),
  )

  const statementUnfixedMetalBalances = deriveStatementUnfixedMetalBalances(statementEntries)
  const apiGoldBal = accountEnquiryData ? Number(accountEnquiryData.metals?.goldBalance || 0) : 0
  const apiSilverBal = accountEnquiryData ? Number(accountEnquiryData.metals?.silverBalance || 0) : 0
  const apiCopperBal = accountEnquiryData ? Number(accountEnquiryData.metals?.copperBalance || 0) : 0
  const apiCadmiumBal = accountEnquiryData ? Number(accountEnquiryData.metals?.cadmiumBalance || 0) : 0
  const apiOtherBal = accountEnquiryData ? Number(accountEnquiryData.metals?.otherBalance || 0) : 0
  // 0 is a valid closed position (e.g. alloy loss offset by a fixing deal). Do not
  // fall back to statement-unfixed grams when the enquiry API already returned metals.
  const hasApiMetalBalances = Boolean(accountEnquiryData?.metals)
  const xauBalance = hasApiMetalBalances ? apiGoldBal : statementUnfixedMetalBalances.gold
  const xagBalance = hasApiMetalBalances ? apiSilverBal : statementUnfixedMetalBalances.silver
  const copperBalance = hasApiMetalBalances
    ? apiCopperBal
    : Number(statementUnfixedMetalBalances.copper || 0)
  const cadmiumBalance = hasApiMetalBalances
    && accountEnquiryData?.metals
    && Object.prototype.hasOwnProperty.call(accountEnquiryData.metals, 'cadmiumBalance')
    ? apiCadmiumBal
    : Number(statementUnfixedMetalBalances.cadmium || 0)
  const otherMetalBalance = hasApiMetalBalances
    ? apiOtherBal
    : Number(statementUnfixedMetalBalances.other || 0)
  const { gold: xauValuationBalance, silver: xagValuationBalance } = resolveEnquiryValuationBalances(
    accountEnquiryData?.metals,
    { gold: xauBalance, silver: xagBalance },
  )
  const modalTotalFunds = totalFunds

  const enquirySuppressMetalSpotMtm = Boolean(
    accountEnquiryData?.metals?.suppressMetalSpotMtm
      || (accountEnquiryData && shouldSuppressSpotMetalMtmForAccountEnquiry(accountEnquiryData.account)),
  )

  const statementUnfixedVoucherRevaluationByMetal = accumulateUnfixedVoucherRevaluationByMetal(statementEntries, {
    mode: enquirySuppressMetalSpotMtm ? 'booked' : 'unpriced',
    resolveFixStatus,
    isMetalEntry: isMetalStatementEntry,
    resolveMetalCode: resolveStatementMetalCode,
  })

  const statementUnfixedVoucherRevaluation =
    statementUnfixedVoucherRevaluationByMetal.gold
    + statementUnfixedVoucherRevaluationByMetal.silver
    + statementUnfixedVoucherRevaluationByMetal.other

  const useVoucherRevaluation = !enquirySuppressMetalSpotMtm
    && !enquiryLiveRecalcEnabled
    && Math.abs(statementUnfixedVoucherRevaluation) > 0.000001

  const enquiryUseLiveSpotMtm = enquiryLiveRecalcEnabled && Boolean(accountEnquiryData)
  const xauSpotValue = xauValuationBalance * goldPriceUSD
  const xagSpotValue = xagValuationBalance * silverPriceUSD

  let xauCurrentValue
  let xagCurrentValue
  let modalRevaluation
  if (enquirySuppressMetalSpotMtm) {
    xauCurrentValue = xauSpotValue
    xagCurrentValue = xagSpotValue
    modalRevaluation = xauSpotValue + xagSpotValue
  } else {
    xauCurrentValue = useVoucherRevaluation
      ? statementUnfixedVoucherRevaluationByMetal.gold
      : xauSpotValue
    xagCurrentValue = useVoucherRevaluation
      ? statementUnfixedVoucherRevaluationByMetal.silver
      : xagSpotValue
    modalRevaluation = useVoucherRevaluation
      ? statementUnfixedVoucherRevaluation
      : (xauCurrentValue + xagCurrentValue)
  }

  const accountMarginRatePercent = resolveMarginRatePercent(accountEnquiryData?.account?.marginPercent)
  const modalMarginAmt = Math.abs(modalRevaluation) * (accountMarginRatePercent / 100)

  const displayBreakEven = (valuationGrams) => {
    const price = resolveBreakEvenPricePerGram(totalFunds, valuationGrams)
    return price == null ? null : convertStatementDisplayAmount(price)
  }

  const displayModalPositionCurrentValue = (spotBasedValue, bookedValue) => {
    if (enquiryUseLiveSpotMtm || enquirySuppressMetalSpotMtm || !useVoucherRevaluation) {
      return convertMetalSpotDisplayAmount(spotBasedValue)
    }
    return convertStatementDisplayAmount(bookedValue)
  }

  const positionMetalLabels = buildAccountSummaryPositionMetals(inventoryStockTypeOptions)
  const resolvePositionBalanceForLabel = (label) => {
    const code = resolveMetalCodeFromStockName(label)
    if (code === 'XAU') return xauBalance
    if (code === 'XAG') return xagBalance
    if (code === 'COPPER') {
      if (hasApiMetalBalances && accountEnquiryData?.metals
        && Object.prototype.hasOwnProperty.call(accountEnquiryData.metals, 'copperBalance')) {
        return copperBalance
      }
      return resolveStatementMetalBalance({}, 'COPPER', statementEntries)
    }
    if (code === 'CADMIUM') {
      if (hasApiMetalBalances && accountEnquiryData?.metals
        && Object.prototype.hasOwnProperty.call(accountEnquiryData.metals, 'cadmiumBalance')) {
        return cadmiumBalance
      }
      return resolveStatementMetalBalance({}, 'CADMIUM', statementEntries)
    }
    if (code === 'OTHER') {
      if (hasApiMetalBalances && accountEnquiryData?.metals
        && Object.prototype.hasOwnProperty.call(accountEnquiryData.metals, 'otherBalance')) {
        return otherMetalBalance
      }
      return resolveStatementMetalBalance({}, 'OTHER', statementEntries)
    }
    return resolveStatementMetalBalance(accountEnquiryData?.metals || {}, code, statementEntries)
  }
  const modalPositionRows = enquiryComputationEnabled && accountEnquiryData
    ? positionMetalLabels.map((label) => {
      const code = resolveMetalCodeFromStockName(label)
      const balance = resolvePositionBalanceForLabel(label)
      const isGold = code === 'XAU'
      const isSilver = code === 'XAG'
      return {
        key: String(label).trim().toLowerCase() || code,
        type: label,
        limits: 0,
        balance,
        price: isGold
          ? convertMetalSpotDisplayAmount(goldPriceUSD)
          : isSilver
            ? convertMetalSpotDisplayAmount(silverPriceUSD)
            : 0,
        currentValue: isGold
          ? displayModalPositionCurrentValue(xauSpotValue, statementUnfixedVoucherRevaluationByMetal.gold)
          : isSilver
            ? displayModalPositionCurrentValue(xagSpotValue, statementUnfixedVoucherRevaluationByMetal.silver)
            : 0,
        breakEven: isGold
          ? displayBreakEven(xauValuationBalance)
          : isSilver
            ? displayBreakEven(xagValuationBalance)
            : null,
      }
    })
    : []

  // Default view (no end date): closing grams = full-account metal balance, not just the preview rows.
  const pureWeightApiClosing = (!statementFilters?.endDate && accountEnquiryData?.metals)
    ? Number(resolveStatementMetalBalance(accountEnquiryData.metals, statementSelectedMetalCode, statementEntries))
    : null
  const pureWeightRunningByEntryKey = buildPureWeightRunningBalancesByEntryKey(
    statementEntries,
    statementSelectedMetalCode,
    { apiClosing: pureWeightApiClosing },
  )
  const statementReferenceTypes = Array.from(new Set([
    ...DEFAULT_STATEMENT_REFERENCE_TYPES,
    ...statementEntries.map((entry) => String(entry.referenceType || '').trim()).filter(Boolean),
  ])).sort()
  const statementDepartments = Array.from(new Set([
    ...DEFAULT_STATEMENT_DEPARTMENTS,
    ...statementEntries.map((entry) => String(entry.department || '').trim()).filter(Boolean),
  ])).sort()

  const statementEntriesForView = isCashOnHandEnquiry
    ? withoutStatementExchangeAdjustments(statementEntries)
    : statementEntries
  const filterStartBound = parseStatementDateBound(statementFilters.startDate, false)
  const filterEndBound = parseStatementDateBound(statementFilters.endDate, true)
  const filteredStatementEntries = statementEntriesForView.filter((entry) => {
    if (isCashOnHandEnquiry) {
      const sourceType = String(entry?.sourceTransactionType || '').toLowerCase().trim()
      const referenceType = String(entry?.referenceType || '').toLowerCase().trim()
      const effectiveType = sourceType || referenceType
      if (!isStrictCashStatementType(effectiveType)) return false
    }
    const entryDate = entry.date ? new Date(entry.date) : null
    if (filterStartBound && (!entryDate || entryDate < filterStartBound)) return false
    if (filterEndBound && (!entryDate || entryDate > filterEndBound)) return false
    if (statementFilters.referenceType && String(entry.referenceType || '') !== statementFilters.referenceType) return false
    if (statementFilters.department && String(entry.department || '') !== statementFilters.department) return false
    if (statementFilters.fixStatus) {
      const fixStatus = resolveFixStatus(entry)
      if (statementFilters.fixStatus === 'fixed' && fixStatus !== 'fixed') return false
      if (statementFilters.fixStatus === 'unfixed' && fixStatus !== 'unfixed') return false
      if (statementFilters.fixStatus === 'unknown' && fixStatus !== 'unknown') return false
    }
    if (statementFilters.foreignCurrency) {
      const entryCurrency = normalizeStatementCurrencyCode(entry.currency)
      const selectedCurrency = normalizeStatementCurrencyCode(statementFilters.foreignCurrency)
      if (entryCurrency !== selectedCurrency) return false
    }
    if (statementMetalCommodityEnabled && statementFilters.metalCommodity) {
      // Keep cash / non-metal rows; only restrict metal trade / weight lines to the selected metal.
      const metalCode = resolveStatementMetalCode(entry)
      const isMetalRow = isMetalStatementEntry(entry)
        || Boolean(String(entry?.metalCode || '').trim())
        || (metalCode !== '-' && Number(entry?.metalSignedWeight || 0) !== 0)
      if (isMetalRow && !matchesStatementMetal(entry, statementFilters.metalCommodity)) return false
    }
    return true
  })

  const ledgerNetBalance = Number(accountEnquiryData?.balances?.netBalance ?? 0)
  // Cash on Hand Total Balance / closing always follow full ledger (Reports/TB), even when
  // exchange gain/loss adjustment rows are hidden from the statement grid.
  const visibleStatementClosingBalance = isCashOnHandEnquiry
    ? (Number.isFinite(ledgerNetBalance) ? ledgerNetBalance : sumStatementSignedAmounts(filteredStatementEntries))
    : resolveVisibleStatementClosingBalance({
      filteredEntries: filteredStatementEntries,
      allEntriesCount: statementEntries.length,
      ledgerNetBalance,
    })
  stampStatementRunningBalances(filteredStatementEntries, visibleStatementClosingBalance)
  // Rows not loaded (older pages, opening balance) stay at today's rate.
  stampStatementDisplayRunningBalances(
    filteredStatementEntries,
    convertStatementDisplayAmount(visibleStatementClosingBalance) + sumStatementDisplayFxAdjustments(filteredStatementEntries),
  )

  const modalTotalFundsDisplay = modalTotalFunds
  const modalTotalFundsInDisplayCurrency = convertStatementDisplayAmount(modalTotalFundsDisplay)
    + sumStatementDisplayFxAdjustments(statementEntries)
  // Credit-positive margin funds: Debit ledger → negative, Credit ledger → positive.
  const marginEquityFundsForMetrics = -totalFunds

  const hasMetalExposure = hasAccountEnquiryMetalExposure(xauValuationBalance, xagValuationBalance)
  const bookedRevaluationTotal = resolveAccountEnquiryBookedRevaluation(
    accountEnquiryData?.metals,
    enquirySuppressMetalSpotMtm ? statementUnfixedVoucherRevaluation : null,
  )

  const enquiryLiveMetrics = buildAccountEnquiryLiveMetrics({
    totalFunds: marginEquityFundsForMetrics,
    goldPosition: xauValuationBalance,
    silverPosition: xagValuationBalance,
    goldPriceUSD,
    silverPriceUSD,
    suppressMetalSpotMtm: enquirySuppressMetalSpotMtm,
    bookedRevaluation: bookedRevaluationTotal,
    liveRecalcEnabled: enquiryUseLiveSpotMtm,
    marginRatePercent: accountMarginRatePercent,
  })

  const rawRevaluationDisplay = enquiryLiveMetrics
    ? enquiryLiveMetrics.revaluation
    : modalRevaluation
  const rawMarginAmtDisplay = enquiryLiveMetrics
    ? enquiryLiveMetrics.margin
    : modalMarginAmt

  const revaluationIsSpotDerived = Boolean(enquiryLiveMetrics)
    || enquirySuppressMetalSpotMtm
    || !useVoucherRevaluation

  const modalRevaluationDisplay = revaluationIsSpotDerived
    ? convertMetalSpotDisplayAmount(rawRevaluationDisplay)
    : convertStatementDisplayAmount(rawRevaluationDisplay)
  const modalMarginAmtDisplay = revaluationIsSpotDerived
    ? convertMetalSpotDisplayAmount(rawMarginAmtDisplay)
    : convertStatementDisplayAmount(rawMarginAmtDisplay)

  const modalDisplayMetrics = calculateAccountSummaryMetrics({
    totalFunds: -modalTotalFundsInDisplayCurrency,
    revaluation: modalRevaluationDisplay,
    marginAmount: modalMarginAmtDisplay,
  })

  const modalNetEquityDisplay = modalDisplayMetrics.netEquity
  const modalExcessDisplay = modalDisplayMetrics.excess
  const modalMarginPctDisplay = modalDisplayMetrics.marginPercent

  const metalFixingEntries = filteredStatementEntries
    .map((entry) => {
      const dealSide = resolveDealSide(entry)
      if (dealSide !== 'sale' && dealSide !== 'purchase') return null
      const isExplicitMetalTrade = Boolean(entry?.isMetalTrade)
      const hasLegacyMetalHint = String(entry?.metalCode || '').trim() !== '' || /\bxau\b|\bxag\b|gold|silver/i.test(String(entry?.description || ''))
      if (!isExplicitMetalTrade && !hasLegacyMetalHint) return null
      const amount = Math.abs(Number(entry?.signedAmount ?? entry?.debitAmount ?? entry?.creditAmount ?? 0))
      const fixStatus = resolveFixStatus(entry)
      return {
        ...entry,
        dealSide,
        fixStatus,
        metalCode: resolveMetalCode(entry),
        amount,
        openWeight: fixStatus === 'unfixed' ? resolveUnfixedOpenWeight(entry) : 0,
      }
    })
    .filter(Boolean)

  const unfixedMetalEntries = metalFixingEntries.filter((entry) => entry.fixStatus === 'unfixed' && entry.openWeight > 0.000001)

  const formatStatementDate = (value) => {
    if (!value) return '-'
    const dt = new Date(value)
    if (Number.isNaN(dt.getTime())) return '-'
    return dt.toLocaleDateString()
  }

  const recentPaymentReceiptEntry = [...rawStatementEntries]
    .filter((entry) => {
      const type = String(entry.referenceType || '').toLowerCase()
      return type === 'payment' || type === 'receipt'
    })
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))[0] || null

  return {
    goldPriceUSD,
    silverPriceUSD,
    rawStatementEntries,
    baseCurrencyCode,
    statementSelectedMetalCode,
    resolvePreferredStatementMetalCode,
    statementDisplayCurrency,
    statementFilterCurrencyOptions,
    statementDisplayCurrencyOptions,
    statementMetalOptions,
    statementReferenceTypes,
    statementDepartments,
    filteredStatementEntries,
    modalPositionRows,
    formatStatementValue,
    formatStatementNullableValue,
    getSignedColor,
    convertStatementDisplayAmount,
    resolveStatementReceiptNo,
    resolveMetalCode,
    pureWeightRunningByEntryKey,
    formatStatementDate,
    recentPaymentReceiptEntry,
    unfixedMetalEntries,
    modalTotalFundsDisplay: modalTotalFundsInDisplayCurrency,
    modalRevaluationDisplay,
    modalNetEquityDisplay,
    modalMarginAmtDisplay,
    modalExcessDisplay,
    modalMarginPctDisplay,
    accountMarginRatePercent,
    enquirySuppressMetalSpotMtm,
    enquiryLiveRecalcEnabled,
    hasMetalExposure,
  }
}
