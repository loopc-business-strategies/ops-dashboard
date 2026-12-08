describe('goldPriceAlertJob exports', () => {
  test('exposes 30-minute default interval helpers', () => {
    const job = require('../jobs/goldPriceAlertJob')
    expect(typeof job.startGoldPriceAlertJob).toBe('function')
    expect(typeof job.sweepGoldPriceAlerts).toBe('function')
    expect(job.INTERVAL_MS).toBeGreaterThanOrEqual(5 * 60 * 1000)
  })
})