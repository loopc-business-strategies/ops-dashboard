import { apiRequest } from '@/src/api/client'

export type NotificationTopics = Record<string, boolean>

export type ReportDigestPrefs = {
  enabled: boolean
  timeLocal: string
  includeExpensesToday: boolean
  includeSalesToday: boolean
  includeBankCashBalance: boolean
  includeGoldPrice: boolean
  includeInventorySummary: boolean
  /** @deprecated prefer the three P&L range flags */
  includeProfitLoss?: boolean
  includeProfitLossYtd: boolean
  includeProfitLossThroughToday: boolean
  includeProfitLossThroughYesterday: boolean
  language?: 'en' | 'ar'
}

export type NotificationPreferences = {
  topics: NotificationTopics
  reportDigest: ReportDigestPrefs
  language?: 'en' | 'ar'
}

type PrefsResponse = {
  success: boolean
  notificationPreferences: NotificationPreferences
}

type DigestTextResponse = {
  success: boolean
  text: string
}

export async function fetchNotificationPreferences(token: string) {
  return apiRequest<PrefsResponse>('/api/auth/me/notification-preferences', { token })
}

export async function saveNotificationPreferences(token: string, notificationPreferences: NotificationPreferences) {
  return apiRequest<PrefsResponse>('/api/auth/me/notification-preferences', {
    method: 'PUT',
    token,
    body: { notificationPreferences },
  })
}

export async function previewReportDigest(token: string) {
  return apiRequest<DigestTextResponse>('/api/notifications/report-digest/preview', {
    method: 'POST',
    token,
    body: {},
  })
}

export async function sendReportDigest(token: string) {
  return apiRequest<DigestTextResponse>('/api/notifications/report-digest/send', {
    method: 'POST',
    token,
    body: {},
  })
}

export const TOPIC_GROUPS: { titleKey: string; topics: { key: string; labelKey: string }[] }[] = [
  {
    titleKey: 'topicGroupVouchers',
    topics: [
      { key: 'voucher_submitted', labelKey: 'topicSubmitted' },
      { key: 'voucher_approved', labelKey: 'topicApproved' },
      { key: 'voucher_posted', labelKey: 'topicPosted' },
      { key: 'voucher_returned', labelKey: 'topicReturned' },
      { key: 'voucher_rejected', labelKey: 'topicRejected' },
    ],
  },
  {
    titleKey: 'topicGroupJournal',
    topics: [{ key: 'jv_posted', labelKey: 'topicJvPosted' }],
  },
  {
    titleKey: 'topicGroupDue',
    topics: [
      { key: 'task_due', labelKey: 'topicTaskDue' },
      { key: 'task_overdue', labelKey: 'topicTaskOverdue' },
      { key: 'vendor_due', labelKey: 'topicVendorDue' },
      { key: 'vendor_overdue', labelKey: 'topicVendorOverdue' },
    ],
  },
  {
    titleKey: 'topicGroupChat',
    topics: [
      { key: 'chat_message', labelKey: 'topicChatMessage' },
      { key: 'chat_mention', labelKey: 'topicChatMention' },
    ],
  },
  {
    titleKey: 'topicGroupReports',
    topics: [
      { key: 'report_digest', labelKey: 'topicDailyReport' },
      { key: 'gold_price_alert', labelKey: 'topicGoldAlerts' },
      { key: 'mt4_feed_alert', labelKey: 'topicMt4Feed' },
    ],
  },
]
