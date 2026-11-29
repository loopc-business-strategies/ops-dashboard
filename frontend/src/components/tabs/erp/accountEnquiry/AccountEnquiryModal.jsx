import { useEffect, useMemo, useRef, useState } from 'react'
import { ERP_TAB_COLORS as C, ERP_MODAL_INPUT_STYLE, ACCOUNT_SUMMARY_CHROME as AS } from '../erpTabPresentation'
import { isPrimaryNavClick } from '../../../../utils/dashboardNavigation'
import { resolveExposureDirection } from '../statementHelpers'
import { buildStatementNarration, buildStatementVoucherPayload } from '../statementExportModel'
import { isMarginPercentDisplayable, MARGIN_PERCENT_HIDDEN_TITLE } from '../marginFormatters'
import { parseAuthorizedPersons, serializeAuthorizedPersons } from '../authorizedPersons'
import {
  FLOATING_MODAL_FOOTER_END_PAD,
  FLOATING_MODAL_RESIZE_HANDLE_STYLE,
} from '../useFloatingModalChrome'

const linkButtonStyle = {
  textDecoration: 'none',
  display: 'inline-block',
}

export default function AccountEnquiryModal({
  open,
  onClose,
  enquiryBackdropColor,
  enquiryModalOffset,
  enquiryModalSize,
  enquiryModalDrag,
  enquiryModalResizing,
  beginEnquiryModalDrag,
  beginEnquiryModalResize,
  canCloseEnquiryOnBackdropClick,
  enquiryLoading,
  accountEnquiryCode,
  setAccountEnquiryCode,
  setShowEnquiryLookupMenu,
  showEnquiryLookupMenu,
  filteredGroupedSummaryAccounts,
  setEnquiryStatus,
  fetchAccountEnquiryByCode,
  refetchEnquiryForDateRange,
  loadMoreStatementEntries: _loadMoreStatementEntries,
  enquiryStatus,
  accountEnquiryData,
  modalPositionRows,
  formatStatementValue,
  getSignedColor,
  formatDirectionalBalance,
  unfixedMetalEntries: _unfixedMetalEntries,
  formatStatementDate,
  modalTotalFundsDisplay,
  modalRevaluationDisplay,
  modalNetEquityDisplay,
  modalMarginAmtDisplay,
  modalExcessDisplay,
  modalMarginPctDisplay,
  accountMarginRatePercent = 0,
  enquirySuppressMetalSpotMtm,
  enquiryLiveRecalcEnabled = false,
  hasMetalExposure = false,
  baseCurrencyCode,
  statementDisplayCurrencyOptions,
  filteredStatementEntries,
  recentPaymentReceiptEntry: _recentPaymentReceiptEntry,
  resolveStatementReceiptNo,
  statementFilters,
  setStatementFilters,
  statementReferenceTypes,
  statementDepartments,
  setStatementMetalCommodityEnabled,
  statementMetalCommodityEnabled,
  statementFilterCurrencyOptions,
  statementMetalOptions,
  statementDisplayCurrency,
  showStatementAuditIds: _showStatementAuditIds,
  setShowStatementAuditIds: _setShowStatementAuditIds,
  statementTableRef: _statementTableRef,
  convertStatementDisplayAmount,
  resolveMetalCode,
  statementSelectedMetalCode,
  pureWeightRunningByEntryKey,
  formatStatementNullableValue,
  canExportAccountSummary,
  handleViewStatement,
  buildAccountEnquiryHref,
  handleExportEnquiryPdf,
  handleExportStatementExcel,
  handleOpenStatementVoucher,
  handlePrintStatement,
  getAccountEnquirySignedMetricColor,
  formatAccountEnquiryExcessDisplay,
  resolveMarginEquityDirection,
  isMetalStatementEntry,
}) {
  const statementMeta = accountEnquiryData?.statement?.meta || null
  const dateRangeRefetchTimerRef = useRef(null)
  const dateRangeInFlightKeyRef = useRef('')
  const flatLookupAccounts = useMemo(
    () => (filteredGroupedSummaryAccounts || []).flatMap((group) => group.accounts || []),
    [filteredGroupedSummaryAccounts],
  )
  const [lookupHighlightIndex, setLookupHighlightIndex] = useState(0)
  const lookupListRef = useRef(null)

  useEffect(() => {
    setLookupHighlightIndex(0)
  }, [accountEnquiryCode, showEnquiryLookupMenu, flatLookupAccounts.length])

  useEffect(() => {
    if (!showEnquiryLookupMenu || lookupHighlightIndex < 0) return
    const node = lookupListRef.current?.querySelector(`[data-modal-lookup-index="${lookupHighlightIndex}"]`)
    node?.scrollIntoView?.({ block: 'nearest' })
  }, [lookupHighlightIndex, showEnquiryLookupMenu])

  const handleModalLookupKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation?.()
      if (!showEnquiryLookupMenu) {
        setShowEnquiryLookupMenu(true)
        return
      }
      if (!flatLookupAccounts.length) return
      setLookupHighlightIndex((prev) => (prev + 1) % flatLookupAccounts.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation?.()
      if (!showEnquiryLookupMenu) {
        setShowEnquiryLookupMenu(true)
        return
      }
      if (!flatLookupAccounts.length) return
      setLookupHighlightIndex((prev) => (prev - 1 + flatLookupAccounts.length) % flatLookupAccounts.length)
      return
    }
    if (event.key === 'Escape') {
      if (showEnquiryLookupMenu) {
        event.preventDefault()
        event.stopPropagation?.()
        setShowEnquiryLookupMenu(false)
      }
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (showEnquiryLookupMenu && flatLookupAccounts.length > 0) {
        const target = flatLookupAccounts[Math.min(lookupHighlightIndex, flatLookupAccounts.length - 1)]
        if (target) {
          setShowEnquiryLookupMenu(false)
          setAccountEnquiryCode(target.accountCode)
          setEnquiryStatus({ type: '', message: '' })
          fetchAccountEnquiryByCode(target.accountCode)
          return
        }
      }
      setShowEnquiryLookupMenu(false)
      fetchAccountEnquiryByCode(accountEnquiryCode)
    }
  }

  useEffect(() => {
    if (!open || !accountEnquiryData?.account?.accountCode || typeof refetchEnquiryForDateRange !== 'function') {
      return undefined
    }
    const startDate = String(statementFilters?.startDate || '').trim()
    const endDate = String(statementFilters?.endDate || '').trim()
    const serverStart = String(statementMeta?.startDate || '').trim()
    const serverEnd = String(statementMeta?.endDate || '').trim()
    const rangeKey = `${startDate}|${endDate}`
    if (startDate === serverStart && endDate === serverEnd) {
      dateRangeInFlightKeyRef.current = ''
      return undefined
    }
    if (dateRangeInFlightKeyRef.current === rangeKey) return undefined
    if (dateRangeRefetchTimerRef.current) clearTimeout(dateRangeRefetchTimerRef.current)
    dateRangeRefetchTimerRef.current = setTimeout(() => {
      dateRangeInFlightKeyRef.current = rangeKey
      Promise.resolve(refetchEnquiryForDateRange(startDate, endDate))
        .catch(() => {})
        .finally(() => {
          if (dateRangeInFlightKeyRef.current === rangeKey) dateRangeInFlightKeyRef.current = ''
        })
    }, 400)
    return () => {
      if (dateRangeRefetchTimerRef.current) clearTimeout(dateRangeRefetchTimerRef.current)
    }
  }, [
    open,
    accountEnquiryData?.account?.accountCode,
    refetchEnquiryForDateRange,
    statementFilters?.startDate,
    statementFilters?.endDate,
    statementMeta?.startDate,
    statementMeta?.endDate,
  ])

  const isCashOnHandEnquiry = String(accountEnquiryData?.account?.accountCode || '').trim() === '1000'
  const totalBalancePreferredDirection = isCashOnHandEnquiry
    ? resolveExposureDirection(modalTotalFundsDisplay)
    : accountEnquiryData?.balances?.netDirection

  if (!open) return null
  const panelW = Number(enquiryModalSize?.width) || 1100
  const panelH = Number(enquiryModalSize?.height) || Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.9)
  const closeOnBackdrop = typeof canCloseEnquiryOnBackdropClick === 'function'
    ? canCloseEnquiryOnBackdropClick()
    : !(enquiryModalDrag?.active || enquiryModalResizing)
  return (
        <div
          onClick={(e) => { if (e.target === e.currentTarget && closeOnBackdrop) onClose() }}
          style={{ position: 'fixed', inset: 0, background: enquiryBackdropColor, transition: 'background 120ms ease', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}
        >
          <div style={{
            position: 'relative',
            background: '#fff',
            borderRadius: '8px',
            width: panelW,
            height: panelH,
            maxWidth: '100%',
            maxHeight: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 20px 42px rgba(0,0,0,0.35)',
            transform: `translate(${enquiryModalOffset?.x || 0}px, ${enquiryModalOffset?.y || 0}px)`,
          }}
          >
            {/* Header - Dark Green Bar */}
            <div
              onMouseDown={beginEnquiryModalDrag}
              style={{ background: AS.headerBg, color: AS.headerFg, padding: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', cursor: enquiryModalDrag?.active ? 'grabbing' : 'grab', userSelect: 'none', flexShrink: 0 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontWeight: '700', fontSize: '1.1rem' }}>Account Details — Statement of Account</span>
                {enquiryLoading && <span style={{ fontSize: '0.9rem', opacity: 0.8 }}>(Loading…)</span>}
              </div>
              <button
                type="button"
                aria-label="Close account summary"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  onClose()
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: AS.headerFg,
                  cursor: 'pointer',
                  fontSize: '20px',
                  lineHeight: 1,
                  padding: '0.35rem 0.5rem',
                  margin: '-0.35rem -0.25rem -0.35rem 0',
                  borderRadius: '0.35rem',
                  flexShrink: 0,
                }}
              >
                ✕
              </button>
            </div>
            {/* Scrollable Content Area */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem 1.5rem' }}>
              {/* Account lookup row */}
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', marginBottom: '1.2rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <label style={{ fontSize: '0.95rem', color: '#374151', fontWeight: '600' }}>Account Number</label>
                  <div style={{ position: 'relative', width: '340px' }}>
                    <input
                      value={accountEnquiryCode}
                      onChange={(e) => {
                        setAccountEnquiryCode(e.target.value)
                        setShowEnquiryLookupMenu(true)
                        setEnquiryStatus({ type: '', message: '' })
                      }}
                      onFocus={() => setShowEnquiryLookupMenu(true)}
                      onBlur={() => {
                        window.setTimeout(() => setShowEnquiryLookupMenu(false), 120)
                      }}
                      onKeyDown={handleModalLookupKeyDown}
                      placeholder="Type account code or pick from dropdown"
                      autoComplete="off"
                      style={{ border: '1px solid #CBD5E0', padding: '0.6rem 0.8rem', fontSize: '0.95rem', width: '100%', borderRadius: '0.5rem', background: '#FFFFFF' }}
                    />
                    {showEnquiryLookupMenu && filteredGroupedSummaryAccounts.length > 0 && (
                      <div ref={lookupListRef} style={{ position: 'absolute', top: 'calc(100% + 0.35rem)', left: 0, right: 0, zIndex: 5, border: `1px solid ${AS.lookupBorder}`, borderRadius: '0.6rem', background: '#FFFFFF', maxHeight: '260px', overflowY: 'auto', boxShadow: '0 10px 24px rgba(15, 23, 42, 0.12)' }}>
                        {(() => {
                          let flatCursor = 0
                          return filteredGroupedSummaryAccounts.map((group) => (
                            <div key={group.type}>
                              <div style={{ position: 'sticky', top: 0, zIndex: 1, padding: '0.45rem 0.75rem', background: AS.lookupGroupBg, borderBottom: '1px solid #E5E7EB', color: AS.lookupGroupFg, fontSize: '0.76rem', fontWeight: '800', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                                {group.type}
                              </div>
                              {group.accounts.map((account) => {
                                const itemIndex = flatCursor++
                                const isHighlighted = itemIndex === lookupHighlightIndex
                                return (
                                  <button
                                    key={account._id}
                                    type="button"
                                    data-modal-lookup-index={itemIndex}
                                    onMouseEnter={() => setLookupHighlightIndex(itemIndex)}
                                    onMouseDown={(event) => {
                                      event.preventDefault()
                                      setShowEnquiryLookupMenu(false)
                                      setAccountEnquiryCode(account.accountCode)
                                      setEnquiryStatus({ type: '', message: '' })
                                      fetchAccountEnquiryByCode(account.accountCode)
                                    }}
                                    style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', padding: '0.65rem 0.75rem', border: 'none', borderBottom: '1px solid #F3F4F6', background: isHighlighted ? 'var(--brand-soft, #FFF7ED)' : '#FFFFFF', color: C.ink, cursor: 'pointer', textAlign: 'left' }}
                                  >
                                    <span style={{ fontWeight: '800', minWidth: '56px', color: '#111827' }}>{account.accountCode}</span>
                                    <span style={{ flex: 1, color: '#4B5563', fontSize: '0.86rem' }}>{account.accountName}</span>
                                    <span style={{ color: '#6B7280', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{account.accountType}</span>
                                  </button>
                                )
                              })}
                            </div>
                          ))
                        })()}
                      </div>
                    )}
                  </div>
                  <a
                    href={buildAccountEnquiryHref?.(accountEnquiryCode) || '#'}
                    onClick={(event) => {
                      if (!isPrimaryNavClick(event)) return
                      event.preventDefault()
                      setShowEnquiryLookupMenu(false)
                      fetchAccountEnquiryByCode(accountEnquiryCode)
                    }}
                    style={{
                      ...linkButtonStyle,
                      padding: '0.6rem 1.2rem',
                      background: AS.ctaBg,
                      color: AS.ctaFg,
                      border: 'none',
                      borderRadius: '0.5rem',
                      cursor: enquiryLoading ? 'not-allowed' : 'pointer',
                      fontWeight: '700',
                      fontSize: '0.95rem',
                      opacity: enquiryLoading ? 0.7 : 1,
                    }}
                  >
                    {enquiryLoading ? 'Loading…' : 'Load Summary'}
                  </a>
                </div>
              </div>
              {enquiryStatus.message && !enquiryLoading && (
                <p style={{ margin: '0 0 1rem', fontSize: '0.9rem', color: enquiryStatus.type === 'success' ? '#047857' : '#c0392b', fontWeight: '600' }}>{enquiryStatus.message}</p>
              )}
              {!accountEnquiryData ? (
                <div style={{ border: '1px solid #E5E7EB', borderRadius: '0.6rem', background: '#F9FAFB', padding: '1.5rem', color: '#6B7280', fontSize: '0.95rem', textAlign: 'center' }}>
                  {enquiryLoading ? '⟳ Loading account statement...' : '→ Enter account number and click Load Summary to view position'}
                </div>
              ) : (
                <>
                  {/* 2-Column Layout: account + position (left) align with totals (right) on one top line */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', alignItems: 'start' }}>
                    {/* LEFT COLUMN - Account Details Box with Position Table */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', minWidth: 0 }}>
                      {/* Account Details Panel */}
                      <div style={{ border: `2px solid ${AS.cardBorder}`, borderRadius: '0.6rem', background: AS.cardBg, padding: '1rem', position: 'relative' }}>
                        <div style={{ borderBottom: '1px solid #D1D5DB', paddingBottom: '0.8rem', marginBottom: '0.8rem' }}>
                          <h3 style={{ margin: '0 0 0.4rem', color: '#111827', fontWeight: '800', fontSize: '1.1rem' }}>{accountEnquiryData.account.accountName || 'Account'}</h3>
                          <p style={{ margin: 0, color: '#6B7280', fontSize: '0.9rem', lineHeight: '1.4' }}>{accountEnquiryData.account.description || accountEnquiryData.account.accountName}</p>
                          {accountEnquiryData.account.description && (
                            <p style={{ margin: '0.4rem 0 0', color: '#6B7280', fontSize: '0.85rem' }}>Code: {accountEnquiryData.account.accountCode}</p>
                          )}
                          {(accountEnquiryData.account.trn
                            || accountEnquiryData.account.authorizedPerson
                            || accountEnquiryData.account.address) && (
                            <div style={{ marginTop: '0.55rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                              {accountEnquiryData.account.trn ? (
                                <p style={{ margin: 0, color: '#374151', fontSize: '0.85rem' }}>
                                  <span style={{ color: '#6B7280', fontWeight: 600 }}>TRN: </span>
                                  {accountEnquiryData.account.trn}
                                </p>
                              ) : null}
                              {(() => {
                                const authorizedPersons = parseAuthorizedPersons(
                                  accountEnquiryData.account.authorizedPerson,
                                )
                                if (authorizedPersons.length === 0) return null
                                return (
                                  <p style={{ margin: 0, color: '#374151', fontSize: '0.85rem' }}>
                                    <span style={{ color: '#6B7280', fontWeight: 600 }}>
                                      {authorizedPersons.length > 1 ? 'Authorized Persons: ' : 'Authorized Person: '}
                                    </span>
                                    {serializeAuthorizedPersons(authorizedPersons)}
                                  </p>
                                )
                              })()}
                              {accountEnquiryData.account.address ? (
                                <p style={{ margin: 0, color: '#374151', fontSize: '0.85rem' }}>
                                  <span style={{ color: '#6B7280', fontWeight: 600 }}>Address: </span>
                                  {accountEnquiryData.account.address}
                                </p>
                              ) : null}
                            </div>
                          )}
                          {isCashOnHandEnquiry && (
                            <p style={{ margin: '0.75rem 0 0', color: '#111827', fontWeight: '800', fontSize: '1.05rem' }}>
                              {formatDirectionalBalance(
                                modalTotalFundsDisplay,
                                {
                                  currencyCode: statementDisplayCurrency,
                                  preferredDirection: totalBalancePreferredDirection,
                                },
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                      {/* Metal position (grams) by created stock */}
                      <div style={{ border: '1px solid #CBD5E0', borderRadius: '0.6rem', overflow: 'hidden', background: '#FFFFFF' }}>
                        <div style={{ background: AS.headerBg, padding: '0.7rem 1rem', borderBottom: `1px solid ${AS.headerEdge}` }}>
                          <span style={{ color: AS.headerFg, fontWeight: '700', fontSize: '0.95rem' }}>Position</span>
                          <span style={{ color: AS.headerFg, opacity: 0.82, fontSize: '0.78rem', marginLeft: '0.5rem', fontWeight: '600' }}>(pure weight, grams — created stock: Gold, Silver, Copper, Cadmium)</span>
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                            <thead>
                              <tr style={{ background: AS.tableHeadBg, borderBottom: `2px solid ${AS.softPanelBorder}` }}>
                                <th style={{ padding: '0.7rem', textAlign: 'left', fontWeight: '700', color: '#374151' }}>Type</th>
                                <th style={{ padding: '0.7rem', textAlign: 'right', fontWeight: '700', color: '#374151' }}>Limits</th>
                                <th style={{ padding: '0.7rem', textAlign: 'right', fontWeight: '700', color: '#374151' }}>Balance</th>
                                <th style={{ padding: '0.7rem', textAlign: 'right', fontWeight: '700', color: '#374151' }}>Price</th>
                                <th style={{ padding: '0.7rem', textAlign: 'right', fontWeight: '700', color: '#374151' }}>Current Value</th>
                                <th style={{ padding: '0.7rem', textAlign: 'right', fontWeight: '700', color: '#374151' }}>Break Even</th>
                              </tr>
                            </thead>
                            <tbody>
                              {modalPositionRows.map((row, index) => (
                                <tr key={row.key} style={{ background: index % 2 === 0 ? '#FFFFFF' : '#F9FAFB', borderBottom: '1px solid #E5E7EB' }}>
                                  <td style={{ padding: '0.7rem', fontWeight: '700', color: '#111827' }}>{row.type}</td>
                                  <td style={{ padding: '0.7rem', textAlign: 'right', color: '#374151', fontSize: '0.85rem' }}>{formatStatementValue(row.limits, 0)}</td>
                                  <td style={{ padding: '0.7rem', textAlign: 'right', color: getSignedColor(row.balance), fontWeight: '600' }}>
                                    {formatDirectionalBalance(row.balance, { asWeight: true, minDigits: 2, maxDigits: 6 })}
                                  </td>
                                  <td style={{ padding: '0.7rem', textAlign: 'right', color: '#374151', fontSize: '0.85rem' }}>{formatStatementValue(row.price, 4)}</td>
                                  <td style={{ padding: '0.7rem', textAlign: 'right', color: getSignedColor(row.currentValue), fontWeight: '700' }}>
                                    {formatDirectionalBalance(row.currentValue, {
                                      currencyCode: statementDisplayCurrency,
                                      preferredDirection: resolveMarginEquityDirection(row.currentValue),
                                    })}
                                  </td>
                                  <td style={{ padding: '0.7rem', textAlign: 'right', color: '#374151', fontSize: '0.85rem' }}>{formatStatementNullableValue(row.breakEven, 4)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                    {/* RIGHT COLUMN - Financial Metrics (same top line as account name card) */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '1rem', background: '#F9FAFB', borderRadius: '0.6rem', border: '1px solid #E5E7EB', alignSelf: 'start' }}>
                      {enquiryLiveRecalcEnabled && hasMetalExposure && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.15rem' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#059669', letterSpacing: '0.04em', textTransform: 'uppercase' }}>Live MTM</span>
                        </div>
                      )}
                      {/* Total Balance */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Total Balance</span>
                        <span style={{ color: '#111827', fontWeight: '700', fontSize: '1rem' }}>
                          {formatDirectionalBalance(
                            modalTotalFundsDisplay,
                            {
                              currencyCode: statementDisplayCurrency,
                              preferredDirection: totalBalancePreferredDirection,
                            },
                          )}
                        </span>
                      </div>
                      {/* Current Value */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Current Value</span>
                        <span style={{ color: getSignedColor(modalRevaluationDisplay), fontWeight: '700', fontSize: '1rem' }}>{formatStatementValue(modalRevaluationDisplay, 2)}</span>
                      </div>
                      {/* Net Equity */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Net Equity</span>
                        <span style={{ color: getAccountEnquirySignedMetricColor(modalNetEquityDisplay, { marginAmount: modalMarginAmtDisplay, netDirection: accountEnquiryData?.balances?.netDirection }), fontWeight: '700', fontSize: '1rem' }}>
                          {formatDirectionalBalance(
                            modalNetEquityDisplay,
                            {
                              currencyCode: statementDisplayCurrency,
                              preferredDirection: resolveMarginEquityDirection(modalNetEquityDisplay),
                            },
                          )}
                        </span>
                      </div>
                      {/* Margin Amt uses the Margin % entered on the account */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>
                          {`Margin Amt @ ${Number(accountMarginRatePercent).toFixed(1)}%`}
                        </span>
                        <span style={{ color: getSignedColor(modalMarginAmtDisplay), fontWeight: '700', fontSize: '1rem' }}>{formatStatementValue(modalMarginAmtDisplay, 2)}</span>
                      </div>
                      {/* Excess */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Excess</span>
                        <span style={{ color: getAccountEnquirySignedMetricColor(modalExcessDisplay, { marginAmount: modalMarginAmtDisplay, netDirection: accountEnquiryData?.balances?.netDirection }), fontWeight: '800', fontSize: '1.05rem', textAlign: 'right' }}>
                          {formatAccountEnquiryExcessDisplay({
                            excess: modalExcessDisplay,
                            marginAmount: modalMarginAmtDisplay,
                            netDirection: accountEnquiryData?.balances?.netDirection,
                            formatValue: (value) => formatStatementValue(value, 2),
                          })}
                        </span>
                      </div>
                      {/* Margin % = Net Equity ÷ Margin Amt (uses the account rate via Margin Amt) */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.6rem', borderBottom: '1px solid #E5E7EB' }}>
                        <span style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Margin %</span>
                        {isMarginPercentDisplayable(modalMarginPctDisplay) ? (
                          <span style={{ color: '#1565c0', fontWeight: '800', fontSize: '1.1rem' }}>{formatStatementValue(modalMarginPctDisplay, 2, { fixed: true })}%</span>
                        ) : (
                          <span title={MARGIN_PERCENT_HIDDEN_TITLE} style={{ color: '#6B7280', fontWeight: '800', fontSize: '1.1rem' }}>—</span>
                        )}
                      </div>
                      {/* Display currency — drives summary + statement conversion instantly */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.4rem' }}>
                        <label htmlFor="account-summary-display-currency" style={{ color: '#374151', fontSize: '0.95rem', fontWeight: '600' }}>Display currency</label>
                        <select
                          id="account-summary-display-currency"
                          value={statementFilters.showAmountIn || statementDisplayCurrency || baseCurrencyCode}
                          onChange={(e) => setStatementFilters((prev) => ({ ...prev, showAmountIn: e.target.value }))}
                          style={{ border: '1px solid #CBD5E0', borderRadius: '0.4rem', background: '#FFFFFF', fontSize: '0.85rem', padding: '0.3rem 0.5rem', fontWeight: '600', minWidth: '5.5rem' }}
                        >
                          {(statementDisplayCurrencyOptions.length
                            ? statementDisplayCurrencyOptions
                            : [baseCurrencyCode || 'USD']).map((currencyCode) => (
                            <option key={currencyCode} value={currencyCode}>{currencyCode}</option>
                          ))}
                        </select>
                      </div>
                      <p style={{ margin: '0.45rem 0 0', color: '#6B7280', fontSize: '0.72rem', lineHeight: 1.45 }}>
                        Customer Margin Equity uses Credit-positive convention (Credit = +, Debit = −): funds = −ledger net, Net Equity = funds + Current Value. Supplier payables remain negative.
                        {' '}
                        Account Summary Total Balance matches the statement ledger running balance (same amount and Dr/Cr). Net Equity Dr/Cr follows signed equity (positive → Cr).
                        {enquirySuppressMetalSpotMtm && (
                          <span>
                            {' '}
                            For creditor/vendor payables, Current Value uses booked unfixed metal when posted, otherwise live spot on gram position.
                          </span>
                        )}
                        {!enquirySuppressMetalSpotMtm && enquiryLiveRecalcEnabled && hasMetalExposure && (
                          <span>
                            {' '}
                            Current Value, Net Equity, Margin, and Excess update with live spot when the account has metal exposure (grams). Total Balance stays on the ledger balance.
                          </span>
                        )}
                        {!enquirySuppressMetalSpotMtm && enquiryLiveRecalcEnabled && !hasMetalExposure && (
                          <span>
                            {' '}
                            Cash-only account: Total Balance stays on the ledger balance; Current Value and margin rows stay at 0 while Position Price still updates with live spot.
                          </span>
                        )}
                        {!enquirySuppressMetalSpotMtm && !enquiryLiveRecalcEnabled && (
                          <span>
                            {' '}
                            Current Value and equity update with live spot when the account has metal exposure (grams). Cash-only accounts show Current Value 0 while Price still moves.
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {/* Statement of Account Filters & Actions (statement opens in a new window or exports full filtered range) */}
                  <div style={{ marginTop: '0.75rem', border: '1px solid #CBD5E0', borderRadius: '0.65rem', overflow: 'hidden', background: '#FFFFFF' }}>
                    <div style={{ padding: '0.85rem 1rem', background: AS.softPanelBg, borderBottom: `1px solid ${AS.softPanelBorder}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div>
                        <p style={{ margin: 0, fontSize: '0.95rem', color: '#111827', fontWeight: '800' }}>Statement of Account</p>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#6B7280' }}>
                          Select Date From / Date To and any filters below, then click View Statement (opens in a new window) or Export PDF.
                        </p>
                      </div>
                      {canExportAccountSummary && (
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <a
                            href={buildAccountEnquiryHref?.(accountEnquiryData?.account?.accountCode, 'statement') || '#'}
                            onClick={(event) => {
                              if (!isPrimaryNavClick(event)) return
                              event.preventDefault()
                              handleViewStatement()
                            }}
                            style={{
                              ...linkButtonStyle,
                              padding: '0.45rem 0.9rem',
                              background: AS.ctaBg,
                              color: AS.ctaFg,
                              border: 'none',
                              borderRadius: '0.45rem',
                              fontSize: '0.84rem',
                              cursor: 'pointer',
                              fontWeight: '700',
                            }}
                          >
                            👁 View Statement
                          </a>
                          <button
                            type="button"
                            onClick={handleExportEnquiryPdf}
                            style={{
                              padding: '0.45rem 0.9rem',
                              background: AS.ctaBg,
                              color: AS.ctaFg,
                              border: 'none',
                              borderRadius: '0.45rem',
                              fontSize: '0.84rem',
                              cursor: 'pointer',
                              fontWeight: '700',
                            }}
                          >
                            Export PDF
                          </button>
                          <button
                            type="button"
                            onClick={handleExportStatementExcel}
                            style={{
                              padding: '0.45rem 0.9rem',
                              background: AS.ctaBg,
                              color: AS.ctaFg,
                              border: 'none',
                              borderRadius: '0.45rem',
                              fontSize: '0.84rem',
                              cursor: 'pointer',
                              fontWeight: '700',
                            }}
                          >
                            Export Excel
                          </button>
                          <button
                            type="button"
                            onClick={handlePrintStatement}
                            style={{
                              padding: '0.45rem 0.9rem',
                              background: '#fff',
                              color: AS.ctaBg,
                              border: `1px solid ${AS.ctaBg}`,
                              borderRadius: '0.45rem',
                              fontSize: '0.84rem',
                              cursor: 'pointer',
                              fontWeight: '700',
                            }}
                          >
                            Print
                          </button>
                        </div>
                      )}
                    </div>
                    <div style={{ padding: '0.65rem 0.75rem', background: '#FAFBFC' }}>
                      {(() => {
                        const compactInput = {
                          ...ERP_MODAL_INPUT_STYLE,
                          marginBottom: 0,
                          padding: '0.32rem 0.4rem',
                          fontSize: '0.78rem',
                          minWidth: 0,
                          width: '100%',
                          height: '2rem',
                          boxSizing: 'border-box',
                        }
                        const compactLabel = {
                          display: 'grid',
                          gap: '0.14rem',
                          color: '#64748B',
                          fontSize: '0.7rem',
                          fontWeight: '700',
                          minWidth: 0,
                        }
                        return (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '8.2rem 8.2rem minmax(5.5rem,1.1fr) minmax(5.5rem,1.1fr) minmax(6rem,1.15fr) minmax(4.5rem,0.85fr) minmax(6.5rem,1.2fr) minmax(4.5rem,0.85fr) auto',
                              alignItems: 'end',
                              gap: '0.4rem',
                              width: '100%',
                            }}
                          >
                            <label style={compactLabel}>
                              <span>Date From</span>
                              <input
                                type="date"
                                value={statementFilters.startDate}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, startDate: e.target.value }))}
                                style={compactInput}
                              />
                            </label>
                            <label style={compactLabel}>
                              <span>Date To</span>
                              <input
                                type="date"
                                value={statementFilters.endDate}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, endDate: e.target.value }))}
                                style={compactInput}
                              />
                            </label>
                            <label style={compactLabel}>
                              <span>Type</span>
                              <select
                                value={statementFilters.referenceType}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, referenceType: e.target.value }))}
                                style={compactInput}
                              >
                                <option value="">All Types</option>
                                {statementReferenceTypes.map((type) => (
                                  <option key={type} value={type}>{type}</option>
                                ))}
                              </select>
                            </label>
                            <label style={compactLabel}>
                              <span>Dept</span>
                              <select
                                value={statementFilters.department}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, department: e.target.value }))}
                                style={compactInput}
                              >
                                <option value="">All Departments</option>
                                {statementDepartments.map((department) => (
                                  <option key={department} value={department}>{department}</option>
                                ))}
                              </select>
                            </label>
                            <label style={compactLabel}>
                              <span>Fixing</span>
                              <select
                                value={statementFilters.fixStatus}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, fixStatus: e.target.value }))}
                                style={compactInput}
                              >
                                <option value="">All Fixing Status</option>
                                <option value="fixed">Fixed Only</option>
                                <option value="unfixed">Unfixed Only</option>
                                <option value="unknown">Unknown Only</option>
                              </select>
                            </label>
                            <label style={compactLabel}>
                              <span>Currency</span>
                              <select
                                value={statementFilters.foreignCurrency}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, foreignCurrency: e.target.value }))}
                                style={compactInput}
                              >
                                {statementFilterCurrencyOptions.map((currencyCode) => (
                                  <option key={currencyCode} value={currencyCode === 'ALL' ? '' : currencyCode}>
                                    {currencyCode === 'ALL' ? 'All' : currencyCode}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label style={compactLabel}>
                              <span>Metal</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.22rem', minWidth: 0 }}>
                                <input
                                  type="checkbox"
                                  title="Enable metal filter"
                                  aria-label="Enable metal filter"
                                  checked={statementMetalCommodityEnabled}
                                  onChange={(e) => {
                                    const enabled = e.target.checked
                                    setStatementMetalCommodityEnabled(enabled)
                                    if (!enabled) {
                                      setStatementFilters((prev) => ({ ...prev, metalCommodity: '' }))
                                    } else {
                                      setStatementFilters((prev) => ({
                                        ...prev,
                                        metalCommodity: prev.metalCommodity || statementMetalOptions[0] || 'Gold',
                                      }))
                                    }
                                  }}
                                  style={{ cursor: 'pointer', flexShrink: 0 }}
                                />
                                <select
                                  value={statementFilters.metalCommodity || (statementMetalCommodityEnabled ? 'Gold' : '')}
                                  onChange={(e) => setStatementFilters((prev) => ({ ...prev, metalCommodity: e.target.value }))}
                                  style={{ ...compactInput, opacity: statementMetalCommodityEnabled ? 1 : 0.55 }}
                                  disabled={!statementMetalCommodityEnabled}
                                >
                                  {statementMetalOptions.map((metalOption) => (
                                    <option key={metalOption} value={metalOption}>{metalOption}</option>
                                  ))}
                                </select>
                              </div>
                            </label>
                            <label style={compactLabel}>
                              <span>Amount In</span>
                              <select
                                value={statementFilters.showAmountIn || statementDisplayCurrency}
                                onChange={(e) => setStatementFilters((prev) => ({ ...prev, showAmountIn: e.target.value }))}
                                style={compactInput}
                              >
                                {(statementDisplayCurrencyOptions.length
                                  ? statementDisplayCurrencyOptions
                                  : [baseCurrencyCode || 'USD']).map((currencyCode) => (
                                  <option key={currencyCode} value={currencyCode}>{currencyCode}</option>
                                ))}
                              </select>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setStatementFilters({ startDate: '', endDate: '', referenceType: '', department: '', fixStatus: '', foreignCurrency: '', metalCommodity: 'Gold', showAmountIn: '' })
                                setStatementMetalCommodityEnabled(true)
                              }}
                              style={{
                                padding: '0 0.65rem',
                                background: '#E5E7EB',
                                color: C.ink,
                                border: '1px solid #D1D5DB',
                                borderRadius: '0.4rem',
                                cursor: 'pointer',
                                fontWeight: '600',
                                fontSize: '0.76rem',
                                height: '2rem',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Reset
                            </button>
                          </div>
                        )
                      })()}
                    </div>
                    <div style={{ padding: '0.5rem 0.75rem 0.75rem', borderTop: '1px solid #E5E7EB' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.78rem', color: '#6B7280' }}>
                          {(filteredStatementEntries || []).length === 0
                            ? 'No statement entries for the selected dates.'
                            : `Latest ${Math.min(5, filteredStatementEntries.length)} entries for the selected filters. Use View Statement for the full list.`}
                        </span>
                      </div>
                      {(filteredStatementEntries || []).length > 0 && (
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                            <thead>
                              <tr style={{ background: '#F9FAFB', color: '#374151', textAlign: 'left' }}>
                                <th rowSpan={2} style={{ padding: '0.35rem 0.5rem', fontWeight: 600, verticalAlign: 'bottom' }}>Date</th>
                                <th rowSpan={2} style={{ padding: '0.35rem 0.5rem', fontWeight: 600, verticalAlign: 'bottom' }}>Doc No</th>
                                <th rowSpan={2} style={{ padding: '0.35rem 0.5rem', fontWeight: 600, verticalAlign: 'bottom' }}>Narration</th>
                                <th colSpan={3} style={{ padding: '0.35rem 0.5rem', fontWeight: 800, textAlign: 'center', borderLeft: '1px solid #CBD5E0' }}>Amount In {statementDisplayCurrency}</th>
                                <th colSpan={3} style={{ padding: '0.35rem 0.5rem', fontWeight: 800, textAlign: 'center', borderLeft: '1px solid #CBD5E0' }}>Pure WT In Grams</th>
                              </tr>
                              <tr style={{ background: '#F9FAFB', color: '#374151', textAlign: 'right' }}>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600, borderLeft: '1px solid #CBD5E0' }}>Debit</th>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Credit</th>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Balance</th>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600, borderLeft: '1px solid #CBD5E0' }}>Debit</th>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Credit</th>
                                <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Balance</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filteredStatementEntries.slice(0, 5).map((entry, index) => {
                                const debitValue = entry.displayDebitAmount ?? (typeof convertStatementDisplayAmount === 'function' ? convertStatementDisplayAmount(entry.debitAmount) : entry.debitAmount)
                                const creditValue = entry.displayCreditAmount ?? (typeof convertStatementDisplayAmount === 'function' ? convertStatementDisplayAmount(entry.creditAmount) : entry.creditAmount)
                                const balanceValue = entry.displayRunningBalance ?? entry.runningBalance
                                const docNo = typeof resolveStatementReceiptNo === 'function'
                                  ? resolveStatementReceiptNo(entry)
                                  : (entry.docNo || entry.referenceNo || '')
                                const entryMetalCode = typeof resolveMetalCode === 'function' ? resolveMetalCode(entry) : '-'
                                const isMetalRow = (typeof isMetalStatementEntry === 'function' ? isMetalStatementEntry(entry) : false)
                                  && entryMetalCode === statementSelectedMetalCode
                                const signedPureWeight = Number(entry.metalSignedWeight || 0)
                                const debitPureWeight = isMetalRow && signedPureWeight > 0 ? signedPureWeight : (isMetalRow ? 0 : null)
                                const creditPureWeight = isMetalRow && signedPureWeight < 0 ? Math.abs(signedPureWeight) : (isMetalRow ? 0 : null)
                                const balancePureWeight = isMetalRow && pureWeightRunningByEntryKey?.has?.(entry._id)
                                  ? pureWeightRunningByEntryKey.get(entry._id)
                                  : null
                                const voucherPayload = buildStatementVoucherPayload(entry, docNo)
                                const canOpenVoucher = Boolean(
                                  docNo
                                  && docNo !== '-'
                                  && (voucherPayload.sourceTransactionId || voucherPayload.ledgerId)
                                  && typeof handleOpenStatementVoucher === 'function'
                                )
                                return (
                                  <tr key={entry._id || `${entry.date}-${index}`} style={{ borderTop: '1px solid #F3F4F6' }}>
                                    <td style={{ padding: '0.35rem 0.5rem', whiteSpace: 'nowrap' }}>
                                      {typeof formatStatementDate === 'function' ? formatStatementDate(entry.date) : entry.date}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', whiteSpace: 'nowrap' }}>
                                      {canOpenVoucher ? (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenStatementVoucher(voucherPayload)}
                                          title={`Open voucher ${docNo}`}
                                          style={{
                                            background: 'none',
                                            border: 'none',
                                            padding: 0,
                                            color: '#1D4ED8',
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            textDecoration: 'underline',
                                            font: 'inherit',
                                          }}
                                        >
                                          {docNo}
                                        </button>
                                      ) : (docNo || '-')}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {buildStatementNarration(entry) || '-'}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                      {Number(debitValue) ? formatStatementValue(debitValue, 2) : '-'}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                      {Number(creditValue) ? formatStatementValue(creditValue, 2) : '-'}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600, color: typeof getSignedColor === 'function' ? getSignedColor(balanceValue) : undefined }}>
                                      {typeof formatDirectionalBalance === 'function'
                                        ? formatDirectionalBalance(balanceValue, { currencyCode: statementDisplayCurrency })
                                        : formatStatementValue(balanceValue, 2)}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap', color: '#065F46', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>
                                      {typeof formatStatementNullableValue === 'function'
                                        ? formatStatementNullableValue(debitPureWeight, 2, { exactGrams: true })
                                        : (debitPureWeight ?? '-')}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap', color: '#B91C1C', fontWeight: 600 }}>
                                      {typeof formatStatementNullableValue === 'function'
                                        ? formatStatementNullableValue(creditPureWeight, 2, { exactGrams: true })
                                        : (creditPureWeight ?? '-')}
                                    </td>
                                    <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: typeof getSignedColor === 'function' ? getSignedColor(balancePureWeight) : undefined }}>
                                      {balancePureWeight === null || balancePureWeight === undefined
                                        ? '-'
                                        : (typeof formatDirectionalBalance === 'function'
                                          ? formatDirectionalBalance(balancePureWeight, { asWeight: true, minDigits: 0, maxDigits: 6 })
                                          : formatStatementValue(balancePureWeight, 6))}
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
            {/* Footer */}
            <div style={{ background: '#F9FAFB', borderTop: '1px solid #E5E7EB', padding: `1rem ${FLOATING_MODAL_FOOTER_END_PAD} 1rem 1.5rem`, display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => onClose()}
                style={{ padding: '0.6rem 1.2rem', background: '#6B7280', color: '#fff', border: 'none', borderRadius: '0.5rem', fontSize: '0.95rem', cursor: 'pointer', fontWeight: '700' }}
              >
                Close
              </button>
            </div>
            {typeof beginEnquiryModalResize === 'function' ? (
              <div
                role="button"
                tabIndex={0}
                onMouseDown={beginEnquiryModalResize}
                title="Resize"
                aria-label="Resize"
                style={FLOATING_MODAL_RESIZE_HANDLE_STYLE}
              />
            ) : null}
          </div>
        </div>
  )
}
