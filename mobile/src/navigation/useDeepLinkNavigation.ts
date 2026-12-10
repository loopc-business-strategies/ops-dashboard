import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import * as Linking from 'expo-linking'
import { useRouter } from 'expo-router'
import { useAuth } from '@/src/context/AuthContext'
import {
  expoNotificationToPayload,
  useNotifications,
} from '@/src/context/NotificationsContext'
import { mapPayloadToItem } from '@/src/notifications/notificationMap'
import { wantsInlineNotificationDetail } from '@/src/notifications/resolveNotificationRoute'
import { parseIncomingDeepLink } from './dashboardDeepLink'
import { consumePendingDeepLink, setPendingDeepLink } from './pendingDeepLink'
import { navigateDeepLink } from './deepLinkRouter'
import * as Notifications from 'expo-notifications'

function handleIncomingUrl(router: ReturnType<typeof useRouter>, rawUrl: string, isAuthenticated: boolean) {
  const target = parseIncomingDeepLink(rawUrl)
  if (!target) return

  if (!isAuthenticated) {
    setPendingDeepLink(target)
    router.replace('/login')
    return
  }

  navigateDeepLink(router, target)
}

/**
 * URL deep links keep screen routing.
 * OS push taps: report/gold/MT4 open an in-place detail sheet; other types open the bell list.
 */
export function useDeepLinkNavigation() {
  const router = useRouter()
  const { isAuthenticated, isLoading } = useAuth()
  const { requestOpenInbox, requestOpenNotificationDetail } = useNotifications()
  const didCheckColdPushRef = useRef(false)

  useEffect(() => {
    if (isLoading) return undefined

    const pending = consumePendingDeepLink()
    if (pending && isAuthenticated) {
      navigateDeepLink(router, pending)
    }

    let active = true
    void Linking.getInitialURL().then((url) => {
      if (!active || !url) return
      handleIncomingUrl(router, url, isAuthenticated)
    })

    const sub = Linking.addEventListener('url', ({ url }) => {
      handleIncomingUrl(router, url, isAuthenticated)
    })

    const openFromPush = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!isAuthenticated || !response?.notification) return
      router.navigate('/(tabs)/home')
      const payload = expoNotificationToPayload(response.notification)
      const item = mapPayloadToItem(payload)
      if (wantsInlineNotificationDetail(item.type)) {
        requestOpenNotificationDetail(item)
        return
      }
      requestOpenInbox()
    }

    // expo-notifications deep-link helpers are native-only.
    let pushSub: { remove: () => void } | null = null
    if (Platform.OS !== 'web') {
      pushSub = Notifications.addNotificationResponseReceivedListener((response) => {
        openFromPush(response)
      })

      if (isAuthenticated && !didCheckColdPushRef.current) {
        didCheckColdPushRef.current = true
        void Notifications.getLastNotificationResponseAsync().then((response) => {
          if (!active || !response?.notification) return
          openFromPush(response)
        })
      }
    }

    return () => {
      active = false
      sub.remove()
      pushSub?.remove()
    }
  }, [isAuthenticated, isLoading, router, requestOpenInbox, requestOpenNotificationDetail])
}
