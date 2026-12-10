import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useFocusEffect } from 'expo-router'
import { DashboardWidgetCard } from '@/src/components/dashboard/DashboardWidgetCard'
import { renderDashboardWidget } from '@/src/components/dashboard/renderDashboardWidget'
import { ERP_DASH_WIDGETS } from '@/src/constants/erpDashboardWidgets'
import { useAuth } from '@/src/context/AuthContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { useTenant } from '@/src/context/TenantContext'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'
import { useTenantSessionKey } from '@/src/hooks/useTenantSessionKey'
import { useLiveMetalRatesRefresh } from '@/src/context/LiveMetalRatesContext'
import { useErpLiveMetalSpotPrices } from '@/src/hooks/useErpLiveMetalSpotPrices'
import { fetchDashboard, type DashboardPayload } from '@/src/api/dashboard'
import { fetchCurrencies, resolveBaseCurrencyCode } from '@/src/api/currencies'

const HOME_STALE_MS = 60_000

export default function HomeScreen() {
  const { token } = useAuth()
  const { t } = useLanguage()
  const { branding } = useTenant()
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()
  const tenantSessionKeyRef = useRef(tenantSessionKey)
  tenantSessionKeyRef.current = tenantSessionKey
  const refreshLiveMetalRates = useLiveMetalRatesRefresh()
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null)
  const dashboardRef = useRef<DashboardPayload | null>(null)
  dashboardRef.current = dashboard
  const lastLoadedAtRef = useRef(0)
  const [baseCurrencyCode, setBaseCurrencyCode] = useState('USD')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    setDashboard(null)
    dashboardRef.current = null
    lastLoadedAtRef.current = 0
    setError('')
    setLoading(true)
  }, [tenantSessionKey])

  const load = useCallback(async (mode: 'blocking' | 'silent' | 'pull' = 'blocking') => {
    if (!token || !sessionReady) {
      setLoading(false)
      setRefreshing(false)
      return
    }
    const sessionAtStart = tenantSessionKeyRef.current
    if (mode === 'pull') setRefreshing(true)
    else if (mode === 'blocking') setLoading(true)
    if (mode !== 'silent') setError('')
    try {
      const [dash, currenciesRes] = await Promise.all([
        fetchDashboard(token),
        fetchCurrencies(token).catch(() => null),
        mode === 'pull' ? refreshLiveMetalRates() : Promise.resolve(),
      ])
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      setDashboard(dash)
      dashboardRef.current = dash
      lastLoadedAtRef.current = Date.now()
      if (currenciesRes) {
        setBaseCurrencyCode(resolveBaseCurrencyCode(currenciesRes.currencies, 'USD'))
      }
      setRefreshKey((k) => k + 1)
    } catch (err) {
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      if (mode !== 'silent' || !dashboardRef.current) {
        setError(err instanceof Error ? err.message : t('homeLoadFailed'))
      }
    } finally {
      if (sessionAtStart === tenantSessionKeyRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [token, sessionReady, refreshLiveMetalRates, t])

  // Instant tab return: keep cached dashboard; only block on first load.
  useFocusEffect(
    useCallback(() => {
      if (!dashboardRef.current) {
        void load('blocking')
        return
      }
      if (Date.now() - lastLoadedAtRef.current >= HOME_STALE_MS) {
        void load('silent')
      }
    }, [load]),
  )

  const { goldPriceUSD, silverPriceUSD, liveRecalcEnabled } = useErpLiveMetalSpotPrices()

  if (!sessionReady) {
    return (
      <View style={styles.center}>
        <Text style={[styles.emptyState, { color: branding.colors.muted }]}>{t('preparingSession')}</Text>
      </View>
    )
  }

  const showDashboard = !loading || refreshing || Boolean(dashboard)

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: branding.colors.background }]}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('pull')} />}
    >
      {loading && !refreshing && !dashboard ? (
        <View style={styles.centerInline}>
          <ActivityIndicator color={branding.colors.primary} />
          <Text style={[styles.emptyState, { color: branding.colors.muted, marginTop: 12 }]}>
            {t('homeLoading')}
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={[styles.error, { color: branding.colors.danger }]}>{error}</Text>
          <Text style={[styles.emptyState, { color: branding.colors.muted }]}>{t('homeEmptyRetryHint')}</Text>
        </View>
      ) : null}

      {showDashboard ? (
        <>
          <Text style={[styles.section, { color: branding.colors.muted }]}>{t('myDashboard')}</Text>
          {refreshing ? (
            <Text style={[styles.refreshHint, { color: branding.colors.muted }]}>{t('homeUpdating')}</Text>
          ) : null}
          {ERP_DASH_WIDGETS.map((widget) => {
            const body = renderDashboardWidget({
              id: widget.id,
              dashboard,
              goldPriceUSD,
              silverPriceUSD,
              liveRecalcEnabled,
              refreshKey,
              baseCurrencyCode,
            })
            // Inventory Report owns its card so the metal picker sits on the title row.
            if (widget.id === 'inventoryReport') {
              return <View key={widget.id}>{body}</View>
            }
            return (
              <DashboardWidgetCard key={widget.id} icon={widget.icon} title={t(widget.labelKey)}>
                {body}
              </DashboardWidgetCard>
            )
          })}
        </>
      ) : null}

      {!loading && !refreshing && error && !dashboard ? (
        <Text style={[styles.emptyState, { color: branding.colors.muted, marginTop: 8 }]}>
          {t('homePullToRetry')}
        </Text>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerInline: { alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
  emptyState: { fontSize: 14, fontWeight: '700', textAlign: 'center', paddingHorizontal: 24 },
  section: {
    fontSize: 13,
    fontWeight: '800',
    marginTop: 8,
    marginBottom: 10,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  error: { marginBottom: 4, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  errorBox: { marginBottom: 12, gap: 4 },
  refreshHint: { fontSize: 11, fontWeight: '600', marginBottom: 8 },
})
