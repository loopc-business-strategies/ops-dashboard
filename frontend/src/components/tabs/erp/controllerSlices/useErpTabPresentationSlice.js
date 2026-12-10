import { useCallback, useEffect } from 'react'
import { resolveErpUserTenantBranding } from '../resolveErpUserTenant'
import erpAccountingAPI from '../../../../api/erp-accounting'
import { useJournalVoucher } from '../useJournalVoucher'
import { useEnquiryDeepLinkEffects } from '../accountEnquiry/useEnquiryDeepLinkEffects'
import { expenseMonthLabel } from '../expenseMonthFilterUtils'
import { buildErpReportDateRange } from '../useErpReportsController'


import { generateStatementHtml as buildStatementHtml } from '../statementPrintHtml'
import { prepareStatementEntriesForExport } from '../accountEnquiry/useAccountEnquiryStatement'
import { DEFAULT_BRANDING } from '../ERPBrandingUtils'
import { resolveStatementPrintSettings } from '../documentBranding'
import { buildBrandingLogoTag as buildBrandingLogoTagHelper, openPrintWindow as openPrintWindowHelper } from '../erpPrintHelpers'
import { useErpExportActions } from '../useErpExportActions'
import { formatMoney as formatMoneyShared } from '../../../../utils/money'
import { formatDirectionalBalanceValue } from '../formatDirectionalBalanceValue'



export function useErpTabPresentationSlice(scope) {
  const {
    accountEnquiryCode,
    accountEnquiryData,
    accountEnquiryDataRef,
    activeTab,
    buildJvDocNo,
    canCloseLedgerPeriod,
    convertJvAmount,
    currencies,
    inventoryTenantKey,
    jumpToEnquiryAccountCode,
    jumpToTransactionId,
    jumpToJv,
    jvEditEntryIds,
    jvHeader,
    jvLines,
    jvModalDefaultSize,
    jvMode,
    jvReadOnly,
    lastEnquiryDeepLinkKeyRef,
    ledgerVoucherTab,
    loadDashboard,
    nextJvLineId,
    onJumpToEnquiryConsumed,
    onJumpToTransactionConsumed,
    onJumpToJvConsumed,
    onOpenVoucher,
    pendingStatementPreview,
    reportBranding,
    searchParams,
    setActiveTabGuarded,
    setError,
    setExportOptionsOpen,
    setJvEditEntryIds,
    setJvHeader,
    setJvLines,
    setJvModalDrag,
    setJvModalOffset,
    setJvModalResize,
    setJvModalSize,
    setJvMode,
    setJvReadOnly,
    setNextJvLineId,
    setPendingStatementPreview,
    setSaving,
    setShowEnquiryModal,
    setShowLedgerForm,
    setShowStatementPreview,
    setStatementPreviewHtml,
    setStatementPreviewLoading,
    setStatementPreviewTitle,
    showEnquiryModal,
    showEnquiryModalRef,
    showNotification,
    statementFilters,
    statementMetalCommodityEnabled,
    syncEnquiryUrl,
    token,
    TRANSACTION_TYPE_LABELS,
    transactions,
    user,
    baseCurrencyCode,
    convertStatementDisplayAmount,
    entryAccountOptions,
    filteredStatementEntries,
    formatStatementDate,
    inferJvAccountCurrency,
    rawStatementEntries,
    resolvePreferredStatementMetalCode,
    resolveStatementReceiptNo,
    statementDisplayCurrency,
    statementSelectedMetalCode,
    fetchAccountEnquiryByCode,
    fetchFullAccountStatement,
    handleJumpToTransaction,
    ledger,
    ledgerReportRows,
    loadEnquiryHistory,
    loadLedger,
    reportFilters,
    reports,
    reportView,
    selectedReportAccountCode,
    selectedTransactionIds,
  } = scope

  useEffect(() => {
    loadEnquiryHistory()
  }, [loadEnquiryHistory])
  useEffect(() => {
    accountEnquiryDataRef.current = accountEnquiryData
  }, [accountEnquiryData, accountEnquiryDataRef])
  useEffect(() => {
    showEnquiryModalRef.current = showEnquiryModal
  }, [showEnquiryModal, showEnquiryModalRef])
  const formatMoney = (value, currencyCode) => formatMoneyShared(value, currencyCode || baseCurrencyCode)
  const formatMoneyAbs = (value, currencyCode) => formatMoneyShared(Math.abs(Number(value || 0)), currencyCode || baseCurrencyCode)
  const formatReportDirectionalBalance = (row, fallbackDirection = '') => (
    formatDirectionalBalance(row?.balance, { preferredDirection: row?.direction || fallbackDirection })
  )
  const getReportPeriodLabel = () => {
    const now = new Date()
    const formatDate = (value) => {
      if (!value) return ''
      const d = new Date(value)
      if (Number.isNaN(d.getTime())) return String(value)
      return d.toLocaleDateString()
    }
    if (reportFilters.period === 'today') {
      const today = now.toISOString().slice(0, 10)
      return `Today (${formatDate(today)})`
    }
    if (reportFilters.period === 'month') {
      const { startDate, endDate } = buildErpReportDateRange(reportFilters, now)
      const monthName = expenseMonthLabel(reportFilters.reportMonth)
      const year = reportFilters.reportYear || String(now.getFullYear())
      return `Month (${monthName} ${year}: ${formatDate(startDate)} - ${formatDate(endDate)})`
    }
    if (reportFilters.period === 'ytd') {
      const start = new Date(now.getFullYear(), 0, 1)
      return `Year To Date (${formatDate(start)} - ${formatDate(now)})`
    }
    if (reportFilters.period === 'custom') {
      const start = reportFilters.startDate || '-'
      const end = reportFilters.endDate || '-'
      return `Custom Range (${formatDate(start)} - ${formatDate(end)})`
    }
    return 'Period: Not set'
  }
  const normalizeBalanceDirection = (direction) => {
    const raw = String(direction || '').trim().toLowerCase()
    if (raw === 'debit' || raw === 'dr') return 'Dr'
    if (raw === 'credit' || raw === 'cr') return 'Cr'
    return ''
  }
  const formatDirectionalBalance = (value, options = {}) => (
    formatDirectionalBalanceValue(
      value,
      options,
      (absAmount, currencyCode) => formatMoneyShared(absAmount, currencyCode || baseCurrencyCode),
    )
  )
  const getDepartmentBadgeStyle = (department) => {
    const deptValue = String(department || '').trim().toLowerCase()
    if (deptValue === 'finance') return { background: '#DBEAFE', color: '#1D4ED8' }
    if (deptValue === 'sales') return { background: '#FCE7F3', color: '#BE185D' }
    if (deptValue === 'operations') return { background: '#DCFCE7', color: '#166534' }
    if (deptValue === 'production') return { background: '#FEF3C7', color: '#92400E' }
    if (deptValue === 'hr') return { background: '#EDE9FE', color: '#6D28D9' }
    return { background: '#E5E7EB', color: '#374151' }
  }
  const tenantBranding = resolveErpUserTenantBranding(user)
  const branding = resolveStatementPrintSettings({ reportBranding, user, tenantBranding })
  const buildBrandingLogoTag = buildBrandingLogoTagHelper
  const openPrintWindow = (title, bodyHtml, options) => openPrintWindowHelper(title, bodyHtml, setError, options)
  const {
    updateJvLine,
    resolveJvLineAccount,
    getJvValidation,
    addJvLine,
    removeJvLine,
    handleJvLineKeyDown,
    handleJvAccountKeyDown,
    resetJvForm: _resetJvForm,
    handleOpenJv,
    openJvFromBellJump,
    handleEditJv,
    closeJvModal,
    openJvModal,
    switchJvMode,
    handleRepairJvFxPreview,
    handleRepairJvFxApply,
    handleSaveMultiLineJV,
    handlePrintJvVoucher,
    getJvAccountById: _getJvAccountById,
    isExchangeLine: _isExchangeLine,
    jvError,
  } = useJournalVoucher({
    jvMode,
    setJvMode,
    jvLines,
    setJvLines,
    jvHeader,
    setJvHeader,
    nextJvLineId,
    setNextJvLineId,
    jvEditEntryIds,
    setJvEditEntryIds,
    jvReadOnly,
    setJvReadOnly,
    entryAccountOptions,
    baseCurrencyCode,
    inventoryTenantKey,
    convertJvAmount,
    inferJvAccountCurrency,
    token,
    erpAccountingAPI,
    currencies,
    setError,
    setSaving,
    loadLedger,
    loadDashboard,
    showNotification,
    branding,
    buildBrandingLogoTag,
    openPrintWindow,
    defaultCompanyName: DEFAULT_BRANDING.companyName,
    user,
    JV_MODAL_DEFAULT_SIZE: jvModalDefaultSize,
    setJvModalOffset,
    setJvModalDrag,
    setJvModalResize,
    setJvModalSize,
    setShowLedgerForm,
    buildJvDocNo,
    ledgerVoucherTab,
    canCloseLedgerPeriod,
    ledger,
  })
  const _escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
  const getStatementExportCtx = (options = {}) => {
    const enquiryForExport = options.fullEnquiryData || accountEnquiryData
    let exportRawEntries = rawStatementEntries
    let exportFilteredEntries = filteredStatementEntries
    if (options.fullEnquiryData) {
      const prepared = prepareStatementEntriesForExport({
        rawEntries: options.fullEnquiryData?.statement?.entries || [],
        accountEnquiryData: options.fullEnquiryData,
        statementFilters,
        statementMetalCommodityEnabled,
        statementDisplayCurrency,
        baseCurrencyCode,
        convertStatementDisplayAmount,
      })
      exportRawEntries = prepared.rawEntries
      exportFilteredEntries = prepared.filteredEntries
    }
    return {
      accountEnquiryData: enquiryForExport,
      filteredStatementEntries: exportFilteredEntries,
      resolveStatementReceiptNo,
      statementSelectedMetalCode,
      resolvePreferredStatementMetalCode,
      statementDisplayCurrency,
      rawStatementEntries: exportRawEntries,
      formatStatementDate,
      convertStatementDisplayAmount,
      tenantBranding,
      user,
      branding,
      defaultBranding: DEFAULT_BRANDING,
      statementFilters,
      screenPreview: options.screenPreview === true,
      interactiveWindow: options.interactiveWindow === true,
    }
  }
  const generateStatementHtml = (options = {}) => buildStatementHtml(getStatementExportCtx(options))
  const {
    handleViewStatement,
    handlePrintStatement,
    handleDownloadStatementPdf,
    handleExportEnquiryPdf,
    handleExportStatementExcel,
    handleExportTransactionsCsv,
    handleExportTransactionsXlsx,
    handleExportTransactionsPdf,
    handleExportReportCsv,
    handleExportReportXlsx,
    handlePrintCurrentReport,
    handleExportReportPdf,
  } = useErpExportActions({
    accountEnquiryData,
    accountEnquiryCode,
    statementFilters,
    fetchFullAccountStatement,
    syncEnquiryUrl,
    generateStatementHtml,
    getStatementExportCtx,
    setStatementPreviewHtml,
    setStatementPreviewTitle,
    setStatementPreviewLoading,
    setShowStatementPreview,
    setExportOptionsOpen,
    setError,
    showNotification,
    transactions,
    selectedTransactionIds,
    transactionTypeLabels: TRANSACTION_TYPE_LABELS,
    reports,
    reportView,
    branding,
    defaultBranding: DEFAULT_BRANDING,
    user,
    ledgerReportRows,
    selectedReportAccountCode,
    formatMoney,
    formatMoneyAbs,
    formatReportDirectionalBalance,
    buildBrandingLogoTag,
    openPrintWindow,
    baseCurrencyCode,
  })

  const jumpTxnKeyId =
    jumpToTransactionId && typeof jumpToTransactionId === 'object'
      ? jumpToTransactionId.id
      : jumpToTransactionId
  const jumpTxnKeyNonce =
    jumpToTransactionId && typeof jumpToTransactionId === 'object'
      ? jumpToTransactionId._t
      : jumpToTransactionId

  useEffect(() => {
    const jumpId = jumpTxnKeyId
    if (!jumpId || typeof onJumpToTransactionConsumed !== 'function') return undefined
    let cancelled = false
    // Navigate + select immediately; list refresh runs in the background inside handleJumpToTransaction.
    void Promise.resolve(handleJumpToTransaction(jumpId)).finally(() => {
      if (!cancelled) onJumpToTransactionConsumed()
    })
    return () => {
      cancelled = true
    }
    // One-shot deep link from notification bell — key on id + nonce.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally omit handleJumpToTransaction
  }, [jumpTxnKeyId, jumpTxnKeyNonce, onJumpToTransactionConsumed])

  useEffect(() => {
    if (!jumpToJv || typeof onJumpToJvConsumed !== 'function') return undefined
    const jump = jumpToJv
    if (!jump.ledgerId && !jump.referenceId && !jump.docNo) {
      onJumpToJvConsumed()
      return undefined
    }
    let alive = true
    setActiveTabGuarded('ledger')
    void (async () => {
      const opened = await openJvFromBellJump(jump)
      if (!alive) return
      if (!opened && typeof showNotification === 'function') {
        showNotification(`Could not open ${jump.docNo || 'journal voucher'} from notification`)
      }
      onJumpToJvConsumed()
    })()
    return () => {
      alive = false
    }
    // One-shot deep link from notification bell — key on jump identity fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToJv?._t, jumpToJv?.docNo, jumpToJv?.ledgerId, jumpToJv?.referenceId, jumpToJv?.amount, onJumpToJvConsumed])

  const handleOpenStatementVoucher = useCallback((voucher) => {
    if (!voucher) return
    const VOUCHER_TYPES = new Set([
      'payment',
      'receipt',
      'purchase',
      'sale',
      'metal_receipt',
      'metal_payment',
      'metal_transfer',
    ])
    const { ledgerId, referenceId, docNo, sourceTransactionId, sourceTransactionType, referenceType } = voucher
    const refType = String(referenceType || '').toLowerCase()
    const txType = String(sourceTransactionType || '').toLowerCase()
    setShowStatementPreview(false)
    setShowEnquiryModal(false)
    if ((refType === 'journal' || refType === 'bank_jv') && (ledgerId || referenceId || docNo)) {
      setActiveTabGuarded('ledger')
      void handleOpenJv({
        _id: ledgerId,
        referenceType: refType,
        ...(referenceId ? { referenceId } : {}),
        ...(docNo && docNo !== '-' ? { description: docNo } : {}),
      })
      return
    }
    const voucherType = VOUCHER_TYPES.has(txType) ? txType : (VOUCHER_TYPES.has(refType) ? refType : '')
    if (sourceTransactionId && voucherType && typeof onOpenVoucher === 'function') {
      onOpenVoucher({ id: sourceTransactionId, type: voucherType })
      return
    }
    if (sourceTransactionId && typeof handleJumpToTransaction === 'function') {
      void handleJumpToTransaction(sourceTransactionId)
    }
  }, [handleJumpToTransaction, handleOpenJv, onOpenVoucher, setActiveTabGuarded, setShowEnquiryModal, setShowStatementPreview])

  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin && event.origin !== 'null') return
      const payload = event.data
      if (!payload || payload.type !== 'erp-statement-open-voucher' || !payload.voucher) return
      handleOpenStatementVoucher(payload.voucher)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [handleOpenStatementVoucher])

  useEnquiryDeepLinkEffects({
    activeTab,
    searchParams,
    lastEnquiryDeepLinkKeyRef,
    fetchAccountEnquiryByCode,
    jumpToEnquiryAccountCode,
    onJumpToEnquiryConsumed,
    setActiveTabGuarded,
  })

  useEffect(() => {
    if (!pendingStatementPreview || !accountEnquiryData) return undefined
    setPendingStatementPreview(false)
    let cancelled = false
    ;(async () => {
      setStatementPreviewHtml('')
      setStatementPreviewTitle('Statement of Account')
      setStatementPreviewLoading(true)
      setShowStatementPreview(true)
      try {
        const htmlData = await generateStatementHtml({ screenPreview: true })
        if (cancelled) return
        if (!htmlData) {
          setShowStatementPreview(false)
          return
        }
        setStatementPreviewHtml(htmlData.html)
        setStatementPreviewTitle(`Statement of Account — ${htmlData.accountCode || 'Account'}`)
        showNotification('Statement preview opened')
      } catch (err) {
        if (cancelled) return
        console.error('Statement preview error:', err)
        setShowStatementPreview(false)
        setError('Failed to open statement preview.')
      } finally {
        if (!cancelled) setStatementPreviewLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // generateStatementHtml reads live enquiry filters; run once when preview is requested.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingStatementPreview, accountEnquiryData])


  return {
    addJvLine,
    branding,
    buildBrandingLogoTag,
    closeJvModal,
    formatDirectionalBalance,
    formatMoney,
    formatMoneyAbs,
    formatReportDirectionalBalance,
    generateStatementHtml,
    getDepartmentBadgeStyle,
    getJvAccountById: _getJvAccountById,
    getJvValidation,
    getReportPeriodLabel,
    handleDownloadStatementPdf,
    handleEditJv,
    handleExportEnquiryPdf,
    handleExportStatementExcel,
    handleOpenStatementVoucher,
    handleExportReportCsv,
    handleExportReportPdf,
    handleExportReportXlsx,
    handleExportTransactionsCsv,
    handleExportTransactionsPdf,
    handleExportTransactionsXlsx,
    handleJvAccountKeyDown,
    handleJvLineKeyDown,
    handleOpenJv,
    handlePrintCurrentReport,
    handlePrintJvVoucher,
    handlePrintStatement,
    handleRepairJvFxApply,
    handleRepairJvFxPreview,
    handleSaveMultiLineJV,
    handleViewStatement,
    isExchangeLine: _isExchangeLine,
    jvError,
    normalizeBalanceDirection,
    openJvModal,
    openPrintWindow,
    removeJvLine,
    resetJvForm: _resetJvForm,
    resolveJvLineAccount,
    switchJvMode,
    tenantBranding,
    updateJvLine,
  }
}
