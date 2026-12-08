import { useMemo } from 'react'
import { ScrollView, Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { useLanguage } from '@/src/context/LanguageContext'
import { fmtMoney } from '@/src/utils/format'
import {
  collectCashBankBalanceRows,
  hasNonZeroBalance,
} from '@/src/utils/accountBalanceSections'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

/** ~10 account rows visible before nested scroll (row ≈ 48px). */
const BANK_LIST_MAX_HEIGHT = 480

export function BankWidget({
  dashboard,
  baseCurrencyCode = 'USD',
}: {
  dashboard: DashboardPayload | null
  baseCurrencyCode?: string
}) {
  const widgetStyles = useWidgetStyles()
  const { t } = useLanguage()

  const rows = useMemo(() => {
    const all = collectCashBankBalanceRows(dashboard)
    return all
      .filter((a) => hasNonZeroBalance(a, baseCurrencyCode))
      .sort((a, b) => String(a.accountCode || '').localeCompare(String(b.accountCode || '')))
  }, [dashboard, baseCurrencyCode])

  const total = rows.reduce((s, a) => s + Number(a.balance || 0), 0)
  const sourceCount =
    (dashboard?.allCashBankBalances?.length || 0) +
    (dashboard?.bankBalances?.length || 0) +
    (dashboard?.cashBalances?.length || 0)

  if (sourceCount === 0 && rows.length === 0) {
    return <Text style={widgetStyles.empty}>{t('accountBalancesEmpty')}</Text>
  }

  if (rows.length === 0) {
    return <Text style={widgetStyles.empty}>{t('accountBalancesNoNonZero')}</Text>
  }

  return (
    <View>
      <ScrollView
        style={{ maxHeight: BANK_LIST_MAX_HEIGHT }}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        {rows.map((row, i) => (
          <View
            key={`${row.accountCode}-${row.accountName}-${i}`}
            style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}
          >
            <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
              <Text style={widgetStyles.rowLabel} numberOfLines={1}>
                {row.accountName || 'Account'}
              </Text>
              {row.accountCode ? <Text style={widgetStyles.rowSub}>{row.accountCode}</Text> : null}
            </View>
            <Text style={widgetStyles.rowValue}>{fmtMoney(row.balance, baseCurrencyCode)}</Text>
          </View>
        ))}
      </ScrollView>
      <View style={widgetStyles.footerTotal}>
        <Text style={widgetStyles.footerTotalLabel}>{t('accountBalancesTotal')}</Text>
        <Text style={widgetStyles.footerTotalValue}>{fmtMoney(total, baseCurrencyCode)}</Text>
      </View>
    </View>
  )
}
