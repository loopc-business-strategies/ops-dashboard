import { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { MobileTenantBranding } from '@/src/config/tenantBranding'
import type { AccountEnquiryPayload } from '@/src/api/erpReports'
import { useLanguage } from '@/src/context/LanguageContext'
import { useErpLiveMetalSpotPrices } from '@/src/hooks/useErpLiveMetalSpotPrices'
import { fmtPosition, fmtSigned } from '@/src/utils/format'
import { formatAmount } from '@/src/utils/money'
import {
  buildAccountEnquiryLiveMetrics,
  calculateAccountSummaryMetrics,
  deriveEnquiryMetalBalances,
  hasAccountEnquiryMetalExposure,
  resolveAccountEnquiryBookedRevaluation,
  resolveEnquiryValuationBalances,
} from '@/src/utils/buildAccountEnquiryLiveMetrics'
import { shouldSuppressSpotMetalMtmForAccountEnquiry } from '@/src/utils/metalMarginPolicy'
import { formatMarginPercent } from '@/src/utils/marginWidgetHelpers'

type Props = {
  accountCode: string
  enquiry: AccountEnquiryPayload | null
  loading: boolean
  branding: MobileTenantBranding
  enableLiveMetal?: boolean
}

export function AccountEnquirySummaryCard({
  accountCode,
  enquiry,
  loading,
  branding,
  enableLiveMetal = true,
}: Props) {
  const liveSpot = useErpLiveMetalSpotPrices()
  const { t } = useLanguage()
  const styles = useMemo(() => createStyles(branding), [branding])
  const totalFundsLabel = t('enquiryTotalFunds')

  const summary = useMemo(() => {
    if (!enquiry?.account) return null

    const account = enquiry.account
    const metals = enquiry.metals || {}
    const balances = enquiry.balances || {}
    const statementEntries = enquiry.statement?.entries || []
    const { gold: xauBalance, silver: xagBalance } = deriveEnquiryMetalBalances(metals, statementEntries)

    const goldPriceUSD = enableLiveMetal
      ? liveSpot.goldPriceUSD
      : Number(metals.goldPrice ?? 0)
    const silverPriceUSD = enableLiveMetal
      ? liveSpot.silverPriceUSD
      : Number(metals.silverPrice ?? 0)
    const liveRecalcEnabled = enableLiveMetal && liveSpot.liveRecalcEnabled && Boolean(enquiry)

    const totalFunds = Number(balances.netBalance ?? 0)
    // Credit-positive margin funds: Debit ledger → negative, Credit ledger → positive.
    const marginEquityFunds = -totalFunds
    const { gold: xauValuationBalance, silver: xagValuationBalance } = resolveEnquiryValuationBalances(
      metals,
      { gold: xauBalance, silver: xagBalance },
    )
    const enquirySuppressMetalSpotMtm = Boolean(
      metals.suppressMetalSpotMtm || shouldSuppressSpotMetalMtmForAccountEnquiry(account),
    )
    const bookedRevaluation = resolveAccountEnquiryBookedRevaluation(metals, undefined)
    const hasMetalExposure = hasAccountEnquiryMetalExposure(xauValuationBalance, xagValuationBalance)

    const marginRateRaw = Number(account.marginPercent)
    const marginRatePercent = Number.isFinite(marginRateRaw) && marginRateRaw >= 0 ? marginRateRaw : 0

    const liveMetrics = buildAccountEnquiryLiveMetrics({
      totalFunds: marginEquityFunds,
      goldPosition: xauValuationBalance,
      silverPosition: xagValuationBalance,
      goldPriceUSD,
      silverPriceUSD,
      suppressMetalSpotMtm: enquirySuppressMetalSpotMtm,
      bookedRevaluation,
      liveRecalcEnabled,
      marginRatePercent,
    })

    const revaluation = liveMetrics ? liveMetrics.revaluation : 0
    const marginAmount = liveMetrics
      ? liveMetrics.margin
      : Math.abs(revaluation) * (marginRatePercent / 100)
    const displayMetrics = calculateAccountSummaryMetrics({
      totalFunds: marginEquityFunds,
      revaluation,
      marginAmount,
    })

    const xauSpotValue = xauValuationBalance * goldPriceUSD
    const xagSpotValue = xagValuationBalance * silverPriceUSD

    return {
      accountName: account.accountName || 'Account',
      moneyCurrency: String(account.currency || 'USD').trim().toUpperCase() || 'USD',
      totalFunds,
      netDirection: balances.netDirection,
      revaluation,
      netEquity: displayMetrics.netEquity,
      marginRatePercent,
      marginAmount,
      excess: displayMetrics.excess,
      marginPercent: displayMetrics.marginPercent,
      xauBalance,
      xagBalance,
      xauPrice: goldPriceUSD,
      xagPrice: silverPriceUSD,
      xauSpotValue,
      xagSpotValue,
      hasMetalExposure,
      enquirySuppressMetalSpotMtm,
      liveRecalcEnabled,
      enableLiveMetal,
    }
  }, [enquiry, enableLiveMetal, liveSpot.goldPriceUSD, liveSpot.silverPriceUSD, liveSpot.liveRecalcEnabled])

  if (loading) {
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('enquiryAccountSummary', { code: accountCode })}</Text>
        <Text style={styles.muted}>{t('enquiryLoading')}</Text>
      </View>
    )
  }

  if (!enquiry?.account || !summary) {
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('enquiryAccountSummary', { code: accountCode })}</Text>
        <Text style={styles.muted}>{t('enquiryLoadFailed')}</Text>
      </View>
    )
  }

  const {
    accountName,
    moneyCurrency,
    totalFunds,
    netDirection,
    revaluation,
    netEquity,
    marginRatePercent,
    marginAmount,
    excess,
    marginPercent,
    xauBalance,
    xagBalance,
    xauPrice,
    xagPrice,
    xauSpotValue,
    xagSpotValue,
    hasMetalExposure,
    enquirySuppressMetalSpotMtm,
    liveRecalcEnabled: liveOn,
    enableLiveMetal: liveMetalOn,
  } = summary

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{t('enquiryAccountSummary', { code: accountCode })}</Text>
        {liveMetalOn && liveOn && hasMetalExposure ? (
          <Text style={styles.liveBadge}>{t('enquiryLiveMtm')}</Text>
        ) : null}
      </View>
      <Text style={styles.rowName}>{accountName}</Text>

      <Text style={styles.sectionLabel}>{t('enquiryPosition')}</Text>
      <View style={styles.positionRow}>
        <Text style={styles.posType}>XAU</Text>
        <Text style={styles.posCell}>{fmtPosition(xauBalance)} g</Text>
        <Text style={styles.posCell}>{formatAmount(xauPrice, { currencyCode: 'USD' })}</Text>
        <Text style={styles.posCell}>{formatAmount(xauSpotValue, { currencyCode: 'USD' })}</Text>
      </View>
      <View style={styles.positionRow}>
        <Text style={styles.posType}>XAG</Text>
        <Text style={styles.posCell}>{fmtPosition(xagBalance)} g</Text>
        <Text style={styles.posCell}>{formatAmount(xagPrice, { currencyCode: 'USD' })}</Text>
        <Text style={styles.posCell}>{formatAmount(xagSpotValue, { currencyCode: 'USD' })}</Text>
      </View>

      <Text style={styles.sectionLabel}>{t('enquirySummary')}</Text>
      <SummaryRow label={totalFundsLabel} value={fmtSigned(totalFunds, moneyCurrency)} direction={netDirection} showDirection />
      <SummaryRow label={t('enquiryRevaluation')} value={formatAmount(revaluation, { currencyCode: moneyCurrency })} />
      <SummaryRow label={t('enquiryNetEquity')} value={fmtSigned(netEquity, moneyCurrency)} />
      <SummaryRow
        label={t('enquiryMarginAmt', { pct: Number(marginRatePercent).toFixed(1) })}
        value={formatAmount(marginAmount, { currencyCode: moneyCurrency })}
      />
      <SummaryRow label={t('enquiryExcess')} value={fmtSigned(excess, moneyCurrency)} />
      <SummaryRow
        label={t('enquiryMarginPct')}
        value={formatMarginPercent(marginPercent)}
      />

      <Text style={styles.footer}>
        {!liveMetalOn
          ? enquirySuppressMetalSpotMtm
            ? t('enquiryFooterVendorSaved')
            : t('enquiryFooterSavedRates')
          : enquirySuppressMetalSpotMtm
            ? t('enquiryFooterVendorLive')
            : liveOn && hasMetalExposure
              ? t('enquiryFooterLiveMetal')
              : liveOn && !hasMetalExposure
                ? t('enquiryFooterCashOnly')
                : t('enquiryFooterMetalDefault')}
      </Text>
    </View>
  )
}

function SummaryRow({
  label,
  value,
  direction,
  showDirection,
}: {
  label: string
  value: string
  direction?: string
  showDirection?: boolean
}) {
  const suffix = showDirection && direction ? ` ${direction}` : ''
  return (
    <View style={summaryStyles.row}>
      <Text style={summaryStyles.label}>{label}</Text>
      <Text style={summaryStyles.value}>{value}{suffix}</Text>
    </View>
  )
}

const summaryStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
  },
  label: { fontSize: 13, color: '#374151', fontWeight: '600' },
  value: { fontSize: 13, color: '#111827', fontWeight: '700' },
})

function createStyles(b: MobileTenantBranding) {
  return StyleSheet.create({
    card: {
      marginTop: 16,
      backgroundColor: '#fff',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: '#E5E7EB',
      padding: 12,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },
    cardTitle: { fontSize: 16, fontWeight: '700', color: b.colors.text, flex: 1 },
    liveBadge: {
      fontSize: 10,
      fontWeight: '800',
      color: '#059669',
      letterSpacing: 0.5,
    },
    rowName: { fontSize: 14, color: b.colors.text, marginBottom: 8 },
    sectionLabel: {
      marginTop: 10,
      marginBottom: 4,
      fontSize: 12,
      fontWeight: '700',
      color: b.colors.muted,
      textTransform: 'uppercase',
    },
    positionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: '#F3F4F6',
    },
    posType: { width: 36, fontSize: 12, fontWeight: '700', color: b.colors.text },
    posCell: { flex: 1, fontSize: 12, color: b.colors.text, textAlign: 'right' },
    footer: { marginTop: 10, fontSize: 11, color: b.colors.muted, lineHeight: 16 },
    muted: { color: b.colors.muted, fontSize: 13, marginTop: 8 },
  })
}
