import { apiRequest } from '@/src/api/client'
import type { AppNotificationItem } from '@/src/notifications/notificationMap'

export type ServerNotification = {
  id: string
  type: string
  title: string
  message: string
  data?: Record<string, unknown>
  createdAt: string | Date
  read: boolean
}

type InboxResponse = {
  success: boolean
  notifications: ServerNotification[]
}

export function mapServerNotification(row: ServerNotification): AppNotificationItem {
  return {
    id: String(row.id),
    title: String(row.title || 'Notification'),
    message: String(row.message || ''),
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt || Date.now()),
    read: Boolean(row.read),
    type: String(row.type || ''),
    data: row.data && typeof row.data === 'object' ? row.data : {},
  }
}

export async function fetchNotificationsInbox(token: string, limit = 50) {
  const data = await apiRequest<InboxResponse>('/api/notifications', {
    token,
    params: { limit: String(limit) },
  })
  return (data.notifications || []).map(mapServerNotification)
}

export async function markNotificationReadRemote(token: string, id: string) {
  await apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
    token,
  })
}

export async function markAllNotificationsReadRemote(token: string) {
  await apiRequest('/api/notifications/read-all', {
    method: 'POST',
    token,
  })
}
