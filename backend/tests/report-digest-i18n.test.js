const {
  digestT,
  normalizeDigestLanguage,
} = require('../services/reportDigestI18n')
const { mergeNotificationPreferences } = require('../services/notificationPreferences')

describe('reportDigestI18n', () => {
  test('normalizeDigestLanguage falls back to en', () => {
    expect(normalizeDigestLanguage('ru')).toBe('ru')
    expect(normalizeDigestLanguage('UZ')).toBe('uz')
    expect(normalizeDigestLanguage('fr')).toBe('en')
  })

  test('digestT localizes inventory and expenses lines', () => {
    expect(digestT('en', 'expensesToday', { amount: '$10.00 USD' })).toBe('Expenses today: $10.00 USD')
    expect(digestT('ru', 'bankCash', { amount: '$1.00 USD' })).toContain('Банк и касса')
    expect(digestT('uz', 'inventory', { parts: 'Gold 12.5 g' })).toBe('Ombor: Gold 12.5 g')
  })
})

describe('mergeNotificationPreferences digest extras', () => {
  test('defaults inventory summary on and normalizes language', () => {
    const merged = mergeNotificationPreferences({ language: 'RU' })
    expect(merged.language).toBe('ru')
    expect(merged.reportDigest.includeInventorySummary).toBe(true)
    expect(merged.reportDigest.includeProfitLoss).toBe(true)
    expect(merged.reportDigest.includeSalesToday).toBe(false)
    expect(merged.reportDigest.language).toBe('ru')
  })

  test('digestT localizes P&L line', () => {
    expect(digestT('en', 'pnl', { amount: '$12.00 USD' })).toBe('P&L (MTD): $12.00 USD')
    expect(digestT('ru', 'pnl', { amount: '$12.00 USD' })).toContain('P&L')
  })
})
