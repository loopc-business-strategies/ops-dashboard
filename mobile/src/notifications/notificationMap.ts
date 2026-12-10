import type { NotificationPayload } from '@/src/realtime/notificationsSocket'

export type AppNotificationItem = {
  id: string
  title: string
  message: string
  createdAt: Date
  read: boolean
  type: string
  data: Record<string, unknown>
}

function voucherKindLabel(kind: string): string {
  const k = String(kind || '').trim().toLowerCase()
  if (!k) return 'Voucher'
  if (k === 'metal_receipt') return 'Metal receipt'
  if (k === 'metal_payment') return 'Metal payment'
  return `${k.charAt(0).toUpperCase()}${k.slice(1)}`
}

function voucherActionTitle(notificationType: string, voucherType: string): string {
  const kind = voucherKindLabel(voucherType)
  const type = String(notificationType || '').trim().toLowerCase()

  if (type === 'voucher_submitted' || type === 'transaction_submitted') return `${kind} submitted`
  if (type === 'voucher_approved' || type === 'transaction_approved') return `${kind} approved`
  if (type === 'voucher_posted' || type === 'transaction_posted') return `${kind} posted`
  if (type === 'voucher_returned' || type === 'transaction_returned') return `${kind} returned`
  if (type === 'voucher_rejected' || type === 'transaction_rejected') return `${kind} rejected`
  if (type === 'jv_posted') return 'Journal posted'
  return ''
}

function appendNarration(message: string, narration: string): string {
  const msg = String(message || '').trim()
  const detail = String(narration || '').trim()
  if (!detail) return msg
  if (!msg) return detail
  if (msg.toLowerCase().includes(detail.toLowerCase())) return msg
  const parts = msg.split(' · ')
  if (parts.length >= 2 && /^(jv|bnkjv|pay|rec|pur|sal)\b/i.test(parts[0])) {
    return [parts[0], detail, ...parts.slice(1)].join(' · ')
  }
  return `${msg} · ${detail}`
}

function fallbackVoucherMessage(data: Record<string, unknown>): string {
  const message = typeof data.message === 'string' ? data.message.trim() : ''
  const vocNo = typeof data.vocNo === 'string' ? data.vocNo.trim() : ''
  const formattedAmount = typeof data.formattedAmount === 'string' ? data.formattedAmount.trim() : ''
  const partyLabel = typeof data.partyLabel === 'string' ? data.partyLabel.trim() : ''
  const debitAccountName = typeof data.debitAccountName === 'string' ? data.debitAccountName.trim() : ''
  const creditAccountName = typeof data.creditAccountName === 'string' ? data.creditAccountName.trim() : ''
  const narration = typeof data.narration === 'string' ? data.narration.trim() : ''

  if (message) return appendNarration(message, narration)

  const parts: string[] = []
  if (vocNo) parts.push(vocNo)
  if (narration) parts.push(narration)
  if (formattedAmount) parts.push(formattedAmount)
  if (partyLabel) parts.push(partyLabel)
  if (debitAccountName && creditAccountName) parts.push(`${debitAccountName} → ${creditAccountName}`)
  else if (debitAccountName) parts.push(debitAccountName)
  else if (creditAccountName) parts.push(creditAccountName)

  return parts.join(' · ') || 'Notification received'
}

function isStableNotificationId(id: string): boolean {
  return Boolean(id) && !id.startsWith('rt-') && !id.startsWith('expo-')
}

export function notificationDedupeKey(
  item: Pick<AppNotificationItem, 'type' | 'message' | 'createdAt' | 'data' | 'id'>,
): string {
  const data = item.data || {}
  const dataId = String(data.notificationId || '').trim()
  if (dataId) return `id:${dataId}`
  if (isStableNotificationId(item.id)) return `id:${item.id}`
  const tx = String(data.transactionId || data.vocNo || '')
  const t = item.createdAt instanceof Date ? item.createdAt.getTime() : new Date(item.createdAt).getTime()
  const bucket = Math.floor(t / 2000)
  return `${item.type}|${bucket}|${String(item.message || '').slice(0, 120)}|${tx}`
}

export function mergeNotificationItems(
  incoming: AppNotificationItem[],
  existing: AppNotificationItem[] = [],
  max = 50,
): AppNotificationItem[] {
  const byKey = new Map<string, AppNotificationItem>()
  for (const item of [...incoming, ...existing]) {
    const key = notificationDedupeKey(item)
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, item)
      continue
    }
    const prefer = isStableNotificationId(item.id) && !isStableNotificationId(prev.id) ? item : prev
    const other = prefer === item ? prev : item
    byKey.set(key, {
      ...other,
      ...prefer,
      read: Boolean(prev.read || item.read),
      id: isStableNotificationId(item.id)
        ? item.id
        : isStableNotificationId(prev.id)
          ? prev.id
          : prefer.id,
    })
  }
  return Array.from(byKey.values())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, max)
}

export function mapPayloadToItem(payload: NotificationPayload): AppNotificationItem {
  const data = (payload?.data || {}) as Record<string, unknown>
  const type = String(payload?.type || '').trim()
  const isTxnMention = type === 'transaction_chat_mention'
  const isChatMention = type === 'chat_mention'
  const isChatMessage = type === 'chat_message'
  const senderName = typeof data.senderName === 'string' ? data.senderName : ''
  const messageText = typeof data.message === 'string' ? data.message : ''
  const room = typeof data.room === 'string' ? data.room : ''
  const txKind = typeof data.type === 'string' ? data.type : ''
  const serverId = String(payload?.id || data.notificationId || '').trim()
  const serverTitle = typeof data.title === 'string' ? data.title.trim() : ''

  const voucherTypes = new Set([
    'transaction_submitted',
    'transaction_approved',
    'transaction_posted',
    'transaction_returned',
    'transaction_rejected',
    'voucher_submitted',
    'voucher_approved',
    'voucher_posted',
    'voucher_returned',
    'voucher_rejected',
    'jv_posted',
  ])
  const isVoucherNotification = voucherTypes.has(type)

  let title: string
  if (serverTitle) {
    title = serverTitle
  } else if (isTxnMention) {
    title = 'Transaction chat mention'
  } else if (isChatMention) {
    title = 'Chat mention'
  } else if (isChatMessage) {
    const isDm = String(data.channelType || '') === 'dm'
    const who = senderName.trim() || 'Someone'
    title = isDm ? `Message from ${who}` : `Chat · ${room.trim() || 'Group'}`
  } else if (isVoucherNotification) {
    title = voucherActionTitle(type, txKind) || 'Voucher update'
  } else if (type === 'account_balance_sign_changed') {
    title = 'Account crossed zero'
  } else if (type === 'report_digest') {
    title = 'Daily report'
  } else {
    title = 'New notification'
  }

  let message: string
  if (isTxnMention || isChatMention) {
    message = `${senderName || 'Someone'} mentioned you${room ? ` in ${room}` : ''}: ${messageText || ''}`
  } else if (isChatMessage) {
    const isDm = String(data.channelType || '') === 'dm'
    const who = senderName.trim() || 'Someone'
    message = isDm ? (messageText || 'New direct message') : `${who}: ${messageText || 'New message'}`
  } else if (isVoucherNotification) {
    message = fallbackVoucherMessage(data)
  } else {
    message = messageText || type || 'Notification received'
  }

  return {
    id: serverId || `rt-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title,
    message,
    createdAt:
      payload?.timestamp instanceof Date
        ? payload.timestamp
        : new Date(payload?.timestamp ? String(payload.timestamp) : Date.now()),
    read: false,
    type,
    data,
  }
}
