import { useCallback, useEffect, useState } from 'react'
import {
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import * as Notifications from 'expo-notifications'
import { isSuperAdmin } from '@/src/utils/roles'
import { useTenant } from '@/src/context/TenantContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { useAuth } from '@/src/context/AuthContext'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'
import { useTenantSessionKey } from '@/src/hooks/useTenantSessionKey'
import { useBrandingStyles } from '@/src/hooks/useBrandingStyles'
import type { MobileTenantBranding } from '@/src/config/tenantBranding'
import {
  fetchNotificationPreferences,
  previewReportDigest,
  saveNotificationPreferences,
  sendReportDigest,
  TOPIC_GROUPS,
  type NotificationPreferences,
} from '@/src/api/notificationPreferences'
import {
  getNotificationPermissionStatus,
  registerExpoPushAndPost,
} from '@/src/services/expoPushRegistration'

function createSettingsStyles(branding: MobileTenantBranding) {
  const { colors } = branding
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12, paddingBottom: 32 },
    card: {
      backgroundColor: '#fff',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: '#E5E7EB',
      padding: 16,
    },
    adminCard: {
      backgroundColor: '#fff',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.primary,
      padding: 16,
      flexDirection: 'row',
      alignItems: 'center',
    },
    adminTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
    adminDesc: { fontSize: 13, color: colors.muted, marginTop: 4 },
    chevron: { fontSize: 28, color: colors.primary, fontWeight: '300' },
    label: { fontSize: 12, fontWeight: '700', color: colors.muted, textTransform: 'uppercase' },
    sectionTitle: { fontSize: 14, fontWeight: '800', color: colors.text, marginBottom: 8 },
    name: { marginTop: 6, fontSize: 20, fontWeight: '800', color: colors.text },
    meta: { marginTop: 4, fontSize: 14, color: colors.muted },
    topicGroup: { marginTop: 8 },
    groupTitle: { fontSize: 13, fontWeight: '700', color: colors.text, marginBottom: 4 },
    topicRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    topicLabel: { flex: 1, fontSize: 14, color: colors.text, paddingRight: 12 },
    timeInput: {
      marginTop: 6,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: '#E5E7EB',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: colors.text,
      maxWidth: 120,
    },
    passwordInput: {
      marginTop: 6,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: '#E5E7EB',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: colors.text,
    },
    fieldLabel: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: 4 },
    statusOk: { marginTop: 8, fontSize: 13, color: '#047857', fontWeight: '600' },
    statusErr: { marginTop: 8, fontSize: 13, color: colors.danger, fontWeight: '600' },
    rowBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
    actionBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      alignItems: 'center',
    },
    actionBtnDisabled: { opacity: 0.6 },
    actionBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
    secondaryBtn: {
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      alignItems: 'center',
    },
    secondaryBtnText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
    linkBtn: { marginTop: 10, paddingVertical: 8 },
    linkBtnText: { color: colors.primary, fontWeight: '600', fontSize: 14 },
    pushMsg: { marginTop: 8, fontSize: 13, color: colors.text },
    previewText: { marginTop: 12, fontSize: 12, color: colors.text, lineHeight: 18 },
    prefsStatus: { fontSize: 13, color: colors.text, textAlign: 'center' },
    logoutBtn: {
      marginTop: 8,
      backgroundColor: colors.danger,
      borderRadius: 10,
      paddingVertical: 14,
      alignItems: 'center',
    },
    logoutText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  })
}

export default function SettingsScreen() {
  const { user, token, logout, changePassword } = useAuth()
  const { t, langCode } = useLanguage()
  const { companyCode, branding } = useTenant()
  const styles = useBrandingStyles(createSettingsStyles)
  const switchTrack = { false: '#CBD5E1', true: branding.colors.primary } as const
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()
  const router = useRouter()
  const showAdmin = isSuperAdmin(user)
  const [permissionStatus, setPermissionStatus] = useState<string>('—')
  const [pushRegistering, setPushRegistering] = useState(false)
  const [pushMessage, setPushMessage] = useState('')
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null)
  const [prefsLoading, setPrefsLoading] = useState(true)
  const [prefsStatus, setPrefsStatus] = useState('')
  const [digestPreview, setDigestPreview] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordStatus, setPasswordStatus] = useState('')
  const [passwordError, setPasswordError] = useState('')

  const refreshPermission = useCallback(async () => {
    const status = await getNotificationPermissionStatus()
    setPermissionStatus(status)
  }, [])

  const loadPrefs = useCallback(async () => {
    if (!token || !sessionReady) {
      setPrefsLoading(false)
      return
    }
    setPrefsLoading(true)
    try {
      const data = await fetchNotificationPreferences(token)
      setPrefs(data.notificationPreferences)
    } catch (err) {
      setPrefsStatus(err instanceof Error ? err.message : t('prefsLoadFailed'))
    } finally {
      setPrefsLoading(false)
    }
  }, [token, sessionReady, t])

  useEffect(() => {
    setPrefs(null)
    setDigestPreview('')
    setPrefsStatus('')
    setPrefsLoading(true)
  }, [tenantSessionKey])

  useEffect(() => {
    void refreshPermission()
  }, [refreshPermission])

  useEffect(() => {
    void loadPrefs()
  }, [loadPrefs, tenantSessionKey])

  const persistPrefs = useCallback(async (next: NotificationPreferences) => {
    if (!token || !sessionReady) return
    const withLang: NotificationPreferences = {
      ...next,
      language: langCode,
      reportDigest: { ...next.reportDigest, language: langCode },
    }
    setPrefs(withLang)
    setPrefsStatus('')
    try {
      const data = await saveNotificationPreferences(token, withLang)
      setPrefs(data.notificationPreferences)
      setPrefsStatus(t('saved'))
    } catch (err) {
      setPrefsStatus(err instanceof Error ? err.message : t('saveFailed'))
    }
  }, [token, sessionReady, t, langCode])

  const toggleTopic = (key: string) => {
    if (!prefs) return
    void persistPrefs({
      ...prefs,
      topics: { ...prefs.topics, [key]: !prefs.topics[key] },
    })
  }

  const toggleDigest = (key: keyof NotificationPreferences['reportDigest']) => {
    if (!prefs) return
    void persistPrefs({
      ...prefs,
      reportDigest: { ...prefs.reportDigest, [key]: !prefs.reportDigest[key] },
    })
  }

  const setDigestTime = (timeLocal: string) => {
    if (!prefs) return
    void persistPrefs({
      ...prefs,
      reportDigest: { ...prefs.reportDigest, timeLocal },
    })
  }

  const enablePush = useCallback(async () => {
    if (!token || !sessionReady) return
    setPushRegistering(true)
    setPushMessage('')
    try {
      const ok = await registerExpoPushAndPost(token)
      await refreshPermission()
      setPushMessage(ok ? t('pushRegistered') : t('pushAllowThenRetry'))
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : t('pushRegisterFailed'))
    } finally {
      setPushRegistering(false)
    }
  }, [token, sessionReady, refreshPermission, t])

  const openNotificationSettings = useCallback(() => {
    void Linking.openSettings()
  }, [])

  const runPreview = async () => {
    if (!token || !sessionReady) return
    setPrefsStatus('')
    try {
      const data = await previewReportDigest(token)
      setDigestPreview(data.text || '')
    } catch (err) {
      setPrefsStatus(err instanceof Error ? err.message : t('previewFailed'))
    }
  }

  const runSend = async () => {
    if (!token || !sessionReady) return
    setPrefsStatus('')
    try {
      const data = await sendReportDigest(token)
      setDigestPreview(data.text || '')
      setPrefsStatus(t('reportSent'))
    } catch (err) {
      setPrefsStatus(err instanceof Error ? err.message : t('sendFailed'))
    }
  }

  const shareDigest = async () => {
    const text = digestPreview.trim()
    if (!text) {
      await runPreview()
      return
    }
    try {
      await Share.share({ message: text })
    } catch {
      // user cancelled
    }
  }

  const handleChangePassword = useCallback(async () => {
    setPasswordStatus('')
    setPasswordError('')
    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordError(t('passwordAllRequired'))
      return
    }
    if (newPassword.length < 8) {
      setPasswordError(t('passwordMinLength'))
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('passwordMismatch'))
      return
    }
    if (newPassword === currentPassword) {
      setPasswordError(t('passwordSameAsCurrent'))
      return
    }
    setPasswordSaving(true)
    try {
      await changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordStatus(t('passwordUpdated'))
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : t('passwordChangeFailed'))
    } finally {
      setPasswordSaving(false)
    }
  }, [changePassword, confirmPassword, currentPassword, newPassword, t])

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.label}>{t('signedInAs')}</Text>
        <Text style={styles.name}>{user?.fullName || user?.name || t('user')}</Text>
        <Text style={styles.meta}>{t('role')}: {user?.role || '—'}</Text>
        <Text style={styles.meta}>{t('company')}: {companyCode.toUpperCase()}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t('changePassword')}</Text>
        <Text style={styles.meta}>{t('changePasswordHint')}</Text>
        <Text style={styles.fieldLabel}>{t('currentPassword')}</Text>
        <TextInput
          style={styles.passwordInput}
          value={currentPassword}
          onChangeText={setCurrentPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="password"
          editable={!passwordSaving}
        />
        <Text style={styles.fieldLabel}>{t('newPassword')}</Text>
        <TextInput
          style={styles.passwordInput}
          value={newPassword}
          onChangeText={setNewPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="newPassword"
          placeholder={t('passwordMinHint')}
          editable={!passwordSaving}
        />
        <Text style={styles.fieldLabel}>{t('confirmNewPassword')}</Text>
        <TextInput
          style={styles.passwordInput}
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="newPassword"
          editable={!passwordSaving}
        />
        <Pressable
          style={[styles.actionBtn, passwordSaving && styles.actionBtnDisabled]}
          onPress={() => void handleChangePassword()}
          disabled={passwordSaving}
        >
          <Text style={styles.actionBtnText}>{passwordSaving ? t('saving') : t('updatePassword')}</Text>
        </Pressable>
        {passwordError ? <Text style={styles.statusErr}>{passwordError}</Text> : null}
        {passwordStatus ? <Text style={styles.statusOk}>{passwordStatus}</Text> : null}
      </View>

      {showAdmin ? (
        <Pressable style={styles.adminCard} onPress={() => router.push('/admin-settings')}>
          <View style={{ flex: 1 }}>
            <Text style={styles.adminTitle}>{t('adminSettings')}</Text>
            <Text style={styles.adminDesc}>{t('adminSettingsDesc')}</Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t('pushRegistration')}</Text>
        <Text style={styles.meta}>{t('permission')}: {permissionStatus}</Text>
        <Pressable
          style={[styles.actionBtn, pushRegistering && styles.actionBtnDisabled]}
          onPress={() => enablePush()}
          disabled={pushRegistering}
        >
          <Text style={styles.actionBtnText}>{pushRegistering ? t('registering') : t('registerForPush')}</Text>
        </Pressable>
        {permissionStatus !== Notifications.PermissionStatus.GRANTED ? (
          <Pressable style={styles.linkBtn} onPress={openNotificationSettings}>
            <Text style={styles.linkBtnText}>{t('openSystemNotificationSettings')}</Text>
          </Pressable>
        ) : null}
        {pushMessage ? <Text style={styles.pushMsg}>{pushMessage}</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t('notificationTopics')}</Text>
        {!sessionReady ? (
          <Text style={styles.meta}>{t('preparingSession')}</Text>
        ) : prefsLoading || !prefs ? (
          <Text style={styles.meta}>{t('loading')}</Text>
        ) : (
          TOPIC_GROUPS.map((group) => (
            <View key={group.titleKey} style={styles.topicGroup}>
              <Text style={styles.groupTitle}>{t(group.titleKey)}</Text>
              {group.topics.map((topic) => (
                <View key={topic.key} style={styles.topicRow}>
                  <Text style={styles.topicLabel}>{t(topic.labelKey)}</Text>
                  <Switch
                    value={prefs.topics[topic.key] !== false}
                    onValueChange={() => toggleTopic(topic.key)}
                    trackColor={switchTrack}
                  />
                </View>
              ))}
            </View>
          ))
        )}
      </View>

      {prefs ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{t('reportDigest')}</Text>
          <View style={styles.topicRow}>
            <Text style={styles.topicLabel}>{t('scheduledDigest')}</Text>
            <Switch
              value={prefs.reportDigest.enabled !== false}
              onValueChange={() => toggleDigest('enabled')}
              trackColor={switchTrack}
            />
          </View>
          <Text style={styles.meta}>{t('timeLocal')}</Text>
          <TextInput
            style={styles.timeInput}
            value={String(prefs.reportDigest.timeLocal || '08:00').slice(0, 5)}
            onChangeText={setDigestTime}
            placeholder="08:00"
          />
          {([
            { key: 'includeExpensesToday' as const, labelKey: 'digestExpensesToday' },
            { key: 'includeBankCashBalance' as const, labelKey: 'digestBankCash' },
            { key: 'includeGoldPrice' as const, labelKey: 'digestGoldPrice' },
            { key: 'includeInventorySummary' as const, labelKey: 'digestInventorySummary' },
            { key: 'includeProfitLossYtd' as const, labelKey: 'digestProfitLossYtd' },
            { key: 'includeProfitLossThroughToday' as const, labelKey: 'digestProfitLossThroughToday' },
            { key: 'includeProfitLossThroughYesterday' as const, labelKey: 'digestProfitLossThroughYesterday' },
          ]).map((item) => (
            <View key={item.key} style={styles.topicRow}>
              <Text style={styles.topicLabel}>{t(item.labelKey)}</Text>
              <Switch
                value={prefs.reportDigest[item.key] !== false}
                onValueChange={() => toggleDigest(item.key)}
                trackColor={switchTrack}
              />
            </View>
          ))}
          <View style={styles.rowBtns}>
            <Pressable style={styles.secondaryBtn} onPress={() => void runPreview()}>
              <Text style={styles.secondaryBtnText}>{t('preview')}</Text>
            </Pressable>
            <Pressable style={styles.actionBtn} onPress={() => void runSend()}>
              <Text style={styles.actionBtnText}>{t('sendNow')}</Text>
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={() => void shareDigest()}>
              <Text style={styles.secondaryBtnText}>{t('share')}</Text>
            </Pressable>
          </View>
          {digestPreview ? <Text style={styles.previewText}>{digestPreview}</Text> : null}
        </View>
      ) : null}

      {prefsStatus ? <Text style={styles.prefsStatus}>{prefsStatus}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.label}>{t('appSection')}</Text>
        <Text style={styles.meta}>{branding.appName} v{Constants.expoConfig?.version || '1.0.0'}</Text>
        <Text style={styles.meta}>{t('viewOnlyCompanion')}</Text>
      </View>

      <Pressable style={styles.logoutBtn} onPress={() => logout()}>
        <Text style={styles.logoutText}>{t('signOut')}</Text>
      </Pressable>
    </ScrollView>
  )
}
