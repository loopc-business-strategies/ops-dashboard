import { describe, expect, test } from 'vitest'
import { computeMarginMetricsRaw } from './metalMarginPolicy'
import {
  accumulateUnfixedVoucherRevaluationByMetal,
  buildStatementCurrencyOptions,
  buildStatementMetalOptions,
  calculateAccountSummaryMetrics,
  formatAccountEnquiryExcessDisplay,
  formatMarginExcessDisplay,
  getAccountEnquirySignedMetricColor,
  normalizeAccountEnquiryNetDirection,
  normalizeStatementCurrencyCode,
  resolveStatementDisplayCurrency,
  resolveConvertibleStatementDisplayCurrency,
  resolveExposureDirection,
  resolveMarginEquityDirection,
  resolveUnfixedOpenWeight,
  resolveVisibleStatementClosingBalance,
  stampStatementDisplayRunningBalances,
  stampStatementRunningBalances,
  withoutStatementExchangeAdjustments,
  sumStatementDisplayFxAdjustments,
  sumStatementSignedAmounts,
  statementExchangeSomGap,
  withStatementDisplayAmounts,
  withSignedDirectionalPrefix,
  resolveUnfixedBookedExposureSign,
  resolveBookedLedgerAmount,
  sortStatementEntriesForExport,
  sortStatementNewestFirst,
  computeStatementExportOpeningBalances,
  buildAccountSummaryPositionMetals,
  matchesStatementMetal,
  resolveMetalCodeFromStockName,
  resolveStatementMetalBalance,
  resolveStatementMetalCode,
} from './statementHelpers'

describe('statement helpers', () => {
  test('builds currency options from configured currencies', () => {
    const options = buildStatementCurrencyOptions({
      includeAll: true,
      accountCurrency: 'aed',
      rateCurrency: 'usd',
      baseCurrency: 'USD',
      currencies: [{ code: 'eur' }, { code: 'UZS' }],
    })

    expect(options).toEqual(['ALL', 'USD', 'AED', 'EUR', 'UZS'])
  })

  test('when master is empty, only base/account codes (no global EUR/UZS list)', () => {
    const options = buildStatementCurrencyOptions({
      includeAll: false,
      accountCurrency: 'USD',
      rateCurrency: 'USD',
      baseCurrency: 'USD',
      currencies: [],
    })

    expect(options).toEqual(['USD'])
  })

  test('VB-style master offers only created USD and AED', () => {
    const options = buildStatementCurrencyOptions({
      includeAll: false,
      baseCurrency: 'USD',
      currencies: [
        { code: 'USD', isActive: true },
        { code: 'AED', isActive: true },
      ],
    })

    expect(options).toEqual(['USD', 'AED'])
    expect(options).not.toContain('EUR')
    expect(options).not.toContain('UZS')
  })

  test('excludes inactive currencies from statement options', () => {
    const options = buildStatementCurrencyOptions({
      includeAll: false,
      baseCurrency: 'USD',
      currencies: [
        { code: 'USD', isActive: true },
        { code: 'EUR', isActive: true },
        { code: 'AED', isActive: false },
        { code: 'UZS', isActive: true },
      ],
    })

    expect(options).toEqual(['USD', 'EUR', 'UZS'])
    expect(options).not.toContain('AED')
  })

  test('keeps the all-currencies statement option available for mixed-currency bank accounts', () => {
    const options = buildStatementCurrencyOptions({
      includeAll: true,
      accountCurrency: 'SOMS',
      rateCurrency: 'USD',
      baseCurrency: 'USD',
      currencies: [{ code: 'USD' }, { code: 'UZS' }],
    })

    expect(options[0]).toBe('ALL')
    expect(options).toContain('USD')
    expect(options).toContain('UZS')
    expect(options).not.toContain('SOMS')
    expect(normalizeStatementCurrencyCode('SOMS')).toBe('UZS')
  })

  test('statement display currency prefers account currency over base (SOMS → UZS)', () => {
    expect(resolveStatementDisplayCurrency({
      showAmountIn: '',
      accountCurrency: 'SOMS',
      baseCurrency: 'USD',
    })).toBe('UZS')

    expect(resolveStatementDisplayCurrency({
      showAmountIn: 'USD',
      accountCurrency: 'SOMS',
      baseCurrency: 'USD',
    })).toBe('USD')

    expect(resolveStatementDisplayCurrency({
      showAmountIn: '',
      accountCurrency: '',
      baseCurrency: 'USD',
    })).toBe('USD')
  })

  test('statement display currency falls back to ledger currency until rates can convert', () => {
    const noRates = () => null
    const withRates = (amount, from, to) => (from === to ? amount : amount * 12500)

    expect(resolveConvertibleStatementDisplayCurrency({
      requestedCurrency: 'UZS',
      ledgerCurrency: 'USD',
      sourceCurrencies: ['USD'],
      convert: noRates,
    })).toBe('USD')

    expect(resolveConvertibleStatementDisplayCurrency({
      requestedCurrency: 'SOMS',
      ledgerCurrency: 'USD',
      sourceCurrencies: ['USD'],
      convert: withRates,
    })).toBe('UZS')

    expect(resolveConvertibleStatementDisplayCurrency({
      requestedCurrency: 'USD',
      ledgerCurrency: 'USD',
      convert: noRates,
    })).toBe('USD')
  })

  test('shows preferred metals plus created stock and never Other', () => {
    const options = buildStatementMetalOptions([
      { mainStock: 'Gold' },
      { mainStock: 'Copper' },
      { mainStock: 'Gold' },
      { mainStock: 'Other' },
    ])

    expect(options).toEqual(['Gold', 'Silver', 'Copper', 'Cadmium'])
    expect(buildStatementMetalOptions([{ mainStock: 'Copper' }, { mainStock: 'Silver' }])).toEqual([
      'Gold',
      'Silver',
      'Copper',
      'Cadmium',
    ])
    expect(buildStatementMetalOptions([])).toEqual(['Gold', 'Silver', 'Copper', 'Cadmium'])
  })

  test('position metals include Gold Silver Copper Cadmium then created stock, never Other', () => {
    expect(buildAccountSummaryPositionMetals([
      { mainStock: 'Copper' },
      { mainStock: 'Platinum' },
      { mainStock: 'Other' },
    ])).toEqual(['Gold', 'Silver', 'Copper', 'Cadmium', 'Platinum'])
  })

  test('matches selected gold, silver, copper, cadmium, and other metal entries', () => {
    expect(resolveMetalCodeFromStockName('gold')).toBe('XAU')
    expect(resolveMetalCodeFromStockName('Copper')).toBe('COPPER')
    expect(resolveMetalCodeFromStockName('Cadmium')).toBe('CADMIUM')
    expect(resolveMetalCodeFromStockName('Other')).toBe('OTHER')
    expect(resolveStatementMetalCode({ description: 'silver bar sale' })).toBe('XAG')
    expect(resolveStatementMetalCode({ description: 'copper scrap' })).toBe('COPPER')
    // Legacy AML copper/cadmium loss was stored as metalCode XAU — narration must still filter correctly.
    expect(resolveStatementMetalCode({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.019 g pure copper',
    })).toBe('COPPER')
    expect(resolveStatementMetalCode({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.001 g cadmium · BANGLE · BMG-0001',
    })).toBe('CADMIUM')
    expect(matchesStatementMetal({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.019 g pure copper',
    }, 'Gold')).toBe(false)
    expect(matchesStatementMetal({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.019 g pure copper',
    }, 'Copper')).toBe(true)
    expect(matchesStatementMetal({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.001 g cadmium · BANGLE · BMG-0001',
    }, 'Gold')).toBe(false)
    expect(matchesStatementMetal({
      metalCode: 'XAU',
      description: 'Alloy metal loss 0.001 g cadmium · BANGLE · BMG-0001',
    }, 'Cadmium')).toBe(true)
    expect(matchesStatementMetal({ metalCode: 'XAU' }, 'Gold')).toBe(true)
    expect(matchesStatementMetal({ metalCode: 'XAG' }, 'Gold')).toBe(false)
    expect(matchesStatementMetal({ metalCode: 'COPPER' }, 'Copper')).toBe(true)
    expect(matchesStatementMetal({ metalCode: 'COPPER' }, 'Other')).toBe(false)
    expect(matchesStatementMetal({ metalCode: 'COPPER' }, 'Silver')).toBe(false)
    expect(matchesStatementMetal({ metalCode: 'CADMIUM' }, 'Cadmium')).toBe(true)
    expect(matchesStatementMetal({ metalCode: 'CADMIUM' }, 'Other')).toBe(false)
    expect(matchesStatementMetal({ metalSignedWeight: 2.5 }, 'Other')).toBe(true)
  })

  test('keeps each explicit metal statement selection isolated', () => {
    const rows = [
      { id: 'gold', metalCode: 'XAU' },
      { id: 'silver', metalCode: 'XAG' },
      { id: 'copper', metalCode: 'COPPER' },
      { id: 'cadmium', metalCode: 'CADMIUM' },
      { id: 'platinum', metalCode: 'XPT' },
      { id: 'palladium', metalCode: 'XPD' },
      { id: 'other', metalCode: 'MISC' },
    ]

    expect(rows.filter((row) => matchesStatementMetal(row, 'Gold')).map((row) => row.id)).toEqual(['gold'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Silver')).map((row) => row.id)).toEqual(['silver'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Copper')).map((row) => row.id)).toEqual(['copper'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Cadmium')).map((row) => row.id)).toEqual(['cadmium'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Platinum')).map((row) => row.id)).toEqual(['platinum'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Palladium')).map((row) => row.id)).toEqual(['palladium'])
    expect(rows.filter((row) => matchesStatementMetal(row, 'Other')).map((row) => row.id)).toEqual(['other'])
  })

  test('uses account balances for gold/silver/copper/cadmium and entry movements for other metals', () => {
    const entries = [
      { metalCode: 'XAU', metalSignedWeight: 1 },
      { metalCode: 'XAG', metalSignedWeight: 2 },
      { metalCode: 'COPPER', metalSignedWeight: 3 },
      { metalCode: 'CADMIUM', metalSignedWeight: 0.001 },
      { metalSignedWeight: -0.5 },
    ]

    expect(resolveStatementMetalBalance({ goldBalance: 12, silverBalance: 8 }, 'XAU', entries)).toBe(12)
    expect(resolveStatementMetalBalance({ goldBalance: 12, silverBalance: 8 }, 'XAG', entries)).toBe(8)
    expect(resolveStatementMetalBalance({ copperBalance: 4 }, 'COPPER', entries)).toBe(4)
    expect(resolveStatementMetalBalance({ cadmiumBalance: 0.001 }, 'CADMIUM', entries)).toBe(0.001)
    expect(resolveStatementMetalBalance({}, 'COPPER', entries)).toBe(3)
    expect(resolveStatementMetalBalance({}, 'CADMIUM', entries)).toBe(0.001)
    expect(resolveStatementMetalBalance({}, 'OTHER', entries)).toBe(-0.5)
  })

  test('calculates account summary equity with signed credit exposure', () => {
    const metrics = calculateAccountSummaryMetrics({
      totalFunds: -112022.75,
      revaluation: 0,
      marginAmount: 0,
    })

    expect(metrics.fundsExposure).toBe(112022.75)
    expect(metrics.netEquity).toBe(-112022.75)
    expect(metrics.excess).toBe(-112022.75)
    expect(metrics.marginPercent).toBe(0)
    expect(resolveExposureDirection(metrics.netEquity)).toBe('Credit')
  })

  test('resolveMarginEquityDirection maps favorable equity to Credit', () => {
    expect(resolveMarginEquityDirection(31768.5)).toBe('Credit')
    expect(resolveMarginEquityDirection(-5000)).toBe('Debit')
    expect(resolveMarginEquityDirection(0)).toBe('Flat')
  })

  test('resolveUnfixedOpenWeight uses the API open grams, falling back to the voucher grams', () => {
    expect(resolveUnfixedOpenWeight({ metalSignedWeight: -99.99, unfixedOpenWeight: 49.995 })).toBe(49.995)
    expect(resolveUnfixedOpenWeight({ metalSignedWeight: -99.99, unfixedOpenWeight: 0 })).toBe(0)
    expect(resolveUnfixedOpenWeight({ metalSignedWeight: -99.99 })).toBe(99.99)
  })

  test('withSignedDirectionalPrefix adds + for Dr and - for Cr', () => {
    expect(withSignedDirectionalPrefix('USD 9.00 Dr', 9)).toBe('+USD 9.00 Dr')
    expect(withSignedDirectionalPrefix('USD 162,131.00 Cr', -162131)).toBe('-USD 162,131.00 Cr')
    expect(withSignedDirectionalPrefix('USD 0.00', 0)).toBe('USD 0.00')
    expect(withSignedDirectionalPrefix('+USD 9.00 Dr', 9)).toBe('+USD 9.00 Dr')
  })

  test('live enquiry margin metrics move when spot price changes', () => {
    const funds = 1000
    const goldGrams = 50
    const low = computeMarginMetricsRaw({
      totalFunds: funds,
      goldPosition: goldGrams,
      goldPrice: 128.4,
      fundsMode: 'asIs',
      marginRatePercent: 2,
    })
    const high = computeMarginMetricsRaw({
      totalFunds: funds,
      goldPosition: goldGrams,
      goldPrice: 129.2,
      fundsMode: 'asIs',
      marginRatePercent: 2,
    })
    expect(high.revaluation).toBeGreaterThan(low.revaluation)
    const lowSummary = calculateAccountSummaryMetrics({
      totalFunds: funds,
      revaluation: low.revaluation,
      marginAmount: low.margin,
    })
    const highSummary = calculateAccountSummaryMetrics({
      totalFunds: funds,
      revaluation: high.revaluation,
      marginAmount: high.margin,
    })
    expect(highSummary.netEquity).toBeGreaterThan(lowSummary.netEquity)
    expect(highSummary.excess).toBeGreaterThan(lowSummary.excess)
    expect(highSummary.marginPercent).toBeLessThan(lowSummary.marginPercent)
  })

  test('uses full booked voucher amount for creditor-style revaluation', () => {
    const entries = [{
      metalFixStatus: 'unfixed',
      sourceTransactionType: 'purchase',
      metalDealType: 'purchase',
      unfixedVoucherAmount: 234.21,
      signedAmount: -234.21,
      creditAmount: 234.21,
      metalCode: 'XAU',
      isMetalTrade: true,
    }]

    const byMetal = accumulateUnfixedVoucherRevaluationByMetal(entries, {
      mode: 'booked',
      resolveFixStatus: (entry) => String(entry.metalFixStatus || ''),
      isMetalEntry: () => true,
      resolveMetalCode: resolveStatementMetalCode,
    })

    expect(byMetal.gold).toBe(234.21)
    expect(resolveUnfixedBookedExposureSign(entries[0])).toBe(1)
  })

  test('prefers posted ledger amount over inflated transaction total for booked revaluation', () => {
    const entries = [{
      sourceTransactionId: 'tx-2305',
      metalFixStatus: 'unfixed',
      sourceTransactionType: 'purchase',
      metalDealType: 'purchase',
      unfixedVoucherAmount: 4918.5,
      signedAmount: -234.21,
      creditAmount: 234.21,
      metalCode: 'XAU',
      isMetalTrade: true,
    }]

    expect(resolveBookedLedgerAmount(entries[0])).toBe(234.21)

    const byMetal = accumulateUnfixedVoucherRevaluationByMetal(entries, {
      mode: 'booked',
      resolveFixStatus: (entry) => String(entry.metalFixStatus || ''),
      isMetalEntry: () => true,
      resolveMetalCode: resolveStatementMetalCode,
    })

    expect(byMetal.gold).toBe(234.21)
  })

  test('uses only unpriced voucher remainder for trading-style revaluation', () => {
    const entries = [{
      metalFixStatus: 'unfixed',
      sourceTransactionType: 'purchase',
      metalDealType: 'purchase',
      unfixedVoucherAmount: 234.21,
      signedAmount: -100,
      creditAmount: 100,
      metalCode: 'XAU',
      isMetalTrade: true,
    }]

    const byMetal = accumulateUnfixedVoucherRevaluationByMetal(entries, {
      mode: 'unpriced',
      resolveFixStatus: (entry) => String(entry.metalFixStatus || ''),
      isMetalEntry: () => true,
      resolveMetalCode: resolveStatementMetalCode,
    })

    expect(byMetal.gold).toBe(-134.21)
  })

  test('creditor account summary uses spot revaluation against ledger payable', () => {
    const goldPrice = 144.943
    const xauBalance = 4.9
    const totalFunds = -234.21
    const revaluation = xauBalance * goldPrice
    const marginAmount = Math.abs(revaluation) * 0.02

    const metrics = calculateAccountSummaryMetrics({
      totalFunds,
      revaluation,
      marginAmount,
    })

    expect(metrics.netEquity).toBeCloseTo(-234.21 + revaluation, 2)
    expect(metrics.excess).toBeCloseTo(metrics.netEquity - marginAmount, 2)
    expect(metrics.marginPercent).toBeCloseTo((metrics.netEquity / marginAmount) * 100, 1)
  })

  test('formatMarginExcessDisplay shows Short and Excess labels', () => {
    expect(formatMarginExcessDisplay(-4.68, (value) => value.toFixed(2))).toBe('Short 4.68')
    expect(formatMarginExcessDisplay(10, (value) => value.toFixed(2))).toBe('Excess 10.00')
    expect(formatMarginExcessDisplay(0, (value) => value.toFixed(2))).toBe('0.00')
  })

  test('account enquiry excess: zero margin + credit direction avoids misleading Short', () => {
    expect(formatAccountEnquiryExcessDisplay({
      excess: -3314.12,
      marginAmount: 0,
      netDirection: 'Credit',
      formatValue: (v) => v.toFixed(2),
    })).toBe('Favorable 3314.12')
    expect(formatAccountEnquiryExcessDisplay({
      excess: -3314.12,
      marginAmount: 0.02,
      netDirection: 'Credit',
      formatValue: (v) => v.toFixed(2),
    })).toBe('Short 3314.12')
    expect(formatAccountEnquiryExcessDisplay({
      excess: 100,
      marginAmount: 0,
      netDirection: 'Debit',
      formatValue: (v) => v.toFixed(2),
    })).toBe('Excess 100.00')
  })

  test('getAccountEnquirySignedMetricColor favors credit balance when margin is negligible', () => {
    expect(getAccountEnquirySignedMetricColor(-3314, { marginAmount: 0, netDirection: 'Credit' })).toBe('#15803d')
    expect(getAccountEnquirySignedMetricColor(-3314, { marginAmount: 1, netDirection: 'Credit' })).toBe('#c0392b')
    expect(getAccountEnquirySignedMetricColor(3314, { marginAmount: 0, netDirection: 'Debit' })).toBe('#111827')
  })

  test('normalizeAccountEnquiryNetDirection', () => {
    expect(normalizeAccountEnquiryNetDirection('Credit')).toBe('credit')
    expect(normalizeAccountEnquiryNetDirection('Dr')).toBe('debit')
    expect(normalizeAccountEnquiryNetDirection('Flat')).toBe('flat')
  })

  test('export opening USD balance derives from closing minus period movement', () => {
    const entries = [
      {
        sourceTransactionType: 'purchase',
        signedAmount: -234.21,
        creditAmount: 234.21,
        metalSignedWeight: 999.9,
        metalCode: 'XAU',
      },
      {
        sourceTransactionType: 'metal_receipt',
        signedAmount: 0,
        metalSignedWeight: -995,
        metalCode: 'XAU',
      },
    ]

    const balances = computeStatementExportOpeningBalances({
      exportEntries: entries,
      closingNetBalance: -234.21,
      closingPureWeight: 4.9,
      matchesMetalEntry: () => true,
    })

    expect(balances.openingUsdBalance).toBe(0)
    expect(balances.closingUsdBalance).toBe(-234.21)
    expect(balances.openingPureWeight).toBeCloseTo(0, 6)
    expect(balances.closingPureWeight).toBe(4.9)
  })

  test('export sort places purchase before metal receipt on the same date', () => {
    const sorted = sortStatementEntriesForExport([
      { date: '2026-05-26', sourceTransactionType: 'metal_receipt', sourceTransactionNumber: 'MRec/2026/0001' },
      { date: '2026-05-26', sourceTransactionType: 'purchase', sourceTransactionNumber: 'Pur/2026/0001' },
    ], (entry) => String(entry.sourceTransactionNumber || ''))

    expect(sorted[0].sourceTransactionType).toBe('purchase')
    expect(sorted[1].sourceTransactionType).toBe('metal_receipt')
  })

  test('visible cash chain matches debit/credit arithmetic after hidden non-cash rows', () => {
    // Newest-first order matches screenshot Pay/0067 → Rec/0004 → Rec/0005 → Rec/0003 → Pay/0014
    const visible = [
      { _id: 'e5', date: '2026-09-09', signedAmount: -3 },
      { _id: 'e4', date: '2026-05-13T12:00:00.000Z', signedAmount: -49.59 },
      { _id: 'e3', date: '2026-05-13T11:00:00.000Z', signedAmount: 198.35 },
      { _id: 'e2', date: '2026-05-13T10:00:00.000Z', signedAmount: 82.64 },
      { _id: 'e1', date: '2026-05-10', signedAmount: -85.12 },
    ]
    const hiddenFx = { _id: 'fx', date: '2026-09-09T18:00:00.000Z', signedAmount: -95.29 }
    const allEntries = [hiddenFx, ...visible]
    const ledgerNet = sumStatementSignedAmounts(allEntries)

    expect(ledgerNet).toBeCloseTo(47.99, 2)

    const closing = resolveVisibleStatementClosingBalance({
      filteredEntries: visible,
      allEntriesCount: allEntries.length,
      ledgerNetBalance: ledgerNet,
    })
    expect(closing).toBeCloseTo(143.28, 2)

    stampStatementRunningBalances(visible, closing)

    expect(visible.find((row) => row._id === 'e5').runningBalance).toBeCloseTo(143.28, 2)
    expect(visible.find((row) => row._id === 'e4').runningBalance).toBeCloseTo(146.28, 2)
    expect(visible.find((row) => row._id === 'e3').runningBalance).toBeCloseTo(195.87, 2)
    expect(visible.find((row) => row._id === 'e2').runningBalance).toBeCloseTo(-2.48, 2)
    expect(visible.find((row) => row._id === 'e1').runningBalance).toBeCloseTo(-85.12, 2)
  })

  test('keeps full ledger netBalance as seed when no rows are filtered out', () => {
    const entries = [
      { _id: 'a', date: '2026-05-10', signedAmount: 10 },
      { _id: 'b', date: '2026-05-11', signedAmount: -4 },
    ]
    const closing = resolveVisibleStatementClosingBalance({
      filteredEntries: entries,
      allEntriesCount: entries.length,
      ledgerNetBalance: 100,
    })
    expect(closing).toBe(100)

    stampStatementRunningBalances(entries, closing)
    expect(entries.find((row) => row._id === 'b').runningBalance).toBe(100)
    expect(entries.find((row) => row._id === 'a').runningBalance).toBe(104)
  })

  test('same-day rows order by creation id whether or not they are merged voucher rows', () => {
    const rows = [
      { _id: 'tx:6ac5f0fff0ffcf0778b1853f', date: '2026-10-07' },
      { _id: 'tx:6ac60631dffb0a7e2d41a856', date: '2026-10-07' },
      { _id: '6ac605aedffb0a7e2d41a83c', date: '2026-10-07' },
      { _id: 'tx:6ab0000000000000000000aa', date: '2026-10-08' },
    ]
    expect([...rows].sort(sortStatementNewestFirst).map((row) => row._id)).toEqual([
      'tx:6ab0000000000000000000aa',
      'tx:6ac60631dffb0a7e2d41a856',
      '6ac605aedffb0a7e2d41a83c',
      'tx:6ac5f0fff0ffcf0778b1853f',
    ])
  })

  test('Cash on Hand Total Balance direction follows ledger net (Reports), not filtered cash-only sum', () => {
    // Visible cash rows can stay Debit while full ledger (incl. journals / FX) is Credit.
    const visibleCashOnly = 143.28
    const ledgerNetMatchingReports = -96.29
    expect(resolveExposureDirection(visibleCashOnly)).toBe('Debit')
    expect(resolveExposureDirection(ledgerNetMatchingReports)).toBe('Credit')
  })
})

describe('statement display-currency amounts', () => {
  // Today's master rate: 12,100 UZS per USD; the voucher was entered at 11,000.
  const toUzs = (usd) => Math.round(usd * 12100 * 100) / 100

  test('a UZS voucher keeps the soms entered on that voucher', () => {
    const row = withStatementDisplayAmounts(
      { _id: 'pay', signedAmount: -13271.83, creditAmount: 13271.83, originalCurrency: 'UZS', originalAmount: 145990130 },
      { displayCurrency: 'UZS', baseCurrency: 'USD', convert: toUzs },
    )
    expect(row.displayCreditAmount).toBe(145990130)
    expect(row.displayDebitAmount).toBe(0)
    expect(row.displaySignedAmount).toBe(-145990130)
    expect(row.displayFxAdjustment).toBeCloseTo(-145990130 + 160589143, 2)
  })

  test('rows entered in another currency convert at today\'s rate', () => {
    const row = withStatementDisplayAmounts(
      { _id: 'usd', signedAmount: 100, debitAmount: 100, originalCurrency: 'USD', originalAmount: 100 },
      { displayCurrency: 'UZS', convert: toUzs },
    )
    expect(row.displayDebitAmount).toBe(1210000)
    expect(row.displayFxAdjustment).toBe(0)
  })

  test('an exchange loss shows the som gap in the credit column', () => {
    const txId = '6accdfb1bf1c39486081bbb3'
    const receiptSource = {
      _id: 'rec',
      date: '2026-10-12',
      signedAmount: 1000,
      debitAmount: 1000,
      originalCurrency: 'UZS',
      originalAmount: 11000000,
      sourceTransactionId: txId,
    }
    const fxSource = {
      _id: 'fx',
      signedAmount: -90.91,
      creditAmount: 90.91,
      description: `Exchange loss adjustment for transaction ${txId}`,
      offsetAccountCode: '5190',
      originalCurrency: 'USD',
      originalAmount: 90.91,
      sourceTransactionId: txId,
    }
    const relatedEntries = [receiptSource, fxSource]
    expect(statementExchangeSomGap(fxSource, relatedEntries, { displayCurrency: 'UZS', convert: toUzs })).toBe(1100000)
    const row = withStatementDisplayAmounts(fxSource, {
      displayCurrency: 'UZS',
      baseCurrency: 'USD',
      convert: toUzs,
      relatedEntries,
    })
    expect(row.displayCreditAmount).toBe(1100000)
    expect(row.displayDebitAmount).toBe(0)
    expect(row.displaySignedAmount).toBe(0)
    expect(row.suppressDisplayAmount).toBeUndefined()
    const receipt = withStatementDisplayAmounts(receiptSource, { displayCurrency: 'UZS', baseCurrency: 'USD', convert: toUzs })
    expect(receipt.displayDebitAmount).toBe(11000000)
    const rows = [
      { ...row, date: '2026-10-12T12:00:00' },
      { ...receipt, date: '2026-10-12T11:00:00' },
    ]
    const closing = toUzs(1000 - 90.91) + rows.reduce((sum, entry) => sum + entry.displayFxAdjustment, 0)
    stampStatementDisplayRunningBalances(rows, closing)
    expect(closing).toBeCloseTo(11000000, 2)
    expect(rows[0].displayRunningBalance).toBeCloseTo(11000000, 2)
    expect(rows[1].displayRunningBalance).toBeCloseTo(11000000, 2)
    const paymentFx = withStatementDisplayAmounts(
      {
        _id: 'pay-fx',
        signedAmount: -0.74,
        description: 'Exchange loss adjustment for transaction paytx00000000000000000001',
        sourceTransactionId: 'paytx00000000000000000001',
        originalCurrency: 'USD',
        originalAmount: 0.74,
      },
      {
        displayCurrency: 'UZS',
        baseCurrency: 'USD',
        convert: toUzs,
        relatedEntries: [{
          sourceTransactionId: 'paytx00000000000000000001',
          signedAmount: -10,
          originalCurrency: 'UZS',
          originalAmount: 130000,
        }],
      },
    )
    expect(paymentFx.displayCreditAmount).toBe(9000)
    expect(paymentFx.displaySignedAmount).toBe(0)
    const usdRow = withStatementDisplayAmounts(
      {
        _id: 'fx-usd',
        signedAmount: -90.91,
        creditAmount: 90.91,
        description: 'Exchange loss adjustment for transaction 6accdfb1bf1c39486081bbb3',
      },
      { displayCurrency: 'USD', baseCurrency: 'USD', convert: (value) => value },
    )
    expect(usdRow.displayCreditAmount).toBeCloseTo(90.91, 2)
    const visible = withoutStatementExchangeAdjustments([receiptSource, fxSource])
    expect(visible.map((entry) => entry._id)).toEqual(['rec'])
  })

  test('rows without original currency (older API) convert at today\'s rate', () => {
    const row = withStatementDisplayAmounts(
      { _id: 'old', signedAmount: -10, creditAmount: 10 },
      { displayCurrency: 'UZS', convert: toUzs },
    )
    expect(row.displayCreditAmount).toBe(121000)
    expect(row.displayFxAdjustment).toBe(0)
  })

  test('running balance and closing add up from displayed amounts', () => {
    const rows = [
      { _id: 'a', date: '2026-10-08', signedAmount: -13271.83, originalCurrency: 'UZS', originalAmount: 145990130 },
      { _id: 'b', date: '2026-10-08', signedAmount: 13271.83, originalCurrency: 'UZS', originalAmount: 145990130 },
      { _id: 'c', date: '2026-09-09', signedAmount: 143.28, originalCurrency: 'USD', originalAmount: 143.28 },
    ].map((entry) => withStatementDisplayAmounts(entry, { displayCurrency: 'UZS', convert: toUzs }))
    const closingBase = sumStatementSignedAmounts(rows)
    const closingDisplay = toUzs(closingBase) + sumStatementDisplayFxAdjustments(rows)
    stampStatementDisplayRunningBalances(rows, closingDisplay)

    expect(closingDisplay).toBeCloseTo(toUzs(143.28), 2)
    expect(rows.find((row) => row._id === 'c').displayRunningBalance).toBeCloseTo(toUzs(143.28), 2)
    expect(rows.find((row) => row._id === 'b').displayRunningBalance).toBeCloseTo(toUzs(143.28), 2)
    expect(rows.find((row) => row._id === 'a').displayRunningBalance).toBeCloseTo(toUzs(143.28) - 145990130, 2)
  })
})
