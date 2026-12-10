import type { AppNotificationItem } from '@/src/notifications/notificationMap'

let pending: AppNotificationItem | null = null

export function setPendingNotificationDetail(item: AppNotificationItem | null) {
  pending = item
}

export function consumePendingNotificationDetail(): AppNotificationItem | null {
  const next = pending
  pending = null
  return next
}
