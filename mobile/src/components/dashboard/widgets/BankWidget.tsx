import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { useLanguage } from '@/src/context/LanguageContext'
import { fmtMoney } from '@/src/utils/format'
import {
  accountBalanceSections,
  accountBalancesAssetTotal,
} from '@/src/utils/accountBalanceSections'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

/** ~10 account rows visible before nested scroll (row ≈ 48px). */
const ACCOUNT_LIST_MAX_HEIGHT = 480

export function BankWidget({
  dashboard,
  baseCurrencyCode = 'USD',
}: {
  dashboard: DashboardPayload | null
  baseCurrencyCode?: string
}) {
  const widgetStyles = useWidgetStyles()
  const { t } = useLanguage()
  const sections = useMemo(
    () => accountBalanceSections(dashboard, { hideZero: true, currencyCode: baseCurrencyCode }),
    [dashboard, baseCurrencyCode],
  )
  const [openByKey, setOpenByKey] = useState<Record<string, boolean>>({})

  const allRows = sections.flatMap((section) => section.rows)
  const total = accountBalancesAssetTotal(sections)

  const isOpen = (key: string) => openByKey[key] !== false

  const toggleSection = (key: string) => {
    setOpenByKey((prev) => ({ ...prev, [key]: !(prev[key] !== false) }))
  }

  if (!dashboard?.allAccountBalances?.length
    && !(dashboard?.bankBalances?.length || dashboard?.cashBalances?.length || dashboard?.allCashBankBalances?.length)
    && allRows.length === 0) {
    return <Text style={widgetStyles.empty}>{t('accountBalancesEmpty')}</Text>
  }

  if (allRows.length === 0) {
    return <Text style={widgetStyles.empty}>{t('accountBalancesNoNonZero')}</Text>
  }

  return (
    <View>
      <ScrollView
        style={{ maxHeight: ACCOUNT_LIST_MAX_HEIGHT }}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        {sections.map((section) => {
          const open = isOpen(section.key)
          return (
            <View key={section.key}>
              <Pressable
                onPress={() => toggleSection(section.key)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingVertical: 8,
                  paddingHorizontal: 2,
                  borderBottomWidth: 1,
                  borderBottomColor: '#F3F4F6',
                  backgroundColor: '#F9FAFB',
                }}
              >
                <Text style={{ fontSize: 11, color: '#6B7280', width: 12 }}>{open ? '▾' : '▸'}</Text>
                <Text
                  style={{
                    flex: 1,
                    fontSize: 11,
                    fontWeight: '700',
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                    color: '#6B7280',
                  }}
                >
                  {t(section.labelKey)} ({section.rows.length})
                </Text>
              </Pressable>
              {open
                ? section.rows.map((row, i) => (
                    <View
                      key={`${section.key}-${row.accountCode}-${row.accountName}-${i}`}
                      style={[widgetStyles.row, i === section.rows.length - 1 && widgetStyles.rowLast]}
                    >
                      <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                        <Text style={widgetStyles.rowLabel} numberOfLines={1}>
                          {row.accountName || 'Account'}
                        </Text>
                        {row.accountCode ? <Text style={widgetStyles.rowSub}>{row.accountCode}</Text> : null}
                      </View>
                      <Text style={widgetStyles.rowValue}>{fmtMoney(row.balance, baseCurrencyCode)}</Text>
                    </View>
                  ))
                : null}
            </View>
          )
        })}
      </ScrollView>
      <View style={widgetStyles.footerTotal}>
        <Text style={widgetStyles.footerTotalLabel}>{t('accountBalancesTotal')}</Text>
        <Text style={widgetStyles.footerTotalValue}>{fmtMoney(total, baseCurrencyCode)}</Text>
      </View>
    </View>
  )
}
