import type { AppNotificationItem } from '@/src/notifications/notificationMap'

export type MobileNotificationRoute =
  | { screen: 'chat'; chatId: string }
  | { screen: 'transactions'; transactionId?: string; vocNo?: string }
  | { screen: 'home' }
  | { screen: 'settings' }
  | { screen: 'erp'; account?: string; view?: string; erpSubTab?: string }
  | null

function resolveChatTargetId(data: Record<string, unknown>, type: string): string | null {
  if (type !== 'chat_message' && type !== 'chat_mention') return null

  const ch = String(data.channelType || '').toLowerCase()
  const isDm = ch === 'dm' || ch === 'direct'
  const isGroup = ch === 'group' || ch === 'channel'

  const senderId = String(data.senderId || '').trim()
  const groupId = String(data.groupId || '').trim()
  const room = String(data.room || '').trim()
  const department = String(data.department || '').trim()

  if (isDm) {
    return /^[a-f\d]{24}$/i.test(senderId) ? `d:${senderId}` : null
  }

  if (/^[a-f\d]{24}$/i.test(groupId)) return `g:${groupId}`

  if (isGroup) {
    const synthetic = room || department || 'Team'
    return `g:${synthetic}`
  }

  return null
}

/** Aligns with web Dashboard bell routing (`Dashboard.jsx` resolveRealtimeBellErpFields). */
export function resolveMobileNotificationRoute(item: AppNotificationItem): MobileNotificationRoute {
  const type = String(item.type || '').trim()
  const data = item.data || {}
  const txId = String(data.transactionId || '').trim()
  const validTx = /^[a-f\d]{24}$/i.test(txId)
  const accountCode = String(data.accountCode || '').trim()

  const chatId = resolveChatTargetId(data, type)
  if (chatId) return { screen: 'chat', chatId }

  const vocNo = String(data.vocNo || '').trim()

  if (type === 'transaction_chat_mention' && validTx) {
    return { screen: 'transactions', transactionId: txId }
  }

  if (
    [
      'transaction_approved',
      'transaction_returned',
      'transaction_rejected',
      'voucher_approved',
      'voucher_returned',
      'voucher_rejected',
      'voucher_submitted',
      'voucher_posted',
      'transaction_submitted',
      'transaction_posted',
    ].includes(type)
    && validTx
  ) {
    return { screen: 'transactions', transactionId: txId }
  }

  if (type === 'account_balance_sign_changed' && accountCode) {
    return { screen: 'erp', erpSubTab: 'enquiry', account: accountCode }
  }

  if (type === 'jv_posted') {
    return { screen: 'transactions', ...(vocNo ? { vocNo } : {}) }
  }

  if (type === 'report_digest') {
    // Digest body is the report; Home shows live prices / inventory / ops widgets.
    return { screen: 'home' }
  }

  if (type === 'gold_price_alert' || type === 'mt4_feed_alert') {
    return { screen: 'home' }
  }

  if (type === 'task_due' || type === 'task_overdue') {
    return { screen: 'home' }
  }

  if (type === 'vendor_due' || type === 'vendor_overdue') {
    return { screen: 'erp', erpSubTab: 'reports' }
  }

  // Fallback: open Home so taps always land somewhere useful.
  if (type) return { screen: 'home' }

  return null
}
