import { toMoney } from '../../../utils/money'

const STANDARD_METAL_CODES = new Set(['XAU', 'XAG', 'XCU', 'COPPER', 'CADMIUM', 'XPT', 'XPD'])

export const DEFAULT_STATEMENT_METAL_OPTIONS = [
  'Gold',
  'Silver',
  'Copper',
  'Cadmium',
]

function isExcludedStatementMetalOption(name = '') {
  const normalized = String(name || '').trim().toLowerCase()
  return !normalized || normalized === 'other' || normalized === 'others' || normalized === 'misc'
}

export function isMetalStatementEntry(entry = {}) {
  const sourceType = String(entry?.sourceTransactionType || entry?.referenceType || entry?.metalDealType || '').toLowerCase()
  return Boolean(
    entry?.isMetalTrade
    || entry?.isMetalTransfer
    || ['sale', 'purchase', 'metal_receipt', 'metal_payment'].includes(sourceType),
  )
}

export function resolveMetalCodeFromStockName(name) {
  const normalized = String(name || '').trim().toLowerCase()
  if (normalized === 'xau' || normalized === 'gold') return 'XAU'
  if (normalized === 'xag' || normalized === 'silver') return 'XAG'
  if (normalized === 'xcu' || normalized === 'cu' || normalized === 'copper') return 'COPPER'
  if (normalized === 'cadmium' || normalized === 'xcd' || normalized === 'cd') return 'CADMIUM'
  if (normalized === 'xpt' || normalized === 'platinum') return 'XPT'
  if (normalized === 'xpd' || normalized === 'palladium') return 'XPD'
  if (normalized === 'other' || normalized === 'others' || normalized === 'misc') return 'OTHER'
  return normalized.toUpperCase()
}

export function resolveStatementMetalCode(entry = {}) {
  const explicit = String(entry?.metalCode || '').trim().toUpperCase()
  const text = `${String(entry?.description || '')} ${String(entry?.offsetAccountName || '')} ${String(entry?.offsetAccountCode || '')}`.toLowerCase()
  // Narration wins for copper/cadmium when AML historically tagged those losses as metalCode XAU.
  if (/\bxcu\b|\bcopper\b/.test(text)) return 'COPPER'
  if (/\bcadmium\b|\bxcd\b/.test(text)) return 'CADMIUM'
  if (explicit === 'XCU') return 'COPPER'
  if (explicit === 'CADMIUM' || explicit === 'XCD' || explicit === 'CD') return 'CADMIUM'
  if (explicit) return explicit

  if (/\bxau\b|\bgold\b/.test(text)) return 'XAU'
  if (/\bxag\b|\bsilver\b/.test(text)) return 'XAG'
  if (/\bxpt\b|\bplatinum\b/.test(text)) return 'XPT'
  if (/\bxpd\b|\bpalladium\b/.test(text)) return 'XPD'

  return Number(entry?.metalSignedWeight || 0) !== 0 ? 'OTHER' : '-'
}

export function isOtherStatementMetalCode(metalCode) {
  const normalized = String(metalCode || '').trim().toUpperCase()
  const code = normalized === 'XCU' ? 'COPPER' : normalized
  return Boolean(code && code !== '-' && !STANDARD_METAL_CODES.has(code))
}

export function matchesStatementMetal(entry = {}, selectedMetal) {
  const selected = resolveMetalCodeFromStockName(selectedMetal)
  if (!selected) return true
  const entryMetalCode = resolveStatementMetalCode(entry)
  if (selected === 'OTHER') return isOtherStatementMetalCode(entryMetalCode)
  if (selected === 'COPPER') return entryMetalCode === 'COPPER'
  if (selected === 'CADMIUM') return entryMetalCode === 'CADMIUM'
  return entryMetalCode === selected
}

export function resolveStatementMetalBalance(metals = {}, selectedMetalCode, entries = []) {
  const metalCode = String(selectedMetalCode || '').trim().toUpperCase()
  if (metalCode === 'XAG') return Number(metals?.silverBalance || 0)
  if (metalCode === 'XAU') return Number(metals?.goldBalance || 0)
  if (metalCode === 'COPPER' || metalCode === 'XCU') {
    const apiCopper = Number(metals?.copperBalance)
    if (Number.isFinite(apiCopper) && metals && Object.prototype.hasOwnProperty.call(metals, 'copperBalance')) {
      return apiCopper
    }
  }
  if (metalCode === 'CADMIUM') {
    const apiCadmium = Number(metals?.cadmiumBalance)
    if (Number.isFinite(apiCadmium) && metals && Object.prototype.hasOwnProperty.call(metals, 'cadmiumBalance')) {
      return apiCadmium
    }
  }

  return entries.reduce((sum, entry) => {
    if (!matchesStatementMetal(entry, metalCode)) return sum
    return sum + Number(entry?.metalSignedWeight || 0)
  }, 0)
}

/** Position labels from created stock types (Gold / Silver / Copper / Cadmium — never Other). */
export function buildAccountSummaryPositionMetals(stockTypeOptions = []) {
  const created = Array.from(new Map(
    (stockTypeOptions || [])
      .map((stock) => String(stock?.mainStock || stock?.label || '').trim())
      .filter((name) => !isExcludedStatementMetalOption(name))
      .map((name) => [name.toLowerCase(), name.replace(/\b\w/g, (ch) => ch.toUpperCase())]),
  ).values())

  const preferred = ['Gold', 'Silver', 'Copper', 'Cadmium']
  const ordered = []
  for (const name of preferred) {
    if (!ordered.some((item) => item.toLowerCase() === name.toLowerCase())) ordered.push(name)
  }
  for (const name of created) {
    if (!ordered.some((item) => item.toLowerCase() === name.toLowerCase())) ordered.push(name)
  }
  return ordered
}

export function normalizeStatementCurrencyCode(value = '') {
  const code = String(value || '').trim().toUpperCase()
  if (['SOM', 'SOMS', 'SUM'].includes(code)) return 'UZS'
  return code
}

/**
 * Resolve Amount column / conversion currency for Statement of Account.
 * Prefer explicit Show amount in, then account currency, then ERP base.
 * Do not prefer balances.rateCurrency — API sets that to base and mislabels SOMS accounts as USD.
 */
export function resolveStatementDisplayCurrency({
  showAmountIn = '',
  accountCurrency = '',
  baseCurrency = '',
} = {}) {
  return normalizeStatementCurrencyCode(
    showAmountIn || accountCurrency || baseCurrency,
  ).trim().toUpperCase()
}

/**
 * Keep the requested display currency only when every source currency can be
 * converted into it; otherwise (e.g. exchange rates still loading) show amounts
 * in the ledger currency so the label matches the unconverted numbers.
 */
export function resolveConvertibleStatementDisplayCurrency({
  requestedCurrency = '',
  ledgerCurrency = '',
  sourceCurrencies = [],
  convert,
} = {}) {
  const requested = normalizeStatementCurrencyCode(requestedCurrency).trim().toUpperCase()
  const ledger = normalizeStatementCurrencyCode(ledgerCurrency).trim().toUpperCase()
  if (!requested || requested === ledger || typeof convert !== 'function') return requested || ledger
  const convertible = [ledger, ...sourceCurrencies]
    .map((code) => normalizeStatementCurrencyCode(code).trim().toUpperCase())
    .filter(Boolean)
    .every((code) => {
      const converted = convert(1, code, requested)
      return converted !== null && converted !== undefined && Number.isFinite(Number(converted))
    })
  return convertible ? requested : ledger
}

/** @deprecated Prefer tenant Currency Master; kept as last-resort base-only fallback. */
export const DEFAULT_STATEMENT_DISPLAY_CURRENCIES = ['USD']

/**
 * Statement / enquiry currency picks: active Currency Master rows for this tenant.
 * When master is empty, only base (and account/modal) codes — never a global EUR/UZS list.
 */
export function buildStatementCurrencyOptions({
  currencies = [],
  accountCurrency = '',
  rateCurrency = '',
  baseCurrency = '',
  modalCurrency = 'USD',
  includeAll = false,
} = {}) {
  const activeCurrencyCodes = (currencies || [])
    .filter((currency) => currency?.isActive !== false)
    .map((currency) => currency?.code)

  const configuredCodes = activeCurrencyCodes.length
    ? activeCurrencyCodes
    : [baseCurrency || modalCurrency || 'USD']

  const values = [
    includeAll ? 'ALL' : '',
    accountCurrency,
    rateCurrency,
    baseCurrency,
    modalCurrency,
    ...configuredCodes,
  ]

  const unique = Array.from(new Set(values
    .map((value) => normalizeStatementCurrencyCode(value))
    .filter(Boolean)))

  return unique.sort((left, right) => {
    if (left === 'ALL') return -1
    if (right === 'ALL') return 1
    if (left === 'USD') return -1
    if (right === 'USD') return 1
    return left.localeCompare(right)
  })
}

export function buildStatementMetalOptions(stockTypeOptions = []) {
  const inventoryOptions = Array.from(new Map(
    (stockTypeOptions || [])
      .map((stock) => String(stock?.mainStock || '').trim())
      .filter((mainStock) => !isExcludedStatementMetalOption(mainStock))
      .map((mainStock) => [mainStock.toLowerCase(), mainStock]),
  ).values())

  // Preferred metals always shown; then created stock (no Other).
  const preferred = DEFAULT_STATEMENT_METAL_OPTIONS
  const source = inventoryOptions.length
    ? [...preferred, ...inventoryOptions]
    : preferred

  return Array.from(new Map(
    source
      .map((name) => [String(name).trim().toLowerCase(), String(name).trim()])
      .filter(([, name]) => !isExcludedStatementMetalOption(name)),
  ).values())
}

export function resolveExposureDirection(value) {
  const amount = Number(value || 0)
  if (amount > 0) return 'Debit'
  if (amount < 0) return 'Credit'
  return 'Flat'
}

// Merged voucher rows carry ids like `tx:<objectId>`; compare the bare ObjectId so
// same-day rows order by creation time whether or not they were merged.
const statementRowSortId = (entry) => String(entry?._id || '').replace(/^(tx|row):/, '')

export function sortStatementNewestFirst(left, right) {
  const leftDate = new Date(left?.date || 0).getTime()
  const rightDate = new Date(right?.date || 0).getTime()
  if (rightDate !== leftDate) return rightDate - leftDate
  return statementRowSortId(right).localeCompare(statementRowSortId(left))
}

export function sumStatementSignedAmounts(entries = []) {
  return entries.reduce((sum, entry) => sum + Number(entry?.signedAmount || 0), 0)
}

export const STATEMENT_DISPLAY_AMOUNT_FIELDS = [
  'displayDebitAmount',
  'displayCreditAmount',
  'displaySignedAmount',
  'displayFxAdjustment',
]

/** Posted exchange gain/loss line. It stays off the cash statement. */
export function isStatementExchangeAdjustment(entry = {}) {
  const text = `${entry?.description || ''} ${entry?.lineNarration || ''}`
  return /exchange (gain|loss) adjustment/i.test(text)
}

/** Cash on hand lists the voucher lines. The exchange gain or loss posting is left off. */
export function withoutStatementExchangeAdjustments(entries = []) {
  return (entries || []).filter((entry) => !isStatementExchangeAdjustment(entry))
}

/** Som gap between the voucher's entered amount and the same dollars at the display rate. */
export function statementExchangeSomGap(entry = {}, relatedEntries = [], { displayCurrency = '', convert = (value) => value } = {}) {
  const describedId = String(`${entry?.description || ''} ${entry?.lineNarration || ''}`).match(/transaction\s+([a-f0-9]{24})/i)?.[1] || ''
  const key = String(entry?.sourceTransactionId || '').trim() || describedId
  if (!key) return null
  const display = normalizeStatementCurrencyCode(displayCurrency)
  const sibling = (relatedEntries || []).find((row) => {
    if (!row || row === entry || isStatementExchangeAdjustment(row)) return false
    const rowId = String(row?.sourceTransactionId || '').trim()
    if (rowId !== key) return false
    const originalCurrency = normalizeStatementCurrencyCode(row?.originalCurrency)
    const originalAmount = Math.abs(Number(row?.originalAmount))
    return originalCurrency === display && Number.isFinite(originalAmount) && originalAmount > 0 && Number(row?.signedAmount) !== 0
  })
  if (!sibling) return null
  const bookAmount = Math.abs(Number(convert(Number(sibling.signedAmount) || 0)) || 0)
  const enteredAmount = Math.abs(Number(sibling.originalAmount) || 0)
  if (!(bookAmount > 0) || !(enteredAmount > 0)) return null
  const gap = Math.abs(bookAmount - enteredAmount)
  return gap > 0 ? gap : null
}

/**
 * Display-currency amounts for one statement row.
 * In a foreign currency, a voucher keeps the soms that were entered, and an
 * exchange gain or loss shows the som gap in the debit or credit column.
 * That gap is already inside the receipt and payment soms, so the line does
 * not move the foreign running balance. The dollar statement still does.
 */
export function withStatementDisplayAmounts(entry = {}, { displayCurrency = '', baseCurrency = 'USD', convert = (value) => value, relatedEntries = [] } = {}) {
  const signedBase = Number(entry?.signedAmount || 0)
  const converted = Number(convert(signedBase)) || 0
  const originalCurrency = normalizeStatementCurrencyCode(entry?.originalCurrency)
  const originalAmount = Math.abs(Number(entry?.originalAmount))
  const showingForeign = normalizeStatementCurrencyCode(displayCurrency) !== normalizeStatementCurrencyCode(baseCurrency)
  const useOriginal = showingForeign
    && originalCurrency === normalizeStatementCurrencyCode(displayCurrency)
    && Number.isFinite(originalAmount)
    && signedBase !== 0
  const displaySigned = useOriginal ? Math.sign(signedBase) * originalAmount : converted
  if (showingForeign && isStatementExchangeAdjustment(entry)) {
    const somGap = statementExchangeSomGap(entry, relatedEntries, { displayCurrency, convert })
    const magnitude = somGap == null ? Math.abs(converted) : somGap
    const exchangeSigned = Math.sign(signedBase || 1) * magnitude
    const isGain = /exchange gain adjustment/i.test(`${entry?.description || ''} ${entry?.lineNarration || ''}`)
    return {
      ...entry,
      displayDebitAmount: exchangeSigned > 0 ? magnitude : 0,
      displayCreditAmount: exchangeSigned < 0 ? magnitude : 0,
      displaySignedAmount: 0,
      displayFxAdjustment: -converted,
      displayExchangeDifference: isGain ? -magnitude : magnitude,
    }
  }
  return {
    ...entry,
    displayDebitAmount: displaySigned > 0 ? displaySigned : 0,
    displayCreditAmount: displaySigned < 0 ? Math.abs(displaySigned) : 0,
    displaySignedAmount: displaySigned,
    displayFxAdjustment: displaySigned - converted,
  }
}

export function sumStatementDisplayFxAdjustments(entries = []) {
  return entries.reduce((sum, entry) => sum + Number(entry?.displayFxAdjustment || 0), 0)
}

/** Newest-first display-currency running balances. Mutates entry.displayRunningBalance in place. */
export function stampStatementDisplayRunningBalances(entries = [], closingDisplayBalance = 0) {
  const sorted = [...entries].sort(sortStatementNewestFirst)
  let rb = Number(closingDisplayBalance)
  if (!Number.isFinite(rb)) rb = 0
  for (const row of sorted) {
    row.displayRunningBalance = rb
    rb -= Number(row?.displaySignedAmount || 0)
  }
  return sorted
}

/**
 * Newest-first running balances. Mutates entry.runningBalance in place.
 * Seed is the closing balance after the newest row.
 */
export function stampStatementRunningBalances(entries = [], closingBalance = 0) {
  const sorted = [...entries].sort(sortStatementNewestFirst)
  let rb = Number(closingBalance)
  if (!Number.isFinite(rb)) rb = 0
  for (const row of sorted) {
    row.runningBalance = rb
    rb -= Number(row?.signedAmount || 0)
  }
  return sorted
}

/**
 * When filters hide rows, seed from the visible signed sum so the Balance column
 * matches on-screen debit/credit arithmetic. Otherwise keep full ledger netBalance
 * (opening + full history).
 */
export function resolveVisibleStatementClosingBalance({
  filteredEntries = [],
  allEntriesCount = 0,
  ledgerNetBalance = 0,
} = {}) {
  if (filteredEntries.length !== Number(allEntriesCount || 0)) {
    return sumStatementSignedAmounts(filteredEntries)
  }
  const net = Number(ledgerNetBalance)
  return Number.isFinite(net) ? net : 0
}

/**
 * Margin Net Equity uses Credit-positive convention: favorable (+) → Cr, short (−) → Dr.
 */
export function resolveMarginEquityDirection(value) {
  const amount = Number(value || 0)
  if (amount > 0) return 'Credit'
  if (amount < 0) return 'Debit'
  return 'Flat'
}

/**
 * Grams of an unfixed voucher row still waiting for a price. Responses from
 * before the API sent unfixedOpenWeight count the whole voucher as open.
 */
export function resolveUnfixedOpenWeight(entry = {}) {
  const sent = entry?.unfixedOpenWeight
  if (sent !== undefined && sent !== null && Number.isFinite(Number(sent))) return Math.abs(Number(sent))
  return Math.abs(Number(entry?.metalSignedWeight || 0))
}

/**
 * Prefix +/- onto a Dr/Cr directional money string (abs already formatted).
 * Dr ↔ +, Cr ↔ -. Zero stays unchanged (no sign).
 */
export function withSignedDirectionalPrefix(directionalBalanceText, amount) {
  const text = String(directionalBalanceText || '')
  const n = Number(amount || 0)
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) return text
  if (text.startsWith('+') || text.startsWith('-')) return text
  return `${n > 0 ? '+' : '-'}${text}`
}

export function resolveUnfixedBookedExposureSign(entry = {}) {
  const dealSide = String(
    entry?.metalDealType || entry?.sourceTransactionType || entry?.referenceType || '',
  ).trim().toLowerCase()
  if (dealSide === 'purchase') return 1
  if (dealSide === 'sale') return -1
  const signedAmount = Number(entry?.signedAmount || 0)
  if (signedAmount < 0) return -1
  if (signedAmount > 0) return 1
  return 0
}

/** Prefer ledger debit/credit on this account over raw transaction totals. */
export function resolveBookedLedgerAmount(entry = {}) {
  const postedAmount = Math.abs(Number(
    entry?.signedAmount || entry?.debitAmount || entry?.creditAmount || 0,
  ))
  const voucherAmount = Math.abs(Number(entry?.unfixedVoucherAmount || 0))
  if (Number.isFinite(postedAmount) && postedAmount > 0) return postedAmount
  if (Number.isFinite(voucherAmount) && voucherAmount > 0) return voucherAmount
  return 0
}

/**
 * Sum unfixed metal voucher exposure by metal code.
 * - `unpriced`: only the voucher amount not yet posted to the ledger (debtor / trading).
 * - `booked`: ledger-posted amount on this account (creditor / vendor AP), falling back to voucher when unposted.
 */
export function accumulateUnfixedVoucherRevaluationByMetal(
  entries = [],
  {
    mode = 'unpriced',
    resolveFixStatus = () => '',
    isMetalEntry = () => false,
    resolveMetalCode = () => '-',
  } = {},
) {
  const seenBookedTransactions = new Set()

  return entries.reduce((acc, entry) => {
    if (resolveFixStatus(entry) !== 'unfixed') return acc
    if (!isMetalEntry(entry)) return acc

    const dealSide = String(
      entry?.metalDealType || entry?.sourceTransactionType || entry?.referenceType || '',
    ).trim().toLowerCase()
    if (dealSide !== 'sale' && dealSide !== 'purchase') return acc

    const voucherAmount = Math.abs(Number(entry?.unfixedVoucherAmount || 0))
    const postedAmount = Math.abs(Number(
      entry?.signedAmount || entry?.debitAmount || entry?.creditAmount || 0,
    ))

    let signedAmount = 0
    if (mode === 'booked') {
      const txKey = String(entry?.sourceTransactionId || entry?._id || '').trim()
      if (txKey) {
        if (seenBookedTransactions.has(txKey)) return acc
        seenBookedTransactions.add(txKey)
      }
      const bookedAmount = resolveBookedLedgerAmount(entry)
      if (!Number.isFinite(bookedAmount) || bookedAmount <= 0) return acc
      const sign = resolveUnfixedBookedExposureSign(entry)
      if (!sign) return acc
      signedAmount = bookedAmount * sign
    } else {
      if (!Number.isFinite(voucherAmount) || voucherAmount <= 0) return acc
      const unpricedAmount = toMoney(Math.max(voucherAmount - postedAmount, 0))
      if (unpricedAmount <= 0) return acc
      const exposureSign = Number(entry?.signedAmount || 0) < 0 ? -1 : 1
      signedAmount = unpricedAmount * exposureSign
    }

    const metalCode = resolveMetalCode(entry)
    if (metalCode === 'XAG') acc.silver += signedAmount
    else if (metalCode === 'XAU') acc.gold += signedAmount
    else acc.other += signedAmount
    return acc
  }, { gold: 0, silver: 0, other: 0 })
}

export function resolveStatementSignedAmount(entry = {}) {
  const signed = Number(entry?.signedAmount)
  if (Number.isFinite(signed) && signed !== 0) return signed
  return Number(entry?.debitAmount || 0) - Number(entry?.creditAmount || 0)
}

const EXPORT_DEAL_RANK = {
  purchase: 10,
  sale: 20,
  metal_receipt: 30,
  metal_payment: 40,
}

export function resolveStatementExportDealRank(entry = {}) {
  const deal = String(
    entry?.metalDealType || entry?.sourceTransactionType || entry?.referenceType || '',
  ).trim().toLowerCase()
  return EXPORT_DEAL_RANK[deal] ?? 50
}

/** Oldest-first export order: date, then business deal sequence, then receipt/doc no. */
export function sortStatementEntriesForExport(entries = [], resolveReceiptNo = (entry) => String(entry?._id || '')) {
  return [...entries].sort((left, right) => {
    const leftDate = left?.date ? new Date(left.date).getTime() : 0
    const rightDate = right?.date ? new Date(right.date).getTime() : 0
    if (leftDate !== rightDate) return leftDate - rightDate
    const rankDiff = resolveStatementExportDealRank(left) - resolveStatementExportDealRank(right)
    if (rankDiff !== 0) return rankDiff
    return String(resolveReceiptNo(left)).localeCompare(
      String(resolveReceiptNo(right)),
      undefined,
      { numeric: true, sensitivity: 'base' },
    )
  })
}

/**
 * Derive Balance B/F for PDF/print export from closing balances minus in-period movement.
 * Avoids reusing API running balances that are computed newest-first.
 */
export function computeStatementExportOpeningBalances({
  exportEntries = [],
  closingNetBalance = 0,
  closingPureWeight = 0,
  matchesMetalEntry = () => true,
} = {}) {
  const totalSignedUsdMovement = exportEntries.reduce(
    (sum, entry) => sum + resolveStatementSignedAmount(entry),
    0,
  )
  const totalPureWeightMovement = exportEntries.reduce((sum, entry) => {
    if (!matchesMetalEntry(entry)) return sum
    return sum + Number(entry?.metalSignedWeight || 0)
  }, 0)

  const closingUsdBalance = Number(closingNetBalance || 0)
  const closingPure = Number(closingPureWeight || 0)

  return {
    openingUsdBalance: closingUsdBalance - totalSignedUsdMovement,
    openingPureWeight: closingPure - totalPureWeightMovement,
    closingUsdBalance,
    closingPureWeight: closingPure,
    totalSignedUsdMovement,
    totalPureWeightMovement,
  }
}

export function calculateAccountSummaryMetrics({
  totalFunds = 0,
  revaluation = 0,
  marginAmount = 0,
} = {}) {
  const signedFunds = Number(totalFunds || 0)
  const revaluationValue = Number(revaluation || 0)
  const marginValue = Math.abs(Number(marginAmount || 0))
  const fundsExposure = Math.abs(signedFunds)
  const netEquity = signedFunds + revaluationValue
  const excess = netEquity - marginValue
  const marginPercent = marginValue > 0 ? (netEquity / marginValue) * 100 : 0

  return {
    fundsExposure,
    netEquity,
    excess,
    marginPercent,
  }
}

export function formatMarginExcessDisplay(value, formatValue = (amount) => String(amount)) {
  const num = Number(value || 0)
  if (Math.abs(num) < 0.005) return formatValue(0)
  if (num > 0) return `Excess ${formatValue(num)}`
  return `Short ${formatValue(Math.abs(num))}`
}

/** Below this, account enquiry treats margin as absent for Short/Favorable wording. */
export const ACCOUNT_ENQUIRY_NEGLIGIBLE_MARGIN = 0.005

export function normalizeAccountEnquiryNetDirection(netDirection) {
  const raw = String(netDirection || '').trim().toLowerCase()
  if (raw === 'credit' || raw === 'cr') return 'credit'
  if (raw === 'debit' || raw === 'dr') return 'debit'
  return 'flat'
}

/**
 * Account Details (enquiry) excess label: when margin @ 2% is ~zero, a credit-direction
 * ledger balance must not be labeled "Short" — that is favorable prepayment / liability credit.
 */
export function formatAccountEnquiryExcessDisplay({
  excess = 0,
  marginAmount = 0,
  netDirection = '',
  formatValue = (amount) => String(amount),
} = {}) {
  const marginValue = Math.abs(Number(marginAmount || 0))
  const excessNum = Number(excess || 0)
  if (marginValue >= ACCOUNT_ENQUIRY_NEGLIGIBLE_MARGIN) {
    return formatMarginExcessDisplay(excessNum, formatValue)
  }
  if (Math.abs(excessNum) < ACCOUNT_ENQUIRY_NEGLIGIBLE_MARGIN) return formatValue(0)
  if (normalizeAccountEnquiryNetDirection(netDirection) === 'credit' && excessNum < 0) {
    return `Favorable ${formatValue(Math.abs(excessNum))}`
  }
  return formatMarginExcessDisplay(excessNum, formatValue)
}

/** Color for signed enquiry metrics (net equity, excess): credit + no margin + negative signed => favorable green. */
export function getAccountEnquirySignedMetricColor(value, { marginAmount = 0, netDirection = '' } = {}) {
  const num = Number(value || 0)
  const marginValue = Math.abs(Number(marginAmount || 0))
  if (
    marginValue < ACCOUNT_ENQUIRY_NEGLIGIBLE_MARGIN
    && normalizeAccountEnquiryNetDirection(netDirection) === 'credit'
    && num < 0
  ) {
    return '#15803d'
  }
  return num >= 0 ? '#111827' : '#c0392b'
}
