import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import type { AppNotificationItem } from '@/src/notifications/notificationMap'

type Styles = {
  modalBackdrop: object
  modalCard: object
  modalHeader: object
  modalTitle: object
  close: object
  notifMsg: object
  notifTime: object
  detailLabel?: object
  detailLine?: object
  closeBtn?: object
  closeBtnText?: object
}

type NotificationDetailSheetProps = {
  item: AppNotificationItem | null
  styles: Styles
  closeLabel: string
  justNowLabel: string
  bottomInset: number
  onClose: () => void
  formatRelativeTime: (d: Date, justNowLabel: string) => string
}

function DetailRow({ label, value, styles }: { label: string; value: string; styles: Styles }) {
  if (!value) return null
  return (
    <Text style={(styles.detailLine || styles.notifMsg) as object}>
      <Text style={(styles.detailLabel || { fontWeight: '700' }) as object}>{label}: </Text>
      {value}
    </Text>
  )
}

const TROY_OZ_GRAMS = 31.1034768

function goldDetailRows(item: AppNotificationItem): Array<{ label: string; value: string }> {
  const data = item.data || {}
  const rows: Array<{ label: string; value: string }> = []
  const currency = String(data.currency || 'USD').trim().toUpperCase() || 'USD'
  const unit = String(data.unit || 'G').trim().toUpperCase()
  const raw = Number(data.pricePerGram || data.price)
  const perG =
    Number.isFinite(raw) && raw > 0
      ? unit === 'TOZ' || unit === 'OZ'
        ? raw / TROY_OZ_GRAMS
        : raw
      : 0
  const perOz = Number(data.pricePerOz) > 0 ? Number(data.pricePerOz) : perG * TROY_OZ_GRAMS
  const perKg = Number(data.pricePerKg) > 0 ? Number(data.pricePerKg) : perG * 1000
  const fmt = (n: number) =>
    n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (perG > 0) {
    rows.push({ label: '1 g', value: `${currency} ${fmt(perG)}` })
    rows.push({ label: '1 oz', value: `${currency} ${fmt(perOz)}` })
    rows.push({ label: '1 kg', value: `${currency} ${fmt(perKg)}` })
  }
  const changePct = Number(data.changePct)
  if (Number.isFinite(changePct) && changePct !== 0) {
    rows.push({
      label: 'Change',
      value: `${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`,
    })
  }
  return rows
}

function mt4DetailRows(item: AppNotificationItem): Array<{ label: string; value: string }> {
  const data = item.data || {}
  const status = String(data.status || '').trim()
  if (!status) return []
  return [{ label: 'Status', value: status === 'online' ? 'Online' : status }]
}

export default function NotificationDetailSheet({
  item,
  styles,
  closeLabel,
  justNowLabel,
  bottomInset,
  onClose,
  formatRelativeTime,
}: NotificationDetailSheetProps) {
  const type = String(item?.type || '')
  const extraRows =
    type === 'gold_price_alert'
      ? goldDetailRows(item!)
      : type === 'mt4_feed_alert'
        ? mt4DetailRows(item!)
        : []

  // Gold sheet already lists 1g / 1oz / 1kg — skip the duplicated message string.
  const showBody = type !== 'gold_price_alert' || extraRows.length === 0
  const body = showBody ? String(item?.message || '').trim() || '—' : ''

  return (
    <Modal visible={Boolean(item)} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        <Pressable
          style={[styles.modalCard, { paddingBottom: Math.max(16, bottomInset + 8), maxHeight: '85%' }]}
          onPress={(e) => e.stopPropagation()}
        >
          {item ? (
            <>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{item.title || 'Notification'}</Text>
                <Pressable onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.close}>{closeLabel}</Text>
                </Pressable>
              </View>
              <ScrollView
                style={{ paddingHorizontal: 16, paddingTop: 12 }}
                contentContainerStyle={{ paddingBottom: 8 }}
                showsVerticalScrollIndicator={false}
              >
                {extraRows.map((row) => (
                  <DetailRow key={row.label} label={row.label} value={row.value} styles={styles} />
                ))}
                {showBody ? (
                  <Text style={[styles.notifMsg, { marginBottom: 10 }]}>{body}</Text>
                ) : null}
                <Text style={styles.notifTime}>
                  {formatRelativeTime(item.createdAt, justNowLabel)}
                </Text>
                <Pressable
                  style={(styles.closeBtn || {
                    marginTop: 16,
                    paddingVertical: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: '#E5E7EB',
                    alignItems: 'center',
                  }) as object}
                  onPress={onClose}
                >
                  <Text style={(styles.closeBtnText || { fontWeight: '700', color: '#111827' }) as object}>
                    {closeLabel}
                  </Text>
                </Pressable>
              </ScrollView>
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  )
}
