import type { TransactionRow } from '@/src/api/transactions'
import { firstJvAccountCode, type GroupedJvVoucher } from '@/src/utils/jvLedgerGrouping'
import {
  apiTypeToLabel,
  isIncomeTransactionType,
  isNexaVisibleTransactionType,
  isOutcomeTransactionType,
  jvCategoryKey,
  operationKeyMatchesCategory,
  transactionCategoryKey,
  type OperationTypeOption,
} from '@/src/constants/transactionTypes'
import {
  getTransactionDescription,
  getTransactionNarration,
  getTransactionPartyLabel,
} from '@/src/utils/transactionFilters'
import { formatAmount } from '@/src/utils/money'

export type OperationEntry =
  | {
      kind: 'transaction'
      id: string
      date: string
      categoryKey: string
      amount: number
      currency: string
      title: string
      subtitle: string
      narration: string
      accountRef: string
      isOutcome: boolean
      isIncome: boolean
      row: TransactionRow
    }
  | {
      kind: 'jv'
      id: string
      date: string
      categoryKey: string
      jvType: 'journal' | 'bank_jv'
      amount: number
      currency: string
      title: string
      subtitle: string
      narration: string
      accountRef: string
      isOutcome: boolean
      isIncome: boolean
      voucher: GroupedJvVoucher
    }

export type OperationsFilterState = {
  search: string
  status: string
  operationKey: string
  startDate: string
  endDate: string
  accountCode: string
}

export type CategorySummary = {
  categoryKey: string
  label: string
  count: number
  totalAmount: number
  isOutcome: boolean
  isIncome: boolean
}

export type OutcomeIncomeTotals = {
  outcome: number
  income: number
}

export type DateSection = {
  title: string
  dateKey: string
  data: OperationEntry[]
}

function maskAccountCode(code: string): string {
  const raw = String(code || '').trim()
  if (!raw || raw.length <= 6) return raw || '—'
  return `${raw.slice(0, 6)}${'*'.repeat(Math.min(8, raw.length - 6))}${raw.slice(-2)}`
}

function resolveAccountRef(debitCode?: string, creditCode?: string): string {
  const dr = String(debitCode || '').trim()
  const cr = String(creditCode || '').trim()
  if (dr && cr && dr !== cr) return maskAccountCode(dr)
  return maskAccountCode(dr || cr)
}

function parseDateKey(dateStr: string): string {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

export type MonthPreset = {
  label: string
  startDate: string
  endDate: string
}

function isFullCalendarMonth(startDate: string, endDate: string): boolean {
  if (!startDate || !endDate) return false
  const start = new Date(`${startDate}T12:00:00`)
  const end = new Date(`${endDate}T12:00:00`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false
  if (start.getDate() !== 1) return false
  if (start.getFullYear() !== end.getFullYear() || start.getMonth() !== end.getMonth()) return false
  const lastDay = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate()
  return end.getDate() === lastDay
}

export function formatMonthPillLabel(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return 'All'
  if (isFullCalendarMonth(startDate, endDate)) {
    const start = new Date(`${startDate}T12:00:00`)
    const now = new Date()
    const monthName = start.toLocaleDateString(undefined, { month: 'long' })
    if (start.getFullYear() === now.getFullYear()) return monthName
    return `${monthName} ${start.getFullYear()}`
  }
  return formatPeriodLabel(startDate, endDate)
}

function formatLocalDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export const MIN_TRANSACTION_MONTH_YEAR = 2026

export function monthPresets(count = 24, minYear = MIN_TRANSACTION_MONTH_YEAR): MonthPreset[] {
  const presets: MonthPreset[] = []
  const now = new Date()

  for (let i = 0; i < count; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    if (d.getFullYear() < minYear) break
    const start = new Date(d.getFullYear(), d.getMonth(), 1)
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0)
    const startDate = formatLocalDate(start)
    const endDate = formatLocalDate(end)
    presets.push({
      label: formatMonthPillLabel(startDate, endDate),
      startDate,
      endDate,
    })
  }

  return presets
}

export function allDatesMonthPreset(): MonthPreset {
  return { label: 'All', startDate: '', endDate: '' }
}

export function buildMonthFilterOptions(): MonthPreset[] {
  return [allDatesMonthPreset(), ...monthPresets(24)]
}

export function formatSectionDate(dateKey: string): string {
  if (!dateKey) return '—'
  const d = new Date(`${dateKey}T12:00:00`)
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatPeriodLabel(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return 'All dates'
  const fmt = (s: string) => {
    const d = new Date(`${s}T12:00:00`)
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })
  }
  if (startDate && endDate) return `${fmt(startDate)} – ${fmt(endDate)}`
  if (startDate) return `From ${fmt(startDate)}`
  return `Until ${fmt(endDate)}`
}

export function categoryLabel(categoryKey: string): string {
  if (categoryKey === 'jv_journal') return 'Normal JV'
  if (categoryKey === 'jv_bank') return 'Bank JV'
  if (categoryKey.startsWith('txn_')) {
    return apiTypeToLabel(categoryKey.replace(/^txn_/, ''))
  }
  return categoryKey
}

function normalizeCurrencyCode(value = ''): string {
  const code = String(value || '').trim().toUpperCase()
  if (['SOM', 'SOMS', 'SUM'].includes(code)) return 'UZS'
  return code
}

/** Convert document face amount → company base (USD). amount × exchangeRate when currencies differ. */
function toBaseAmount(
  faceAmount: number,
  exchangeRate: number | undefined,
  documentCurrency: string | undefined,
  baseCurrency: string,
): number {
  const face = Number(faceAmount || 0)
  const doc = normalizeCurrencyCode(documentCurrency)
  const base = normalizeCurrencyCode(baseCurrency) || 'USD'
  if (doc && doc === base) return face
  const rate = Number(exchangeRate)
  if (Number.isFinite(rate) && rate > 0) return face * rate
  return face
}

export function transactionToOperation(tx: TransactionRow, baseCurrency: string): OperationEntry {
  const apiType = String(tx.type || '').toLowerCase()
  const currency = String(baseCurrency || 'USD').trim().toUpperCase() || 'USD'
  const amount = toBaseAmount(Number(tx.amount || 0), tx.exchangeRate, tx.currency, currency)
  const debitCode = tx.debitAccountId?.accountCode
  const creditCode = tx.creditAccountId?.accountCode

  const title = getTransactionPartyLabel(tx)
  const narration = getTransactionNarration(tx)
  return {
    kind: 'transaction',
    id: tx._id,
    date: tx.date || tx.createdAt || '',
    categoryKey: transactionCategoryKey(apiType),
    amount,
    currency,
    title,
    subtitle: apiTypeToLabel(apiType),
    narration: narration && narration !== title ? narration : '',
    accountRef: resolveAccountRef(debitCode, creditCode),
    isOutcome: isOutcomeTransactionType(apiType),
    isIncome: isIncomeTransactionType(apiType),
    row: tx,
  }
}

function jvToOperation(voucher: GroupedJvVoucher, baseCurrency: string): OperationEntry {
  const jvType = String(voucher.referenceType || 'journal').toLowerCase() as 'journal' | 'bank_jv'
  // Always show base-currency totals on the Transactions list (not document face UZS/etc).
  const amount = Number(voucher.totalBaseAmount || 0)
  const currency = String(baseCurrency || 'USD').trim().toUpperCase() || 'USD'

  const title = voucher.voucherNo !== '—' ? voucher.voucherNo : voucher.narration
  const narration = String(voucher.narration || '').trim()
  return {
    kind: 'jv',
    id: voucher.key,
    date: voucher.date || '',
    categoryKey: jvCategoryKey(jvType),
    jvType: jvType === 'bank_jv' ? 'bank_jv' : 'journal',
    amount,
    currency,
    title,
    subtitle: jvType === 'bank_jv' ? 'Bank JV' : 'Normal JV',
    narration: narration && narration !== title ? narration : '',
    accountRef: resolveAccountRef(
      firstJvAccountCode(voucher.debitAccounts),
      firstJvAccountCode(voucher.creditAccounts),
    ),
    isOutcome: true,
    isIncome: false,
    voucher,
  }
}

function matchesSearch(entry: OperationEntry, search: string): boolean {
  const q = search.trim().toLowerCase()
  if (!q) return true
  if (entry.kind === 'transaction') {
    const tx = entry.row
    const hay = [
      entry.title,
      entry.subtitle,
      entry.narration,
      getTransactionDescription(tx),
      tx.voucherMeta?.vocNo,
      tx.voucherMeta?.refNo,
      tx.currency,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  }
  const v = entry.voucher
  const hay = [entry.title, entry.subtitle, v.narration, v.debitAccounts, v.creditAccounts, v.chequeNo, v.autoTxNo]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return hay.includes(q)
}

function matchesAccount(entry: OperationEntry, accountCode: string): boolean {
  const code = accountCode.trim().toLowerCase()
  if (!code) return true
  if (entry.kind === 'transaction') {
    const dr = String(entry.row.debitAccountId?.accountCode || '').toLowerCase()
    const cr = String(entry.row.creditAccountId?.accountCode || '').toLowerCase()
    return dr === code || cr === code
  }
  const dr = entry.voucher.debitAccounts.toLowerCase()
  const cr = entry.voucher.creditAccounts.toLowerCase()
  return dr.includes(code) || cr.includes(code)
}

function matchesOperationKey(entry: OperationEntry, operationKey: string): boolean {
  if (!operationKey) return true
  return operationKeyMatchesCategory(operationKey, entry.categoryKey)
}

function matchesStatus(entry: OperationEntry, status: string): boolean {
  if (!status) return true
  if (entry.kind !== 'transaction') return true
  return String(entry.row.status || '').toLowerCase() === status.toLowerCase()
}

export function buildOperationEntries(
  transactions: TransactionRow[],
  jvVouchers: GroupedJvVoucher[],
  baseCurrency: string,
): OperationEntry[] {
  const txnOps = transactions
    .filter((tx) => isNexaVisibleTransactionType(String(tx.type || '')))
    .map((tx) => transactionToOperation(tx, baseCurrency))
  const jvOps = jvVouchers.map((v) => jvToOperation(v, baseCurrency))
  return [...txnOps, ...jvOps].sort((a, b) => {
    const aTs = new Date(a.date || 0).getTime()
    const bTs = new Date(b.date || 0).getTime()
    return bTs - aTs
  })
}

export function filterOperationEntries(
  entries: OperationEntry[],
  filters: OperationsFilterState,
): OperationEntry[] {
  return entries.filter(
    (e) =>
      matchesSearch(e, filters.search) &&
      matchesAccount(e, filters.accountCode) &&
      matchesOperationKey(e, filters.operationKey) &&
      matchesStatus(e, filters.status),
  )
}

export function computeOutcomeIncome(entries: OperationEntry[]): OutcomeIncomeTotals {
  let outcome = 0
  let income = 0
  for (const e of entries) {
    const amt = Math.abs(Number(e.amount || 0))
    if (e.isOutcome) outcome += amt
    if (e.isIncome) income += amt
  }
  return { outcome, income }
}

export function computeCategorySummaries(entries: OperationEntry[]): CategorySummary[] {
  const map = new Map<string, CategorySummary>()
  for (const e of entries) {
    const existing = map.get(e.categoryKey)
    const amt = Math.abs(Number(e.amount || 0))
    if (existing) {
      existing.count += 1
      existing.totalAmount += amt
    } else {
      map.set(e.categoryKey, {
        categoryKey: e.categoryKey,
        label: categoryLabel(e.categoryKey),
        count: 1,
        totalAmount: amt,
        isOutcome: e.isOutcome,
        isIncome: e.isIncome,
      })
    }
  }
  return [...map.values()].sort((a, b) => b.totalAmount - a.totalAmount)
}

export function groupEntriesByDate(entries: OperationEntry[]): DateSection[] {
  const map = new Map<string, OperationEntry[]>()
  for (const e of entries) {
    const key = parseDateKey(e.date)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(e)
  }
  return [...map.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([dateKey, data]) => ({
      dateKey,
      title: formatSectionDate(dateKey),
      data,
    }))
}

export function filterOperationOptions(
  options: OperationTypeOption[],
  canTransactions: boolean,
  canLedger: boolean,
): OperationTypeOption[] {
  return options.filter((opt) => {
    if (!opt.key) return true
    if (opt.source === 'jv') return canLedger
    return canTransactions
  })
}

export function currentMonthDateRange(): { startDate: string; endDate: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), 1)
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { startDate: formatLocalDate(start), endDate: formatLocalDate(end) }
}

export function lastMonthDateRange(): { startDate: string; endDate: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const end = new Date(now.getFullYear(), now.getMonth(), 0)
  return { startDate: formatLocalDate(start), endDate: formatLocalDate(end) }
}

export function formatMoneyAmount(amount: number, currency: string, signed = false): string {
  const n = Number(amount || 0)
  const code = String(currency || 'USD').trim().toUpperCase() || 'USD'
  const formatted = formatAmount(Math.abs(n), { currencyCode: code })
  if (!signed) return `${formatted} ${code}`
  const sign = n < 0 ? '- ' : n > 0 ? '+ ' : ''
  return `${sign}${formatted} ${code}`
}
