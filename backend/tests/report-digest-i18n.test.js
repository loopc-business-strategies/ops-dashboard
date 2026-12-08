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

  it('digestT localizes P&L line with YTD wording', () => {
    assert.equal(digestT('en', 'pnl', { amount: '$12.00 USD' }), 'P&L (YTD): $12.00 USD')
    assert.match(digestT('ar', 'pnl', { amount: '$12.00 USD' }), /منذ بداية السنة/)
  })
})
