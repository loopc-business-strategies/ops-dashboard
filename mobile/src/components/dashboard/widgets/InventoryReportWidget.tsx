import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { fetchInventoryProducts, type InventoryProduct } from '@/src/api/inventoryReport'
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

  const [products, setProducts] = useState<InventoryProduct[]>([])
  const [metalFilter, setMetalFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [includeZeroQty, setIncludeZeroQty] = useState(false)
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
      setProducts(res.products || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : t('inventoryLoadFailed'))
      setProducts([])
    } finally {
      setLoading(false)
    }
  }, [token, sessionReady, t])

  useEffect(() => {
    load()
  }, [load, refreshKey, tenantSessionKey])

  const allGroups = useMemo(
    () => buildInventoryReportGroups(products, { includeZeroQty }),
    [products, includeZeroQty],
  )

  const groups = useMemo(
    () =>
      buildInventoryReportGroups(products, {
        includeZeroQty,
        metalFilter,
        search,
      }),
    [products, includeZeroQty, metalFilter, search],
  )

  const metalChips = useMemo(() => {
    const metals = listInventoryMetalFilters(allGroups)
    return [{ key: 'all', label: t('inventoryFilterAll') }, ...metals]
  }, [allGroups, t])

  const itemCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.products.length, 0),
    [groups],
  )

  const localStyles = useMemo(
    () =>
      StyleSheet.create({
        search: {
          borderWidth: 1,
          borderColor: '#E5E7EB',
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 8,
          fontSize: 13,
          color: branding.colors.text,
          backgroundColor: '#FAFAFA',
          marginBottom: 8,
        },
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
        zeroToggle: {
          alignSelf: 'flex-start',
          marginBottom: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: '#E5E7EB',
          backgroundColor: '#F9FAFB',
        },
        zeroToggleText: { fontSize: 11, fontWeight: '700', color: branding.colors.text },
        list: { maxHeight: 420 },
        colHeader: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 6,
          paddingHorizontal: 4,
          borderBottomWidth: 1,
          borderBottomColor: '#E5E7EB',
          marginBottom: 2,
        },
        colItem: { flex: 1.4, fontSize: 10, fontWeight: '800', color: branding.colors.muted },
        colPcs: { width: 44, fontSize: 10, fontWeight: '800', color: branding.colors.muted, textAlign: 'right' },
        colGross: { width: 64, fontSize: 10, fontWeight: '800', color: branding.colors.muted, textAlign: 'right' },
        colPurity: { width: 52, fontSize: 10, fontWeight: '800', color: branding.colors.muted, textAlign: 'right' },
        colPure: { width: 64, fontSize: 10, fontWeight: '800', color: branding.colors.muted, textAlign: 'right' },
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
          flexDirection: 'row',
          alignItems: 'flex-start',
          paddingVertical: 8,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#F3F4F6',
          gap: 4,
        },
        rowZero: { backgroundColor: '#FFFBEB' },
        rowItem: { flex: 1.4, minWidth: 0 },
        rowTitle: { fontSize: 12, fontWeight: '700', color: branding.colors.text },
        rowZeroBadge: { fontSize: 10, fontWeight: '700', color: '#B45309', marginTop: 2 },
        cellPcs: { width: 44, fontSize: 11, color: branding.colors.muted, textAlign: 'right' },
        cellGross: { width: 64, fontSize: 11, fontWeight: '700', color: branding.colors.text, textAlign: 'right' },
        cellPurity: { width: 52, fontSize: 11, color: branding.colors.muted, textAlign: 'right' },
        cellPure: { width: 64, fontSize: 11, fontWeight: '700', color: branding.colors.text, textAlign: 'right' },
        groupTotal: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 8,
          paddingHorizontal: 4,
          backgroundColor: '#F8FAFC',
          borderRadius: 6,
          marginBottom: 4,
          gap: 4,
        },
        groupTotalLabel: { flex: 1.4, fontSize: 11, fontWeight: '800', color: branding.colors.muted },
        footer: { marginTop: 8, fontSize: 11, color: branding.colors.muted, textAlign: 'right' },
      }),
    [branding.colors],
  )

  if (loading && products.length === 0) {
    return (
      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
        <ActivityIndicator color={branding.colors.primary} />
      </View>
    )
  }

  if (error && products.length === 0) {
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

  const emptyLabel = search.trim() || metalFilter !== 'all'
    ? t('inventoryNoMatches')
    : t('inventoryNoItems')

  return (
    <View>
      <TextInput
        style={localStyles.search}
        value={search}
        onChangeText={setSearch}
        placeholder={t('inventorySearch')}
        placeholderTextColor={branding.colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />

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

      <Pressable style={localStyles.zeroToggle} onPress={() => setIncludeZeroQty((v) => !v)}>
        <Text style={localStyles.zeroToggleText}>
          {includeZeroQty ? t('inventoryHideZero') : t('inventoryShowZero')}
        </Text>
      </Pressable>

      {groups.length === 0 ? (
        <Text style={widgetStyles.empty}>{emptyLabel}</Text>
      ) : (
        <ScrollView style={localStyles.list} nestedScrollEnabled showsVerticalScrollIndicator>
          <View style={localStyles.colHeader}>
            <Text style={localStyles.colItem}>{t('inventoryItem')}</Text>
            <Text style={localStyles.colPcs}>{t('inventoryPcs')}</Text>
            <Text style={localStyles.colGross}>{t('inventoryGross')}</Text>
            <Text style={localStyles.colPurity}>{t('inventoryPurity')}</Text>
            <Text style={localStyles.colPure}>{t('inventoryPure')}</Text>
          </View>

          {groups.map((group) => (
            <View key={group.metalKey}>
              <View style={localStyles.metalHeader}>
                <Text style={localStyles.metalHeaderText}>{group.metal}</Text>
              </View>
              {group.products.map((product) => {
                const isZero = product.grossQty <= 0
                return (
                  <View key={product.id} style={[localStyles.row, isZero ? localStyles.rowZero : null]}>
                    <View style={localStyles.rowItem}>
                      <Text style={localStyles.rowTitle} numberOfLines={2}>
                        {product.name}
                      </Text>
                      {isZero ? <Text style={localStyles.rowZeroBadge}>0 stock</Text> : null}
                    </View>
                    <Text style={localStyles.cellPcs}>
                      {product.pcs == null ? '—' : formatInventoryQty(product.pcs, 0)}
                    </Text>
                    <Text style={localStyles.cellGross}>{formatInventoryQty(product.grossQty)}</Text>
                    <Text style={localStyles.cellPurity}>{product.purity || '—'}</Text>
                    <Text style={localStyles.cellPure}>{formatInventoryQty(product.pureQty)}</Text>
                  </View>
                )
              })}
              <View style={localStyles.groupTotal}>
                <Text style={localStyles.groupTotalLabel}>{t('inventoryTotal')}</Text>
                <Text style={localStyles.cellPcs}>
                  {group.totalPcs == null ? '—' : formatInventoryQty(group.totalPcs, 0)}
                </Text>
                <Text style={localStyles.cellGross}>{formatInventoryQty(group.totalGross)}</Text>
                <Text style={localStyles.cellPurity}>
                  {group.totalPurity == null ? '—' : formatInventoryQty(group.totalPurity, 6)}
                </Text>
                <Text style={localStyles.cellPure}>{formatInventoryQty(group.totalPure)}</Text>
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
