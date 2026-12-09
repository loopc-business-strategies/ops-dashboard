import {
  emptyHeader,
  coerceVoucherDocNo,
  normalizeLineType,
  backendRateToDisplayRate,
  normalizeVoucherFixingType,
  today,
  isMetalProductTransferVoucherType,
} from './voucherTabShared'
import { hydrateMetalLineWeights } from './hydrateMetalLineWeights'
import { isVoucherTypeEnabled } from '../../../config/tenantBranding'
import { emptyMetalTransferLines } from './metalTransferCalc'

/** True when a voucher should open unlocked for editing (draft/returned/rejected, not locked). */
export function isVoucherOpenInEdit(v, { isReadOnly = false, isEntryLocked = () => false } = {}) {
  const status = String(v?.status || '').toLowerCase()
  const mutableStatus = ['draft', 'returned', 'rejected'].includes(status)
  const locked = Boolean(isReadOnly) || Boolean(isEntryLocked(v))
  return mutableStatus && !locked
}

/**
 * Open/create/switch voucher flows for VoucherTab.
 */
export function useVoucherOpenEdit({
  mode,
  editingId,
  header,
  lineItems,
  voucherType,
  tenantKey,
  lastViewedIdRef,
  buildFormSnapshot,
  fetchServerNextVocNo,
  resolveNextVocNo,
  sortVouchers,
  voucherErpApi,
  token,
  setEditingId,
  setHeader,
  setSelectedPartyId,
  setRecentPartyVouchers,
  setLineItems,
  setShowLineForm,
  setMenuTab,
  setWorkflowNote,
  setModalOffset,
  setModalDrag,
  setError,
  setMode,
  setVouchers,
  setVoucherType,
  setLoadingList,
  setVoucherSearch,
  loadVouchers,
  resolveVoucherParty,
  findPartyOptionByCode,
  initialFormSnapshotRef,
  baseCurrencyCode = 'USD',
  isReadOnly = false,
  isEntryLocked = () => false,
  refreshParties,
  refreshAccounts,
}) {
  const openVoucher = (v) => {
  const m = v.voucherMeta || {}
  const resolvedParty = resolveVoucherParty(m.partyCode || '')
  const voucherCurrency = String(v.currency || baseCurrencyCode || 'USD').trim().toUpperCase()
  const voucherKind = String(v?.type || voucherType || '').trim().toLowerCase()
  const isReceiptPaymentVoucher = voucherKind === 'receipt' || voucherKind === 'payment'
  const headerRateSource = m.currRateSource || m.rateMeta?.headerRateSource || 'manual'
  const loadedRate = parseFloat(v.exchangeRate)
  const baseCode = String(baseCurrencyCode || 'USD').trim().toUpperCase() || 'USD'
  const showPerUsdRate = isReceiptPaymentVoucher || (voucherCurrency !== baseCode)
  const normalizedHeaderRate = backendRateToDisplayRate(loadedRate, voucherCurrency, showPerUsdRate)
  const sharedNarration = (m.lineItems || [])
    .map((line) => String(line?.narration || line?.remarks || '').trim())
    .find(Boolean) || ''
  const storedDescription = String(v.description || '').trim()
  const genericDescription = storedDescription.toLowerCase() === `${voucherKind} voucher`
  const nextHeader = {
    branch: m.branch || '',
    partyCode: m.partyCode || '',
    partyName: resolvedParty?.partyName
      || findPartyOptionByCode?.(m.partyCode || '')?.partyName
      || m.partyName
      || '',
    currCode: voucherCurrency,
    currRate: normalizedHeaderRate.toFixed(6),
    currRateSource: headerRateSource === 'fixed_aed' ? 'currency_table' : headerRateSource,
    vocDate: v.date ? v.date.slice(0, 10) : today(),
    vocNo: coerceVoucherDocNo(voucherKind, m.vocNo, m.docDate ? m.docDate.slice(0, 10) : (v.date ? v.date.slice(0, 10) : today())),
    salesman: m.salesman || '',
    docDate: m.docDate ? m.docDate.slice(0, 10) : (v.date ? v.date.slice(0, 10) : today()),
    valueDate: m.valueDate ? m.valueDate.slice(0, 10) : (v.date ? v.date.slice(0, 10) : today()),
    fixingType: normalizeVoucherFixingType(m.fixingType),
    hedge: Boolean(m.hedge),
    metalRate: Number(m.metalRate) > 0 ? String(m.metalRate) : '',
    uzsRate: Number(m.rateMeta?.uzsPerBase) > 0 ? String(m.rateMeta.uzsPerBase) : '',
    narration: sharedNarration || (genericDescription ? '' : storedDescription),
  }
  let nextPartyId = m.partyAccountId
    ? `account:${String(m.partyAccountId)}`
    : ''
  const cid = v.customerId && (typeof v.customerId === 'object' && v.customerId._id ? v.customerId._id : v.customerId)
  const vid = v.vendorId && (typeof v.vendorId === 'object' && v.vendorId._id ? v.vendorId._id : v.vendorId)
  if (!nextPartyId && cid) nextPartyId = `customer:${String(cid)}`
  if (!nextPartyId && vid) nextPartyId = `vendor:${String(vid)}`
  if (!nextPartyId) nextPartyId = resolvedParty?.partyId || findPartyOptionByCode(m.partyCode || '')?.id || ''
  const nextLineItems = (m.lineItems || []).map((line) => {
    const lineCurrency = String(line?.currCode || voucherCurrency || baseCurrencyCode || 'USD').trim().toUpperCase()
    const lineRateSource = line?.currRateSource || 'manual'
    const lineRate = parseFloat(line?.currRate)
    const normalizedLineRate = backendRateToDisplayRate(lineRate, lineCurrency, isReceiptPaymentVoucher)
    const normalized = {
      ...line,
      inventoryItemId: line.inventoryItemId ? String(line.inventoryItemId._id || line.inventoryItemId) : '',
      type: normalizeLineType(line.type),
      currCode: lineCurrency,
      currRate: normalizedLineRate.toFixed(6),
      currRateSource: lineRateSource === 'fixed_aed' ? 'currency_table' : lineRateSource,
    }
    // Restore purity/pureWeight for metal lines saved with amount but blank purity columns.
    return hydrateMetalLineWeights(normalized)
  })
  const openInEdit = isVoucherOpenInEdit(v, { isReadOnly, isEntryLocked })
  setEditingId(v._id)
  setHeader(nextHeader)
  setSelectedPartyId(nextPartyId)
  setLineItems(nextLineItems)
  setShowLineForm(false)
  setMenuTab('header')
  setWorkflowNote('')
  setError('')
  setMode(openInEdit ? 'create' : 'view')
  initialFormSnapshotRef.current = buildFormSnapshot(nextHeader, nextLineItems, nextPartyId)
}

  const openCreate = async (freshList, forcedType = voucherType) => {
  // Pull latest customers/vendors/accounts so newly created parties (e.g. Prestige) appear.
  try {
    await Promise.all([
      typeof refreshParties === 'function' ? refreshParties({ force: true }) : null,
      typeof refreshAccounts === 'function' ? refreshAccounts({ force: true }) : null,
    ])
  } catch {
    // Keep existing local catalogs if refresh fails.
  }
  // If already filling a new form, ask before discarding
  if (mode === 'create' && !editingId) {
    const hasTransferData = isMetalProductTransferVoucherType(forcedType || voucherType)
      && lineItems.some((line) => String(line?.inventoryItemId || '').trim() || Number(line?.grossWeight || 0) > 0)
    const hasData = String(header.partyCode || '').trim()
      || (!isMetalProductTransferVoucherType(forcedType || voucherType) && lineItems.length > 0)
      || hasTransferData
      || String(header.narration || '').trim()
    if (hasData && !window.confirm('Discard current unsaved form and open a new one?')) return
    // Don’t overwrite lastViewedIdRef — it already points to the voucher before the first New
  } else {
    // Only update the back-reference when coming from a real saved voucher
    if (editingId) lastViewedIdRef.current = editingId
  }
  const baseHeader = emptyHeader()
  const serverVocNo = await fetchServerNextVocNo(forcedType, baseHeader.docDate)
  const nextHeader = {
    ...baseHeader,
    vocNo: serverVocNo || resolveNextVocNo(freshList, forcedType, baseHeader.docDate),
  }
  const initialLines = isMetalProductTransferVoucherType(forcedType) ? emptyMetalTransferLines() : []
  setEditingId(null)
  setHeader(nextHeader)
  setSelectedPartyId('')
  setRecentPartyVouchers([])
  setLineItems(initialLines)
  setShowLineForm(false)
  setMenuTab('header')
  setWorkflowNote('')
  setModalOffset({ x: 0, y: 0 })
  setModalDrag(null)
  setError('')
  setMode('create')
  initialFormSnapshotRef.current = buildFormSnapshot(nextHeader, initialLines, '')
}

const openLastOrCreate = async (type) => {
  try {
    const res = await voucherErpApi.getTransactions(token, { type, limit: 200 })
    const txs = sortVouchers(
      (res.transactions || []).filter(t => t.voucherMeta && t.voucherMeta.vocNo),
      type
    )
    setVouchers(txs)
    if (txs.length > 0) {
      const last = txs[txs.length - 1]
      // Posted/locked last voucher → blank create so Party Account is typeable (LoopC auto-post).
      if (isVoucherOpenInEdit(last, { isReadOnly, isEntryLocked })) {
        openVoucher(last)
      } else {
        await openCreate(txs, type)
      }
    } else {
      await openCreate(txs, type)
    }
  } catch {
    await openCreate(undefined, type)
  }
}

const switchVoucherTab = async (type) => {
  if (!isVoucherTypeEnabled(tenantKey, type)) return
  if (mode === 'create' && !editingId) {
    const hasData = String(header.partyCode || '').trim() || lineItems.length > 0 || String(header.narration || '').trim()
    if (hasData && !window.confirm('Discard current unsaved form and switch voucher type?')) return
  }
  // Always land on the full list for the selected type (never auto-open New/create).
  if (type === voucherType) {
    if (mode !== 'list') {
      setEditingId(null)
      setError('')
      setMode('list')
      return
    }
    await loadVouchers()
    return
  }
  // Clear immediately so title/tab never flash the previous type's rows.
  setVoucherType(type)
  setVouchers([])
  setLoadingList?.(true)
  setVoucherSearch?.('')
  setEditingId(null)
  setError('')
  setMode('list')
  // loadVouchers() runs via VoucherTab effect when voucherType changes.
}

  return { openVoucher, openCreate, openLastOrCreate, switchVoucherTab }
}
