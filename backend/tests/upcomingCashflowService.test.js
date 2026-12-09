const { monthKey, classifyAlert } = require('../services/erpAccounting/upcomingCashflowService')

describe('upcomingCashflowService helpers', () => {
  test('monthKey pads month', () => {
    expect(monthKey(2026, 0)).toBe('2026-01')
    expect(monthKey(2026, 11)).toBe('2026-12')
  })

  test('classifyAlert buckets', () => {
    expect(classifyAlert(-1)).toBe('overdue')
    expect(classifyAlert(3)).toBe('due_soon')
    expect(classifyAlert(20)).toBe('upcoming')
    expect(classifyAlert(45)).toBe('later')
  })
})
