import { StyleSheet, Text, View } from 'react-native'
import { useLiveMetalRates } from '@/src/hooks/useLiveMetalRates'
import { useBrandingStyles } from '@/src/hooks/useBrandingStyles'
import type { MobileTenantBranding } from '@/src/config/tenantBranding'
import { fmtSpot } from '@/src/utils/liveMetalRates'

function createStyles(branding: MobileTenantBranding) {
  return StyleSheet.create({
    root: {
      marginBottom: 10,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#BFD0E5',
      backgroundColor: '#FFFFFF',
    },
    headerTitle: {
      fontSize: 11,
      fontWeight: '700',
      color: branding.colors.primary,
      letterSpacing: 0.3,
      marginBottom: 6,
    },
    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 22,
    },
    metal: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
      minWidth: 0,
    },
    metalGrow: {
      flex: 1,
    },
    sym: {
      fontSize: 12,
      fontWeight: '800',
      color: branding.colors.muted,
      minWidth: 20,
    },
    price: {
      fontSize: 14,
      fontWeight: '700',
      color: branding.colors.text,
      fontVariant: ['tabular-nums'],
    },
    secondLine: {
      marginTop: 4,
    },
  })
}

export function LiveMetalPricesBar() {
  const styles = useBrandingStyles(createStyles)
  const { snapshot } = useLiveMetalRates()

  return (
    <View style={styles.root}>
      <Text style={styles.headerTitle}>LIVE SPOT PRICES</Text>

      <View style={styles.line}>
        <View style={styles.metal}>
          <Text style={styles.sym}>Au</Text>
          <Text style={styles.price}>{fmtSpot(snapshot.gold)}</Text>
        </View>
      </View>

      <View style={[styles.line, styles.secondLine]}>
        <View style={[styles.metal, styles.metalGrow]}>
          <Text style={styles.sym}>Ag</Text>
          <Text style={styles.price}>{fmtSpot(snapshot.silver)}</Text>
        </View>
        <View style={[styles.metal, styles.metalGrow]}>
          <Text style={styles.sym}>Pt</Text>
          <Text style={styles.price}>{fmtSpot(snapshot.platinum)}</Text>
        </View>
      </View>
    </View>
  )
}
