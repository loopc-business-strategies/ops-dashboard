import { useMemo, useState } from 'react'
import { btn, computeVoucherGrandTotal, fmt, formatVoucherWorkflowStatusLabel, inputStyle, isAlloyMetalLossVoucher, isMetalStockVoucherType, isSaveSubmitOnlyVoucherType, sortVouchersByDocNo, sumVoucherMetalGrossGrams, S } from './voucherTabShared'
import ErpMonthYearFilter from '../erp/ErpMonthYearFilter'
import { useVirtualTableRows } from '../../../hooks/useVirtualTableRows'
import { canFixVoucher, resolveVoucherFixingBadge, resolveVoucherIndicativeTotalNote, summarizeVoucherFixing } from './voucherFixingHelpers'
import { exportVoucherListExcel, exportVoucherListPdf, printVoucherList } from './voucherListPrintExport'
import VoucherActivityLogModal from './VoucherActivityLogModal'

/** Compact chevron pair — active direction solid, idle muted dual arrow. */
function SortChevron({ active, dir }) {
  const up = active && dir === 'asc'
  const down = active && dir === 'desc'
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: '0.28rem',
        lineHeight: 0.7,
        fontSize: '0.55rem',
        verticalAlign: 'middle',
        userSelect: 'none',
      }}
    >
      <span style={{ color: up ? S.ink : '#94A3B8', fontWeight: 800 }}>▲</span>
      <span style={{ color: down ? S.ink : '#94A3B8', fontWeight: 800 }}>▼</span>
    </span>
  )
}

function sortVouchersByGrandTotal(items, voucherType, dir = 'asc') {
  const src = Array.isArray(items) ? [...items] : []
  const sign = dir === 'desc' ? -1 : 1
  return src.sort((a, b) => {
    const av = Number(computeVoucherGrandTotal(a, voucherType) || 0)
    const bv = Number(computeVoucherGrandTotal(b, voucherType) || 0)
    if (av !== bv) return (av - bv) * sign
    return 0
  })
}

const FIXING_BADGE_COLORS = {
  fixed: { bg: '#DCFCE7', color: '#166534' },
  unfixed: { bg: '#FEE2E2', color: '#B91C1C' },
  partial: { bg: '#FEF3C7', color: '#92400E' },
}

const STATUS_COLORS = {
  draft: { bg: '#FEF3C7', color: '#92400E' },
  submitted: { bg: '#DBEAFE', color: '#1D4ED8' },
  approved: { bg: '#DCFCE7', color: '#166534' },
  posted: { bg: '#D1FAE5', color: '#065F46' },
  returned: { bg: '#FCE7F3', color: '#9D174D' },
  rejected: { bg: '#FEE2E2', color: '#B91C1C' },
}

export default function VoucherListPanel({
  voucherLabel,
  voucherType,
  isSimpleMetalVoucher,
  selectedStatus,
  onSelectedStatusChange,
  voucherSearch,
  onVoucherSearchChange,
  voucherFilterYear,
  onVoucherFilterYearChange,
  voucherFilterMonths,
  onVoucherFilterMonthsChange,
  t,
  loadVouchers,
  canCreate,
  loadingList,
  filteredVouchers,
  openCreate,
  openVoucher,
  isReadOnly,
  isEntryLocked = () => false,
  saving,
  handleListWorkflowAction,
  canManageWorkflow,
  isSuperAdmin,
  isFinance,
  handleVoidVoucher,
  handleRevalueFxJournal,
  onOpenFixing = null,
  displayVoucherDocNo,
  erpAdvancedListFiltersEnabled,
  baseCurrencyCode = 'USD',
  resolvePartyDisplayName = null,
  listPdfExportEnabled = false,
  onExportError = null,
}) {
  const colCount = 7
    + (isSimpleMetalVoucher ? 0 : 2)
    + (isMetalStockVoucherType(voucherType) && !isSimpleMetalVoucher ? 1 : 0)
  const [showActivityLog, setShowActivityLog] = useState(false)
  const [listSort, setListSort] = useState({ key: 'docNo', dir: 'asc' })
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportingExcel, setExportingExcel] = useState(false)

  const toggleListSort = (key) => {
    setListSort((prev) => (
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'grandTotal' ? 'desc' : 'asc' }
    ))
  }

  const sortedVouchers = useMemo(() => {
    const rows = Array.isArray(filteredVouchers) ? filteredVouchers : []
    if (listSort.key === 'grandTotal') {
      return sortVouchersByGrandTotal(rows, voucherType, listSort.dir)
    }
    const byDoc = sortVouchersByDocNo(rows, voucherType)
    return listSort.dir === 'desc' ? byDoc.reverse() : byDoc
  }, [filteredVouchers, listSort, voucherType])

  const exportArgs = () => ({
    vouchers: sortedVouchers,
    voucherType,
    voucherLabel,
    isSimpleMetalVoucher,
    baseCurrencyCode,
    resolvePartyDisplayName,
  })

  const handleExportPdf = async () => {
    if (exportingPdf) return
    setExportingPdf(true)
    try {
      await exportVoucherListPdf(exportArgs())
    } catch (err) {
      const message = err?.message || 'Failed to export voucher list PDF'
      if (typeof onExportError === 'function') onExportError(message)
      else window.alert(message)
    } finally {
      setExportingPdf(false)
    }
  }

  const handleExportExcel = async () => {
    if (exportingExcel) return
    setExportingExcel(true)
    try {
      await exportVoucherListExcel(exportArgs())
    } catch (err) {
      const message = err?.message || 'Failed to export voucher list Excel'
      if (typeof onExportError === 'function') onExportError(message)
      else window.alert(message)
    } finally {
      setExportingExcel(false)
    }
  }

  const handlePrintList = () => {
    try {
      printVoucherList({
        ...exportArgs(),
        setError: typeof onExportError === 'function' ? onExportError : undefined,
      })
    } catch (err) {
      const message = err?.message || 'Failed to open voucher list print'
      if (typeof onExportError === 'function') onExportError(message)
      else window.alert(message)
    }
  }

  const {
    scrollRef,
    enabled: virtEnabled,
    virtualItems,
    paddingTop,
    paddingBottom,
  } = useVirtualTableRows(sortedVouchers.length, { estimateSize: 52 })

  const visibleIndexes = virtEnabled
    ? virtualItems.map((v) => v.index)
    : sortedVouchers.map((_, index) => index)

  const headers = [
    { label: 'Doc No', sortKey: 'docNo' },
    { label: 'Doc Date' },
    ...(isSimpleMetalVoucher ? [] : [{ label: 'Value Date' }]),
    { label: 'Party Code' },
    { label: 'Party Name' },
    ...(isMetalStockVoucherType(voucherType) && !isSimpleMetalVoucher ? [{ label: 'Fixing' }] : []),
    ...(isSimpleMetalVoucher ? [] : [{ label: 'Currency' }]),
    { label: 'Grand Total', sortKey: 'grandTotal' },
    { label: 'Status' },
    { label: 'Actions' },
  ]

  return (
    <div>
      <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0.65rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: S.ink }}>
          {voucherLabel} — List
        </h3>
        <select
          value={selectedStatus}
          onChange={(e) => onSelectedStatusChange(e.target.value)}
          style={{ ...inputStyle, width: '140px' }}
        >
          <option value="">{t('all')} {t('status')}</option>
          <option value="draft">{t('statusDraft')}</option>
          <option value="submitted">{t('statusSubmitted')}</option>
          <option value="approved">{t('statusApproved')}</option>
          <option value="posted">{t('statusPosted')}</option>
          <option value="returned">{t('statusReturned')}</option>
          <option value="rejected">{t('statusRejected')}</option>
        </select>
        <input
          type="text"
          value={voucherSearch}
          onChange={(event) => onVoucherSearchChange(event.target.value)}
          placeholder="Search voucher no, account, party, narration"
          style={{ ...inputStyle, width: '280px' }}
        />
        <button type="button" style={btn('gray')} onClick={loadVouchers}>↺ Refresh</button>
        <button
          type="button"
          style={btn('gray')}
          onClick={() => setShowActivityLog(true)}
          title={`Activity log for ${voucherLabel} only`}
        >
          Activity Log
        </button>
        {listPdfExportEnabled ? (
          <>
            <button
              type="button"
              style={{
                ...btn('gray'),
                border: '1px solid #EF4444',
                background: '#FEF2F2',
                color: '#991B1B',
              }}
              disabled={exportingPdf || loadingList || sortedVouchers.length === 0}
              onClick={handleExportPdf}
              title={`Export ${voucherLabel} list PDF`}
            >
              {exportingPdf ? 'Exporting…' : 'Export PDF'}
            </button>
            <button
              type="button"
              style={{
                ...btn('gray'),
                border: '1px solid #10B981',
                background: '#ECFDF5',
                color: '#065F46',
              }}
              disabled={exportingExcel || loadingList || sortedVouchers.length === 0}
              onClick={handleExportExcel}
              title={`Export ${voucherLabel} list Excel`}
            >
              {exportingExcel ? 'Exporting…' : 'Export Excel'}
            </button>
            <button
              type="button"
              style={btn('gray')}
              disabled={loadingList || sortedVouchers.length === 0}
              onClick={handlePrintList}
              title={`Print ${voucherLabel} list`}
            >
              Print
            </button>
          </>
        ) : null}
        {canCreate && (
          <button type="button" style={{ ...btn('primary'), marginLeft: 'auto' }} onClick={() => openCreate()}>+ New</button>
        )}
      </div>
      <VoucherActivityLogModal
        open={showActivityLog}
        onClose={() => setShowActivityLog(false)}
        voucherType={voucherType}
        voucherLabel={voucherLabel}
      />
      {erpAdvancedListFiltersEnabled ? (
        <div style={{ marginBottom: '1rem' }}>
          <ErpMonthYearFilter
            year={voucherFilterYear}
            months={voucherFilterMonths}
            onYearChange={onVoucherFilterYearChange}
            onMonthsChange={onVoucherFilterMonthsChange}
            inputStyle={inputStyle}
            yearLabel="Doc year"
          />
        </div>
      ) : null}

      {loadingList ? (
        <p style={{ color: S.muted }}>{t('loading')}</p>
      ) : filteredVouchers.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: S.muted, border: `2px dashed ${S.border}`, borderRadius: '0.5rem' }}>
          <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📋</div>
          <p>No {voucherLabel.toLowerCase()}s found.</p>
          {canCreate && (
            <button type="button" style={{ ...btn('primary'), marginTop: '1rem' }} onClick={() => openCreate()}>
              + New {voucherLabel}
            </button>
          )}
        </div>
      ) : (
        <div ref={scrollRef} style={{ overflow: 'auto', maxHeight: virtEnabled ? 560 : undefined }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ background: S.headerBg }}>
                {headers.map((heading) => {
                  const sortable = Boolean(heading.sortKey)
                  const active = listSort.key === heading.sortKey
                  return (
                    <th
                      key={heading.label}
                      style={{
                        padding: '0.6rem 0.75rem',
                        textAlign: heading.sortKey === 'grandTotal' ? 'right' : 'left',
                        fontWeight: '700',
                        color: S.ink,
                        borderBottom: `2px solid ${S.border}`,
                        whiteSpace: 'nowrap',
                        cursor: sortable ? 'pointer' : 'default',
                        userSelect: sortable ? 'none' : undefined,
                      }}
                      onClick={sortable ? () => toggleListSort(heading.sortKey) : undefined}
                      aria-sort={sortable && active ? (listSort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      title={sortable ? `Sort by ${heading.label}` : undefined}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: heading.sortKey === 'grandTotal' ? 'flex-end' : 'flex-start', width: '100%' }}>
                        {heading.label}
                        {sortable ? (
                          <SortChevron active={active} dir={listSort.dir} />
                        ) : null}
                      </span>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {virtEnabled && paddingTop > 0 && (
                <tr><td colSpan={colCount} style={{ height: paddingTop, padding: 0, border: 'none' }} /></tr>
              )}
              {visibleIndexes.map((index) => {
                const voucher = sortedVouchers[index]
                if (!voucher) return null
                const meta = voucher.voucherMeta || {}
                const grand = computeVoucherGrandTotal(voucher, voucherType)
                const grandCurrency = isMetalStockVoucherType(voucherType) && !isSimpleMetalVoucher
                  ? (baseCurrencyCode || 'USD')
                  : (voucher.currency || baseCurrencyCode || 'USD')
                const amlMetalLoss = isAlloyMetalLossVoucher(voucher)
                const metalGrams = amlMetalLoss ? sumVoucherMetalGrossGrams(voucher) : 0
                const displayStatus = formatVoucherWorkflowStatusLabel(voucher.status, voucher.type || voucherType)
                const statusStyle = STATUS_COLORS[displayStatus] || STATUS_COLORS[voucher.status] || { bg: '#F3F4F6', color: '#374151' }
                const saveSubmitOnly = isSaveSubmitOnlyVoucherType(voucher.type || voucherType)
                const fixingBadge = resolveVoucherFixingBadge(voucher)
                const fixingBadgeStyle = FIXING_BADGE_COLORS[fixingBadge.tone] || FIXING_BADGE_COLORS.fixed
                const hasFixings = summarizeVoucherFixing(voucher).allFixings.length > 0
                const indicativeNote = resolveVoucherIndicativeTotalNote({ ...voucher, type: voucher.type || voucherType })
                const periodLocked = Boolean(isEntryLocked(voucher))
                return (
                  <tr key={voucher._id} style={{ background: index % 2 === 0 ? S.white : S.bg, borderBottom: `1px solid ${S.border}` }}>
                    <td style={{ padding: '0.55rem 0.75rem', fontWeight: '700', color: S.green }}>{displayVoucherDocNo(voucher)}</td>
                    <td style={{ padding: '0.55rem 0.75rem' }}>{meta.docDate ? String(meta.docDate).slice(0, 10) : (voucher.date ? voucher.date.slice(0, 10) : '-')}</td>
                    {!isSimpleMetalVoucher && (
                      <td style={{ padding: '0.55rem 0.75rem' }}>{meta.valueDate ? String(meta.valueDate).slice(0, 10) : (voucher.date ? voucher.date.slice(0, 10) : '-')}</td>
                    )}
                    <td style={{ padding: '0.55rem 0.75rem' }}>{meta.partyCode || '-'}</td>
                    <td style={{ padding: '0.55rem 0.75rem', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {(typeof resolvePartyDisplayName === 'function'
                        ? resolvePartyDisplayName(meta.partyCode, meta.partyName)
                        : meta.partyName) || '-'}
                    </td>
                    {isMetalStockVoucherType(voucherType) && !isSimpleMetalVoucher && (
                      <td style={{ padding: '0.55rem 0.75rem' }}>
                        <span style={{ padding: '0.2rem 0.5rem', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: '700', whiteSpace: 'nowrap', background: fixingBadgeStyle.bg, color: fixingBadgeStyle.color }}>
                          {fixingBadge.label}
                        </span>
                      </td>
                    )}
                    {!isSimpleMetalVoucher && (
                      <td style={{ padding: '0.55rem 0.75rem' }}>{voucher.currency}</td>
                    )}
                    {indicativeNote ? (
                      <td title={indicativeNote.title} style={{ padding: '0.55rem 0.75rem', textAlign: 'right', color: S.muted, fontStyle: 'italic', whiteSpace: 'nowrap' }}>
                        {fmt(grand, grandCurrency)}
                        <div style={{ fontSize: '0.7rem', fontWeight: '700', fontStyle: 'normal', color: '#92400E' }}>{indicativeNote.label}</div>
                      </td>
                    ) : amlMetalLoss ? (
                      <td
                        title="Alloy Metal Loss books grams only — USD cash stays 0 until you post manually"
                        style={{ padding: '0.55rem 0.75rem', fontWeight: '700', textAlign: 'right', whiteSpace: 'nowrap' }}
                      >
                        {metalGrams > 0 ? `${metalGrams.toLocaleString('en-US', { maximumFractionDigits: 4 })} g` : '—'}
                        <div style={{ fontSize: '0.68rem', fontWeight: 600, color: S.muted }}>{fmt(grand, grandCurrency)} USD</div>
                      </td>
                    ) : (
                      <td style={{ padding: '0.55rem 0.75rem', fontWeight: '700', textAlign: 'right' }}>{fmt(grand, grandCurrency)}</td>
                    )}
                    <td style={{ padding: '0.55rem 0.75rem' }}>
                      <span style={{ padding: '0.2rem 0.5rem', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: '700', background: statusStyle.bg, color: statusStyle.color }}>
                        {displayStatus}
                      </span>
                      {periodLocked ? (
                        <span style={{ marginLeft: '0.35rem', padding: '0.2rem 0.5rem', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: '700', background: '#FEE2E2', color: '#991B1B' }}>
                          LOCKED
                        </span>
                      ) : null}
                    </td>
                    <td style={{ padding: '0.55rem 0.75rem' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <button type="button" style={{ ...btn('secondary'), padding: '0.25rem 0.6rem', fontSize: '0.78rem' }} onClick={() => openVoucher(voucher)}>
                          {isReadOnly || periodLocked ? 'View' : 'Open'}
                        </button>
                        {!isReadOnly && !periodLocked && ['draft', 'returned', 'rejected'].includes(voucher.status) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleListWorkflowAction(voucher, 'submit')}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#F59E0B', color: '#111827' }}
                          >
                            {t('submit')}
                          </button>
                        )}
                        {!periodLocked && !saveSubmitOnly && (isSuperAdmin || isFinance) && ['submitted', 'approved'].includes(voucher.status) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleListWorkflowAction(voucher, 'post')}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#059669', color: '#fff' }}
                          >
                            Post
                          </button>
                        )}
                        {!periodLocked && !saveSubmitOnly && canManageWorkflow && ['submitted', 'approved'].includes(voucher.status) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleListWorkflowAction(voucher, 'return')}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#F472B6', color: '#831843' }}
                          >
                            {t('returnForEdit')}
                          </button>
                        )}
                        {!periodLocked && !saveSubmitOnly && canManageWorkflow && ['submitted', 'approved', 'returned'].includes(voucher.status) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleListWorkflowAction(voucher, 'reject')}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#FEE2E2', color: '#B91C1C' }}
                          >
                            {t('reject')}
                          </button>
                        )}
                        {onOpenFixing && (canFixVoucher(voucher) || hasFixings) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => onOpenFixing(voucher)}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#FEF3C7', color: '#92400E' }}
                          >
                            {canFixVoucher(voucher) && canManageWorkflow ? 'Fix' : 'Fixings'}
                          </button>
                        )}
                        {!periodLocked && (isSuperAdmin || isFinance) && voucher.status === 'posted' && !hasFixings && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleVoidVoucher(voucher)}
                            style={{ ...btn('danger'), padding: '0.25rem 0.6rem', fontSize: '0.78rem' }}
                          >
                            Void
                          </button>
                        )}
                        {!periodLocked && isSuperAdmin && ['receipt', 'payment'].includes(String(voucher.type || voucherType).toLowerCase()) && voucher.status === 'posted' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleRevalueFxJournal(voucher)}
                            style={{ ...btn('gray'), padding: '0.25rem 0.6rem', fontSize: '0.78rem', background: '#E0F2FE', color: '#0C4A6E' }}
                          >
                            Revalue FX
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {virtEnabled && paddingBottom > 0 && (
                <tr><td colSpan={colCount} style={{ height: paddingBottom, padding: 0, border: 'none' }} /></tr>
              )}
            </tbody>
          </table>
          <p style={{ marginTop: '0.5rem', color: S.muted, fontSize: '0.8rem' }}>{sortedVouchers.length} voucher(s)</p>
        </div>
      )}
    </div>
  )
}
