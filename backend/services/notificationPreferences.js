const { normalizeDigestLanguage } = require('./reportDigestI18n')

const DEFAULT_NOTIFICATION_TOPICS = {
  voucher_submitted: true,
  voucher_approved: true,
  voucher_posted: true,
  voucher_returned: true,
  voucher_rejected: true,
  jv_posted: true,
  task_due: true,
  task_overdue: true,
  vendor_due: true,
  vendor_overdue: true,
  chat_message: true,
  chat_mention: true,
  report_digest: true,
  gold_price_alert: true,
  mt4_feed_alert: true,
  sales_ai_alert: true,
  low_stock: true,
  // legacy aliases still stored in older payloads
  transaction_approved: true,
  transaction_returned: true,
  transaction_rejected: true,
  transaction_chat_mention: true,
  account_balance_sign_changed: true,
}

const DEFAULT_REPORT_DIGEST = {
  enabled: true,
  timeLocal: '08:00',
  includeExpensesToday: true,
  includeSalesToday: false,
  includeBankCashBalance: true,
  includeGoldPrice: true,
  includeInventorySummary: true,
  /** @deprecated kept for older clients; prefer the three P&L range flags below */
  includeProfitLoss: true,
  includeProfitLossYtd: true,
  includeProfitLossThroughToday: true,
  includeProfitLossThroughYesterday: true,
}

const TOPIC_ALIASES = {
  transaction_approved: 'voucher_approved',
  transaction_returned: 'voucher_returned',
  transaction_rejected: 'voucher_rejected',
  transaction_submitted: 'voucher_submitted',
  transaction_posted: 'voucher_posted',
}

function normalizeTopicKey(type) {
  const key = String(type || '').trim()
  return TOPIC_ALIASES[key] || key
}

function mergeNotificationPreferences(input = {}) {
  const topics = {
    ...DEFAULT_NOTIFICATION_TOPICS,
    ...(input.topics && typeof input.topics === 'object' ? input.topics : {}),
  }
  const incoming = input.reportDigest && typeof input.reportDigest === 'object' ? input.reportDigest : {}
  const reportDigest = {
    ...DEFAULT_REPORT_DIGEST,
    ...incoming,
    // Nexa digest no longer includes sales/receipts today.
    includeSalesToday: false,
  }
  // Older clients only sent includeProfitLoss — seed the three range flags from it when missing.
  const hasRangeFlags =
    Object.prototype.hasOwnProperty.call(incoming, 'includeProfitLossYtd')
    || Object.prototype.hasOwnProperty.call(incoming, 'includeProfitLossThroughToday')
    || Object.prototype.hasOwnProperty.call(incoming, 'includeProfitLossThroughYesterday')
  if (!hasRangeFlags && Object.prototype.hasOwnProperty.call(incoming, 'includeProfitLoss')) {
    const on = incoming.includeProfitLoss !== false
    reportDigest.includeProfitLossYtd = on
    reportDigest.includeProfitLossThroughToday = on
    reportDigest.includeProfitLossThroughYesterday = on
  }
  reportDigest.includeProfitLoss =
    reportDigest.includeProfitLossYtd !== false
    || reportDigest.includeProfitLossThroughToday !== false
    || reportDigest.includeProfitLossThroughYesterday !== false
  const language = normalizeDigestLanguage(
    input.language || input.reportDigest?.language || reportDigest.language,
  )
  reportDigest.language = language
  return { topics, reportDigest, language }
}

function isTopicEnabled(preferences, type) {
  const merged = mergeNotificationPreferences(preferences)
  const key = normalizeTopicKey(type)
  if (Object.prototype.hasOwnProperty.call(merged.topics, key)) {
    return merged.topics[key] !== false
  }
  return true
}

module.exports = {
  DEFAULT_NOTIFICATION_TOPICS,
  DEFAULT_REPORT_DIGEST,
  mergeNotificationPreferences,
  normalizeTopicKey,
  isTopicEnabled,
}
