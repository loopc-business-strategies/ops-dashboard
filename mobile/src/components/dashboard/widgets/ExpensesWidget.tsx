import { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { useTenant } from '@/src/context/TenantContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { fmtCompactCurrency, fmtMoney } from '@/src/utils/format'
import {
  maxExpenseBarAmount,
  peakExpenseBarIndex,
  takeExpenseMonthlyBars,
} from '@/src/utils/expenseMonthlyTrend'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

const COLORS = ['#059669', '#2563EB', '#D97706', '#7C3AED', '#DC2626', '#0891B2']
const BAR_INACTIVE = '#F8D5C4'
const BAR_MAX_HEIGHT = 96

export function ExpensesWidget({
  dashboard,
  baseCurrencyCode = 'USD',
}: {
  dashboard: DashboardPayload | null
  baseCurrencyCode?: string
}) {
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const exp = dashboard?.expenses || {}
  const total = Number(exp.total || 0)
  const ytdTotal = Number(exp.ytdTotal || 0)
  const currentTotal = Number(exp.currentMonthTotal ?? total)
  const breakdown = exp.breakdown || []
  const displayTotal = total > 0 ? total : ytdTotal
  const segments = breakdown
    .filter((item) => Number(item.amount || 0) > 0)
    .slice(0, 5)
    .map((item, i) => ({
      label: item.name || item.label || item.month || t('filterOther'),
      value: Number(item.amount || 0),
      color: COLORS[i % COLORS.length],
      pct: displayTotal > 0 ? (Number(item.amount || 0) / displayTotal) * 100 : 0,
    }))

  const monthlyBars = useMemo(
    () => takeExpenseMonthlyBars(exp.monthlyTrend, 6),
    [exp.monthlyTrend],
  )
  const peakIndex = useMemo(() => peakExpenseBarIndex(monthlyBars), [monthlyBars])
  const maxAmount = useMemo(() => maxExpenseBarAmount(monthlyBars), [monthlyBars])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const activeIndex = selectedIndex != null ? selectedIndex : peakIndex
  const activeBarColor = branding.colors.primary || '#9A3412'

  if (displayTotal <= 0 && segments.length === 0 && monthlyBars.every((b) => b.amount <= 0)) {
    return <Text style={widgetStyles.empty}>{t('expenseEmptyPeriod')}</Text>
  }

  return (
    <View>
      {segments.map((seg, i) => (
        <View
          key={`${seg.label}-${i}`}
          style={[widgetStyles.row, i === segments.length - 1 && segments.length < 2 && widgetStyles.rowLast]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: seg.color }} />
            <Text style={widgetStyles.rowLabel} numberOfLines={1}>{seg.label}</Text>
          </View>
          <Text style={widgetStyles.rowValue}>{seg.pct.toFixed(0)}%</Text>
        </View>
      ))}

      {monthlyBars.length > 0 ? (
        <View style={{ marginTop: 12 }}>
          <Text style={[widgetStyles.statLabel, { marginBottom: 8, textAlign: 'left' }]}>
            {t('expenseMonthlyTrend')}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 6,
              minHeight: BAR_MAX_HEIGHT + 44,
              paddingBottom: 2,
            }}
          >
            {monthlyBars.map((bar, index) => {
              const height = Math.max(
                (bar.amount / maxAmount) * BAR_MAX_HEIGHT,
                bar.amount > 0 ? 10 : 4,
              )
              const active = index === activeIndex
              return (
                <Pressable
                  key={bar.key}
                  onPress={() => setSelectedIndex((prev) => (prev === index ? null : index))}
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${bar.label} ${fmtCompactCurrency(bar.amount, baseCurrencyCode)}`}
                >
                  <Text
                    style={{
                      fontSize: 9,
                      fontWeight: '800',
                      color: active ? branding.colors.text : branding.colors.muted,
                      textAlign: 'center',
                    }}
                    numberOfLines={1}
                  >
                    {fmtCompactCurrency(bar.amount, baseCurrencyCode)}
                  </Text>
                  <View
                    style={{
                      width: '55%',
                      minWidth: 12,
                      maxWidth: 28,
                      height,
                      borderTopLeftRadius: 999,
                      borderTopRightRadius: 999,
                      backgroundColor: active ? activeBarColor : BAR_INACTIVE,
                    }}
                  />
                  <Text
                    style={{
                      fontSize: 9,
                      color: branding.colors.muted,
                      textAlign: 'center',
                    }}
                    numberOfLines={2}
                  >
                    {bar.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      ) : null}

      <View style={[widgetStyles.statGrid, { marginTop: 8 }]}>
        <View style={[widgetStyles.statBox, { borderWidth: 1, borderColor: '#E5E7EB', minWidth: '46%' }]}>
          <Text style={widgetStyles.statLabel}>{t('expenseThisMonth')}</Text>
          <Text style={[widgetStyles.statValue, { fontSize: 16 }]}>{fmtMoney(currentTotal, baseCurrencyCode)}</Text>
        </View>
        <View style={[widgetStyles.statBox, { borderWidth: 1, borderColor: '#E5E7EB', minWidth: '46%' }]}>
          <Text style={widgetStyles.statLabel}>{t('expenseThisYear')}</Text>
          <Text style={[widgetStyles.statValue, { fontSize: 16, color: branding.colors.success }]}>
            {fmtMoney(ytdTotal, baseCurrencyCode)}
          </Text>
        </View>
      </View>

      {displayTotal > 0 ? (
        <Text style={widgetStyles.note}>
          {t('expenseTotalBreakdown', {
            amount: fmtCompactCurrency(displayTotal, baseCurrencyCode),
          })}
        </Text>
      ) : null}
    </View>
  )
}
