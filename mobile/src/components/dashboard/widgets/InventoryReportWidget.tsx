import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { fetchInventoryProducts } from '@/src/api/inventoryReport'
import { useWidgetStyles } from '@/src/components/dashboard/widgetStyles'
import { useAuth } from '@/src/context/AuthContext'
import { useLanguage } from '@/src/context/LanguageContext'
import { useTenant } from '@/src/context/TenantContext'
import { useTenantSessionKey } from '@/src/hooks/useTenantSessionKey'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'
import {
  buildInventoryReportGroups,
  formatInventoryQty,
  listInventoryMetalFilters,
} from '@/src/utils/inventoryReportHelpers'

type Props = {
  refreshKey?: number | string
}

export function InventoryReportWidget({ refreshKey = 0 }: Props) {
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const { token } = useAuth()
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()

  const [metalFilter, setMetalFilter] = useState('all')
  const [groups, setGroups] = useState(() => buildInventoryReportGroups([]))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!token || !sessionReady) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetchInventoryProducts(token, 500)
      setGroups(buildInventoryReportGroups(res.products || [], { includeZeroQty: false }))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('inventoryLoadFailed'))
      setGroups([])
    } finally {
      setLoading(false)
    }
  }, [token, sessionReady, t])

  useEffect(() => {
    load()
  }, [load, refreshKey, tenantSessionKey])

  const metalChips = useMemo(() => {
    const metals = listInventoryMetalFilters(groups)
    return [{ key: 'all', label: t('inventoryFilterAll') }, ...metals]
  }, [groups, t])

  const visibleGroups = useMemo(() => {
    if (metalFilter === 'all') return groups
    return groups.filter((g) => g.metalKey === metalFilter)
  }, [groups, metalFilter])

  const itemCount = useMemo(
    () => visibleGroups.reduce((sum, g) => sum + g.products.length, 0),
    [visibleGroups],
  )

  const localStyles = useMemo(
    () =>
      StyleSheet.create({
        filterRow: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
          marginBottom: 8,
        },
        chip: {
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: '#E5E7EB',
          backgroundColor: '#FAFAFA',
        },
        chipActive: {
          borderColor: branding.colors.success,
          backgroundColor: '#ECFDF5',
        },
        chipText: { fontSize: 11, fontWeight: '700', color: branding.colors.muted },
        chipTextActive: { color: branding.colors.success },
        list: { maxHeight: 380 },
        metalHeader: {
          marginTop: 8,
          marginBottom: 4,
          paddingVertical: 6,
          paddingHorizontal: 8,
          borderRadius: 8,
          backgroundColor: '#FFF7ED',
        },
        metalHeaderText: {
          fontSize: 12,
          fontWeight: '800',
          color: branding.colors.text,
          textTransform: 'capitalize',
        },
        row: {
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: '#F3F4F6',
        },
        rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
        rowBody: { flex: 1, minWidth: 0 },
        rowTitle: { fontSize: 13, fontWeight: '700', color: branding.colors.text },
        rowMeta: { fontSize: 11, color: branding.colors.muted, marginTop: 2 },
        rowQty: { fontSize: 12, fontWeight: '800', color: branding.colors.text, textAlign: 'right' },
        groupTotal: {
          flexDirection: 'row',
          justifyContent: 'space-between',
          paddingVertical: 8,
          paddingHorizontal: 4,
          backgroundColor: '#F8FAFC',
          borderRadius: 6,
          marginBottom: 4,
        },
        groupTotalLabel: { fontSize: 11, fontWeight: '800', color: branding.colors.muted },
        groupTotalValue: { fontSize: 11, fontWeight: '800', color: branding.colors.text },
        footer: { marginTop: 8, fontSize: 11, color: branding.colors.muted, textAlign: 'right' },
      }),
    [branding.colors],
  )

  if (loading && groups.length === 0) {
    return (
      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
        <ActivityIndicator color={branding.colors.primary} />
      </View>
    )
  }

  if (error && groups.length === 0) {
    return (
      <View>
        <Text style={widgetStyles.empty}>{error}</Text>
        <Pressable onPress={load} style={{ marginTop: 8 }}>
          <Text style={{ color: branding.colors.primary, fontWeight: '700', fontSize: 13 }}>
            {t('retry')}
          </Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View>
      <View style={localStyles.filterRow}>
        {metalChips.map((chip) => {
          const active = metalFilter === chip.key
          return (
            <Pressable
              key={chip.key}
              style={[localStyles.chip, active ? localStyles.chipActive : null]}
              onPress={() => setMetalFilter(chip.key)}
            >
              <Text style={[localStyles.chipText, active ? localStyles.chipTextActive : null]}>
                {chip.label}
              </Text>
            </Pressable>
          )
        })}
      </View>

      {visibleGroups.length === 0 ? (
        <Text style={widgetStyles.empty}>{t('inventoryNoItems')}</Text>
      ) : (
        <ScrollView style={localStyles.list} nestedScrollEnabled showsVerticalScrollIndicator>
          {visibleGroups.map((group) => (
            <View key={group.metalKey}>
              <View style={localStyles.metalHeader}>
                <Text style={localStyles.metalHeaderText}>{group.metal}</Text>
              </View>
              {group.products.map((product) => (
                <View key={product.id} style={localStyles.row}>
                  <View style={localStyles.rowTop}>
                    <View style={localStyles.rowBody}>
                      <Text style={localStyles.rowTitle} numberOfLines={2}>
                        {product.name}
                      </Text>
                      <Text style={localStyles.rowMeta}>
                        {t('inventoryPurity')}: {product.purity || '—'}
                        {product.pcs != null ? ` · ${t('inventoryPcs')}: ${product.pcs}` : ''}
                      </Text>
                    </View>
                    <View>
                      <Text style={localStyles.rowQty}>
                        {t('inventoryGross')} {formatInventoryQty(product.grossQty)}
                      </Text>
                      <Text style={[localStyles.rowQty, { marginTop: 2, color: branding.colors.muted }]}>
                        {t('inventoryPure')} {formatInventoryQty(product.pureQty)}
                      </Text>
                    </View>
                  </View>
                </View>
              ))}
              <View style={localStyles.groupTotal}>
                <Text style={localStyles.groupTotalLabel}>{t('inventoryTotal')}</Text>
                <Text style={localStyles.groupTotalValue}>
                  {t('inventoryGross')} {formatInventoryQty(group.totalGross)} · {t('inventoryPure')}{' '}
                  {formatInventoryQty(group.totalPure)}
                </Text>
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {itemCount > 0 ? (
        <Text style={localStyles.footer}>{t('inventoryShowing', { count: itemCount })}</Text>
      ) : null}
    </View>
  )
}
