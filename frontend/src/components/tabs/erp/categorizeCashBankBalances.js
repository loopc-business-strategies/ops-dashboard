/**
 * Dashboard account-balance card helpers.
 * Prefer allAccountBalances (typed COA); fall back to liquid bank/cash lists.
 */

import { ACCOUNT_TYPES } from '../../../constants/accountTypes'
import { getCurrencyDisplayPrecision } from '../../../utils/money'

/** Fallback when currency precision is unknown (USD-style cents). */
const ZERO_EPS_FALLBACK = 0.005

const TYPE_LABELS = {
  Asset: 'Assets',
  Liability: 'Liabilities',
  Equity: 'Equity',
  Income: 'Income',
  Expense: 'Expenses',
  Other: 'Other',
}

function rowKey(row) {
  return `${String(row?.accountCode || '').trim()}::${String(row?.accountName || '').trim()}`
}

/** Hide balances that round to display 0.00 in the given currency. */
export function zeroBalanceEpsilon(currencyCode = 'USD') {
  try {
    const digits = getCurrencyDisplayPrecision(currencyCode)
    if (!Number.isFinite(digits) || digits < 0) return ZERO_EPS_FALLBACK
    return (10 ** -digits) / 2
  } catch {
    return ZERO_EPS_FALLBACK
  }
}

export function hasNonZeroBalance(row, currencyCode = 'USD') {
  const n = Math.abs(Number(row?.balance || 0))
  if (!Number.isFinite(n) || n === 0) return false
  return n >= zeroBalanceEpsilon(currencyCode)
}

export function collectCashBankBalanceRows(dashboard) {
  const all = Array.isArray(dashboard?.allCashBankBalances) ? dashboard.allCashBankBalances : []
  if (all.length) return all
  const bank = Array.isArray(dashboard?.bankBalances) ? dashboard.bankBalances : []
  const cash = Array.isArray(dashboard?.cashBalances) ? dashboard.cashBalances : []
  const seen = new Set()
  const merged = []
  for (const row of [...bank, ...cash]) {
    const key = rowKey(row)
    if (!key || seen.has(key)) continue
    seen.add(key)
    merged.push(row)
  }
  return merged
}

export function collectAccountBalanceRows(dashboard) {
  const all = Array.isArray(dashboard?.allAccountBalances) ? dashboard.allAccountBalances : []
  if (all.length) return all
  return collectCashBankBalanceRows(dashboard).map((row) => ({
    ...row,
    accountType: row.accountType || 'Asset',
  }))
}

/** @deprecated Prefer categorizeAccountBalances — kept for bank/cash heuristics. */
export function categorizeCashBankBalances(rows = []) {
  const bank = []
  const cash = []
  const other = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = String(row?.accountName || '')
    const code = String(row?.accountCode || '')
    if (/bank/i.test(name) || /^101/.test(code)) {
      bank.push(row)
    } else if (/cash/i.test(name) || /^100/.test(code) || /^102/.test(code)) {
      cash.push(row)
    } else {
      other.push(row)
    }
  }
  const byCode = (a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || ''))
  bank.sort(byCode)
  cash.sort(byCode)
  other.sort(byCode)
  return { bank, cash, other }
}

export function categorizeAccountBalances(rows = [], { hideZero = true, currencyCode = 'USD' } = {}) {
  const buckets = Object.fromEntries([...ACCOUNT_TYPES, 'Other'].map((type) => [type, []]))
  const byCode = (a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || ''))

  for (const row of Array.isArray(rows) ? rows : []) {
    if (hideZero && !hasNonZeroBalance(row, currencyCode)) continue
    const type = String(row?.accountType || '').trim()
    const key = buckets[type] ? type : 'Other'
    buckets[key].push(row)
  }

  return [...ACCOUNT_TYPES, 'Other']
    .map((type) => {
      const list = buckets[type]
      list.sort(byCode)
      return {
        key: type.toLowerCase(),
        label: TYPE_LABELS[type] || type,
        rows: list,
      }
    })
    .filter((section) => section.rows.length > 0)
}

export function cashBankBalanceGroups(dashboard) {
  return categorizeCashBankBalances(collectCashBankBalanceRows(dashboard))
}

/** Bank + Cash sections only (no VAT / stock / other COA) for the dashboard card. */
export function cashBankBalanceSections(dashboard, { hideZero = true, currencyCode = 'USD' } = {}) {
  const groups = categorizeCashBankBalances(collectCashBankBalanceRows(dashboard))
  const keep = (rows) => (hideZero ? rows.filter((row) => hasNonZeroBalance(row, currencyCode)) : rows)
  return [
    { key: 'bank', label: 'Bank', rows: keep(groups.bank) },
    { key: 'cash', label: 'Cash', rows: keep(groups.cash) },
  ].filter((section) => section.rows.length > 0)
}

export function accountBalanceSections(dashboard, options = {}) {
  return categorizeAccountBalances(collectAccountBalanceRows(dashboard), options)
}
