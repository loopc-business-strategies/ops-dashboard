import { useMemo, useState } from 'react'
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
  type MarginListSort,
} from '@/src/utils/marginWidgetHelpers'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

type Props = {
  dashboard: DashboardPayload | null
  goldPriceUSD?: number
  silverPriceUSD?: number
  liveRecalcEnabled?: boolean
  baseCurrencyCode?: string
}

/** ~10 data rows visible before nested scroll (row ≈ 48px + header). */
const MARGINS_LIST_MAX_HEIGHT = 520

export function MarginsWidget({
  dashboard,
  goldPriceUSD: goldPriceProp,
  silverPriceUSD: silverPriceProp,
  liveRecalcEnabled: liveRecalcProp,
  baseCurrencyCode = 'USD',
}: Props) {
  const [tab, setTab] = useState<'customers' | 'suppliers'>('customers')
  const [sort, setSort] = useState<MarginListSort>({ key: 'equity', dir: 'desc' })
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const liveSpot = useErpLiveMetalSpotPrices()
  const goldPriceUSD = goldPriceProp ?? liveSpot.goldPriceUSD
  const silverPriceUSD = silverPriceProp ?? liveSpot.silverPriceUSD
  const liveRecalcEnabled = liveRecalcProp ?? liveSpot.liveRecalcEnabled
  const recalcOptions = { goldPriceUSD, silverPriceUSD, liveRecalcEnabled }

  const customers = useMemo(() => {
    const mapped = (dashboard?.customerMargins || []).map((r) =>
      mapMarginRow(r, 'customerName', { goldPriceUSD, silverPriceUSD, liveRecalcEnabled }),
    )
    // Hide zero equity only — keep rows with margin % = 0 when equity is real.
    return filterAndSortDashboardMarginRows(mapped, sort)
  }, [dashboard?.customerMargins, goldPriceUSD, silverPriceUSD, liveRecalcEnabled, sort])

  const suppliers = useMemo(() => {
    const mapped = (dashboard?.supplierMargins?.rows || []).map((r) =>
      mapMarginRow(r, 'supplierName', {
        goldPriceUSD,
        silverPriceUSD,
        liveRecalcEnabled,
        suppressMetalSpotMtm: true,
      }),
    )
    return filterAndSortDashboardMarginRows(mapped, sort)
  }, [dashboard?.supplierMargins, goldPriceUSD, silverPriceUSD, liveRecalcEnabled, sort])
  const rows = tab === 'suppliers' ? suppliers : customers

  const toggleEquitySort = () => {
    setSort((prev) =>
      prev.key === 'equity'
        ? { key: 'equity', dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key: 'equity', dir: 'desc' },
    )
  }

  const toggleMarginSort = () => {
    setSort((prev) =>
      prev.key === 'margin'
        ? { key: 'margin', dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key: 'margin', dir: 'desc' },
    )
  }

  const equityArrow = sort.key === 'equity' ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''
  const marginArrow = sort.key === 'margin' ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''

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
            <Pressable
              onPress={toggleEquitySort}
              accessibilityRole="button"
              accessibilityLabel={
                sort.key === 'equity' && sort.dir === 'asc'
                  ? t('marginsSortEquityNegPos')
                  : t('marginsSortEquityPosNeg')
              }
              style={{ flex: 1 }}
            >
              <Text
                style={[
                  widgetStyles.headerCell,
                  widgetStyles.headerCellRight,
                  sort.key === 'equity' && { color: branding.colors.primary },
                ]}
              >
                {t('marginsEquity')}
                {equityArrow || ' ↕'}
              </Text>
            </Pressable>
            <Pressable
              onPress={toggleMarginSort}
              accessibilityRole="button"
              accessibilityLabel={
                sort.key === 'margin' && sort.dir === 'asc'
                  ? t('marginsSortMarginAsc')
                  : t('marginsSortMarginDesc')
              }
              style={{ flex: 0.7 }}
            >
              <Text
                style={[
                  widgetStyles.headerCell,
                  widgetStyles.headerCellRight,
                  sort.key === 'margin' && { color: branding.colors.primary },
                ]}
              >
                {t('marginsPct')}
                {marginArrow || ' ↕'}
              </Text>
            </Pressable>
          </View>
          <ScrollView
            style={{ maxHeight: MARGINS_LIST_MAX_HEIGHT }}
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            {rows.map((row, i) => (
              <View key={`${row.accountCode || row.name}-${i}`} style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}>
                <View style={{ flex: 1.4 }}>
                  <Text style={widgetStyles.rowLabel} numberOfLines={1}>{row.name}</Text>
                  <Text style={widgetStyles.rowSub} numberOfLines={1}>
                    {[row.accountCode, `Au ${fmtPosition(row.goldPosition)}`, `Ag ${fmtPosition(row.silverPosition)}`]
                      .filter(Boolean)
                      .join(' · ')}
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
