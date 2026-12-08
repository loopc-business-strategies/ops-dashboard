const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

describe('goldPriceAlertJob exports', () => {
  it('exposes 30-minute default interval helpers', () => {
    const job = require('../jobs/goldPriceAlertJob')
    assert.equal(typeof job.startGoldPriceAlertJob, 'function')
    assert.equal(typeof job.sweepGoldPriceAlerts, 'function')
    assert.ok(job.INTERVAL_MS >= 5 * 60 * 1000)
  })
})
