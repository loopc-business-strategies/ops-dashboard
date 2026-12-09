import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import * as Linking from 'expo-linking'
import { useRouter } from 'expo-router'
import { useAuth } from '@/src/context/AuthContext'
import { useNotifications } from '@/src/context/NotificationsContext'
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
 * OS push taps open the header Notifications list (newest first); row tap then deep-links.
 */
export function useDeepLinkNavigation() {
  const router = useRouter()
  const { isAuthenticated, isLoading } = useAuth()
  const { requestOpenInbox } = useNotifications()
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

    const openBellFromPush = () => {
      if (!isAuthenticated) return
      // Ensure tabs header (bell modal) is mounted.
      router.navigate('/(tabs)/home')
      requestOpenInbox()
    }

    // expo-notifications deep-link helpers are native-only.
    let pushSub: { remove: () => void } | null = null
    if (Platform.OS !== 'web') {
      pushSub = Notifications.addNotificationResponseReceivedListener(() => {
        openBellFromPush()
      })

      if (isAuthenticated && !didCheckColdPushRef.current) {
        didCheckColdPushRef.current = true
        void Notifications.getLastNotificationResponseAsync().then((response) => {
          if (!active || !response?.notification) return
          // Cold start from a push — open bell list, not a direct screen jump.
          openBellFromPush()
        })
      }
    }

    return () => {
      active = false
      sub.remove()
      pushSub?.remove()
    }
  }, [isAuthenticated, isLoading, router, requestOpenInbox])
}
