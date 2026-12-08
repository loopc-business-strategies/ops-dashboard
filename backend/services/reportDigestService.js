const Ledger = require('../models/Ledger')
const ChartOfAccount = require('../models/ChartOfAccount')
const MetalRate = require('../models/MetalRate')
const InventoryItem = require('../models/InventoryItem')
const { mergeNotificationPreferences } = require('./notificationPreferences')
const { digestT, normalizeDigestLanguage } = require('./reportDigestI18n')
const {
  summarizeInventoryByMetal,
  formatInventoryMetalParts,
} = require('./reportDigestInventory')
const { MOBILE_APP_NAME } = require('../config/mobileApp')
const { runWithTenantConnection } = require('../db/tenantModelProxy')
const { connectTenant } = require('../db/tenantConnections')
const { formatMoney } = require('../shared/money')

function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

function endOfToday() {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d
}

function startOfMonth() {
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  return d
}

function startOfYear() {
  const d = new Date()
  d.setMonth(0, 1)
  d.setHours(0, 0, 0, 0)
  return d
}

async function sumAccountTypeActivity(accountTypeMatchers, from, to) {
  const accounts = await ChartOfAccount.find({
    isDeleted: { $ne: true },
    accountType: { $in: accountTypeMatchers },
  })
    .select('_id')
    .limit(400)
    .lean()
  const ids = accounts.map((a) => a._id)
  if (!ids.length) return 0

  const rows = await Ledger.find({
    isDeleted: { $ne: true },
    date: { $gte: from, $lte: to },
    $or: [{ debitAccountId: { $in: ids } }, { creditAccountId: { $in: ids } }],
  })
    .select('amount exchangeRate debitAccountId creditAccountId')
    .lean()

  let total = 0
  const idSet = new Set(ids.map((id) => String(id)))
  for (const row of rows) {
    const amt = Number(row.amount || 0) * Number(row.exchangeRate || 1)
    if (idSet.has(String(row.debitAccountId))) total += amt
    if (idSet.has(String(row.creditAccountId))) total -= amt
  }
  return total
}

function fmtMoney(n, currency = 'USD') {
  return formatMoney(n, currency)
}

/** Skip display-rounded USD 0.00 (and tiny float noise) from digest lines. */
const ZERO_MONEY_EPS = 0.005

function isNonZeroMoney(n) {
  return Math.abs(Number(n) || 0) >= ZERO_MONEY_EPS
}

async function withTenantModels(tenant, fn) {
  const connection = await connectTenant(tenant)
  return runWithTenantConnection(connection, tenant, fn)
}

async function buildReportDigestText(tenant, preferences = {}) {
  const merged = mergeNotificationPreferences(preferences)
  const digest = merged.reportDigest
  const lang = normalizeDigestLanguage(merged.language || digest.language)
  const lines = [digestT(lang, 'title', { app: MOBILE_APP_NAME })]

  return withTenantModels(tenant, async () => {
    const from = startOfToday()
    const to = endOfToday()

    if (digest.includeExpensesToday) {
      const expenseAccounts = await ChartOfAccount.find({
        isDeleted: { $ne: true },
        accountType: { $in: ['Expense', 'expense', 'Liability'] },
      }).select('_id accountCode accountName').limit(200).lean()
      const expenseIds = expenseAccounts.map((a) => a._id)
      let expenseTotal = 0
      if (expenseIds.length) {
        const rows = await Ledger.find({
          isDeleted: { $ne: true },
          date: { $gte: from, $lte: to },
          $or: [{ debitAccountId: { $in: expenseIds } }, { creditAccountId: { $in: expenseIds } }],
        }).select('amount exchangeRate debitAccountId creditAccountId').lean()
        for (const row of rows) {
          const amt = Number(row.amount || 0) * Number(row.exchangeRate || 1)
          if (expenseIds.some((id) => String(id) === String(row.debitAccountId))) expenseTotal += amt
          if (expenseIds.some((id) => String(id) === String(row.creditAccountId))) expenseTotal -= amt
        }
      }
      const expenseShown = Math.max(0, expenseTotal)
      if (isNonZeroMoney(expenseShown)) {
        lines.push(digestT(lang, 'expensesToday', { amount: fmtMoney(expenseShown) }))
      }
    }

    // Sales/receipts today intentionally omitted from Nexa push digest.

    if (digest.includeBankCashBalance) {
      const cashBank = await ChartOfAccount.find({
        isDeleted: { $ne: true },
        isActive: { $ne: false },
        $or: [
          { accountName: /bank|cash/i },
          { accountCode: /^1[0-2]/ },
        ],
      }).select('_id accountCode accountName').limit(100).lean()
      let balance = 0
      for (const acc of cashBank) {
        const rows = await Ledger.find({
          isDeleted: { $ne: true },
          $or: [{ debitAccountId: acc._id }, { creditAccountId: acc._id }],
        }).select('amount exchangeRate debitAccountId creditAccountId').limit(5000).lean()
        for (const row of rows) {
          const amt = Number(row.amount || 0) * Number(row.exchangeRate || 1)
          if (String(row.debitAccountId) === String(acc._id)) balance += amt
          if (String(row.creditAccountId) === String(acc._id)) balance -= amt
        }
      }
      if (isNonZeroMoney(balance)) {
        lines.push(digestT(lang, 'bankCash', { amount: fmtMoney(balance) }))
      }
    }

    if (digest.includeGoldPrice) {
      const rate = await MetalRate.findOne({}).sort({ updatedAt: -1 }).lean()
      const gold = Number(rate?.goldPrice || 0)
      const unit = String(rate?.priceUnit || 'USD/oz')
      if (gold > 0) {
        lines.push(digestT(lang, 'gold', { price: gold.toFixed(2), unit }))
      }
    }

    if (digest.includeInventorySummary) {
      const products = await InventoryItem.find({
        isDeleted: { $ne: true },
      })
        .select('name category quantity')
        .limit(2000)
        .lean()

      const metalRows = summarizeInventoryByMetal(products)
      const parts = formatInventoryMetalParts(metalRows)
      if (parts) {
        lines.push(digestT(lang, 'inventory', { parts }))
      }
    }

    if (digest.includeProfitLoss) {
      const yearFrom = startOfYear()
      // Debit-positive on expense / credit-positive on income → flip income sign for net profit.
      const expenseYtd = await sumAccountTypeActivity(['Expense', 'expense'], yearFrom, to)
      const incomeYtdRaw = await sumAccountTypeActivity(['Income', 'income', 'Revenue', 'revenue'], yearFrom, to)
      const incomeYtd = -incomeYtdRaw
      const netProfit = incomeYtd - Math.max(0, expenseYtd)
      if (isNonZeroMoney(netProfit)) {
        lines.push(digestT(lang, 'pnl', { amount: fmtMoney(netProfit) }))
      }
    }

    return lines.join('\n')
  })
}

module.exports = {
  buildReportDigestText,
}
