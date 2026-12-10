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
import { notificationPayloadToDeepLink } from '@/src/notifications/notificationNavigation'
import {
  consumePendingNotificationDetail,
  setPendingNotificationDetail,
} from '@/src/notifications/pendingNotificationDetail'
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
 * OS push taps open the matching detail destination directly (voucher/JV/report/gold/etc).
 */
export function useDeepLinkNavigation() {
  const router = useRouter()
  const { isAuthenticated, isLoading } = useAuth()
  const { requestOpenNotificationDetail, markRead } = useNotifications()
  const didCheckColdPushRef = useRef(false)

  useEffect(() => {
    if (isLoading) return undefined

    const pending = consumePendingDeepLink()
    if (pending && isAuthenticated) {
      navigateDeepLink(router, pending)
    }

    const pendingDetail = consumePendingNotificationDetail()
    if (pendingDetail && isAuthenticated) {
      if (pendingDetail.id) markRead(pendingDetail.id)
      requestOpenNotificationDetail(pendingDetail)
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
      if (!response?.notification) return
      const payload = expoNotificationToPayload(response.notification)
      const item = mapPayloadToItem(payload)
      if (item.id) markRead(item.id)

      // Voucher/JV/chat/ERP → that screen's detail. Report/gold/MT4/other → in-place detail sheet.
      const deepLink = notificationPayloadToDeepLink(payload)
      const hasScreenDeepLink = Boolean(deepLink && deepLink.screen !== 'home')

      if (!isAuthenticated) {
        if (hasScreenDeepLink && deepLink) {
          setPendingDeepLink(deepLink)
        } else {
          setPendingNotificationDetail(item)
        }
        router.replace('/login')
        return
      }

      if (hasScreenDeepLink && deepLink) {
        navigateDeepLink(router, deepLink)
        return
      }

      // Ensure tabs/header are mounted so the detail sheet can open.
      router.navigate('/(tabs)/home')
      requestOpenNotificationDetail(item)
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
  }, [isAuthenticated, isLoading, router, requestOpenNotificationDetail, markRead])
}
