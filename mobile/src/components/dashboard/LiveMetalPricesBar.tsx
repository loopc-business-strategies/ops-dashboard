import { StyleSheet, Text, View } from 'react-native'
import { useLiveMetalRates } from '@/src/hooks/useLiveMetalRates'
import { useBrandingStyles } from '@/src/hooks/useBrandingStyles'
import type { MobileTenantBranding } from '@/src/config/tenantBranding'
import { fmtSpot } from '@/src/utils/liveMetalRates'

type Variant = 'card' | 'header'

function createStyles(branding: MobileTenantBranding) {
  return StyleSheet.create({
    rootCard: {
      marginBottom: 10,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#BFD0E5',
      backgroundColor: '#FFFFFF',
    },
    rootHeader: {
      width: '100%',
      paddingVertical: 2,
      paddingHorizontal: 4,
      backgroundColor: 'transparent',
    },
    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      minHeight: 20,
    },
    metal: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      flexShrink: 1,
      minWidth: 0,
      flex: 1,
    },
    symCard: {
      fontSize: 11,
      fontWeight: '800',
      color: branding.colors.muted,
    },
    priceCard: {
      fontSize: 12,
      fontWeight: '700',
      color: branding.colors.text,
      fontVariant: ['tabular-nums'],
    },
    symHeader: {
      fontSize: 11,
      fontWeight: '800',
      color: 'rgba(255,255,255,0.85)',
    },
    priceHeader: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
      fontVariant: ['tabular-nums'],
    },
  })
}

/** Compact one-line spot strip: Au · Ag · Pt. Header variant sits in the orange tab header. */
export function LiveMetalPricesBar({ variant = 'card' }: { variant?: Variant }) {
  const styles = useBrandingStyles(createStyles)
  const { snapshot } = useLiveMetalRates()
  const isHeader = variant === 'header'
  const symStyle = isHeader ? styles.symHeader : styles.symCard
  const priceStyle = isHeader ? styles.priceHeader : styles.priceCard

  return (
    <View style={isHeader ? styles.rootHeader : styles.rootCard} accessibilityLabel="Live metal prices">
      <View style={styles.line}>
        <View style={styles.metal}>
          <Text style={symStyle}>Au</Text>
          <Text style={priceStyle} numberOfLines={1}>{fmtSpot(snapshot.gold)}</Text>
        </View>
        <View style={styles.metal}>
          <Text style={symStyle}>Ag</Text>
          <Text style={priceStyle} numberOfLines={1}>{fmtSpot(snapshot.silver)}</Text>
        </View>
        <View style={styles.metal}>
          <Text style={symStyle}>Pt</Text>
          <Text style={priceStyle} numberOfLines={1}>{fmtSpot(snapshot.platinum)}</Text>
        </View>
      </View>
    </View>
  )
}
