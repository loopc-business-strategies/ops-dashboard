export type ExpenseTrendPoint = {
  key?: string
  label?: string
  month?: string
  year?: string | number
  monthIndex?: number
  amount?: number
}

export type ExpenseMonthlyBar = {
  key: string
  label: string
  amount: number
}

/** Last N months from dashboard expenses.monthlyTrend (already filled by API). */
export function takeExpenseMonthlyBars(
  trend: ExpenseTrendPoint[] | null | undefined,
  limit = 6,
): ExpenseMonthlyBar[] {
  const rows = Array.isArray(trend) ? trend : []
  return rows.slice(-limit).map((row, index) => {
    const amount = Number(row.amount || 0)
    const label =
      String(row.label || '').trim() ||
      [row.month, row.year].filter(Boolean).join(' ') ||
      `M${index + 1}`
    return {
      key: String(row.key || `${row.year}-${row.monthIndex ?? index}`),
      label,
      amount: Number.isFinite(amount) ? amount : 0,
    }
  })
}

export function peakExpenseBarIndex(bars: ExpenseMonthlyBar[]): number {
  if (!bars.length) return -1
  let peak = 0
  for (let i = 1; i < bars.length; i += 1) {
    if (bars[i].amount > bars[peak].amount) peak = i
  }
  return bars[peak].amount > 0 ? peak : -1
}

export function maxExpenseBarAmount(bars: ExpenseMonthlyBar[]): number {
  return Math.max(...bars.map((b) => b.amount), 1)
}
