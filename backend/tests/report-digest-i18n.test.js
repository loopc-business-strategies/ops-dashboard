const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const {
  digestT,
  normalizeDigestLanguage,
} = require('../services/reportDigestI18n')
const { mergeNotificationPreferences } = require('../services/notificationPreferences')

describe('reportDigestI18n', () => {
  it('normalizeDigestLanguage accepts en/ar and maps legacy ru/uz to en', () => {
    assert.equal(normalizeDigestLanguage('en'), 'en')
    assert.equal(normalizeDigestLanguage('AR'), 'ar')
    assert.equal(normalizeDigestLanguage('ru'), 'en')
    assert.equal(normalizeDigestLanguage('UZ'), 'en')
    assert.equal(normalizeDigestLanguage('fr'), 'en')
  })

  it('digestT localizes inventory and expenses lines', () => {
    assert.equal(digestT('en', 'expensesToday', { amount: '$10.00 USD' }), 'Expenses today: $10.00 USD')
    assert.match(digestT('ar', 'bankCash', { amount: '$1.00 USD' }), /البنك والنقد/)
    assert.equal(digestT('ar', 'inventory', { parts: 'Gold 12.5 g' }), 'المخزون: Gold 12.5 g')
  })
})

describe('mergeNotificationPreferences digest extras', () => {
  it('defaults inventory summary on and normalizes language', () => {
    const merged = mergeNotificationPreferences({ language: 'AR' })
    assert.equal(merged.language, 'ar')
    assert.equal(merged.reportDigest.includeInventorySummary, true)
    assert.equal(merged.reportDigest.includeProfitLoss, true)
    assert.equal(merged.reportDigest.includeSalesToday, false)
    assert.equal(merged.reportDigest.language, 'ar')
  })

  it('legacy ru language maps to en via normalizeDigestLanguage', () => {
    const merged = mergeNotificationPreferences({ language: 'RU' })
    assert.equal(merged.language, 'en')
    assert.equal(merged.reportDigest.language, 'en')
  })

  it('digestT localizes all three P&L range lines', () => {
    assert.equal(digestT('en', 'pnlYtd', { amount: '$12.00 USD' }), 'P&L (YTD): $12.00 USD')
    assert.equal(
      digestT('en', 'pnlThroughToday', { amount: '$12.00 USD' }),
      'P&L (year till today): $12.00 USD',
    )
    assert.equal(
      digestT('en', 'pnlThroughYesterday', { amount: '$12.00 USD' }),
      'P&L (year till yesterday): $12.00 USD',
    )
    assert.match(digestT('ar', 'pnlThroughYesterday', { amount: '$12.00 USD' }), /أمس/)
  })

  it('seeds three P&L range flags from legacy includeProfitLoss', () => {
    const off = mergeNotificationPreferences({ reportDigest: { includeProfitLoss: false } })
    assert.equal(off.reportDigest.includeProfitLossYtd, false)
    assert.equal(off.reportDigest.includeProfitLossThroughToday, false)
    assert.equal(off.reportDigest.includeProfitLossThroughYesterday, false)

    const on = mergeNotificationPreferences({})
    assert.equal(on.reportDigest.includeProfitLossYtd, true)
    assert.equal(on.reportDigest.includeProfitLossThroughToday, true)
    assert.equal(on.reportDigest.includeProfitLossThroughYesterday, true)
  })
})
