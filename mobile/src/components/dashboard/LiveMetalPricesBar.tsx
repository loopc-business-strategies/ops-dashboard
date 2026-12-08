import { StyleSheet, Text, View } from 'react-native'
import { useLiveMetalRates } from '@/src/hooks/useLiveMetalRates'
import { useBrandingStyles } from '@/src/hooks/useBrandingStyles'
import type { MobileTenantBranding } from '@/src/config/tenantBranding'
import { fmtSpot } from '@/src/utils/liveMetalRates'

function createStyles(branding: MobileTenantBranding) {
  return StyleSheet.create({
    root: {
      marginBottom: 10,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#BFD0E5',
      backgroundColor: '#FFFFFF',
    },
    line: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 20,
    },
    metal: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      flexShrink: 1,
      minWidth: 0,
      flex: 1,
    },
    sym: {
      fontSize: 11,
      fontWeight: '800',
      color: branding.colors.muted,
    },
    price: {
      fontSize: 12,
      fontWeight: '700',
      color: branding.colors.text,
      fontVariant: ['tabular-nums'],
    },
  })
}

/** Compact one-line spot strip: Au price · Ag price · Pt price only. */
export function LiveMetalPricesBar() {
  const styles = useBrandingStyles(createStyles)
  const { snapshot } = useLiveMetalRates()

  return (
    <View style={styles.root}>
      <View style={styles.line}>
        <View style={styles.metal}>
          <Text style={styles.sym}>Au</Text>
          <Text style={styles.price} numberOfLines={1}>{fmtSpot(snapshot.gold)}</Text>
        </View>
        <View style={styles.metal}>
          <Text style={styles.sym}>Ag</Text>
          <Text style={styles.price} numberOfLines={1}>{fmtSpot(snapshot.silver)}</Text>
        </View>
        <View style={styles.metal}>
          <Text style={styles.sym}>Pt</Text>
          <Text style={styles.price} numberOfLines={1}>{fmtSpot(snapshot.platinum)}</Text>
        </View>
      </View>
    </View>
  )
}
