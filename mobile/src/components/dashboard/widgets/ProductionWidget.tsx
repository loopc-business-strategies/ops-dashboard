import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import {
  fetchProductionSummary,
  type ProductionSummary,
} from '@/src/api/productionSummary'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'
import { useAuth } from '@/src/context/AuthContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { useTenant } from '@/src/context/TenantContext'
import { useTenantSessionKey } from '@/src/hooks/useTenantSessionKey'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'

type Props = {
  refreshKey?: number | string
}

function formatGrams(n: number | null | undefined) {
  const v = Number(n || 0)
  return `${v.toLocaleString(undefined, { maximumFractionDigits: 3 })} g`
}

function formatMinutes(total: number | null | undefined) {
  const m = Math.max(0, Math.round(Number(total || 0)))
  if (!(m > 0)) return '—'
  const h = Math.floor(m / 60)
  const mins = m % 60
  if (h <= 0) return `${mins}m`
  return `${h}h ${mins}m`
}

function formatDelta(pct: number | null | undefined) {
  if (pct == null || !Number.isFinite(Number(pct))) return null
  const n = Number(pct)
  const arrow = n > 0 ? '↑' : n < 0 ? '↓' : '→'
  const abs = Math.abs(n).toFixed(1)
  return `${arrow} ${abs}%`
}

export function ProductionWidget({ refreshKey = 0 }: Props) {
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const { token } = useAuth()
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()
  const tenantSessionKeyRef = useRef(tenantSessionKey)
  tenantSessionKeyRef.current = tenantSessionKey

  const [summary, setSummary] = useState<ProductionSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!token || !sessionReady) {
      setLoading(false)
      return
    }
    const sessionAtStart = tenantSessionKeyRef.current
    setLoading(true)
    setError('')
    try {
      const res = await fetchProductionSummary(token)
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      setSummary(res)
    } catch (err) {
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      setError(err instanceof Error ? err.message : t('productionLoadFailed'))
      setSummary(null)
    } finally {
      if (sessionAtStart === tenantSessionKeyRef.current) setLoading(false)
    }
  }, [token, sessionReady, t])

  useEffect(() => {
    setSummary(null)
    setError('')
    setLoading(true)
    void load()
  }, [tenantSessionKey, load])

  useEffect(() => {
    if (Number(refreshKey) <= 0) return
    void load()
  }, [refreshKey, load])

  const rows = useMemo(() => {
    const cmp = summary?.comparison
    return [
      {
        key: 'processed',
        label: t('productionMetalProcessed'),
        value: formatGrams(summary?.metalProcessedToday),
        compare: formatDelta(cmp?.metalProcessedDeltaPct),
        baseline: t('productionVsDailyAvg', {
          value: formatGrams(cmp?.metalProcessedDailyAvg),
        }),
        tone:
          Number(cmp?.metalProcessedDeltaPct || 0) >= 0
            ? branding.colors.success
            : branding.colors.danger,
      },
      {
        key: 'loss',
        label: t('productionMetalLoss'),
        value: formatGrams(summary?.metalLossBookedToday),
        compare: formatDelta(cmp?.metalLossDeltaPct),
        baseline: t('productionVsDailyAvg', {
          value: formatGrams(cmp?.metalLossDailyAvg),
        }),
        // Lower loss is better — invert tone.
        tone:
          Number(cmp?.metalLossDeltaPct || 0) <= 0
            ? branding.colors.success
            : branding.colors.danger,
      },
      {
        key: 'time',
        label: t('productionTimeConsumed'),
        value: formatMinutes(summary?.timeConsumedTodayMinutes),
        compare: formatDelta(cmp?.timeConsumedDeltaPct),
        baseline: t('productionVsDailyAvg', {
          value: formatMinutes(cmp?.timeConsumedDailyAvgMinutes),
        }),
        tone:
          Number(cmp?.timeConsumedDeltaPct || 0) <= 0
            ? branding.colors.success
            : branding.colors.danger,
      },
    ]
  }, [summary, t, branding.colors])

  if (loading && !summary) {
    return (
      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
        <ActivityIndicator color={branding.colors.primary} />
      </View>
    )
  }

  if (error && !summary) {
    return <Text style={widgetStyles.empty}>{error}</Text>
  }

  const empty =
    !summary ||
    (!(Number(summary.metalProcessedToday) > 0) &&
      !(Number(summary.metalLossBookedToday) > 0) &&
      !(Number(summary.timeConsumedTodayMinutes) > 0))

  if (empty) {
    return <Text style={widgetStyles.empty}>{t('productionEmpty')}</Text>
  }

  return (
    <View>
      {rows.map((row, i) => (
        <View
          key={row.key}
          style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}
        >
          <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
            <Text style={widgetStyles.rowLabel}>{row.label}</Text>
            <Text style={widgetStyles.rowSub} numberOfLines={1}>
              {row.baseline}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={widgetStyles.rowValue}>{row.value}</Text>
            {row.compare ? (
              <Text style={{ fontSize: 11, fontWeight: '700', color: row.tone, marginTop: 2 }}>
                {row.compare}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
      {summary?.metalLossPctToday != null ? (
        <Text style={[widgetStyles.note, { marginTop: 6 }]}>
          {t('productionLossPctToday', { pct: Number(summary.metalLossPctToday).toFixed(2) })}
        </Text>
      ) : null}
    </View>
  )
}
