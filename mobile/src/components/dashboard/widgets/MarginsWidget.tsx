import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { useTenant } from '@/src/context/TenantContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { useErpLiveMetalSpotPrices } from '@/src/hooks/useErpLiveMetalSpotPrices'
import { fmtPosition, fmtSigned } from '@/src/utils/format'
import {
  filterAndSortDashboardMarginRows,
  formatMarginPercent,
  mapMarginRow,
} from '@/src/utils/marginWidgetHelpers'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

type Props = {
  dashboard: DashboardPayload | null
  goldPriceUSD?: number
  silverPriceUSD?: number
  liveRecalcEnabled?: boolean
  baseCurrencyCode?: string
}

export function MarginsWidget({
  dashboard,
  goldPriceUSD: goldPriceProp,
  silverPriceUSD: silverPriceProp,
  liveRecalcEnabled: liveRecalcProp,
  baseCurrencyCode = 'USD',
}: Props) {
  const [tab, setTab] = useState<'customers' | 'suppliers'>('customers')
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const liveSpot = useErpLiveMetalSpotPrices()
  const goldPriceUSD = goldPriceProp ?? liveSpot.goldPriceUSD
  const silverPriceUSD = silverPriceProp ?? liveSpot.silverPriceUSD
  const liveRecalcEnabled = liveRecalcProp ?? liveSpot.liveRecalcEnabled
  const recalcOptions = { goldPriceUSD, silverPriceUSD, liveRecalcEnabled }
  const customers = filterAndSortDashboardMarginRows(
    (dashboard?.customerMargins || []).map((r) => mapMarginRow(r, 'customerName', { ...recalcOptions })),
  )
  const suppliers = filterAndSortDashboardMarginRows(
    (dashboard?.supplierMargins?.rows || []).map((r) =>
      mapMarginRow(r, 'supplierName', { ...recalcOptions, suppressMetalSpotMtm: true }),
    ),
  )
  const rows = tab === 'suppliers' ? suppliers : customers

  return (
    <View>
      <View style={widgetStyles.tabRow}>
        {(['customers', 'suppliers'] as const).map((key) => (
          <Pressable
            key={key}
            style={[widgetStyles.tab, tab === key && widgetStyles.tabActive]}
            onPress={() => setTab(key)}
          >
            <Text style={[widgetStyles.tabText, tab === key && widgetStyles.tabTextActive]}>
              {key === 'customers' ? t('customers') : t('suppliers')}
            </Text>
          </Pressable>
        ))}
      </View>
      {rows.length === 0 ? (
        <Text style={widgetStyles.empty}>
          {tab === 'suppliers' ? t('marginsEmptySupplier') : t('marginsEmptyCustomer')}
        </Text>
      ) : (
        <>
          <View style={widgetStyles.headerRow}>
            <Text style={[widgetStyles.headerCell, { flex: 1.4 }]}>{t('marginsName')}</Text>
            <Text style={[widgetStyles.headerCell, widgetStyles.headerCellRight]}>{t('marginsEquity')}</Text>
            <Text style={[widgetStyles.headerCell, widgetStyles.headerCellRight, { flex: 0.7 }]}>{t('marginsPct')}</Text>
          </View>
          <ScrollView style={{ maxHeight: 360 }} nestedScrollEnabled showsVerticalScrollIndicator>
            {rows.map((row, i) => (
              <View key={`${row.name}-${i}`} style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}>
                <View style={{ flex: 1.4 }}>
                  <Text style={widgetStyles.rowLabel} numberOfLines={1}>{row.name}</Text>
                  <Text style={widgetStyles.rowSub}>
                    Au {fmtPosition(row.goldPosition)} · Ag {fmtPosition(row.silverPosition)}
                  </Text>
                </View>
                <Text
                  style={[
                    widgetStyles.rowValue,
                    {
                      flex: 1,
                      textAlign: 'right',
                      color:
                        row.equity > 0
                          ? branding.colors.success
                          : row.equity < 0
                            ? branding.colors.danger
                            : branding.colors.text,
                    },
                  ]}
                >
                  {fmtSigned(row.equity, baseCurrencyCode)}
                </Text>
                <Text style={[widgetStyles.rowValue, { flex: 0.7, textAlign: 'right' }]}>
                  {formatMarginPercent(row.marginPercent)}
                </Text>
              </View>
            ))}
          </ScrollView>
        </>
      )}
    </View>
  )
}
