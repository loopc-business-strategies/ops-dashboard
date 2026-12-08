import { describe, expect, test } from 'vitest'
import {
  filterAndSortDashboardMarginRows,
  formatMarginPercent,
  hasNonZeroEquity,
  mapMarginRow,
} from '@/src/utils/marginWidgetHelpers'

describe('filterAndSortDashboardMarginRows', () => {
  test('hides zero equity only; keeps zero margin % when equity is real', () => {
    const rows = filterAndSortDashboardMarginRows([
      { name: 'Zero Co', equity: 0, marginPercent: 0 },
      { name: 'Low Co', equity: -100, marginPercent: 12 },
      { name: 'High Co', equity: 500, marginPercent: 0 },
      { name: 'Tiny Co', equity: 0.002, marginPercent: 0 },
    ])
    // High Co stays (equity 500, margin 0%); Tiny/Zero dropped for equity ≈ 0
    expect(rows.map((r) => r.name)).toEqual(['High Co', 'Low Co'])
  })

  test('optional hideZeroMargin drops 0.0% rows', () => {
    const rows = filterAndSortDashboardMarginRows(
      [
        { name: 'Keep', equity: 100, marginPercent: 5 },
        { name: 'Drop', equity: 100, marginPercent: 0 },
      ],
      'desc',
      { hideZeroMargin: true },
    )
    expect(rows.map((r) => r.name)).toEqual(['Keep'])
  })

  test('equity asc puts negatives first; margin sort uses margin %', () => {
    const base = [
      { name: 'Pos', equity: 100, marginPercent: 5 },
      { name: 'Neg', equity: -50, marginPercent: 20 },
    ]
    expect(filterAndSortDashboardMarginRows(base, { key: 'equity', dir: 'asc' }).map((r) => r.name)).toEqual([
      'Neg',
      'Pos',
    ])
    expect(filterAndSortDashboardMarginRows(base, { key: 'margin', dir: 'desc' }).map((r) => r.name)).toEqual([
      'Neg',
      'Pos',
    ])
  })

  test('hasNonZeroEquity treats rounded 0.00 as zero', () => {
    expect(hasNonZeroEquity({ equity: 0 })).toBe(false)
    expect(hasNonZeroEquity({ equity: 0.001 })).toBe(false)
    expect(hasNonZeroEquity({ equity: 0.01 })).toBe(true)
  })
})

describe('formatMarginPercent', () => {
  test('shows ordinary figures and hides ones from a tiny metal position', () => {
    expect(formatMarginPercent(152.44)).toBe('152.4%')
    expect(formatMarginPercent(25000)).toBe('25000.0%')
    expect(formatMarginPercent(-603358)).toBe('—')
    expect(formatMarginPercent(Number.NaN)).toBe('—')
    expect(formatMarginPercent(undefined)).toBe('—')
  })
})

describe('mapMarginRow live recalc', () => {
  test('recomputes equity and margin percent from live spot prices', () => {
    const baseRow = {
      customerName: 'Acme',
      equity: 1200,
      marginRevaluation: 200,
      goldPosition: 10,
      silverPosition: 0,
      marginAmount: 4,
      marginPercent: 15000,
    }

    const unchanged = mapMarginRow(baseRow, 'customerName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 20,
      silverPriceUSD: 1,
      marginRatePercent: 2,
    })

    const repriced = mapMarginRow(baseRow, 'customerName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 25,
      silverPriceUSD: 1,
      marginRatePercent: 2,
    })

    expect(unchanged.equity).toBe(1200)
    expect(repriced.equity).toBe(1250)
    // rate 2% × reval 250 ⇒ margin 5 ⇒ equity/margin × 100 = 25000
    expect(repriced.marginPercent).toBeCloseTo(25000, 1)
  })

  test('values open unfixed purchase grams in the customer favour', () => {
    const mapped = mapMarginRow({
      customerName: 'Unfixed Seller',
      equity: 1000,
      marginRevaluation: 1000,
      goldPosition: -10,
      goldValuationPosition: 10,
      silverPosition: 0,
      marginAmount: 20,
    }, 'customerName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 120,
      silverPriceUSD: 1,
    })
    expect(mapped.equity).toBe(1200)
  })

  test('supplier suppression keeps equity stable when spot rises', () => {
    const baseRow = {
      supplierName: 'Vendor',
      equity: -400,
      marginRevaluation: -10,
      goldPosition: 80,
      silverPosition: 0,
      marginAmount: 0.2,
      suppressMetalSpotMtm: true,
    }
    const low = mapMarginRow(baseRow, 'supplierName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 40,
      silverPriceUSD: 1,
      suppressMetalSpotMtm: true,
    })
    const high = mapMarginRow(baseRow, 'supplierName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 120,
      silverPriceUSD: 1,
      suppressMetalSpotMtm: true,
    })
    expect(low.equity).toBe(-400)
    expect(high.equity).toBe(-400)
  })

  test('liability customer suppresses live spot via row flag', () => {
    const baseRow = {
      customerName: 'Creditor Co',
      equity: 800,
      marginRevaluation: 50,
      goldPosition: 20,
      silverPosition: 0,
      marginAmount: 1,
      suppressMetalSpotMtm: true,
    }
    const low = mapMarginRow(baseRow, 'customerName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 10,
      silverPriceUSD: 1,
    })
    const high = mapMarginRow(baseRow, 'customerName', {
      liveRecalcEnabled: true,
      goldPriceUSD: 100,
      silverPriceUSD: 1,
    })
    expect(low.equity).toBe(800)
    expect(high.equity).toBe(800)
  })

  test('customer credit equity stays signed negative', () => {
    const mapped = mapMarginRow(
      {
        customerName: 'MODERN CAPITAL',
        equity: -162131,
        marginAmount: 0,
        goldPosition: 0,
        silverPosition: 0,
      },
      'customerName',
    )
    expect(mapped.equity).toBe(-162131)
  })
})
