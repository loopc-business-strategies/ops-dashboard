import { getCurrencyDisplayPrecision } from '@/src/utils/money'

/** Fallback when currency precision is unknown (USD-style cents). */
const ZERO_EPS_FALLBACK = 0.005

export const ACCOUNT_TYPE_ORDER = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'] as const

export type AccountBalanceRow = {
  accountName?: string
  accountCode?: string
  accountType?: string
  balance?: number
  currency?: string
}

export type AccountBalanceSection = {
  key: string
  labelKey:
    | 'accountSectionAssets'
    | 'accountSectionLiabilities'
    | 'accountSectionEquity'
    | 'accountSectionIncome'
    | 'accountSectionExpenses'
    | 'accountSectionOther'
  rows: AccountBalanceRow[]
}

const TYPE_LABEL_KEYS: Record<string, AccountBalanceSection['labelKey']> = {
  Asset: 'accountSectionAssets',
  Liability: 'accountSectionLiabilities',
  Equity: 'accountSectionEquity',
  Income: 'accountSectionIncome',
  Expense: 'accountSectionExpenses',
  Other: 'accountSectionOther',
}

function rowKey(row: AccountBalanceRow) {
  return `${String(row?.accountCode || '').trim()}::${String(row?.accountName || '').trim()}`
}

/** Hide balances that round to display 0.00 in the given currency. */
export function zeroBalanceEpsilon(currencyCode = 'USD') {
  try {
    const digits = getCurrencyDisplayPrecision(currencyCode)
    if (!Number.isFinite(digits) || digits < 0) return ZERO_EPS_FALLBACK
    return 10 ** -digits / 2
  } catch {
    return ZERO_EPS_FALLBACK
  }
}

export function hasNonZeroBalance(row: { balance?: number } | null | undefined, currencyCode = 'USD') {
  const n = Math.abs(Number(row?.balance || 0))
  if (!Number.isFinite(n) || n === 0) return false
  return n >= zeroBalanceEpsilon(currencyCode)
}

type DashboardBalanceSource = {
  allAccountBalances?: AccountBalanceRow[]
  allCashBankBalances?: AccountBalanceRow[]
  bankBalances?: AccountBalanceRow[]
  cashBalances?: AccountBalanceRow[]
}

export function collectCashBankBalanceRows(dashboard: DashboardBalanceSource | null | undefined) {
  const all = Array.isArray(dashboard?.allCashBankBalances) ? dashboard!.allCashBankBalances! : []
  if (all.length) return all
  const bank = Array.isArray(dashboard?.bankBalances) ? dashboard!.bankBalances! : []
  const cash = Array.isArray(dashboard?.cashBalances) ? dashboard!.cashBalances! : []
  const seen = new Set<string>()
  const merged: AccountBalanceRow[] = []
  for (const row of [...bank, ...cash]) {
    const key = rowKey(row)
    if (!key || key === '::' || seen.has(key)) continue
    seen.add(key)
    merged.push(row)
  }
  return merged
}

export function collectAccountBalanceRows(dashboard: DashboardBalanceSource | null | undefined) {
  const all = Array.isArray(dashboard?.allAccountBalances) ? dashboard!.allAccountBalances! : []
  if (all.length) return all
  return collectCashBankBalanceRows(dashboard).map((row) => ({
    ...row,
    accountType: row.accountType || 'Asset',
  }))
}

export function categorizeAccountBalances(
  rows: AccountBalanceRow[] = [],
  { hideZero = true, currencyCode = 'USD' }: { hideZero?: boolean; currencyCode?: string } = {},
): AccountBalanceSection[] {
  const buckets: Record<string, AccountBalanceRow[]> = Object.fromEntries(
    [...ACCOUNT_TYPE_ORDER, 'Other'].map((type) => [type, [] as AccountBalanceRow[]]),
  )
  const byCode = (a: AccountBalanceRow, b: AccountBalanceRow) =>
    String(a.accountCode || '').localeCompare(String(b.accountCode || ''))

  for (const row of Array.isArray(rows) ? rows : []) {
    if (hideZero && !hasNonZeroBalance(row, currencyCode)) continue
    const type = String(row?.accountType || '').trim()
    const key = buckets[type] ? type : 'Other'
    buckets[key].push(row)
  }

  return [...ACCOUNT_TYPE_ORDER, 'Other']
    .map((type) => {
      const list = buckets[type]
      list.sort(byCode)
      return {
        key: type.toLowerCase(),
        labelKey: TYPE_LABEL_KEYS[type] || 'accountSectionOther',
        rows: list,
      } satisfies AccountBalanceSection
    })
    .filter((section) => section.rows.length > 0)
}

export function accountBalanceSections(
  dashboard: DashboardBalanceSource | null | undefined,
  options: { hideZero?: boolean; currencyCode?: string } = {},
) {
  return categorizeAccountBalances(collectAccountBalanceRows(dashboard), options)
}

/** Footer total = Assets only (summing all types nets ≈ 0 on a balanced book). */
export function accountBalancesAssetTotal(sections: AccountBalanceSection[]) {
  const allRows = sections.flatMap((section) => section.rows)
  const assetRows = sections.find((section) => section.key === 'asset')?.rows || []
  const rows = assetRows.length ? assetRows : allRows
  return rows.reduce((s, a) => s + Number(a.balance || 0), 0)
}
