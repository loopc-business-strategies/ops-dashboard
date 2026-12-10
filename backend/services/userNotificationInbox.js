const UserNotification = require('../models/UserNotification')
const Ledger = require('../models/Ledger')
const { buildCopy } = require('./expoPushNotifications')
const { extractDescriptionDetail } = require('./voucherNotificationHelpers')
const { escapeRegex } = require('../utils/escapeRegex')

const MAX_LIST = 50

function messageAlreadyHasNarration(message = '', narration = '') {
  const msg = String(message || '').trim().toLowerCase()
  const detail = String(narration || '').trim().toLowerCase()
  if (!msg || !detail) return false
  return msg.includes(detail)
}

function appendNarrationToMessage(message = '', narration = '') {
  const msg = String(message || '').trim()
  const detail = String(narration || '').trim()
  if (!detail) return msg
  if (!msg) return detail
  if (messageAlreadyHasNarration(msg, detail)) return msg
  // Insert after doc no when message starts with Jv/... ·
  const parts = msg.split(' · ')
  if (parts.length >= 2 && /^(jv|bnkjv|pay|rec|pur|sal)\b/i.test(parts[0])) {
    return [parts[0], detail, ...parts.slice(1)].join(' · ')
  }
  return `${msg} · ${detail}`
}

async function loadJvNarrationByVocNo(tenantKey, vocNos = []) {
  const unique = [...new Set(vocNos.map((v) => String(v || '').trim()).filter(Boolean))]
  if (!unique.length) return new Map()
  try {
    const TenantLedger = await Ledger.getTenantModel(tenantKey)
    const or = unique.map((vocNo) => ({
      description: { $regex: `^${escapeRegex(vocNo)}` },
    }))
    const rows = await TenantLedger.find({
      isDeleted: { $ne: true },
      referenceType: { $in: ['journal', 'bank_jv'] },
      $or: or,
    })
      .select('description notes')
      .sort({ createdAt: 1 })
      .limit(Math.min(unique.length * 8, 200))
      .lean()

    const map = new Map()
    for (const row of rows) {
      const head = String(row?.description || '').split(/\s+[—–\-]\s+/)[0]?.trim() || ''
      if (!head || map.has(head)) continue
      const narration = String(row?.notes || '').trim() || extractDescriptionDetail(row?.description)
      if (narration) map.set(head, narration)
    }
    return map
  } catch (err) {
    console.warn('[notif-inbox] jv narration enrich failed:', err?.message || err)
    return new Map()
  }
}

function sanitizeData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  try {
    return JSON.parse(JSON.stringify(data))
  } catch {
    return {}
  }
}

async function persistUserNotification(tenantKey, userId, type, data = {}) {
  const tenant = String(tenantKey || '').trim()
  const uid = String(userId || '').trim()
  if (!tenant || !uid) return null

  const notifType = String(type || '').trim() || 'notification'
  const copy = buildCopy(notifType, data || {})
  const Model = await UserNotification.getTenantModel(tenant)
  const doc = await Model.create({
    userId: uid,
    type: notifType,
    title: String(copy.title || '').slice(0, 120),
    message: String(copy.body || '').slice(0, 2000),
    data: sanitizeData(data),
  })

  // Gold price alerts are status updates — keep only the newest row in the web/Nexa inbox.
  if (notifType === 'gold_price_alert' && doc?._id) {
    await Model.deleteMany({
      userId: uid,
      type: 'gold_price_alert',
      _id: { $ne: doc._id },
    })
  }

  return doc
}

async function listUserNotifications(tenantKey, userId, { limit = MAX_LIST } = {}) {
  const tenant = String(tenantKey || '').trim()
  const uid = String(userId || '').trim()
  if (!tenant || !uid) return []

  const Model = await UserNotification.getTenantModel(tenant)
  const fetchLimit = Math.min(Math.max(Number(limit) || MAX_LIST, 1), 100)
  const rows = await Model.find({ userId: uid })
    .sort({ createdAt: -1 })
    .limit(fetchLimit)
    .lean()

  // Collapse stacked gold alerts (legacy inbox may have many) to the newest only.
  const goldIdsToDrop = []
  let keptGoldId = null
  for (const row of rows) {
    const type = String(row.type || '')
    const title = String(row.title || '').trim()
    const message = String(row.message || '').trim()
    const isGold = type === 'gold_price_alert'
      || (/^gold price alert$/i.test(title))
      || (/^nexa$/i.test(title) && /^gold\b/i.test(message))
    if (!isGold) continue
    if (!keptGoldId) {
      keptGoldId = String(row._id)
      continue
    }
    goldIdsToDrop.push(row._id)
  }
  if (goldIdsToDrop.length) {
    void Model.deleteMany({ userId: uid, _id: { $in: goldIdsToDrop } }).catch(() => {})
  }

  const filtered = rows.filter((row) => !goldIdsToDrop.some((id) => String(id) === String(row._id)))

  const jvVocNos = filtered
    .filter((row) => String(row.type || '') === 'jv_posted')
    .map((row) => String(row?.data?.vocNo || '').trim())
    .filter(Boolean)
  const narrationByVoc = await loadJvNarrationByVocNo(tenant, jvVocNos)

  return filtered.map((row) => {
    const data = row.data && typeof row.data === 'object' ? { ...row.data } : {}
    let message = String(row.message || '')
    if (String(row.type || '') === 'jv_posted') {
      const vocNo = String(data.vocNo || '').trim()
      const narration = String(data.narration || '').trim() || narrationByVoc.get(vocNo) || ''
      if (narration) {
        data.narration = narration
        message = appendNarrationToMessage(message, narration)
      }
    } else if (String(data.narration || '').trim()) {
      message = appendNarrationToMessage(message, data.narration)
    }
    return {
      id: String(row._id),
      type: String(row.type || ''),
      title: String(row.title || ''),
      message,
      data,
      createdAt: row.createdAt || row.updatedAt || new Date(),
      read: Boolean(row.readAt),
    }
  })
}

async function markUserNotificationRead(tenantKey, userId, notificationId) {
  const tenant = String(tenantKey || '').trim()
  const uid = String(userId || '').trim()
  const id = String(notificationId || '').trim()
  if (!tenant || !uid || !id) return null

  const Model = await UserNotification.getTenantModel(tenant)
  return Model.findOneAndUpdate(
    { _id: id, userId: uid },
    { $set: { readAt: new Date() } },
    { new: true },
  ).lean()
}

async function markAllUserNotificationsRead(tenantKey, userId) {
  const tenant = String(tenantKey || '').trim()
  const uid = String(userId || '').trim()
  if (!tenant || !uid) return { modified: 0 }

  const Model = await UserNotification.getTenantModel(tenant)
  const result = await Model.updateMany(
    { userId: uid, readAt: null },
    { $set: { readAt: new Date() } },
  )
  return { modified: Number(result?.modifiedCount || 0) }
}

module.exports = {
  persistUserNotification,
  listUserNotifications,
  markUserNotificationRead,
  markAllUserNotificationsRead,
  MAX_LIST,
}
