const UserNotification = require('../models/UserNotification')
const { buildCopy } = require('./expoPushNotifications')

const MAX_LIST = 50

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

  return rows
    .filter((row) => !goldIdsToDrop.some((id) => String(id) === String(row._id)))
    .map((row) => ({
      id: String(row._id),
      type: String(row.type || ''),
      title: String(row.title || ''),
      message: String(row.message || ''),
      data: row.data && typeof row.data === 'object' ? row.data : {},
      createdAt: row.createdAt || row.updatedAt || new Date(),
      read: Boolean(row.readAt),
    }))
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
