import { describe, expect, test } from 'vitest'
import {
  maxExpenseBarAmount,
  peakExpenseBarIndex,
  takeExpenseMonthlyBars,
} from '@/src/utils/expenseMonthlyTrend'

describe('expenseMonthlyTrend', () => {
  test('takeExpenseMonthlyBars keeps last 6 and formats labels', () => {
    const bars = takeExpenseMonthlyBars(
      [
        { key: '2026-01', label: 'Jan 2026', amount: 1 },
        { key: '2026-07', label: 'Jul 2026', amount: 17000 },
        { key: '2026-08', month: 'Aug', year: 2026, amount: 6400 },
        { key: '2026-09', label: 'Sep 2026', amount: 27000 },
        { key: '2026-10', label: 'Oct 2026', amount: 37000 },
        { key: '2026-11', label: 'Nov 2026', amount: 33000 },
        { key: '2026-12', label: 'Dec 2026', amount: 12000 },
      ],
      6,
    )
    expect(bars).toHaveLength(6)
    expect(bars[0].label).toBe('Jul 2026')
    expect(bars[5].amount).toBe(12000)
  })

  test('peak and max helpers', () => {
    const bars = takeExpenseMonthlyBars([
      { label: 'A', amount: 10 },
      { label: 'B', amount: 40 },
      { label: 'C', amount: 20 },
    ])
    expect(peakExpenseBarIndex(bars)).toBe(1)
    expect(maxExpenseBarAmount(bars)).toBe(40)
  })
})
