const {
  digestT,
  normalizeDigestLanguage,
} = require('../services/reportDigestI18n')
const { mergeNotificationPreferences } = require('../services/notificationPreferences')

describe('reportDigestI18n', () => {
  test('normalizeDigestLanguage accepts en/ar and maps legacy ru/uz to en', () => {
    expect(normalizeDigestLanguage('en')).toBe('en')
    expect(normalizeDigestLanguage('AR')).toBe('ar')
    expect(normalizeDigestLanguage('ru')).toBe('en')
    expect(normalizeDigestLanguage('UZ')).toBe('en')
    expect(normalizeDigestLanguage('fr')).toBe('en')
  })

  test('digestT localizes inventory and expenses lines', () => {
    expect(digestT('en', 'expensesToday', { amount: '$10.00 USD' })).toBe('Expenses today: $10.00 USD')
    expect(digestT('ar', 'bankCash', { amount: '$1.00 USD' })).toMatch(/البنك والنقد/)
    expect(digestT('ar', 'inventory', { parts: 'Gold 12.5 g' })).toBe('المخزون: Gold 12.5 g')
  })
})

describe('mergeNotificationPreferences digest extras', () => {
  test('defaults inventory summary on and normalizes language', () => {
    const merged = mergeNotificationPreferences({ language: 'AR' })
    expect(merged.language).toBe('ar')
    expect(merged.reportDigest.includeInventorySummary).toBe(true)
    expect(merged.reportDigest.includeProfitLoss).toBe(true)
    expect(merged.reportDigest.includeSalesToday).toBe(false)
    expect(merged.reportDigest.language).toBe('ar')
  })

  test('legacy ru language maps to en via normalizeDigestLanguage', () => {
    const merged = mergeNotificationPreferences({ language: 'RU' })
    expect(merged.language).toBe('en')
    expect(merged.reportDigest.language).toBe('en')
  })

  test('digestT localizes all three P&L range lines', () => {
    expect(digestT('en', 'pnlYtd', { amount: '$12.00 USD' })).toBe('P&L (YTD): $12.00 USD')
    expect(digestT('en', 'pnlThroughToday', { amount: '$12.00 USD' })).toBe(
      'P&L (year till today): $12.00 USD',
    )
    expect(digestT('en', 'pnlThroughYesterday', { amount: '$12.00 USD' })).toBe(
      'P&L (year till yesterday): $12.00 USD',
    )
    expect(digestT('ar', 'pnlThroughYesterday', { amount: '$12.00 USD' })).toMatch(/أمس/)
  })

  test('seeds three P&L range flags from legacy includeProfitLoss', () => {
    const off = mergeNotificationPreferences({ reportDigest: { includeProfitLoss: false } })
    expect(off.reportDigest.includeProfitLossYtd).toBe(false)
    expect(off.reportDigest.includeProfitLossThroughToday).toBe(false)
    expect(off.reportDigest.includeProfitLossThroughYesterday).toBe(false)

    const on = mergeNotificationPreferences({})
    expect(on.reportDigest.includeProfitLossYtd).toBe(true)
    expect(on.reportDigest.includeProfitLossThroughToday).toBe(true)
    expect(on.reportDigest.includeProfitLossThroughYesterday).toBe(true)
  })
})