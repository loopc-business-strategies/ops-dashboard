import { ScrollView, Text, View } from 'react-native'
import type { DashboardPayload } from '@/src/api/dashboard'
import { fmtMoney } from '@/src/utils/format'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'

/** Hide display-rounded USD 0.00 rows on Home Account Balances. */
const ZERO_BALANCE_EPS = 0.005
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
  const allRows = [...(dashboard?.bankBalances || []), ...(dashboard?.cashBalances || [])]
  const rows = allRows.filter((a) => Math.abs(Number(a.balance || 0)) >= ZERO_BALANCE_EPS)
  const total = rows.reduce((s, a) => s + Number(a.balance || 0), 0)

  if (allRows.length === 0) {
    return <Text style={widgetStyles.empty}>No accounts found.</Text>
  }

  if (rows.length === 0) {
    return <Text style={widgetStyles.empty}>No accounts with a non-zero balance.</Text>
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
            key={`${row.accountName}-${i}`}
            style={[widgetStyles.row, i === rows.length - 1 && widgetStyles.rowLast]}
          >
            <View style={{ flex: 1 }}>
              <Text style={widgetStyles.rowLabel}>{row.accountName || 'Account'}</Text>
              {row.accountCode ? <Text style={widgetStyles.rowSub}>{row.accountCode}</Text> : null}
            </View>
            <Text style={widgetStyles.rowValue}>{fmtMoney(row.balance, baseCurrencyCode)}</Text>
          </View>
        ))}
      </ScrollView>
      <View style={widgetStyles.footerTotal}>
        <Text style={widgetStyles.footerTotalLabel}>Total</Text>
        <Text style={widgetStyles.footerTotalValue}>{fmtMoney(total, baseCurrencyCode)}</Text>
      </View>
    </View>
  )
}
