const express = require('express')
const { protect } = require('../middleware/auth')
const { resolveRequestTenantKey } = require('../config/tenants')
const { mergeNotificationPreferences } = require('../services/notificationPreferences')
const { buildReportDigestText } = require('../services/reportDigestService')
const { notifyUsers } = require('../services/notificationDispatch')
const { digestT } = require('../services/reportDigestI18n')
const { MOBILE_APP_NAME } = require('../config/mobileApp')
const {
  listUserNotifications,
  markUserNotificationRead,
  markAllUserNotificationsRead,
  MAX_LIST,
} = require('../services/userNotificationInbox')

const router = express.Router()

function requireTenant(req, res) {
  const tenant = String(resolveRequestTenantKey(req) || req.tenant || '').trim()
  if (!tenant || tenant === 'default') {
    res.status(400).json({ success: false, message: 'Tenant context required' })
    return null
  }
  return tenant
}

/** Inbox for Nexa/web bell — newest first. */
router.get('/', protect, async (req, res) => {
  try {
    const tenant = requireTenant(req, res)
    if (!tenant) return
    const limit = Number(req.query.limit) || MAX_LIST
    const notifications = await listUserNotifications(tenant, req.user._id, { limit })
    res.json({ success: true, notifications })
  } catch (e) {
    console.error('notifications list', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.patch('/:id/read', protect, async (req, res) => {
  try {
    const tenant = requireTenant(req, res)
    if (!tenant) return
    const row = await markUserNotificationRead(tenant, req.user._id, req.params.id)
    if (!row) return res.status(404).json({ success: false, message: 'Notification not found' })
    res.json({ success: true })
  } catch (e) {
    console.error('notifications mark-read', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.post('/read-all', protect, async (req, res) => {
  try {
    const tenant = requireTenant(req, res)
    if (!tenant) return
    const result = await markAllUserNotificationsRead(tenant, req.user._id)
    res.json({ success: true, ...result })
  } catch (e) {
    console.error('notifications read-all', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.post('/report-digest/preview', protect, async (req, res) => {
  try {
    const tenant = String(resolveRequestTenantKey(req) || req.tenant || '').trim()
    if (!tenant || tenant === 'default') {
      return res.status(400).json({ success: false, message: 'Tenant context required' })
    }
    const prefs = mergeNotificationPreferences(req.user.notificationPreferences)
    const text = await buildReportDigestText(tenant, prefs)
    res.json({ success: true, text })
  } catch (e) {
    console.error('report-digest preview', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.post('/report-digest/send', protect, async (req, res) => {
  try {
    const tenant = String(resolveRequestTenantKey(req) || req.tenant || '').trim()
    if (!tenant || tenant === 'default') {
      return res.status(400).json({ success: false, message: 'Tenant context required' })
    }
    const prefs = mergeNotificationPreferences(req.user.notificationPreferences)
    const text = await buildReportDigestText(tenant, prefs)
    const result = await notifyUsers(tenant, [String(req.user._id)], 'report_digest', {
      message: text,
      title: digestT(prefs.language, 'title', { app: MOBILE_APP_NAME }),
    })
    res.json({ success: true, text, ...result })
  } catch (e) {
    console.error('report-digest send', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

module.exports = router
