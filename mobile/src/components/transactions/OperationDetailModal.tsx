import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import type { AccountListItem } from '@/src/api/erpReports'
import { apiTypeToLabel } from '@/src/constants/transactionTypes'
import type { OperationEntry } from '@/src/utils/operationsFeed'
import { formatMoneyAmount } from '@/src/utils/operationsFeed'
import { formatJvAccountLabel } from '@/src/utils/jvLedgerGrouping'
import { getTransactionDescription, getTransactionPartyLabel } from '@/src/utils/transactionFilters'
import type { OperationsStyles } from '@/src/components/transactions/operationsStyles'

type OperationDetailModalProps = {
  entry: OperationEntry | null
  styles: OperationsStyles
  accounts?: AccountListItem[]
  onClose: () => void
}

function accountNameLookup(accounts: AccountListItem[] = []) {
  const byCode = new Map<string, string>()
  for (const row of accounts) {
    const code = String(row?.accountCode || '').trim()
    const name = String(row?.accountName || '').trim()
    if (code && name && !byCode.has(code)) byCode.set(code, name)
  }
  return byCode
}

function resolveAccountDisplay(
  account: { accountCode?: string; accountName?: string } | null | undefined,
  namesByCode: Map<string, string>,
): string {
  const code = String(account?.accountCode || '').trim()
  if (!code) return '—'
  const name = String(account?.accountName || '').trim() || namesByCode.get(code) || ''
  return formatJvAccountLabel({ accountCode: code, accountName: name }) || code
}

function splitAccountLabels(summary = ''): string[] {
  return String(summary || '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && part !== '—')
}

export default function OperationDetailModal({
  entry,
  styles,
  accounts = [],
  onClose,
}: OperationDetailModalProps) {
  const namesByCode = accountNameLookup(accounts)
  return (
    <Modal visible={Boolean(entry)} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
          {entry ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 4 }}
            >
              {entry.kind === 'transaction' ? (
                <TransactionDetail
                  entry={entry}
                  styles={styles}
                  namesByCode={namesByCode}
                  onClose={onClose}
                />
              ) : (
                <JvDetail
                  entry={entry}
                  styles={styles}
                  namesByCode={namesByCode}
                  onClose={onClose}
                />
              )}
            </ScrollView>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

function DetailRow({
  label,
  value,
  styles,
}: {
  label: string
  value: string
  styles: OperationsStyles
}) {
  return (
    <Text style={styles.detailLine}>
      <Text style={styles.detailLabel}>{label}: </Text>
      {value || '—'}
    </Text>
  )
}

function TransactionDetail({
  entry,
  styles,
  namesByCode,
  onClose,
}: {
  entry: Extract<OperationEntry, { kind: 'transaction' }>
  styles: OperationsStyles
  namesByCode: Map<string, string>
  onClose: () => void
}) {
  const tx = entry.row
  const meta = tx.voucherMeta || {}
  const lineItems = Array.isArray(meta.lineItems) ? meta.lineItems : []
  const vocNo = String(meta.vocNo || '').trim()
  const refNo = String(meta.refNo || '').trim()
  const party = getTransactionPartyLabel(tx)

  return (
    <>
      <Text style={styles.modalTitle}>{apiTypeToLabel(String(tx.type || ''))}</Text>
      {vocNo ? <DetailRow label="Voucher" value={vocNo} styles={styles} /> : null}
      {refNo && refNo !== vocNo ? <DetailRow label="Ref" value={refNo} styles={styles} /> : null}
      <DetailRow label="Status" value={String(tx.status || '—')} styles={styles} />
      <DetailRow
        label="Date"
        value={tx.date ? new Date(tx.date).toLocaleString() : '—'}
        styles={styles}
      />
      <DetailRow
        label="Amount"
        value={formatMoneyAmount(entry.amount, entry.currency || 'USD', true)}
        styles={styles}
      />
      {party ? <DetailRow label="Party" value={party} styles={styles} /> : null}
      <DetailRow label="Description" value={getTransactionDescription(tx)} styles={styles} />
      <DetailRow
        label="Debit"
        value={resolveAccountDisplay(tx.debitAccountId, namesByCode)}
        styles={styles}
      />
      <DetailRow
        label="Credit"
        value={resolveAccountDisplay(tx.creditAccountId, namesByCode)}
        styles={styles}
      />
      <DetailRow label="Attachments" value={String((tx.attachments || []).length)} styles={styles} />

      {lineItems.length > 0 ? (
        <View style={{ marginTop: 4, marginBottom: 4 }}>
          <Text style={[styles.detailLine, styles.detailLabel]}>Lines</Text>
          {lineItems.map((line, idx) => {
            const acCode = String(line?.acCode || '').trim()
            const acName = acCode ? namesByCode.get(acCode) || '' : ''
            const accountLabel = acCode
              ? formatJvAccountLabel({ accountCode: acCode, accountName: acName }) || acCode
              : ''
            const narration = String(line?.narration || line?.exp || '').trim()
            const amount = Number((line as { totalAmount?: number })?.totalAmount)
            const parts = [
              accountLabel,
              narration,
              Number.isFinite(amount) && amount !== 0
                ? formatMoneyAmount(amount, entry.currency || 'USD', true)
                : '',
            ].filter(Boolean)
            return (
              <Text key={`tx-line-${idx}`} style={styles.detailLine}>
                {idx + 1}. {parts.join(' · ') || '—'}
              </Text>
            )
          })}
        </View>
      ) : null}

      <Pressable style={styles.closeBtn} onPress={onClose}>
        <Text style={styles.closeBtnText}>Close</Text>
      </Pressable>
    </>
  )
}

function JvDetail({
  entry,
  styles,
  namesByCode,
  onClose,
}: {
  entry: Extract<OperationEntry, { kind: 'jv' }>
  styles: OperationsStyles
  namesByCode: Map<string, string>
  onClose: () => void
}) {
  const v = entry.voucher
  const debitLabels = splitAccountLabels(v.debitAccounts).map((label) => {
    const code = label.split(/\s+[—–\-]\s+/)[0]?.trim() || label
    if (label.includes('—') || label.includes('–') || label.includes(' - ')) return label
    const name = namesByCode.get(code) || ''
    return formatJvAccountLabel({ accountCode: code, accountName: name }) || label
  })
  const creditLabels = splitAccountLabels(v.creditAccounts).map((label) => {
    const code = label.split(/\s+[—–\-]\s+/)[0]?.trim() || label
    if (label.includes('—') || label.includes('–') || label.includes(' - ')) return label
    const name = namesByCode.get(code) || ''
    return formatJvAccountLabel({ accountCode: code, accountName: name }) || label
  })

  return (
    <>
      <Text style={styles.modalTitle}>{entry.subtitle}</Text>
      <DetailRow label="Voucher" value={v.voucherNo} styles={styles} />
      <DetailRow
        label="Date"
        value={v.date ? new Date(v.date).toLocaleString() : '—'}
        styles={styles}
      />
      <DetailRow
        label="Amount"
        value={formatMoneyAmount(entry.amount, entry.currency || 'USD', true)}
        styles={styles}
      />
      <DetailRow label="Narration" value={v.narration} styles={styles} />
      <DetailRow label="Lines" value={String(v.lineCount)} styles={styles} />

      <Text style={[styles.detailLine, styles.detailLabel]}>Debit accounts</Text>
      {debitLabels.length ? (
        debitLabels.map((label) => (
          <Text key={`dr-${label}`} style={styles.detailLine}>{label}</Text>
        ))
      ) : (
        <Text style={styles.detailLine}>—</Text>
      )}
      <Text style={[styles.detailLine, styles.detailLabel]}>Credit accounts</Text>
      {creditLabels.length ? (
        creditLabels.map((label) => (
          <Text key={`cr-${label}`} style={styles.detailLine}>{label}</Text>
        ))
      ) : (
        <Text style={styles.detailLine}>—</Text>
      )}

      {(v.entries || []).length > 0 ? (
        <View style={{ marginTop: 4, marginBottom: 4 }}>
          <Text style={[styles.detailLine, styles.detailLabel]}>Line details</Text>
          {(v.entries || []).map((line, idx) => {
            const amount = Number(line?.amount || 0)
            const cur = String(line?.currency || entry.currency || 'USD').toUpperCase()
            const lineNarration =
              String(line?.notes || '').trim()
              || String(line?.description || '')
                .split(/\s+[—–\-]\s+/)
                .slice(1)
                .join(' — ')
                .trim()
            return (
              <View key={line._id || `jv-line-${idx}`} style={{ marginBottom: 8 }}>
                <Text style={styles.detailLine}>
                  {idx + 1}. {formatMoneyAmount(amount, cur, true)}
                  {lineNarration ? ` · ${lineNarration}` : ''}
                </Text>
                <Text style={styles.detailLine}>
                  <Text style={styles.detailLabel}>DR </Text>
                  {resolveAccountDisplay(line.debitAccountId, namesByCode)}
                </Text>
                <Text style={styles.detailLine}>
                  <Text style={styles.detailLabel}>CR </Text>
                  {resolveAccountDisplay(line.creditAccountId, namesByCode)}
                </Text>
              </View>
            )
          })}
        </View>
      ) : null}

      {v.autoTxNo ? <DetailRow label="Auto tx no" value={v.autoTxNo} styles={styles} /> : null}
      {v.chequeNo ? <DetailRow label="Cheque" value={v.chequeNo} styles={styles} /> : null}

      <Pressable style={styles.closeBtn} onPress={onClose}>
        <Text style={styles.closeBtnText}>Close</Text>
      </Pressable>
    </>
  )
}
