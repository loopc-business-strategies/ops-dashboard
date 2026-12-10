import { useEffect, useMemo, useState } from 'react'
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import NotificationDetailSheet from '@/src/components/notifications/NotificationDetailSheet'
import { SymbolView } from 'expo-symbols'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTenant } from '@/src/context/TenantContext'
import { useChat } from '@/src/context/ChatContext'
import { useNotifications, type AppNotificationItem } from '@/src/context/NotificationsContext'
import { useLanguage, type LangCode } from '@/src/context/LanguageContext'
import { useAuth } from '@/src/context/AuthContext'
import {
  fetchNotificationPreferences,
  saveNotificationPreferences,
} from '@/src/api/notificationPreferences'
import { LiveMetalPricesBar } from '@/src/components/dashboard/LiveMetalPricesBar'
import { navigateDeepLink } from '@/src/navigation/deepLinkRouter'
import {
  resolveMobileNotificationRoute,
  wantsInlineNotificationDetail,
} from '@/src/notifications/resolveNotificationRoute'

export type AppTabsHeaderProps = {
  options: { title?: string }
  route: { name: string }
}

function resolveTitleKey(routeName: string): string | null {
  const map: Record<string, string> = {
    home: 'home',
    erp: 'erp',
    chat: 'chat',
    transactions: 'transactions',
    settings: 'settings',
  }
  return map[routeName] ?? null
}

function formatRelativeTime(d: Date, justNowLabel: string): string {
  const sec = Math.floor((Date.now() - d.getTime()) / 1000)
  if (sec < 60) return justNowLabel
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const days = Math.floor(hr / 24)
  return `${days}d ago`
}

/** Custom tab header: language + chat + notifications bell. */
export function AppTabsHeader({ options, route }: AppTabsHeaderProps) {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const { branding } = useTenant()
  const { t, langMeta, langCode, switchLanguage, LANGUAGES } = useLanguage()
  const { token } = useAuth()
  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { backgroundColor: branding.colors.primary },
        titleRow: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingBottom: 10,
          paddingHorizontal: 8,
          backgroundColor: branding.colors.primary,
        },
        sideSlot: {
          width: 48,
          minHeight: 40,
          alignItems: 'center',
          justifyContent: 'center',
        },
        sideSlotRight: {
          width: 'auto',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 2,
          paddingRight: 4,
        },
        titleCenter: {
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 4,
          minWidth: 0,
        },
        titleText: {
          color: '#FFFFFF',
          fontWeight: '700',
          fontSize: 17,
        },
        livePriceCenter: {
          flex: 1,
          minWidth: 0,
          justifyContent: 'center',
          paddingHorizontal: 2,
        },
        headerIconWrap: {
          width: 40,
          height: 40,
          alignItems: 'center',
          justifyContent: 'center',
        },
        langChip: {
          minWidth: 36,
          height: 28,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.55)',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 8,
          marginRight: 2,
        },
        langChipText: {
          color: '#FFFFFF',
          fontSize: 12,
          fontWeight: '800',
          letterSpacing: 0.3,
        },
        bellPressed: { opacity: 0.75 },
        badge: {
          position: 'absolute',
          top: 2,
          right: 4,
          minWidth: 18,
          height: 18,
          borderRadius: 9,
          backgroundColor: '#EF4444',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 4,
        },
        badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
        modalBackdrop: {
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'flex-end',
        },
        modalCard: {
          backgroundColor: '#FFFFFF',
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          maxHeight: '72%',
          paddingTop: 12,
        },
        modalHeader: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingBottom: 8,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#E5E7EB',
        },
        modalTitle: { fontSize: 18, fontWeight: '700', color: '#111827' },
        modalHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
        markAll: { fontSize: 14, fontWeight: '600', color: branding.colors.primary },
        close: { fontSize: 14, fontWeight: '600', color: '#6B7280' },
        empty: { padding: 24, textAlign: 'center', color: '#6B7280', fontSize: 15 },
        list: { flexGrow: 0 },
        listContent: { paddingBottom: 8 },
        notifRow: {
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#E5E7EB',
        },
        notifRowUnread: { backgroundColor: '#F0FDF4' },
        notifTitle: { fontSize: 15, fontWeight: '700', color: '#111827', marginBottom: 4 },
        notifMsg: { fontSize: 14, color: '#374151', lineHeight: 20 },
        notifTime: { marginTop: 6, fontSize: 12, color: '#9CA3AF' },
        langOption: {
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#F3F4F6',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        },
        langOptionActive: { backgroundColor: '#ECFDF5' },
        langCode: {
          width: 36,
          textAlign: 'center',
          fontSize: 13,
          fontWeight: '800',
          color: branding.colors.primary,
        },
        langLabel: { flex: 1, fontSize: 15, color: '#111827', fontWeight: '600' },
        langCheck: { fontSize: 14, fontWeight: '700', color: branding.colors.success },
      }),
    [branding],
  )

  const titleKey = resolveTitleKey(route.name)
  const title = titleKey ? t(titleKey) : String(options.title ?? '').trim() || route.name
  const showLivePricesInHeader = route.name === 'home'
  const { unreadCount: chatUnreadCount } = useChat()
  const {
    items,
    unreadCount,
    markRead,
    markAllRead,
    refreshInbox,
    inboxOpenNonce,
    pendingDetailItem,
    pendingDetailNonce,
    clearPendingNotificationDetail,
  } = useNotifications()
  const [notifModalOpen, setNotifModalOpen] = useState(false)
  const [langModalOpen, setLangModalOpen] = useState(false)
  const [detailItem, setDetailItem] = useState<AppNotificationItem | null>(null)

  // OS push tap → open Notifications list (newest first); row tap still deep-links.
  useEffect(() => {
    if (!inboxOpenNonce) return
    setNotifModalOpen(true)
    void refreshInbox()
  }, [inboxOpenNonce, refreshInbox])

  // Push / cold-start for report/gold/MT4 → open full detail sheet in place.
  useEffect(() => {
    if (!pendingDetailNonce || !pendingDetailItem) return
    markRead(pendingDetailItem.id)
    setNotifModalOpen(false)
    setDetailItem(pendingDetailItem)
    clearPendingNotificationDetail()
  }, [pendingDetailNonce, pendingDetailItem, markRead, clearPendingNotificationDetail])

  const handleNotificationPress = (item: AppNotificationItem) => {
    markRead(item.id)
    if (wantsInlineNotificationDetail(item.type)) {
      setNotifModalOpen(false)
      setDetailItem(item)
      return
    }
    const target = resolveMobileNotificationRoute(item)
    if (!target || target.screen === 'notification_detail') return
    setNotifModalOpen(false)
    if (target.screen === 'chat') {
      navigateDeepLink(router, { screen: 'chat', chatId: target.chatId })
      return
    }
    if (target.screen === 'transactions') {
      navigateDeepLink(router, {
        screen: 'transactions',
        transactionId: target.transactionId,
        vocNo: target.vocNo,
      })
      return
    }
    if (target.screen === 'settings') {
      navigateDeepLink(router, { screen: 'settings' })
      return
    }
    if (target.screen === 'home') {
      navigateDeepLink(router, { screen: 'home' })
      return
    }
    navigateDeepLink(router, {
      screen: 'erp',
      erpSubTab: target.erpSubTab,
      account: target.account,
      view: target.view,
    })
  }

  const handleSelectLanguage = (code: LangCode) => {
    // Instant UI: close + switch locally; persist + digest sync in background.
    setLangModalOpen(false)
    void switchLanguage(code)
    if (!token) return
    void (async () => {
      try {
        const data = await fetchNotificationPreferences(token)
        const prefs = data.notificationPreferences
        await saveNotificationPreferences(token, {
          ...prefs,
          language: code,
          reportDigest: { ...prefs.reportDigest, language: code },
        })
      } catch {
        /* language still applies locally for UI; digest sync can retry from Settings */
      }
    })()
  }

  const renderRow = ({ item }: { item: AppNotificationItem }) => (
    <TouchableOpacity
      style={[styles.notifRow, !item.read && styles.notifRowUnread]}
      onPress={() => handleNotificationPress(item)}
      activeOpacity={0.7}
    >
      <Text style={styles.notifTitle}>{item.title}</Text>
      <Text style={styles.notifMsg} numberOfLines={3}>
        {item.message}
      </Text>
      <Text style={styles.notifTime}>{formatRelativeTime(item.createdAt, t('justNow'))}</Text>
    </TouchableOpacity>
  )

  return (
    <View style={styles.wrap}>
      <View style={[styles.titleRow, { paddingTop: insets.top }]}>
        {showLivePricesInHeader ? null : <View style={styles.sideSlot} />}
        {showLivePricesInHeader ? (
          <View style={styles.livePriceCenter}>
            <LiveMetalPricesBar variant="header" />
          </View>
        ) : (
          <View style={styles.titleCenter}>
            <Text style={styles.titleText}>{title || ' '}</Text>
          </View>
        )}
        <View style={[styles.sideSlot, styles.sideSlotRight]}>
          <Pressable
            accessibilityLabel={t('language')}
            onPress={() => setLangModalOpen(true)}
            style={({ pressed }) => [styles.langChip, pressed && styles.bellPressed]}
          >
            <Text style={styles.langChipText}>{langMeta.short}</Text>
          </Pressable>
          <Pressable
            accessibilityLabel={
              chatUnreadCount > 0 ? `Chat, ${chatUnreadCount} unread` : 'Chat'
            }
            onPress={() => router.push('/(tabs)/chat')}
            style={({ pressed }) => [styles.headerIconWrap, pressed && styles.bellPressed]}
          >
            <SymbolView
              name={{ ios: 'bubble.left.and.bubble.right.fill', android: 'chat', web: 'chat' }}
              tintColor="#FFFFFF"
              size={22}
            />
            {chatUnreadCount > 0 ? (
              <View style={styles.badge} pointerEvents="none">
                <Text style={styles.badgeText}>
                  {chatUnreadCount > 99 ? '99+' : String(chatUnreadCount)}
                </Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityLabel={
              unreadCount > 0
                ? t('notificationsUnread', { count: unreadCount })
                : t('notificationsNoneUnread')
            }
            onPress={() => {
              setNotifModalOpen(true)
              void refreshInbox()
            }}
            style={({ pressed }) => [styles.headerIconWrap, pressed && styles.bellPressed]}
          >
            <SymbolView
              name={{ ios: 'bell.fill', android: 'notifications', web: 'notifications' }}
              tintColor="#FFFFFF"
              size={22}
            />
            {unreadCount > 0 ? (
              <View style={styles.badge} pointerEvents="none">
                <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : String(unreadCount)}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>

      <Modal visible={langModalOpen} animationType="slide" transparent onRequestClose={() => setLangModalOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setLangModalOpen(false)}>
          <Pressable
            style={[styles.modalCard, { paddingBottom: Math.max(16, insets.bottom + 8) }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t('language')}</Text>
              <TouchableOpacity onPress={() => setLangModalOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={styles.close}>{t('close')}</Text>
              </TouchableOpacity>
            </View>
            {LANGUAGES.map((lang) => {
              const active = lang.code === langCode
              return (
                <Pressable
                  key={lang.code}
                  style={[styles.langOption, active ? styles.langOptionActive : null]}
                  onPress={() => handleSelectLanguage(lang.code)}
                >
                  <Text style={styles.langCode}>{lang.short}</Text>
                  <Text style={styles.langLabel}>{lang.nativeLabel}</Text>
                  {active ? <Text style={styles.langCheck}>✓</Text> : null}
                </Pressable>
              )
            })}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={notifModalOpen} animationType="slide" transparent onRequestClose={() => setNotifModalOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setNotifModalOpen(false)}>
          <Pressable style={[styles.modalCard, { paddingBottom: Math.max(16, insets.bottom + 8) }]} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t('notifications')}</Text>
              <View style={styles.modalHeaderActions}>
                {items.some((i) => !i.read) ? (
                  <TouchableOpacity onPress={markAllRead} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={styles.markAll}>{t('markAllRead')}</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity onPress={() => setNotifModalOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.close}>{t('close')}</Text>
                </TouchableOpacity>
              </View>
            </View>
            {items.length === 0 ? (
              <Text style={styles.empty}>{t('noNotifications')}</Text>
            ) : (
              <FlatList
                data={items}
                keyExtractor={(it) => it.id}
                renderItem={renderRow}
                style={styles.list}
                contentContainerStyle={styles.listContent}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <NotificationDetailSheet
        item={detailItem}
        styles={styles}
        closeLabel={t('close')}
        justNowLabel={t('justNow')}
        bottomInset={insets.bottom}
        formatRelativeTime={formatRelativeTime}
        onClose={() => setDetailItem(null)}
      />
    </View>
  )
}
