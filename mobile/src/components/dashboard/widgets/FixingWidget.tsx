import { Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { useLanguage } from '@/src/context/LanguageContext'
import { useTenant } from '@/src/context/TenantContext'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

const ZERO_NET = 0.0005

function normaliseMetalCode(position: { code?: string; metal?: string }) {
  const raw = String(position.code || position.metal || '').trim().toUpperCase()
  if (raw.includes('XAU') || raw.includes('GOLD')) return 'XAU'
  if (raw.includes('XAG') || raw.includes('SILV')) return 'XAG'
  if (raw.includes('XPT') || raw.includes('PLAT')) return 'XPT'
  if (raw.includes('XPD') || raw.includes('PALL')) return 'XPD'
  return raw
}

function fmtFixing(n: number, unit: string) {
  const rounded = Math.abs(n) < ZERO_NET ? 0 : n
  if (Math.abs(rounded) < ZERO_NET) return `0.000 ${unit}`
  const abs = Math.abs(rounded).toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 4 })
  const sign = rounded > 0 ? '+' : '-'
  return `${sign}${abs} ${unit}`
}

function hasNonZeroNet(n: number) {
  return Math.abs(Number(n) || 0) >= ZERO_NET
}

export function FixingWidget({ dashboard }: { dashboard: DashboardPayload | null }) {
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const positions = Array.isArray(dashboard?.fixingPositions) ? dashboard.fixingPositions : []
  const byMetal = new Map(
    positions
      .map((p) => [normaliseMetalCode(p), p] as const)
      .filter(([code]) => ['XAU', 'XAG', 'XPT', 'XPD'].includes(code)),
  )
  const rows = [
    { code: 'XAU', title: 'Gold' },
    { code: 'XAG', title: 'Silver' },
    { code: 'XPT', title: 'Platinum' },
    { code: 'XPD', title: 'Palladium' },
  ]
    .map((row) => {
      const p = byMetal.get(row.code) || {}
      const net = Number(p.netPosition ?? p.qty ?? 0)
      const unit = String(p.unit || 'GOZ').toUpperCase()
      return { ...row, net, unit, formatted: fmtFixing(net, unit) }
    })
    .filter((row) => hasNonZeroNet(row.net))

  if (rows.length === 0) {
    return <Text style={widgetStyles.empty}>{t('netPositionNoNonZero')}</Text>
  }

  return (
    <View>
      {rows.map((row, i) => (
        <View key={row.code} style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}>
          <View style={{ flex: 1 }}>
            <Text style={widgetStyles.rowLabel}>{row.title}</Text>
            <Text style={widgetStyles.rowSub}>{row.code}</Text>
          </View>
          <Text
            style={[
              widgetStyles.rowValue,
              {
                color:
                  row.net > 0
                    ? branding.colors.success
                    : row.net < 0
                      ? branding.colors.danger
                      : branding.colors.text,
              },
            ]}
          >
            {row.formatted}
          </Text>
        </View>
      ))}
    </View>
  )
}
