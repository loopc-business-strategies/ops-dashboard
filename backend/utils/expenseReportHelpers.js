const {
  getLedgerEntryAmount,
  isDashboardExpenseRegisterEntry,
  isInventoryPurchaseLedgerEntry,
  getDashboardExpenseCategory,
  filterVoidedExpenseLedgerEntries,
} = require('./ledgerBalanceBatch')

const PAYMENT_SOURCE_LABELS = {
  bank: 'Bank',
  cash: 'Cash',
  transfer: 'Transfer',
  other: 'Other',
}

function formatAccountLabel(meta) {
  if (!meta) return 'Unknown'
  const name = String(meta.accountName || '').trim()
  const code = String(meta.accountCode || '').trim()
  if (name && code) return `${name} (${code})`
  return name || code || 'Unknown'
}

function classifyPaymentSource(creditAccountMeta, entry) {
  const paymentType = String(entry?.paymentType || '').trim().toLowerCase()
  if (paymentType === 'bank') return 'bank'
  if (paymentType === 'cash') return 'cash'
  if (paymentType === 'transfer') return 'transfer'

  const ref = String(entry?.referenceType || '').toLowerCase()
  if (ref.includes('bank')) return 'bank'

  const name = String(creditAccountMeta?.accountName || '').toLowerCase()
  const code = String(creditAccountMeta?.accountCode || '').trim()
  if (/bank/.test(name)) return 'bank'
  if (/cash/.test(name)) return 'cash'
  if (/^10/.test(code)) {
    if (/bank/.test(name)) return 'bank'
    if (/cash/.test(name)) return 'cash'
    return 'bank'
  }

  return 'other'
}

function buildExpensePaymentRoute(entry, accountMetaMap) {
  const debitMeta = accountMetaMap.get(String(entry?.debitAccountId)) || {}
  const creditMeta = accountMetaMap.get(String(entry?.creditAccountId)) || {}
  const debitLabel = formatAccountLabel(debitMeta)
  const creditLabel = formatAccountLabel(creditMeta)
  return `${creditLabel} → ${debitLabel}`
}

function paymentSourceToMethodLabel(paymentSource) {
  return PAYMENT_SOURCE_LABELS[paymentSource] || PAYMENT_SOURCE_LABELS.other
}

function resolveLedgerRef(entry) {
  const autoTxNo = String(entry?.autoTxNo || '').trim()
  const txRefNo = String(entry?.txRefNo || '').trim()
  const chequeNo = String(entry?.chequeNo || '').trim()
  return autoTxNo || txRefNo || chequeNo || ''
}

function mapExpenseLedgerEntry(entry, accountMetaMap, getAccountType, toMoney, baseCurrencyCode = 'USD') {
  const debitMeta = accountMetaMap.get(String(entry.debitAccountId)) || {}
  const creditMeta = accountMetaMap.get(String(entry.creditAccountId)) || {}
  const debitType = getAccountType(entry.debitAccountId)
  const creditType = getAccountType(entry.creditAccountId)
  const isCreditExpense = creditType === 'Expense' && debitType !== 'Expense'
  // Amount is already base (amount × exchangeRate); always label with base currency.
  const resolvedCurrency = String(baseCurrencyCode || 'USD').toUpperCase()

  if (isCreditExpense) {
    const category = creditMeta.accountName || 'Other'
    const paymentSource = classifyPaymentSource(debitMeta, entry)
    const signedAmount = -getLedgerEntryAmount(entry)
    return {
      id: String(entry._id),
      date: entry.date,
      amount: toMoney(signedAmount),
      currency: resolvedCurrency,
      category,
      description: entry.description || entry.notes || '-',
      paymentSource,
      paymentMethod: paymentSourceToMethodLabel(paymentSource),
      paymentRoute: `${formatAccountLabel(creditMeta)} → ${formatAccountLabel(debitMeta)}`,
      debitAccount: {
        code: debitMeta.accountCode || '',
        name: debitMeta.accountName || '',
      },
      creditAccount: {
        code: creditMeta.accountCode || '',
        name: creditMeta.accountName || '',
      },
      fundingAccount: formatAccountLabel(debitMeta),
      expenseAccount: formatAccountLabel(creditMeta),
      ledgerRef: resolveLedgerRef(entry),
      referenceType: entry.referenceType || 'journal',
    }
  }

  const category = getDashboardExpenseCategory(entry, accountMetaMap)
    || debitMeta.accountName
    || 'Other'
  const paymentSource = classifyPaymentSource(creditMeta, entry)
  const paymentRoute = buildExpensePaymentRoute(entry, accountMetaMap)

  return {
    id: String(entry._id),
    date: entry.date,
    amount: toMoney(getLedgerEntryAmount(entry)),
    currency: resolvedCurrency,
    category,
    description: entry.description || entry.notes || '-',
    paymentSource,
    paymentMethod: paymentSourceToMethodLabel(paymentSource),
    paymentRoute,
    debitAccount: {
      code: debitMeta.accountCode || '',
      name: debitMeta.accountName || '',
    },
    creditAccount: {
      code: creditMeta.accountCode || '',
      name: creditMeta.accountName || '',
    },
    fundingAccount: formatAccountLabel(creditMeta),
    expenseAccount: formatAccountLabel(debitMeta),
    ledgerRef: resolveLedgerRef(entry),
    referenceType: entry.referenceType || 'journal',
  }
}

function buildExpenseRegisterFromLedger({
  ledgerEntries,
  accountMetaMap,
  periodStart,
  periodEnd,
  categoryFilter = '',
  paymentSourceFilter = 'all',
  limit = 200,
  toMoney,
  baseCurrencyCode = 'USD',
}) {
  const getType = (accountId) => accountMetaMap.get(String(accountId))?.accountType || ''
  const normalizedCategory = String(categoryFilter || '').trim()
  const normalizedPayment = String(paymentSourceFilter || 'all').trim().toLowerCase()
  const activeLedgerEntries = filterVoidedExpenseLedgerEntries(ledgerEntries, ledgerEntries)

  const expenseEntries = activeLedgerEntries
    .filter((entry) => {
      const entryDate = new Date(entry.date)
      if (entryDate < periodStart || entryDate > periodEnd) return false
      return isDashboardExpenseRegisterEntry(entry, getType)
    })
    .sort((a, b) => {
      const dateDiff = new Date(b.date) - new Date(a.date)
      if (dateDiff !== 0) return dateDiff
      return String(b._id).localeCompare(String(a._id))
    })

  const allItems = expenseEntries.map((entry) => mapExpenseLedgerEntry(
    entry,
    accountMetaMap,
    getType,
    toMoney,
    baseCurrencyCode,
  ))

  const categories = [...new Set(allItems.map((item) => item.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))

  let filtered = allItems
  if (normalizedCategory) {
    filtered = filtered.filter((item) => item.category === normalizedCategory)
  }
  if (normalizedPayment && normalizedPayment !== 'all') {
    filtered = filtered.filter((item) => item.paymentSource === normalizedPayment)
  }

  const roundMoney = (val) => (typeof toMoney === 'function' ? toMoney(val) : Math.round((Number(val) || 0) * 100) / 100)
  const categoryTotalsMap = new Map()
  const monthlyTotalsMap = new Map()
  let totalAmountRaw = 0

  for (const item of filtered) {
    const amt = Number(item.amount || 0)
    totalAmountRaw += amt
    const catKey = item.category || 'Other'
    categoryTotalsMap.set(catKey, (categoryTotalsMap.get(catKey) || 0) + amt)
    const d = new Date(item.date)
    if (!Number.isNaN(d.getTime())) {
      const y = d.getFullYear()
      const m = d.getMonth()
      const ymKey = `${y}-${String(m + 1).padStart(2, '0')}`
      const bucket = monthlyTotalsMap.get(ymKey) || { year: y, monthIndex: m, amount: 0, count: 0 }
      bucket.amount += amt
      bucket.count += 1
      monthlyTotalsMap.set(ymKey, bucket)
    }
  }

  let inventoryAmountRaw = 0
  let inventoryCount = 0
  for (const entry of activeLedgerEntries) {
    const d = new Date(entry.date)
    if (d < periodStart || d > periodEnd) continue
    if (!isInventoryPurchaseLedgerEntry(entry, getType)) continue
    inventoryAmountRaw += getLedgerEntryAmount(entry)
    inventoryCount += 1
  }

  const totalAmount = roundMoney(totalAmountRaw)
  const totalCount = filtered.length
  const summary = {
    inventoryPurchases: {
      total: roundMoney(inventoryAmountRaw),
      count: inventoryCount,
    },
    totalAmount,
    totalCount,
    avgAmount: totalCount > 0 ? roundMoney(totalAmount / totalCount) : 0,
    breakdown: [...categoryTotalsMap.entries()]
      .map(([name, amount]) => ({ name, amount: roundMoney(amount) }))
      .sort((a, b) => b.amount - a.amount),
    monthlyTotals: [...monthlyTotalsMap.values()]
      .map((row) => ({ ...row, amount: roundMoney(row.amount) }))
      .sort((a, b) => (a.year - b.year) || (a.monthIndex - b.monthIndex)),
  }

  const cappedLimit = Math.min(Math.max(Number(limit) || 200, 1), 500)

  return {
    total: totalCount,
    categories,
    summary,
    items: filtered.slice(0, cappedLimit),
  }
}

module.exports = {
  classifyPaymentSource,
  buildExpensePaymentRoute,
  paymentSourceToMethodLabel,
  resolveLedgerRef,
  mapExpenseLedgerEntry,
  buildExpenseRegisterFromLedger,
  formatAccountLabel,
  PAYMENT_SOURCE_LABELS,
}
