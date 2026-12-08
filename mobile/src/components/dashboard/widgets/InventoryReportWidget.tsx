import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { fetchInventoryProducts, type InventoryProduct } from '@/src/api/inventoryReport'
import { DashboardWidgetCard } from '@/src/components/dashboard/DashboardWidgetCard'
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
  /** When true, renders its own card so the metal picker sits on the title row. */
  framed?: boolean
  icon?: string
  title?: string
}

const DEFAULT_METAL = 'gold'

export function InventoryReportWidget({
  refreshKey = 0,
  framed = false,
  icon = '📦',
  title,
}: Props) {
  const widgetStyles = useWidgetStyles()
  const { branding } = useTenant()
  const { t } = useLanguage()
  const cardTitle = title || t('widgetInventoryReport')
  const { token } = useAuth()
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()
  const tenantSessionKeyRef = useRef(tenantSessionKey)
  tenantSessionKeyRef.current = tenantSessionKey

  const [products, setProducts] = useState<InventoryProduct[]>([])
  const [metalFilter, setMetalFilter] = useState(DEFAULT_METAL)
  const [metalPickerOpen, setMetalPickerOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (!token || !sessionReady) {
      setLoading(false)
      setRefreshing(false)
      return
    }
    const sessionAtStart = tenantSessionKeyRef.current
    if (mode === 'refresh') setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const res = await fetchInventoryProducts(token, 500)
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      setProducts(res.products || [])
    } catch (err) {
      if (sessionAtStart !== tenantSessionKeyRef.current) return
      setError(err instanceof Error ? err.message : t('inventoryLoadFailed'))
      if (mode === 'initial') setProducts([])
    } finally {
      if (sessionAtStart === tenantSessionKeyRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [token, sessionReady, t])

  const productsLenRef = useRef(0)
  productsLenRef.current = products.length

  useEffect(() => {
    setProducts([])
    setError('')
    setMetalFilter(DEFAULT_METAL)
    setMetalPickerOpen(false)
    setLoading(true)
    void load('initial')
  }, [tenantSessionKey, load])

  useEffect(() => {
    if (Number(refreshKey) <= 0) return
    void load(productsLenRef.current > 0 ? 'refresh' : 'initial')
  }, [refreshKey, load])

  const metalOptions = useMemo(() => {
    const fromData = listInventoryMetalFilters(
      buildInventoryReportGroups(products, { includeZeroQty: false }),
    )
    const byKey = new Map(fromData.map((m) => [m.key, m]))
    if (!byKey.has(DEFAULT_METAL)) {
      byKey.set(DEFAULT_METAL, { key: DEFAULT_METAL, label: 'Gold' })
    }
    // Prefer Gold first, then other metals alphabetically by label.
    return [...byKey.values()].sort((a, b) => {
      if (a.key === DEFAULT_METAL) return -1
      if (b.key === DEFAULT_METAL) return 1
      return a.label.localeCompare(b.label)
    })
  }, [products])

  const selectedMetal = useMemo(() => {
    return metalOptions.find((m) => m.key === metalFilter) || metalOptions[0] || {
      key: DEFAULT_METAL,
      label: 'Gold',
    }
  }, [metalOptions, metalFilter])

  const groups = useMemo(
    () =>
      buildInventoryReportGroups(products, {
        includeZeroQty: false,
        metalFilter: selectedMetal.key,
      }),
    [products, selectedMetal.key],
  )

  const itemCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.products.length, 0),
    [groups],
  )

  const localStyles = useMemo(
    () =>
      StyleSheet.create({
        refreshHint: {
          fontSize: 11,
          color: branding.colors.muted,
          fontWeight: '600',
          marginBottom: 8,
        },
        metalSelect: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          minWidth: 88,
          maxWidth: 140,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: '#E5E7EB',
          backgroundColor: '#FFFFFF',
        },
        metalSelectLabel: { fontSize: 12, fontWeight: '700', color: branding.colors.text, flexShrink: 1 },
        metalSelectChevron: { fontSize: 11, color: branding.colors.muted, fontWeight: '700' },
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
        rowItem: { flex: 1.4, minWidth: 0 },
        rowTitle: { fontSize: 12, fontWeight: '700', color: branding.colors.text },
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
        emptyWrap: { paddingVertical: 16, alignItems: 'center', gap: 8 },
        emptyTitle: { fontSize: 13, fontWeight: '700', color: branding.colors.text, textAlign: 'center' },
        emptyHint: { fontSize: 12, color: branding.colors.muted, textAlign: 'center', lineHeight: 18 },
        modalBackdrop: {
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'flex-end',
        },
        modalCard: {
          backgroundColor: '#FFFFFF',
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          maxHeight: '55%',
          paddingTop: 12,
          paddingBottom: 20,
        },
        modalHeader: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingBottom: 8,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#E5E7EB',
        },
        modalTitle: { fontSize: 16, fontWeight: '700', color: '#111827' },
        modalClose: { fontSize: 14, fontWeight: '600', color: '#6B7280' },
        option: {
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: '#F3F4F6',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        },
        optionActive: { backgroundColor: '#ECFDF5' },
        optionLabel: { fontSize: 15, fontWeight: '600', color: '#111827' },
        optionCheck: { fontSize: 14, fontWeight: '700', color: branding.colors.success },
      }),
    [branding.colors],
  )

  const metalSelect = (
    <Pressable
      style={localStyles.metalSelect}
      onPress={() => setMetalPickerOpen(true)}
      accessibilityRole="button"
      accessibilityLabel={selectedMetal.label}
    >
      <Text style={localStyles.metalSelectLabel} numberOfLines={1}>
        {selectedMetal.label}
      </Text>
      <Text style={localStyles.metalSelectChevron}>▾</Text>
    </Pressable>
  )

  const metalModal = (
    <Modal
      visible={metalPickerOpen}
      animationType="slide"
      transparent
      onRequestClose={() => setMetalPickerOpen(false)}
    >
      <Pressable style={localStyles.modalBackdrop} onPress={() => setMetalPickerOpen(false)}>
        <Pressable style={localStyles.modalCard} onPress={(e) => e.stopPropagation()}>
          <View style={localStyles.modalHeader}>
            <Text style={localStyles.modalTitle}>{cardTitle}</Text>
            <Pressable onPress={() => setMetalPickerOpen(false)}>
              <Text style={localStyles.modalClose}>{t('close')}</Text>
            </Pressable>
          </View>
          <ScrollView>
            {metalOptions.map((option) => {
              const active = option.key === selectedMetal.key
              return (
                <Pressable
                  key={option.key}
                  style={[localStyles.option, active ? localStyles.optionActive : null]}
                  onPress={() => {
                    setMetalFilter(option.key)
                    setMetalPickerOpen(false)
                  }}
                >
                  <Text style={localStyles.optionLabel}>{option.label}</Text>
                  {active ? <Text style={localStyles.optionCheck}>✓</Text> : null}
                </Pressable>
              )
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )

  let body: ReactNode
  if (loading && products.length === 0) {
    body = (
      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
        <ActivityIndicator color={branding.colors.primary} />
      </View>
    )
  } else if (error && products.length === 0) {
    body = (
      <View style={localStyles.emptyWrap}>
        <Text style={widgetStyles.empty}>{error}</Text>
        <Text style={localStyles.emptyHint}>{t('inventoryEmptyRetryHint')}</Text>
        <Pressable onPress={() => void load('initial')} style={{ marginTop: 4 }}>
          <Text style={{ color: branding.colors.primary, fontWeight: '700', fontSize: 13 }}>
            {t('retry')}
          </Text>
        </Pressable>
      </View>
    )
  } else {
    body = (
      <View>
        {refreshing ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <ActivityIndicator size="small" color={branding.colors.primary} />
            <Text style={[localStyles.refreshHint, { marginBottom: 0 }]}>{t('inventoryUpdating')}</Text>
          </View>
        ) : error ? (
          <Text style={localStyles.refreshHint}>{error}</Text>
        ) : null}

        {groups.length === 0 ? (
          <View style={localStyles.emptyWrap}>
            <Text style={localStyles.emptyTitle}>{t('inventoryNoMatches')}</Text>
            <Text style={localStyles.emptyHint}>{t('inventoryEmptyFilterHint')}</Text>
            <Pressable onPress={() => void load('refresh')}>
              <Text style={{ color: branding.colors.primary, fontWeight: '700', fontSize: 13 }}>
                {t('retry')}
              </Text>
            </Pressable>
          </View>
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
                {group.products.map((product) => (
                  <View key={product.id} style={localStyles.row}>
                    <View style={localStyles.rowItem}>
                      <Text style={localStyles.rowTitle} numberOfLines={2}>
                        {product.name}
                      </Text>
                    </View>
                    <Text style={localStyles.cellPcs}>
                      {product.pcs == null ? '—' : formatInventoryQty(product.pcs, 0)}
                    </Text>
                    <Text style={localStyles.cellGross}>{formatInventoryQty(product.grossQty)}</Text>
                    <Text style={localStyles.cellPurity}>{product.purity || '—'}</Text>
                    <Text style={localStyles.cellPure}>{formatInventoryQty(product.pureQty)}</Text>
                  </View>
                ))}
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

  if (framed) {
    return (
      <>
        <DashboardWidgetCard icon={icon} title={cardTitle} headerRight={metalSelect}>
          {body}
        </DashboardWidgetCard>
        {metalModal}
      </>
    )
  }

  return (
    <View>
      <View style={{ alignItems: 'flex-end', marginBottom: 8 }}>{metalSelect}</View>
      {body}
      {metalModal}
    </View>
  )
}
