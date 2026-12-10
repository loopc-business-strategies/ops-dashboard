import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import { useAuth } from '@/src/context/AuthContext'
import { useTenant } from '@/src/context/TenantContext'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'
import {
  startUserNotificationsSocket,
  type NotificationPayload,
} from '@/src/realtime/notificationsSocket'
import {
  mapPayloadToItem,
  mergeNotificationItems,
  type AppNotificationItem,
} from '@/src/notifications/notificationMap'
import {
  fetchNotificationsInbox,
  markAllNotificationsReadRemote,
  markNotificationReadRemote,
} from '@/src/api/notificationsInbox'

export type { AppNotificationItem }

const MAX_ITEMS = 50

function normalizePushData(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw as Record<string, unknown>
}

/** Map Expo push / response payload to the same shape as Socket.IO `notification` events. */
export function expoNotificationToPayload(n: Notifications.Notification): NotificationPayload {
  const content = n.request?.content
  const data = normalizePushData(content?.data)
  const topType = String(data.type || '').trim()
  const body = String(content?.body || '').trim()
  const title = String(content?.title || '').trim()
  const merged: Record<string, unknown> = { ...data }
  if (body && typeof merged.message !== 'string') merged.message = body
  if (title && typeof merged.title !== 'string') merged.title = title
  return {
    id: typeof data.notificationId === 'string' ? data.notificationId : undefined,
    type: topType,
    timestamp: new Date(n.date),
    data: merged,
  }
}

type NotificationsContextValue = {
  items: AppNotificationItem[]
  unreadCount: number
  markRead: (id: string) => void
  markAllRead: () => void
  refreshInbox: () => Promise<void>
  /** Bumped when an OS push is tapped — header opens the bell list (newest first). */
  inboxOpenNonce: number
  requestOpenInbox: () => void
  /** Set when a push/bell should open the in-place detail sheet (report / gold / MT4). */
  pendingDetailItem: AppNotificationItem | null
  pendingDetailNonce: number
  requestOpenNotificationDetail: (item: AppNotificationItem) => void
  clearPendingNotificationDetail: () => void
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null)

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth()
  const { companyCode } = useTenant()
  const sessionReady = useTenantSessionReady()
  const [items, setItems] = useState<AppNotificationItem[]>([])
  const [inboxOpenNonce, setInboxOpenNonce] = useState(0)
  const [pendingDetailItem, setPendingDetailItem] = useState<AppNotificationItem | null>(null)
  const [pendingDetailNonce, setPendingDetailNonce] = useState(0)
  const seenPushIdsRef = useRef<Set<string>>(new Set())
  const pushBootstrapRef = useRef(false)
  const tokenRef = useRef(token)
  tokenRef.current = token

  const appendPayload = useCallback((payload: NotificationPayload) => {
    setItems((prev) => mergeNotificationItems([mapPayloadToItem(payload)], prev, MAX_ITEMS))
  }, [])

  const refreshInbox = useCallback(async () => {
    const authToken = tokenRef.current
    if (!authToken) return
    try {
      const remote = await fetchNotificationsInbox(authToken, MAX_ITEMS)
      setItems((prev) => mergeNotificationItems(remote, prev, MAX_ITEMS))
    } catch {
      /* keep local/live items if inbox fetch fails */
    }
  }, [])

  const requestOpenInbox = useCallback(() => {
    setInboxOpenNonce((n) => n + 1)
    void refreshInbox()
  }, [refreshInbox])

  const requestOpenNotificationDetail = useCallback((item: AppNotificationItem) => {
    setPendingDetailItem(item)
    setPendingDetailNonce((n) => n + 1)
    setInboxOpenNonce((n) => n + 1)
    void refreshInbox()
  }, [refreshInbox])

  const clearPendingNotificationDetail = useCallback(() => {
    setPendingDetailItem(null)
  }, [])

  useEffect(() => {
    if (!token || !user || !sessionReady) {
      setItems([])
      return undefined
    }

    void refreshInbox()

    const stop = startUserNotificationsSocket(token, companyCode, (payload: NotificationPayload) => {
      appendPayload(payload)
    })

    return stop
  }, [token, user, sessionReady, companyCode, appendPayload, refreshInbox])

  /** OS push (e.g. voucher approved) also appears in the header bell — same as web bell + badge. */
  useEffect(() => {
    if (!token || !user || !sessionReady) return undefined

    const ingestExpo = (n: Notifications.Notification, dedupePrefix: string) => {
      const id = `${dedupePrefix}:${n.request.identifier}`
      if (seenPushIdsRef.current.has(id)) return
      seenPushIdsRef.current.add(id)
      if (seenPushIdsRef.current.size > 120) seenPushIdsRef.current.clear()
      appendPayload(expoNotificationToPayload(n))
    }

    const subReceived = Notifications.addNotificationReceivedListener((notification) => {
      ingestExpo(notification, 'recv')
    })

    const subResponse = Notifications.addNotificationResponseReceivedListener((response) => {
      ingestExpo(response.notification, 'resp')
    })

    if (Platform.OS !== 'web' && !pushBootstrapRef.current) {
      pushBootstrapRef.current = true
      void Notifications.getLastNotificationResponseAsync().then((response) => {
        if (!response?.notification) return
        ingestExpo(response.notification, 'cold')
      })
      void Notifications.getPresentedNotificationsAsync()
        .then((presented) => {
          for (const n of presented || []) ingestExpo(n, 'tray')
        })
        .catch(() => {})
    }

    return () => {
      subReceived.remove()
      subResponse.remove()
    }
  }, [token, user, sessionReady, companyCode, appendPayload])

  const markRead = useCallback((id: string) => {
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
    const authToken = tokenRef.current
    if (!authToken || !isStableNotificationId(id)) return
    void markNotificationReadRemote(authToken, id).catch(() => {})
  }, [])

  const markAllRead = useCallback(() => {
    setItems((prev) => prev.map((n) => ({ ...n, read: true })))
    const authToken = tokenRef.current
    if (!authToken) return
    void markAllNotificationsReadRemote(authToken).catch(() => {})
  }, [])

  const unreadCount = useMemo(() => items.filter((n) => !n.read).length, [items])

  const value = useMemo(
    () => ({
      items,
      unreadCount,
      markRead,
      markAllRead,
      refreshInbox,
      inboxOpenNonce,
      requestOpenInbox,
      pendingDetailItem,
      pendingDetailNonce,
      requestOpenNotificationDetail,
      clearPendingNotificationDetail,
    }),
    [
      items,
      unreadCount,
      markRead,
      markAllRead,
      refreshInbox,
      inboxOpenNonce,
      requestOpenInbox,
      pendingDetailItem,
      pendingDetailNonce,
      requestOpenNotificationDetail,
      clearPendingNotificationDetail,
    ],
  )

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}

function isStableNotificationId(id: string): boolean {
  return Boolean(id) && !id.startsWith('rt-') && !id.startsWith('expo-')
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext)
  if (!ctx) {
    throw new Error('useNotifications must be used within NotificationsProvider')
  }
  return ctx
}
