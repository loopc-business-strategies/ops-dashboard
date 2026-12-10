const MetalRate = require('../models/MetalRate')
const { forEachConfiguredTenantTaskDb } = require('./tenantTaskSweep')
const { notifyErpUsers } = require('../services/notificationDispatch')
const { setOnce } = require('../utils/sharedCoordination')
const { isGoldMarketClosed } = require('./mt4FeedWatchJob')
const { buildGoldPriceAlertPayload } = require('../services/erpAccounting/metalRateBridgeService')

const INTERVAL_MS = Math.max(
  5 * 60 * 1000,
  Number(process.env.GOLD_ALERT_INTERVAL_MS || 30 * 60 * 1000),
)
const DEDUPE_TTL_MS = INTERVAL_MS + 5 * 60 * 1000

async function sweepGoldPriceAlerts(tenantKey, { notify = notifyErpUsers, now = new Date() } = {}) {
  if (isGoldMarketClosed(now)) return { skipped: 'market_closed' }

  const latest = await MetalRate.findOne({})
    .sort({ updatedAt: -1 })
    .select('goldPrice priceUnit priceCurrency updatedAt source')
    .lean()
  const gold = Number(latest?.goldPrice || 0)
  if (!(gold > 0)) return { skipped: 'no_price' }

  const slot = Math.floor(now.getTime() / INTERVAL_MS)
  const key = `gold-price-alert:${tenantKey}:${slot}`
  if (!(await setOnce(key, DEDUPE_TTL_MS))) return { skipped: 'deduped' }

  const payload = buildGoldPriceAlertPayload(gold, {
    priceUnit: latest?.priceUnit || 'G',
    currency: latest?.priceCurrency || 'USD',
  })
  await notify(tenantKey, 'gold_price_alert', payload)
  return { sent: true, price: payload.pricePerGram }
}

function startGoldPriceAlertJob() {
  const tick = async () => {
    try {
      await forEachConfiguredTenantTaskDb(async (tenantKey) => {
        await sweepGoldPriceAlerts(tenantKey)
      })
    } catch (err) {
      console.warn('[goldPriceAlertJob]', err?.message || err)
    }
  }
  void tick()
  const id = setInterval(tick, INTERVAL_MS)
  if (typeof id.unref === 'function') id.unref()
  console.log(`[goldPriceAlertJob] started — every ${Math.round(INTERVAL_MS / 60000)} min`)
  return id
}

module.exports = {
  INTERVAL_MS,
  sweepGoldPriceAlerts,
  startGoldPriceAlertJob,
}
