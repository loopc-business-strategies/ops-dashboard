import type { NotificationPayload } from '@/src/realtime/notificationsSocket'
import { mapPayloadToItem } from '@/src/notifications/notificationMap'
import { resolveMobileNotificationRoute } from '@/src/notifications/resolveNotificationRoute'
import type { MobileDeepLinkTarget } from '@/src/navigation/dashboardDeepLink'

export function notificationPayloadToDeepLink(payload: NotificationPayload): MobileDeepLinkTarget | null {
  const item = mapPayloadToItem(payload)
  const route = resolveMobileNotificationRoute(item)
  if (!route) return null

  if (route.screen === 'chat') {
    return { screen: 'chat', chatId: route.chatId }
  }

  if (route.screen === 'transactions') {
    return {
      screen: 'transactions',
      transactionId: route.transactionId,
      vocNo: route.vocNo,
    }
  }

  if (route.screen === 'settings') {
    return { screen: 'settings' }
  }

  if (route.screen === 'home') {
    return { screen: 'home' }
  }

  if (route.screen === 'notification_detail') {
    // Handled in-app via NotificationDetailSheet (bell / push), not a tab route.
    return null
  }

  return {
    screen: 'erp',
    erpSubTab: route.erpSubTab,
    account: route.account,
    view: route.view,
  }
}
