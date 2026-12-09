// FILE: src/pages/Dashboard.jsx
// Main dashboard shell — sidebar navigation + lazy-loaded tab modules.

import React, { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { usePermissions } from '../hooks/usePermissions'
import { useLanguage, LANGUAGES } from '../context/LanguageContext'
import { applyTenantDocumentMeta, applyTenantTheme, getTenantBranding, isLocalTenantHost, TENANT_KEYS } from '../config/tenantBranding'
import {
  buildDashboardHref,
  buildDashboardTabParam,
  dashboardSearchFromState,
  parseDashboardUrl,
  parseEnquiryDeepLink,
} from '../utils/dashboardNavigation'
import BuildInfoBadge from '../components/BuildInfoBadge'
import TopbarMetalTickers from '../components/TopbarMetalTickers'
import ChangePasswordModal from '../components/ChangePasswordModal'
import AppShell from '../components/layout/AppShell'
import AppSidebar from '../components/layout/AppSidebar'
import FavoritesMenu from '../components/layout/FavoritesMenu'
import { getNavItems } from '../components/layout/navConfig'
import { applyItemOrder } from '../components/layout/navLayout'
import { useNavLayout } from '../components/layout/useNavLayout'
import { useUserNavShortcuts } from '../hooks/useUserNavShortcuts'
import { LiveMetalRatesProvider } from '../context/LiveMetalRatesContext'
import { holdLiveMetalRatesForDashboardReport, isLiveMetalRatesHeld, markDashboardConnectionIssued, markDashboardConnectionOpened, releaseLiveMetalRates, whenLiveMetalFetchSettled } from '../utils/liveMetalRates'
import { startUserNotifications, startProjectsSse } from '../utils/realtimeSocket'
import {
  applyPresenceUpdate,
  clearOnlineUserIds,
  setOnlineUserIds,
} from '../utils/presenceStore'
import { resolveChatTargetIdFromSocketPayload } from '../utils/notificationChatTarget'
import {
  fetchNotificationsInbox,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications'
import { importLazyDefault, isStaleChunkError, reloadOnceForStaleChunk } from '../utils/staleChunkReload'

const BELL_INBOX_MAX = 50

function formatBellRelativeTime(value) {
  const d = value instanceof Date ? value : new Date(value)
  const ms = d.getTime()
  if (!Number.isFinite(ms)) return 'Just now'
  const sec = Math.floor((Date.now() - ms) / 1000)
  if (sec < 60) return 'Just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const days = Math.floor(hr / 24)
  return `${days}d ago`
}

function isStableBellId(id) {
  const s = String(id || '')
  return Boolean(s) && !s.startsWith('rt-')
}

function mapInboxRowToBellItem(row) {
  const data = row?.data && typeof row.data === 'object' ? row.data : {}
  const payload = {
    id: row?.id,
    type: row?.type,
    timestamp: row?.createdAt,
    data,
  }
  const mapped = mapRealtimeNotificationPayload(payload)
  const erp = resolveRealtimeBellErpFields(payload)
  const createdAt = new Date(row?.createdAt || Date.now()).getTime()
  return {
    id: String(row?.id || `rt-${createdAt}`),
    type: String(row?.type || payload?.type || ''),
    title: String(row?.title || mapped.title || 'Notification'),
    msg: String(row?.message || mapped.msg || ''),
    time: formatBellRelativeTime(createdAt),
    createdAt,
    read: Boolean(row?.read),
    dotColor: mapped.dotColor,
    data,
    chatTargetId: resolveChatTargetIdFromSocketPayload(payload),
    erpTransactionId: erp.erpTransactionId,
    erpJumpSubTab: erp.erpJumpSubTab,
    erpTransactionType: erp.erpTransactionType,
    erpEnquiryAccountCode: erp.erpEnquiryAccountCode,
    erpJvJump: erp.erpJvJump,
    erpHomeJump: Boolean(erp.erpHomeJump),
  }
}

function isGoldPriceBellItem(item) {
  if (!item) return false
  if (String(item.type || '') === 'gold_price_alert') return true
  const title = String(item.title || '').trim()
  const msg = String(item.msg || '').trim()
  if (/^gold price alert$/i.test(title)) return true
  // Legacy rows were stored as title "Nexa" + body "Gold …" via buildCopy fallback.
  if (/^nexa$/i.test(title) && /^gold\b/i.test(msg)) return true
  return false
}

function mergeBellNotifications(incoming, existing = []) {
  const byKey = new Map()
  for (const item of [...incoming, ...existing]) {
    if (!item) continue
    const key = isStableBellId(item.id)
      ? `id:${item.id}`
      : `tmp:${item.title}|${item.msg}|${Math.floor(Number(item.createdAt || 0) / 2000)}`
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, item)
      continue
    }
    const prefer = isStableBellId(item.id) && !isStableBellId(prev.id) ? item : prev
    byKey.set(key, {
      ...prefer,
      read: Boolean(prev.read || item.read),
      id: isStableBellId(item.id) ? item.id : isStableBellId(prev.id) ? prev.id : prefer.id,
      type: prefer.type || item.type || prev.type,
    })
  }
  const merged = Array.from(byKey.values())
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))

  // Keep a single latest gold price alert; leave other notification types intact.
  let keptGold = false
  const collapsed = []
  for (const item of merged) {
    if (isGoldPriceBellItem(item)) {
      if (keptGold) continue
      keptGold = true
    }
    collapsed.push(item)
  }

  return collapsed.slice(0, BELL_INBOX_MAX)
}

// Import tab content components
const OverviewTab = lazy(() => importLazyDefault(() => import('../components/tabs/OverviewTab'), 'OverviewTab'))
const AdminTab = lazy(() => importLazyDefault(() => import('../components/tabs/AdminTab'), 'AdminTab'))
const HRTab = lazy(() => importLazyDefault(() => import('../components/tabs/HRTab'), 'HRTab'))
const FinanceTab = lazy(() => importLazyDefault(() => import('../components/tabs/FinanceTab'), 'FinanceTab'))
const ProductionNewTab = lazy(() => importLazyDefault(() => import('../components/tabs/ProductionNewTab'), 'ProductionNewTab'))
const ChatTab = lazy(() => importLazyDefault(() => import('../components/tabs/ChatTab'), 'ChatTab'))
const MasterSettingsTab = lazy(() => importLazyDefault(() => import('../components/tabs/MasterSettingsTab'), 'MasterSettingsTab'))
const TrainingTab = lazy(() => importLazyDefault(() => import('../components/tabs/TrainingTab'), 'TrainingTab'))
const OperationsTab = lazy(() => importLazyDefault(() => import('../components/tabs/OperationsTab'), 'OperationsTab'))
const SalesTab = lazy(() => importLazyDefault(() => import('../components/tabs/SalesTab'), 'SalesTab'))
const ERPTab = lazy(() => importLazyDefault(() => import('../components/tabs/ERPTab'), 'ERPTab'))
const ComplianceTab = lazy(() => importLazyDefault(() => import('../components/tabs/ComplianceTab'), 'ComplianceTab'))
const ProcurementPlusTab = lazy(() => importLazyDefault(() => import('../components/tabs/ProcurementPlusTab'), 'ProcurementPlusTab'))
const PlaceholderTab = lazy(() => importLazyDefault(() => import('../components/tabs/PlaceholderTab'), 'PlaceholderTab'))

const TAB_CHUNK_PREFETCHERS = {
  overview: () => import('../components/tabs/OverviewTab'),
  admin: () => import('../components/tabs/AdminTab'),
  hr: () => import('../components/tabs/HRTab'),
  finance: () => import('../components/tabs/FinanceTab'),
  'production-new': () => {
    // Prefetch fullscreen dashboard page (real payload), not only the redirect stub
    void import('../pages/ProductionDashboardPage')
    return import('../components/tabs/ProductionNewTab')
  },
  chat: () => import('../components/tabs/ChatTab'),
  'master-settings': () => import('../components/tabs/MasterSettingsTab'),
  training: () => import('../components/tabs/TrainingTab'),
  operations: () => import('../components/tabs/OperationsTab'),
  sales: () => import('../components/tabs/SalesTab'),
  erp: () => import('../components/tabs/ERPTab'),
  compliance: () => import('../components/tabs/ComplianceTab'),
  'procurement-plus': () => import('../components/tabs/ProcurementPlusTab'),
  departments: () => import('../components/tabs/PlaceholderTab'),
}

const prefetchedTabs = new Set()
function prefetchTabChunk(tabId) {
  try {
    const conn = typeof navigator !== 'undefined' ? navigator.connection || navigator.mozConnection || navigator.webkitConnection : null
    if (conn?.saveData) return
    const effectiveType = String(conn?.effectiveType || '').toLowerCase()
    if (effectiveType === 'slow-2g' || effectiveType === '2g') return
  } catch {
    // Ignore Network Information API gaps
  }

  // Nested ERP sub-tab chunks (beyond the ERP shell)
  if (tabId === 'erp-vouchers' || tabId === 'vouchers') {
    void import('../components/tabs/erp/voucherTabChunk')
      .then((m) => m.prefetchVoucherTabChunk())
      .catch(() => {})
  }

  const key = tabId === 'erp' || String(tabId || '').startsWith('erp-') ? 'erp' : tabId
  if (!key || prefetchedTabs.has(key)) return
  const loader = TAB_CHUNK_PREFETCHERS[key]
  if (!loader) return
  prefetchedTabs.add(key)
  void loader()
}

class TabErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, errorMessage: '', reloading: false }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, errorMessage: error?.message || String(error || '') }
  }

  componentDidCatch(error, info) {
    console.error('[TabErrorBoundary]', error, info?.componentStack)
    if (isStaleChunkError(error)) {
      const reloaded = reloadOnceForStaleChunk()
      if (reloaded) {
        this.setState({ reloading: true })
        return
      }
    }
    this.setState({ errorMessage: error?.message || String(error) })
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '', reloading: false })
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.state.reloading) {
        return (
          <div className="p-6 rounded-xl border" style={{ background: '#FFFFFF', borderColor: '#E5E7EB', color: '#1C2A33' }}>
            <p style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Updating dashboard…</p>
            <p style={{ margin: '8px 0 0', color: '#6B7280', fontSize: 14 }}>A newer version deployed — reloading this page.</p>
          </div>
        )
      }
      return (
        <div className="p-6 rounded-xl border" style={{ background: '#FFFFFF', borderColor: '#E5E7EB', color: '#1C2A33' }}>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>This module failed to load.</p>
          <p style={{ margin: '8px 0 0', color: '#6B7280', fontSize: 14 }}>The rest of the dashboard is still available. Switch tabs or reload the page.</p>
          {this.state.errorMessage && (
            <p style={{ margin: '12px 0 0', color: '#9CA3AF', fontSize: 12, fontFamily: 'ui-monospace, monospace', wordBreak: 'break-word' }}>
              {this.state.errorMessage}
            </p>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 12,
              padding: '0.4rem 0.85rem',
              borderRadius: 8,
              border: '1px solid #D1D5DB',
              background: '#FFFFFF',
              color: '#1C2A33',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            Reload page
          </button>
        </div>
      )
    }

    return this.props.children
  }
}

function TabLoadingFallback() {
  return (
    <div className="empty-state" style={{ margin: 24 }}>
      <div className="skeleton-line" style={{ width: '40%', marginBottom: 12 }} />
      <div className="skeleton-line" style={{ width: '70%', marginBottom: 8 }} />
      <div className="skeleton-line" style={{ width: '55%' }} />
      <p style={{ margin: '16px 0 0', fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)' }}>Loading module...</p>
    </div>
  )
}

function DepartmentsComingSoonTab() {
  const { t } = useLanguage()
  return (
    <PlaceholderTab
      title={t('departments')}
      description={t('comingSoon')}
      subTabs={['HR', 'Compliance', 'Production Dashboard', 'Finance', 'Sales', 'Operations', 'Training']}
    />
  )
}

function ModuleComingSoonTab({ title, titleKey }) {
  const { t } = useLanguage()
  return <PlaceholderTab title={titleKey ? t(titleKey) : title} description={t('comingSoon')} />
}

/** Maps Socket.IO `/notifications` payload to bell UI (see backend `sendUserNotification` types). */
function mapRealtimeNotificationPayload(payload) {
  const type = String(payload?.type || '')
  const data = payload?.data || {}
  const msg = typeof data.message === 'string' ? data.message : ''
  if (type === 'transaction_chat_mention') {
    return {
      title: 'Transaction chat mention',
      msg: `${data.senderName || 'A user'} mentioned you: ${data.message || ''}`,
      dotColor: 'bg-blue-400',
    }
  }
  if (type === 'chat_mention') {
    return {
      title: 'Chat mention',
      msg: `${data.senderName || 'Someone'} mentioned you${data.room ? ` in ${data.room}` : ''}: ${msg || ''}`,
      dotColor: 'bg-blue-400',
    }
  }
  if (type === 'chat_message') {
    const isDm = String(data.channelType || '') === 'dm'
    const who = String(data.senderName || 'Someone').trim() || 'Someone'
    return {
      title: isDm ? `Message from ${who}` : `Chat: ${String(data.room || 'Group').trim() || 'Group'}`,
      msg: isDm ? (msg || 'New direct message') : `${who}: ${msg || 'New message'}`,
      dotColor: 'bg-sky-400',
    }
  }
  if (type === 'transaction_approved' || type === 'voucher_approved') {
    return { title: 'Voucher approved', msg: msg || 'Your voucher was approved.', dotColor: 'bg-emerald-400' }
  }
  if (type === 'transaction_returned' || type === 'voucher_returned') {
    return { title: 'Voucher returned', msg: msg || 'Your voucher was returned for revision.', dotColor: 'bg-amber-400' }
  }
  if (type === 'transaction_rejected' || type === 'voucher_rejected') {
    return { title: 'Voucher rejected', msg: msg || 'Your voucher was rejected.', dotColor: 'bg-red-400' }
  }
  if (type === 'transaction_submitted' || type === 'voucher_submitted') {
    return { title: 'Voucher submitted', msg: msg || 'A voucher was submitted.', dotColor: 'bg-blue-400' }
  }
  if (type === 'transaction_posted' || type === 'voucher_posted') {
    return { title: 'Voucher posted', msg: msg || 'A voucher was posted.', dotColor: 'bg-emerald-500' }
  }
  if (type === 'jv_posted') {
    return { title: 'Journal posted', msg: msg || 'A journal voucher was posted.', dotColor: 'bg-indigo-400' }
  }
  if (type === 'task_due' || type === 'task_overdue') {
    return { title: type === 'task_due' ? 'Task due today' : 'Task overdue', msg: msg || data.title || 'Task reminder', dotColor: 'bg-orange-400' }
  }
  if (type === 'vendor_due' || type === 'vendor_overdue') {
    return { title: type === 'vendor_due' ? 'Vendor due' : 'Vendor overdue', msg: msg || data.vendorName || 'Vendor payment alert', dotColor: 'bg-amber-500' }
  }
  if (type === 'report_digest') {
    return { title: 'Daily report', msg: msg || 'Report digest', dotColor: 'bg-cyan-400' }
  }
  if (type === 'gold_price_alert') {
    return { title: 'Gold price alert', msg: msg || 'Gold price moved.', dotColor: 'bg-yellow-400' }
  }
  if (type === 'mt4_feed_alert') {
    const online = data.status === 'online'
    return {
      title: online ? 'MT4 prices back' : 'MT4 price feed offline',
      msg: msg || (online ? 'MT4 prices are updating again.' : 'The MT4 price feed stopped updating.'),
      dotColor: online ? 'bg-emerald-400' : 'bg-red-500',
    }
  }
  if (type === 'account_balance_sign_changed') {
    return {
      title: 'Account balance crossed zero',
      msg: msg || 'An account summary balance moved from negative to positive or vice versa.',
      dotColor: 'bg-violet-400',
    }
  }
  return {
    title: 'New notification',
    msg: msg || type || 'Notification received',
    dotColor: 'bg-green-400',
  }
}

function extractJvDocNo(data = {}, message = '') {
  const fromData = String(data.vocNo || data.docNo || '').trim()
  if (fromData) return fromData
  const msg = String(message || data.message || '')
  const match = msg.match(/\b((?:Jv|Bank\s*Jv|BJv)\/\d{4}\/\d+)\b/i)
  return match ? match[1].replace(/\s+/g, '') : ''
}

/** ERP deep-link fields from Socket.IO `/notifications` payload (see backend `sendUserNotification`). */
function resolveRealtimeBellErpFields(payload) {
  const type = String(payload?.type || '')
  const data = payload?.data || {}
  const txId = String(data.transactionId || '').trim()
  const validTx = /^[a-f\d]{24}$/i.test(txId) ? txId : null
  const accountCode = String(data.accountCode || '').trim()
  const ledgerId = String(data.ledgerEntryId || data.entryId || '').trim()
  const validLedger = /^[a-f\d]{24}$/i.test(ledgerId) ? ledgerId : null
  const referenceId = String(data.referenceId || '').trim()
  const validReference = /^[a-f\d]{24}$/i.test(referenceId) ? referenceId : null
  const referenceType = String(data.referenceType || '').toLowerCase()
  const vocNo = extractJvDocNo(data, data.message || '')

  if (type === 'transaction_chat_mention' && validTx) {
    return {
      erpTransactionId: validTx,
      erpJumpSubTab: 'transactions',
      erpTransactionType: String(data.type || '').toLowerCase() || null,
      erpEnquiryAccountCode: null,
      erpJvJump: null,
      erpHomeJump: false,
    }
  }
  if (['transaction_approved', 'transaction_returned', 'transaction_rejected', 'voucher_approved', 'voucher_returned', 'voucher_rejected', 'voucher_submitted', 'voucher_posted', 'transaction_submitted', 'transaction_posted'].includes(type) && validTx) {
    return {
      erpTransactionId: validTx,
      erpJumpSubTab: 'vouchers',
      erpTransactionType: String(data.type || '').toLowerCase() || null,
      erpEnquiryAccountCode: null,
      erpJvJump: null,
      erpHomeJump: false,
    }
  }
  if (type === 'jv_posted' && (validLedger || validReference || vocNo)) {
    return {
      erpTransactionId: null,
      erpJumpSubTab: 'ledger',
      erpTransactionType: null,
      erpEnquiryAccountCode: null,
      erpJvJump: {
        ledgerId: validLedger,
        referenceId: validReference,
        docNo: vocNo || null,
        referenceType: referenceType === 'bank_jv' ? 'bank_jv' : 'journal',
      },
      erpHomeJump: false,
    }
  }
  if (type === 'account_balance_sign_changed' && accountCode) {
    return {
      erpTransactionId: null,
      erpJumpSubTab: 'enquiry',
      erpTransactionType: null,
      erpEnquiryAccountCode: accountCode,
      erpJvJump: null,
      erpHomeJump: false,
    }
  }
  if (type === 'gold_price_alert' || type === 'mt4_feed_alert' || type === 'report_digest') {
    return {
      erpTransactionId: null,
      erpJumpSubTab: 'dashboard',
      erpTransactionType: null,
      erpEnquiryAccountCode: null,
      erpJvJump: null,
      erpHomeJump: true,
    }
  }
  if (type === 'vendor_due' || type === 'vendor_overdue') {
    return {
      erpTransactionId: null,
      erpJumpSubTab: 'reports',
      erpTransactionType: null,
      erpEnquiryAccountCode: null,
      erpJvJump: null,
      erpHomeJump: false,
    }
  }
  return {
    erpTransactionId: null,
    erpJumpSubTab: null,
    erpTransactionType: null,
    erpEnquiryAccountCode: null,
    erpJvJump: null,
    erpHomeJump: false,
  }
}

const DEPARTMENT_MODULE_TAB_IDS = new Set([
  'hr',
  'compliance',
  'production-new',
  'finance',
  'sales',
  'operations',
  'training',
  'procurement-plus',
])

// ── Render the content for each tab ────────────
function renderTab(
  tabId,
  navigateToTab,
  buildTabHref,
  setChatUnread,
  erpSubTab,
  chatTabProps = {},
  erpTabProps = {},
  {
    departmentsComingSoon = false,
    overviewIsActive = true,
    onBindOverviewSearch,
    overviewFavorites = [],
    overviewNavItems = [],
  } = {},
) {
  if (departmentsComingSoon && tabId === 'overview') {
    return <ModuleComingSoonTab titleKey="overview" />
  }

  if (departmentsComingSoon && tabId === 'chat') {
    return <ModuleComingSoonTab titleKey="chat" />
  }

  if (departmentsComingSoon && tabId === 'master-settings') {
    return <ModuleComingSoonTab title="Master Settings" />
  }

  if (departmentsComingSoon && tabId === 'operations') {
    return <ModuleComingSoonTab titleKey="operations" />
  }

  if (departmentsComingSoon && tabId === 'production-new') {
    return <ModuleComingSoonTab title="Production Dashboard" />
  }

  if (departmentsComingSoon && (tabId === 'departments' || DEPARTMENT_MODULE_TAB_IDS.has(tabId))) {
    return <DepartmentsComingSoonTab />
  }

  switch (tabId) {
    case 'overview':
      return (
        <OverviewTab
          onNavigate={navigateToTab}
          buildTabHref={buildTabHref}
          isActive={overviewIsActive}
          onBindSearch={onBindOverviewSearch}
          favorites={overviewFavorites}
          navItems={overviewNavItems}
        />
      )

    case 'chat':
      return (
        <ChatTab
          onUnreadChange={setChatUnread}
          onBack={() => navigateToTab('erp', { erpSub: erpSubTab || 'dashboard' })}
          openChatId={chatTabProps.openChatId}
          onOpenChatIdConsumed={chatTabProps.onOpenChatIdConsumed}
          focusComposerNonce={chatTabProps.focusComposerNonce || 0}
        />
      )

    case 'master-settings':
      return <MasterSettingsTab />

    case 'admin':
      return <AdminTab />

    case 'departments':
      return <DepartmentsComingSoonTab />

    case 'hr':
      return <HRTab />

    case 'compliance':
      return <ComplianceTab />

    case 'production-new':
      return <ProductionNewTab />

    case 'finance':
      return <FinanceTab />

    case 'sales':
      return <SalesTab />

    case 'operations':
      return <OperationsTab />

    case 'training':
      return <TrainingTab />

    case 'erp':
      return (
        <ERPTab
          focusTab={erpSubTab}
          onNavigateMain={navigateToTab}
          onErpSubTabChange={erpTabProps.onErpSubTabChange}
          jumpToTransactionId={erpTabProps.jumpToTransactionId}
          onJumpToTransactionConsumed={erpTabProps.onJumpToTransactionConsumed}
          jumpToVoucher={erpTabProps.jumpToVoucher}
          onJumpToVoucherConsumed={erpTabProps.onJumpToVoucherConsumed}
          jumpToEnquiryAccountCode={erpTabProps.jumpToEnquiryAccountCode}
          onJumpToEnquiryConsumed={erpTabProps.onJumpToEnquiryConsumed}
          jumpToJv={erpTabProps.jumpToJv}
          onJumpToJvConsumed={erpTabProps.onJumpToJvConsumed}
          onOpenVoucher={erpTabProps.onOpenVoucher}
        />
      )

    case 'procurement-plus':
      return <ProcurementPlusTab />

    default:
      return (
        <div className="text-center py-20 text-gray-500">
          <p>Select a tab from the sidebar</p>
        </div>
      )
  }
}

function renderTabContent(
  tabId,
  navigateToTab,
  buildTabHref,
  setChatUnread,
  erpSubTab,
  chatTabProps = {},
  erpTabProps = {},
  renderOptions = {},
) {
  const resetKey = tabId === 'erp' ? `erp:${erpSubTab || 'dashboard'}` : tabId
  return (
    <TabErrorBoundary resetKey={resetKey}>
      <Suspense fallback={<TabLoadingFallback />}>
        {renderTab(
          tabId,
          navigateToTab,
          buildTabHref,
          setChatUnread,
          erpSubTab,
          chatTabProps,
          erpTabProps,
          renderOptions,
        )}
      </Suspense>
    </TabErrorBoundary>
  )
}

// ══════════════════════════════════════════════
// MAIN DASHBOARD COMPONENT
// ══════════════════════════════════════════════
function Dashboard() {
  const { user, token, logout, company } = useAuth()
  const perms = usePermissions()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { t, isRTL, switchLanguage, langMeta } = useLanguage()

  const [activeTab,    setActiveTab]    = useState(() => parseDashboardUrl(searchParams.toString(), null).activeTab)
  const [sidebarPinned, setSidebarPinned] = useState(() => {
    if (typeof window === 'undefined') return false
    try {
      const pinned = window.localStorage.getItem('ops.sidebarPinned')
      if (pinned === '0' || pinned === 'false') return false
      if (pinned === '1' || pinned === 'true') return true
      // Default unpinned so mouseleave auto-hide works until user pins via hamburger
      return false
    } catch {
      return false
    }
  })
  const [sidebarOpen,  setSidebarOpen]  = useState(() => {
    if (typeof window === 'undefined') return true
    try {
      const pinned = window.localStorage.getItem('ops.sidebarPinned')
      if (pinned === '1' || pinned === 'true') return true
      const stored = window.localStorage.getItem('ops.sidebarOpen')
      if (stored === '0' || stored === 'false') return false
      if (stored === '1' || stored === 'true') return true
    } catch {
      /* ignore */
    }
    return window.innerWidth >= 1024
  })
  const [adminOpen,    setAdminOpen]    = useState(true)
  const [deptOpen,     setDeptOpen]     = useState(true)
  const [erpOpen,      setErpOpen]      = useState(true)
  const [workspaceOpen, setWorkspaceOpen] = useState(true)
  const [erpSubTab,    setErpSubTab]    = useState(() => parseDashboardUrl(searchParams.toString(), null).erpSubTab)
  const metalHoldArmedRef = useRef(false)
  if (!metalHoldArmedRef.current && activeTab === 'erp' && erpSubTab === 'dashboard') {
    metalHoldArmedRef.current = true
    holdLiveMetalRatesForDashboardReport()
  }
  /** Keep Overview/ERP mounted after first visit to avoid full remount/refetch on return. */
  const [visitedKeepAliveTabs, setVisitedKeepAliveTabs] = useState(() => {
    const initial = parseDashboardUrl(searchParams.toString(), null).activeTab
    return new Set(initial === 'overview' || initial === 'erp' ? [initial] : [])
  })
  const [chatUnread,   setChatUnread]   = useState(0)
  const [langMenuOpen, setLangMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const [passwordChangeNotice, setPasswordChangeNotice] = useState('')
  const [notifications, setNotifications] = useState([])
  const [pendingChatOpenId, setPendingChatOpenId] = useState(null)
  /** Bumped when opening Chat from the bell so the message composer receives focus. */
  const [chatComposerFocusNonce, setChatComposerFocusNonce] = useState(0)
  const [pendingErpJumpTransactionId, setPendingErpJumpTransactionId] = useState(null)
  /** `{ id, type }` — opens ERP Vouchers on that transaction (from approve/return/reject notifications). */
  const [pendingErpVoucherJump, setPendingErpVoucherJump] = useState(null)
  const [pendingErpEnquiryAccountCode, setPendingErpEnquiryAccountCode] = useState(null)
  /** `{ ledgerId, referenceId, docNo, referenceType }` — opens exact JV in Ledger. */
  const [pendingErpJvJump, setPendingErpJvJump] = useState(null)
  const langMenuRef = useRef(null)
  const notifMenuRef = useRef(null)
  const accountMenuRef = useRef(null)
  const overviewSearchOpenerRef = useRef(null)
  const onBindOverviewSearch = useCallback((fn) => {
    overviewSearchOpenerRef.current = fn
  }, [])

  const DESKTOP_MIN_WIDTH = 1024
  const DESKTOP_SIDEBAR_WIDTH = 264
  const SIDEBAR_STORAGE_KEY = 'ops.sidebarOpen'
  const SIDEBAR_PINNED_KEY = 'ops.sidebarPinned'
  const SIDEBAR_EDGE_PX = 16
  const SIDEBAR_HIDE_DELAY_MS = 250
  const sidebarHideTimerRef = useRef(null)
  const [isDesktop, setIsDesktop] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth >= DESKTOP_MIN_WIDTH : true
  ))
  // Desktop: hamburger pin + edge hover open / mouseleave auto-hide when unpinned.

  const branding = useMemo(() => getTenantBranding(user?.company || company), [company, user?.company])
  // Per-user sidebar rearrange (MG + VB); other tenants keep fixed order.
  const navCustomizable = branding.key === 'mg' || branding.key === 'vb'
  const navLayout = useNavLayout(navCustomizable)
  const includeCompany = useMemo(
    () => typeof window !== 'undefined' && isLocalTenantHost(window.location.hostname),
    [],
  )
  const tenantForHref = user?.company || company

  const writeDashboardUrl = useCallback(({
    tabId,
    erpSub,
    sub,
    replace = true,
  } = {}) => {
    const nextActive = tabId ?? activeTab
    const nextErpSub = erpSub ?? (nextActive === 'erp' ? erpSubTab : 'dashboard')
    let nextSub = sub
    if (nextSub === undefined && nextActive !== 'erp') {
      nextSub = searchParams.get('sub')
    }
    if (nextActive === 'erp' || sub === null) {
      nextSub = null
    }

    const params = dashboardSearchFromState({
      activeTab: nextActive,
      erpSubTab: nextErpSub,
      moduleSubTab: nextSub,
      company: tenantForHref,
      includeCompany,
      preserveFrom: searchParams,
    })
    const nextQuery = params.toString()
    if (searchParams.toString() === nextQuery) return
    setSearchParams(params, { replace })
  }, [activeTab, erpSubTab, searchParams, tenantForHref, includeCompany, setSearchParams])

  const departmentsComingSoon = Boolean(branding?.featureFlags?.departmentsComingSoon)

  const buildNavHref = useCallback((item) => {
    if (item.id === 'production-new' && !departmentsComingSoon) {
      return '/production-dashboard'
    }
    if (item.external && item.href) {
      return String(item.href).trim()
    }
    if (item.group === 'erp') {
      const enquiry = item.erpSub === 'enquiry'
        ? parseEnquiryDeepLink(searchParams.toString())
        : null
      return buildDashboardHref({
        tabId: 'erp',
        erpSub: item.erpSub,
        account: enquiry?.account,
        view: enquiry?.view,
        company: tenantForHref,
        includeCompany,
      })
    }
    return buildDashboardHref({
      tabId: item.id,
      company: tenantForHref,
      includeCompany,
    })
  }, [tenantForHref, includeCompany, searchParams, departmentsComingSoon])

  const openProductionDashboard = useCallback(() => {
    const raw = `${window.location.pathname}${window.location.search}` || '/dashboard'
    const returnTo = raw
      .replace(/([?&])tab=production-new\b/, '$1tab=overview')
      .replace(/\?&/, '?')
      .replace(/[?&]$/, '') || '/dashboard'
    const target = returnTo.includes('tab=') ? returnTo : '/dashboard?tab=overview'
    try {
      sessionStorage.setItem('pd_returnTo', target)
    } catch {
      /* ignore */
    }
    // Prefer a real link-style new tab. Fall back to same window if the popup is blocked.
    const opened = window.open('/production-dashboard', '_blank', 'noopener,noreferrer')
    if (!opened) {
      window.location.assign('/production-dashboard')
    }
  }, [])

  const {
    favorites: navFavorites,
    recent: navRecent,
    isFavorite,
    toggleFavorite,
    reorderFavoriteIds,
    recordRecentVisit,
    clearRecentHistory,
  } = useUserNavShortcuts({ enabled: Boolean(token) })

  const navigateToTab = useCallback((tabId, options = {}) => {
    if ((tabId === 'production-new' || tabId === 'production') && !departmentsComingSoon) {
      openProductionDashboard()
      recordRecentVisit('production-new')
      return
    }
    const { erpSub, sub, replace = true } = options
    const nextActive = tabId
    const nextErpSub = nextActive === 'erp' ? (erpSub || erpSubTab || 'dashboard') : erpSubTab

    setActiveTab(nextActive)
    if (nextActive === 'erp') setErpSubTab(nextErpSub)

    writeDashboardUrl({
      tabId: nextActive,
      erpSub: nextActive === 'erp' ? nextErpSub : undefined,
      sub: sub === undefined ? (nextActive === 'erp' ? null : searchParams.get('sub')) : sub,
      replace,
    })

    const recentId = nextActive === 'erp'
      ? `erp-${nextErpSub || 'dashboard'}`
      : nextActive
    if (recentId) recordRecentVisit(recentId)
  }, [erpSubTab, searchParams, writeDashboardUrl, openProductionDashboard, departmentsComingSoon, recordRecentVisit])
  const handleErpSubTabChange = useCallback((subTab) => {
    setActiveTab('erp')
    setErpSubTab(subTab)
    writeDashboardUrl({ tabId: 'erp', erpSub: subTab, sub: null })
    recordRecentVisit(`erp-${subTab || 'dashboard'}`)
  }, [writeDashboardUrl, recordRecentVisit])

  const buildTabHref = useCallback((tabId, options = {}) => {
    const { erpSub, sub } = options
    if (tabId === 'erp' || erpSub) {
      return buildDashboardHref({
        tabId: 'erp',
        erpSub: erpSub || 'dashboard',
        company: tenantForHref,
        includeCompany,
      })
    }
    return buildDashboardHref({
      tabId,
      sub,
      company: tenantForHref,
      includeCompany,
    })
  }, [tenantForHref, includeCompany])

  const showMetalTickers = TENANT_KEYS.includes(branding.key)
  const metalRatesEnabled = Boolean(token && showMetalTickers)
  const navItems = useMemo(
    () => getNavItems(perms, t, chatUnread, branding),
    [perms, t, chatUnread, branding],
  )
  const tabRenderOptions = useMemo(
    () => ({
      departmentsComingSoon,
      overviewIsActive: activeTab === 'overview',
      onBindOverviewSearch,
      overviewFavorites: navFavorites,
      overviewNavItems: navItems,
    }),
    [departmentsComingSoon, activeTab, onBindOverviewSearch, navFavorites, navItems],
  )
  const notifUnreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications])
  const consumeOpenChatId = useCallback(() => setPendingChatOpenId(null), [])
  const consumeErpJumpTransaction = useCallback(() => setPendingErpJumpTransactionId(null), [])
  const consumeErpVoucherJump = useCallback(() => setPendingErpVoucherJump(null), [])
  const consumeErpEnquiryJump = useCallback(() => setPendingErpEnquiryAccountCode(null), [])
  const consumeErpJvJump = useCallback(() => setPendingErpJvJump(null), [])
  const handleOpenErpVoucher = useCallback((voucher) => {
    if (!voucher?.id) return
    setPendingErpJumpTransactionId(null)
    setPendingErpEnquiryAccountCode(null)
    setPendingErpJvJump(null)
    setPendingErpVoucherJump({
      id: voucher.id,
      type: voucher.type || 'payment',
      _t: Date.now(),
    })
    prefetchTabChunk('vouchers')
    navigateToTab('erp', { erpSub: 'vouchers', sub: null })
  }, [navigateToTab])
  const chatTabRealtimeProps = useMemo(
    () => ({
      openChatId: pendingChatOpenId,
      onOpenChatIdConsumed: consumeOpenChatId,
      focusComposerNonce: chatComposerFocusNonce,
    }),
    [pendingChatOpenId, consumeOpenChatId, chatComposerFocusNonce],
  )
  const erpTabRealtimeProps = useMemo(
    () => ({
      jumpToTransactionId: pendingErpJumpTransactionId,
      onJumpToTransactionConsumed: consumeErpJumpTransaction,
      jumpToVoucher: pendingErpVoucherJump,
      onJumpToVoucherConsumed: consumeErpVoucherJump,
      jumpToEnquiryAccountCode: pendingErpEnquiryAccountCode,
      onJumpToEnquiryConsumed: consumeErpEnquiryJump,
      jumpToJv: pendingErpJvJump,
      onJumpToJvConsumed: consumeErpJvJump,
      onErpSubTabChange: handleErpSubTabChange,
      onOpenVoucher: handleOpenErpVoucher,
    }),
    [
      pendingErpJumpTransactionId,
      consumeErpJumpTransaction,
      pendingErpVoucherJump,
      consumeErpVoucherJump,
      pendingErpEnquiryAccountCode,
      consumeErpEnquiryJump,
      pendingErpJvJump,
      consumeErpJvJump,
      handleErpSubTabChange,
      handleOpenErpVoucher,
    ],
  )

  useEffect(() => {
    if (activeTab !== 'overview' && activeTab !== 'erp') return
    setVisitedKeepAliveTabs((prev) => {
      if (prev.has(activeTab)) return prev
      const next = new Set(prev)
      next.add(activeTab)
      return next
    })
  }, [activeTab])

  useEffect(() => {
    if (activeTab === 'erp' && erpSubTab === 'dashboard') return undefined
    releaseLiveMetalRates()
    return undefined
  }, [activeTab, erpSubTab])

  useEffect(() => {
    const firstAllowed = navItems[0]
    if (!firstAllowed) return

    if (activeTab === 'erp') {
      const currentErpItem = navItems.find((item) => item.group === 'erp' && item.erpSub === erpSubTab)
      if (currentErpItem) return

      const firstErpItem = navItems.find((item) => item.group === 'erp')
      if (firstErpItem) {
        setErpSubTab(firstErpItem.erpSub)
        return
      }

      setActiveTab(firstAllowed.group === 'erp' ? 'erp' : firstAllowed.id)
      if (firstAllowed.group === 'erp') setErpSubTab(firstAllowed.erpSub)
      return
    }

    const currentItem = navItems.find((item) => item.id === activeTab)
    if (currentItem) return

    if (departmentsComingSoon && DEPARTMENT_MODULE_TAB_IDS.has(activeTab)) {
      // Keep dedicated Coming Soon nav entries (operations / production) on their own tabs.
      if (navItems.some((item) => item.id === activeTab)) return
      const departmentsItem = navItems.find((item) => item.id === 'departments')
      if (departmentsItem) {
        setActiveTab('departments')
        return
      }
    }

    setActiveTab(firstAllowed.group === 'erp' ? 'erp' : firstAllowed.id)
    if (firstAllowed.group === 'erp') setErpSubTab(firstAllowed.erpSub)
  }, [activeTab, erpSubTab, navItems, departmentsComingSoon])

  useEffect(() => {
    const restoreTheme = applyTenantTheme(branding.colors)
    const restoreMeta = applyTenantDocumentMeta(branding)
    return () => {
      restoreTheme?.()
      restoreMeta?.()
    }
  }, [branding])

  const clearSidebarHideTimer = useCallback(() => {
    if (sidebarHideTimerRef.current) {
      clearTimeout(sidebarHideTimerRef.current)
      sidebarHideTimerRef.current = null
    }
  }, [])

  const persistSidebarPrefs = useCallback((open, pinned) => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, open ? '1' : '0')
      window.localStorage.setItem(SIDEBAR_PINNED_KEY, pinned ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [SIDEBAR_PINNED_KEY, SIDEBAR_STORAGE_KEY])

  const closeSidebar = () => {
    clearSidebarHideTimer()
    setSidebarOpen(false)
  }

  const sidebarLinkAfterClick = () => {
    if (!isDesktop) closeSidebar()
  }

  /** Hamburger: Show pins open; Hide unpins and closes. */
  const toggleSidebar = () => {
    clearSidebarHideTimer()
    const nextOpen = !sidebarOpen
    const nextPinned = nextOpen
    setSidebarOpen(nextOpen)
    setSidebarPinned(nextPinned)
    persistSidebarPrefs(nextOpen, nextPinned)
  }

  const openSidebarFromEdge = useCallback(() => {
    if (!isDesktop) return
    clearSidebarHideTimer()
    setSidebarOpen(true)
    // Temporary hover open — do not pin
  }, [isDesktop, clearSidebarHideTimer])

  const handleSidebarMouseEnter = useCallback(() => {
    if (!isDesktop) return
    clearSidebarHideTimer()
  }, [isDesktop, clearSidebarHideTimer])

  const handleSidebarMouseLeave = useCallback(() => {
    if (!isDesktop || sidebarPinned) return
    clearSidebarHideTimer()
    sidebarHideTimerRef.current = setTimeout(() => {
      setSidebarOpen(false)
      sidebarHideTimerRef.current = null
    }, SIDEBAR_HIDE_DELAY_MS)
  }, [isDesktop, sidebarPinned, clearSidebarHideTimer, SIDEBAR_HIDE_DELAY_MS])

  useEffect(() => () => clearSidebarHideTimer(), [clearSidebarHideTimer])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const handleResize = () => {
      setIsDesktop(window.innerWidth >= DESKTOP_MIN_WIDTH)
    }

    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [DESKTOP_MIN_WIDTH])

  // Close language menu when clicking outside
  useEffect(() => {
    if (!langMenuOpen) return
    const handler = (e) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target)) {
        setLangMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [langMenuOpen])

  useEffect(() => {
    if (!notifOpen) return
    const handler = (e) => {
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target)) {
        setNotifOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [notifOpen])

  // Warm ERP/voucher chunks while the bell is open so a click opens instantly.
  useEffect(() => {
    if (!notifOpen) return
    prefetchTabChunk('erp')
    prefetchTabChunk('vouchers')
  }, [notifOpen])

  useEffect(() => {
    if (!accountMenuOpen) return
    const handler = (e) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target)) {
        setAccountMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [accountMenuOpen])

  useEffect(() => {
    if (!user) return undefined
    const tenant = user?.company || user?.tenant?.key || user?.tenant?.name
    let stop = () => {}
    let unsubscribeRelease = () => {}
    const connect = () => {
      markDashboardConnectionIssued('bell')
      stop = startUserNotifications({
        token,
        tenant,
        onConnect: () => markDashboardConnectionOpened('bell'),
        onNotification: (payload) => {
          const { title, msg, dotColor } = mapRealtimeNotificationPayload(payload)
          const chatTargetId = resolveChatTargetIdFromSocketPayload(payload)
          const erp = resolveRealtimeBellErpFields(payload)
          const data = payload?.data && typeof payload.data === 'object' ? payload.data : {}
          const stableId = String(payload?.id || data.notificationId || '').trim()
          const createdAt = payload?.timestamp
            ? new Date(payload.timestamp).getTime()
            : Date.now()
          setNotifications((prev) => mergeBellNotifications([
            {
              id: stableId || `rt-${Date.now()}-${Math.random().toString(16).slice(2)}`,
              type: String(payload?.type || ''),
              title,
              msg,
              time: 'Just now',
              createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
              read: false,
              dotColor,
              data,
              chatTargetId,
              erpTransactionId: erp.erpTransactionId,
              erpJumpSubTab: erp.erpJumpSubTab,
              erpTransactionType: erp.erpTransactionType,
              erpEnquiryAccountCode: erp.erpEnquiryAccountCode,
              erpJvJump: erp.erpJvJump,
              erpHomeJump: Boolean(erp.erpHomeJump),
            },
          ], prev))
        },
        onPresenceSnapshot: (ids) => {
          setOnlineUserIds(ids)
        },
        onPresenceUpdate: ({ userId, online }) => {
          applyPresenceUpdate({ userId, online })
        },
      }) || (() => {})
    }
    if (isLiveMetalRatesHeld()) {
      unsubscribeRelease = whenLiveMetalFetchSettled(connect)
    } else {
      connect()
    }
    return () => {
      unsubscribeRelease()
      stop?.()
      clearOnlineUserIds()
    }
  }, [token, user])

  useEffect(() => {
    if (!token || !user) return undefined
    const tenant = user?.company || user?.tenant?.key || user?.tenant?.name
    let stop = () => {}
    let unsubscribeRelease = () => {}
    const connect = () => {
      markDashboardConnectionIssued('live')
      stop = startProjectsSse({
        tenant,
        onReminderDue: (data) => {
          const title = data?.title || 'Task'
          setNotifications((prev) => mergeBellNotifications([
            {
              id: `rt-rem-${Date.now()}-${Math.random().toString(16).slice(2)}`,
              title: t('opsProjectsReminderToastTitle'),
              msg: `${t('opsProjectsReminderToastBody')} ${title}`,
              time: 'Just now',
              createdAt: Date.now(),
              read: false,
              dotColor: 'bg-amber-400',
              chatTargetId: null,
              erpTransactionId: null,
              erpJumpSubTab: null,
              erpTransactionType: null,
              erpEnquiryAccountCode: null,
            },
          ], prev))
        },
      }) || (() => {})
    }
    if (isLiveMetalRatesHeld()) {
      unsubscribeRelease = whenLiveMetalFetchSettled(connect)
    } else {
      connect()
    }
    return () => {
      unsubscribeRelease()
      stop?.()
    }
  }, [token, user, t])

  // Idle-time prefetch of likely next tabs (does not block first paint)
  useEffect(() => {
    if (!token) return undefined
    const likely = activeTab === 'overview'
      ? ['erp', 'chat', 'hr']
      : activeTab === 'erp'
        ? ['chat', 'overview']
        : ['overview', 'erp']
    const run = () => likely.forEach((id) => prefetchTabChunk(id))
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(run, { timeout: 2500 })
      return () => window.cancelIdleCallback?.(idleId)
    }
    const timer = window.setTimeout(run, 1500)
    return () => window.clearTimeout(timer)
  }, [token, activeTab])

  // Sync active tab from URL (back/forward, deep links)
  useEffect(() => {
    const parsed = parseDashboardUrl(searchParams.toString(), user)
    setActiveTab((prev) => (prev === parsed.activeTab ? prev : parsed.activeTab))
    setErpSubTab((prev) => (prev === parsed.erpSubTab ? prev : parsed.erpSubTab))
  }, [searchParams, user])

  // Keep ?tab= aligned with activeTab so module sub-tabs (?sub=) are not reset
  useEffect(() => {
    const tabInUrl = searchParams.get('tab')
    const expectedTab = activeTab === 'erp'
      ? buildDashboardTabParam({ tabId: 'erp', erpSub: erpSubTab })
      : activeTab
    if (!expectedTab || tabInUrl === expectedTab) return

    writeDashboardUrl({
      tabId: activeTab,
      erpSub: activeTab === 'erp' ? erpSubTab : undefined,
      sub: activeTab === 'erp' ? null : searchParams.get('sub'),
      replace: true,
    })
  }, [activeTab, erpSubTab, searchParams, writeDashboardUrl])

  const refreshBellInbox = useCallback(async () => {
    try {
      const data = await fetchNotificationsInbox(BELL_INBOX_MAX)
      const rows = Array.isArray(data?.notifications) ? data.notifications : []
      setNotifications((prev) => mergeBellNotifications(rows.map(mapInboxRowToBellItem), prev))
    } catch {
      /* keep live items if inbox fetch fails */
    }
  }, [])

  useEffect(() => {
    if (!token || !user) {
      setNotifications([])
      return undefined
    }
    void refreshBellInbox()
    return undefined
  }, [token, user, refreshBellInbox])

  useEffect(() => {
    if (!notifOpen) return
    void refreshBellInbox()
  }, [notifOpen, refreshBellInbox])

  const markBellItemRead = useCallback((id) => {
    setNotifications((prev) => prev.map((x) => (x.id === id ? { ...x, read: true } : x)))
    if (!isStableBellId(id)) return
    void markNotificationRead(id).catch(() => {})
  }, [])

  const handleMarkAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((x) => ({ ...x, read: true })))
    void markAllNotificationsRead().catch(() => {})
  }, [])

  const handleNotificationRowActivate = useCallback((n) => {
    // Re-resolve from stored type/data so older inbox rows still deep-link when possible.
    const inferredType = String(n?.type || '').trim()
      || (/^journal posted$/i.test(String(n?.title || '')) ? 'jv_posted' : '')
      || (isGoldPriceBellItem(n) ? 'gold_price_alert' : '')
    const resolved = resolveRealtimeBellErpFields({
      type: inferredType,
      data: {
        ...(n?.data && typeof n.data === 'object' ? n.data : {}),
        message: n?.msg,
        vocNo: n?.data?.vocNo || extractJvDocNo(n?.data || {}, n?.msg || ''),
      },
    })
    const chatTargetId = n?.chatTargetId
    const erpEnquiryAccountCode = n?.erpEnquiryAccountCode || resolved.erpEnquiryAccountCode
    const erpTransactionId = n?.erpTransactionId || resolved.erpTransactionId
    const erpJumpSubTab = n?.erpJumpSubTab || resolved.erpJumpSubTab
    const erpTransactionType = n?.erpTransactionType || resolved.erpTransactionType
    const erpJvJump = n?.erpJvJump || resolved.erpJvJump
    const erpHomeJump = Boolean(n?.erpHomeJump || resolved.erpHomeJump)

    if (chatTargetId) {
      markBellItemRead(n.id)
      setNotifOpen(false)
      navigateToTab('chat', { sub: null })
      setPendingChatOpenId(chatTargetId)
      setChatComposerFocusNonce((v) => v + 1)
      return
    }
    if (erpEnquiryAccountCode) {
      markBellItemRead(n.id)
      setNotifOpen(false)
      setPendingErpJumpTransactionId(null)
      setPendingErpVoucherJump(null)
      setPendingErpJvJump(null)
      setPendingErpEnquiryAccountCode(erpEnquiryAccountCode)
      prefetchTabChunk('erp')
      navigateToTab('erp', { erpSub: 'enquiry', sub: null })
      return
    }
    {
      const docNo = String(
        erpJvJump?.docNo
        || n?.data?.vocNo
        || extractJvDocNo(n?.data || {}, n?.msg || '')
        || '',
      ).trim()
      const isJvNotif = inferredType === 'jv_posted'
        || Boolean(erpJvJump?.ledgerId || erpJvJump?.referenceId || erpJvJump?.docNo)
        || /^journal posted$/i.test(String(n?.title || ''))
      if (isJvNotif && (docNo || erpJvJump?.ledgerId || erpJvJump?.referenceId)) {
        const amountMatch = String(n?.msg || '').match(/\$?\s*([\d,]+(?:\.\d+)?)\s*USD/i)
        const amount = amountMatch
          ? Number(String(amountMatch[1]).replace(/,/g, ''))
          : Number(n?.data?.amount || 0)
        markBellItemRead(n.id)
        setNotifOpen(false)
        setPendingErpJumpTransactionId(null)
        setPendingErpVoucherJump(null)
        setPendingErpEnquiryAccountCode(null)
        // Set jump before navigate so Ledger mounts with the pending open payload.
        setPendingErpJvJump({
          ledgerId: erpJvJump?.ledgerId || n?.data?.ledgerEntryId || null,
          referenceId: erpJvJump?.referenceId || n?.data?.referenceId || null,
          docNo: docNo || null,
          referenceType: erpJvJump?.referenceType || n?.data?.referenceType || 'journal',
          amount: Number.isFinite(amount) ? amount : null,
          _t: Date.now(),
        })
        navigateToTab('erp', { erpSub: 'ledger', sub: null })
        return
      }
    }
    if (erpTransactionId) {
      markBellItemRead(n.id)
      setNotifOpen(false)
      const sub = erpJumpSubTab === 'vouchers' ? 'vouchers' : 'transactions'
      const jumpAt = Date.now()
      setPendingErpEnquiryAccountCode(null)
      setPendingErpJvJump(null)
      if (sub === 'vouchers') {
        setPendingErpJumpTransactionId(null)
        setPendingErpVoucherJump({
          id: erpTransactionId,
          type: erpTransactionType || 'payment',
          _t: jumpAt,
        })
        prefetchTabChunk('vouchers')
      } else {
        setPendingErpVoucherJump(null)
        setPendingErpJumpTransactionId({ id: erpTransactionId, _t: jumpAt })
      }
      prefetchTabChunk('erp')
      navigateToTab('erp', { erpSub: sub, sub: null })
      return
    }
    if (erpHomeJump || erpJumpSubTab === 'dashboard' || erpJumpSubTab === 'reports') {
      markBellItemRead(n.id)
      setNotifOpen(false)
      navigateToTab('erp', { erpSub: erpJumpSubTab || 'dashboard', sub: null })
      setPendingErpJumpTransactionId(null)
      setPendingErpVoucherJump(null)
      setPendingErpEnquiryAccountCode(null)
      setPendingErpJvJump(null)
    }
  }, [navigateToTab, markBellItemRead])

  // Group nav items
  const orderGroup = (group) => {
    const items = navItems.filter(n => n.group === group)
    return navCustomizable ? applyItemOrder(items, navLayout.layout.items[group]) : items
  }
  const mainItems  = orderGroup('main')
  const adminItems = orderGroup('admin')
  const deptItems  = orderGroup('departments')
  const erpItems   = orderGroup('erp')

  const handleLogout = () => { logout(); navigate('/login') }
  const languageCode = (langMeta?.code || 'en').toUpperCase()
  const accountRoleLabel = user?.role === 'super_admin'
    ? t('superAdmin')
    : (user?.role || 'user').replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())

  // Find current tab label (ERP uses sub-tab ids in the sidebar)
  const currentTab = activeTab === 'erp'
    ? navItems.find((n) => n.group === 'erp' && n.erpSub === erpSubTab)
    : navItems.find((n) => n.id === activeTab)

  return (
    <LiveMetalRatesProvider token={token} tenant={branding.key} enabled={metalRatesEnabled}>
    <AppShell
      sidebar={(
      <>
      <AppSidebar
        branding={branding}
        t={t}
        isRTL={isRTL}
        isDesktop={isDesktop}
        sidebarOpen={sidebarOpen}
        mainItems={mainItems}
        adminItems={adminItems}
        deptItems={deptItems}
        erpItems={erpItems}
        adminOpen={adminOpen}
        setAdminOpen={setAdminOpen}
        deptOpen={deptOpen}
        setDeptOpen={setDeptOpen}
        erpOpen={erpOpen}
        setErpOpen={setErpOpen}
        activeTab={activeTab}
        erpSubTab={erpSubTab}
        buildNavHref={buildNavHref}
        sidebarLinkAfterClick={sidebarLinkAfterClick}
        prefetchTabChunk={prefetchTabChunk}
        onLogout={handleLogout}
        onModuleNavigate={(tabId) => navigateToTab(tabId)}
        onErpNavigate={(erpSub) => navigateToTab('erp', { erpSub, sub: null })}
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        customizable={navCustomizable}
        navLayout={navCustomizable ? navLayout : null}
        workspaceOpen={workspaceOpen}
        setWorkspaceOpen={setWorkspaceOpen}
        isFavorite={isFavorite}
        onToggleFavorite={toggleFavorite}
      />
      {isDesktop && !sidebarOpen ? (
        <div
          aria-hidden="true"
          onMouseEnter={openSidebarFromEdge}
          style={{
            position: 'fixed',
            top: 0,
            bottom: 0,
            width: SIDEBAR_EDGE_PX,
            zIndex: 45,
            ...(isRTL ? { right: 0 } : { left: 0 }),
          }}
        />
      ) : null}
      </>
      )}
      overlay={(
      <>
      {/* Mobile overlay */}
      {sidebarOpen && !isDesktop && (
        <div className="fixed inset-0 z-40 lg:hidden"
          style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(2px)' }}
          onClick={closeSidebar} />
      )}
      </>
      )}
      main={(
      <div
        className="app-main flex-1 w-full h-full flex flex-col min-w-0 transition-all duration-300"
        style={isDesktop && sidebarOpen
          ? (isRTL
              ? { marginRight: DESKTOP_SIDEBAR_WIDTH }
              : { marginLeft: DESKTOP_SIDEBAR_WIDTH })
          : undefined}
      >

        {/* Top header bar */}
        <header className="topbar sticky top-0 z-30 flex-shrink-0">
          <div className="flex w-full items-center justify-between gap-3 min-w-0 overflow-visible">
            <div className="flex items-center gap-2.5 flex-shrink-0 min-w-0">
              {/* Hamburger */}
              <button
                type="button"
                onClick={toggleSidebar}
                className="topbar-icon-btn"
                aria-label={sidebarOpen ? t('hideSidebar') : t('showSidebar')}
                title={sidebarOpen ? t('hideSidebar') : t('showSidebar')}
                style={{ color: 'var(--text-secondary)' }}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>

              {/* Breadcrumb */}
              <div className="min-w-0">
                <h1 className="topbar-title">
                  {currentTab?.label || t('dashboard')}
                </h1>
                <p className="topbar-subtitle hidden sm:block">
                  {branding.displayName} | {new Date().toLocaleDateString(
                    ({ en: 'en-GB', ar: 'ar', uz: 'uz-UZ', ru: 'ru-RU' })[langMeta?.code] || 'en-GB',
                    { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
                  )}
                </p>
              </div>
            </div>

            {/* Right side of header: tenant metal tickers sit here before notif / language / user */}
            <div className="flex items-center justify-end gap-2 flex-nowrap flex-shrink-0 min-w-0 overflow-visible">
              {showMetalTickers && (
                <div className="hidden md:flex items-center shrink min-w-0 overflow-x-auto">
                  <TopbarMetalTickers />
                </div>
              )}
              {!showMetalTickers && <BuildInfoBadge className="hidden md:inline-flex" />}

              {activeTab === 'overview' ? (
                <button
                  type="button"
                  className="topbar-icon-btn"
                  aria-label={t('searchWorkspace')}
                  onClick={() => overviewSearchOpenerRef.current?.()}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14z" />
                  </svg>
                </button>
              ) : null}

              <FavoritesMenu
                navItems={navItems}
                favorites={navFavorites}
                recent={navRecent}
                onToggleFavorite={toggleFavorite}
                onReorderFavorites={reorderFavoriteIds}
                onClearRecent={clearRecentHistory}
                onNavigateToTab={navigateToTab}
              />

              {/* Read-only badge */}
              {perms.isReadOnly && (
                <span className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
                  style={{ background: 'rgba(96,165,250,0.08)', border: '1px solid rgba(96,165,250,0.2)', color: '#60a5fa' }}>
                  🔒 {t('readOnly')}
                </span>
              )}

              {/* Notification dropdown */}
              <div className="relative" ref={notifMenuRef}>
                <button
                  type="button"
                  aria-label={t('notifications')}
                  aria-expanded={notifOpen}
                  onClick={() => setNotifOpen(v => !v)}
                  className="topbar-icon-btn relative"
                  style={{
                    background: notifOpen ? 'var(--brand-soft)' : undefined,
                    borderColor: notifOpen ? 'var(--brand-border)' : undefined,
                    color: 'var(--text-secondary)',
                  }}>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2c0 .53-.21 1.04-.59 1.41L4 17h5m6 0a3 3 0 11-6 0m6 0H9" />
                  </svg>
                  {notifUnreadCount > 0 && (
                    <span style={{ position: 'absolute', top: -4, right: -4, minWidth: 15, height: 15, borderRadius: 999, background: '#ef4444', color: '#fff', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px', fontWeight: 700 }}>
                      {notifUnreadCount > 99 ? '99+' : notifUnreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div
                    className="topbar-dropdown absolute mt-2 rounded-2xl shadow-2xl"
                    style={{
                      right: 0,
                      top: '100%',
                      width: 'min(380px, calc(100vw - 1.5rem))',
                      maxHeight: 'min(70vh, 480px)',
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden',
                      zIndex: 9999,
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      boxShadow: '0 18px 40px rgba(15, 23, 42, 0.16)',
                    }}>
                    <div
                      className="flex shrink-0 items-center justify-between gap-3"
                      style={{
                        padding: '14px 16px 12px',
                        borderBottom: '1px solid #e2e8f0',
                        background: '#f8fafc',
                      }}
                    >
                      <span className="text-sm font-bold" style={{ color: '#0f172a' }}>{t('notifications')}</span>
                      {notifUnreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllNotificationsRead}
                          className="text-[11px] font-semibold"
                          style={{
                            color: 'var(--brand-primary)',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '4px 6px',
                            borderRadius: 8,
                          }}
                        >
                          {t('markAllRead')}
                        </button>
                      )}
                    </div>
                    <div style={{ overflowY: 'auto', overflowX: 'hidden', minHeight: 0, flex: 1, padding: '6px 8px 10px' }}>
                      {notifications.length === 0 ? (
                        <div style={{ padding: '18px 12px', fontSize: 12, color: '#64748b', textAlign: 'center' }}>
                          {t('noNotificationsYet')}
                        </div>
                      ) : notifications.map((n) => {
                        const actionable = Boolean(
                          n.chatTargetId
                          || n.erpTransactionId
                          || n.erpEnquiryAccountCode
                          || n.erpJvJump?.ledgerId
                          || n.erpJvJump?.referenceId
                          || n.erpJvJump?.docNo
                          || n.erpHomeJump
                          || n.erpJumpSubTab === 'dashboard'
                          || n.erpJumpSubTab === 'reports'
                          || n.type === 'jv_posted'
                          || n.type === 'gold_price_alert'
                          || (String(n.title || '').toLowerCase() === 'nexa' && /^gold\b/i.test(String(n.msg || '')))
                          || /^journal posted$/i.test(String(n.title || '')),
                        )
                        return (
                        <div
                          key={n.id}
                          role={actionable ? 'button' : undefined}
                          tabIndex={actionable ? 0 : undefined}
                          onClick={() => { if (actionable) handleNotificationRowActivate(n) }}
                          onKeyDown={(e) => {
                            if (!actionable) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              handleNotificationRowActivate(n)
                            }
                          }}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '8px minmax(0, 1fr)',
                            gap: '10px',
                            alignItems: 'start',
                            padding: '10px 12px',
                            marginBottom: 4,
                            borderRadius: 12,
                            background: n.read ? '#ffffff' : '#fff7ed',
                            border: n.read ? '1px solid transparent' : '1px solid #ffedd5',
                            cursor: actionable ? 'pointer' : 'default',
                            opacity: n.read ? 0.88 : 1,
                            boxSizing: 'border-box',
                            width: '100%',
                            maxWidth: '100%',
                          }}
                          onMouseEnter={(e) => {
                            if (actionable) e.currentTarget.style.background = n.read ? '#f8fafc' : '#ffedd5'
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = n.read ? '#ffffff' : '#fff7ed'
                          }}
                        >
                          <span
                            aria-hidden
                            style={{
                              width: 8,
                              height: 8,
                              marginTop: 5,
                              borderRadius: 999,
                              background: n.read ? '#cbd5e1' : 'var(--brand-primary, #F4510B)',
                              flexShrink: 0,
                            }}
                          />
                          <div style={{ minWidth: 0, maxWidth: '100%' }}>
                            <p
                              className="m-0"
                              style={{
                                fontSize: 13,
                                fontWeight: 700,
                                color: '#0f172a',
                                lineHeight: 1.35,
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word',
                              }}
                            >
                              {n.title}
                            </p>
                            {n.msg ? (
                              <p
                                className="m-0"
                                title={n.msg}
                                style={{
                                  marginTop: 4,
                                  fontSize: 12,
                                  color: '#475569',
                                  lineHeight: 1.45,
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {n.msg}
                              </p>
                            ) : null}
                            <p
                              className="m-0"
                              style={{
                                marginTop: 6,
                                fontSize: 11,
                                fontWeight: 600,
                                color: '#94a3b8',
                              }}
                            >
                              {n.time}
                            </p>
                          </div>
                        </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Language switcher */}
              <div className="relative shrink-0 overflow-visible" ref={langMenuRef}>
                <button
                  onClick={() => setLangMenuOpen(v => !v)}
                  title={t('language')}
                  className="topbar-pill text-xs transition-all"
                  style={{
                    background: langMenuOpen ? 'var(--brand-soft)' : '#fff',
                    borderColor: langMenuOpen ? 'var(--brand-border)' : undefined,
                    color: 'var(--text-secondary)',
                  }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ opacity: 0.85 }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 12h18M12 3a15.3 15.3 0 014 9 15.3 15.3 0 01-4 9 15.3 15.3 0 01-4-9 15.3 15.3 0 014-9zM3 12a9 9 0 019-9 9 9 0 019 9 9 9 0 01-9 9 9 9 0 01-9-9z" />
                  </svg>
                  <span className="hidden sm:inline font-semibold" style={{ fontSize: 11 }}>{languageCode} {langMeta.nativeLabel}</span>
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" style={{ opacity: 0.5, marginTop: 1 }}>
                    <path d="M1 3l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </button>

                {langMenuOpen && (
                  <div
                    className="topbar-dropdown absolute mt-1 py-1 px-1 rounded-xl shadow-2xl"
                    style={{
                      [isRTL ? 'left' : 'right']: 0,
                      top: '100%',
                      minWidth: 170,
                      zIndex: 9999,
                    }}>
                    {LANGUAGES.map(lang => (
                      <button
                        key={lang.code}
                        onClick={() => { switchLanguage(lang.code); setLangMenuOpen(false) }}
                        className="topbar-dropdown-item min-w-0 transition-all"
                        style={{
                          color: lang.code === langMeta.code ? 'var(--brand-primary)' : 'var(--text-secondary)',
                          background: lang.code === langMeta.code ? 'var(--brand-soft)' : 'transparent',
                          fontWeight: lang.code === langMeta.code ? 600 : 400,
                          textAlign: isRTL ? 'right' : 'left',
                        }}
                        onMouseEnter={e => { if (lang.code !== langMeta.code) e.currentTarget.style.background = 'var(--brand-soft)' }}
                        onMouseLeave={e => { if (lang.code !== langMeta.code) e.currentTarget.style.background = 'transparent' }}>
                        <span
                          style={{
                            width: 28,
                            flexShrink: 0,
                            textAlign: 'center',
                            fontSize: 11,
                            fontWeight: 700,
                            color: 'var(--text-muted)',
                            letterSpacing: '0.02em',
                          }}>
                          {lang.regionCode}
                        </span>
                        <span style={{ flex: 1, minWidth: 0 }}>{lang.nativeLabel}</span>
                        {lang.code === langMeta.code && (
                          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0 }}>
                            <path d="M2 7l3.5 3.5L12 3" stroke="var(--brand-primary)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Account dropdown */}
              <div className="relative shrink-0 overflow-visible" ref={accountMenuRef}>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  className={`topbar-pill topbar-account-pill${accountMenuOpen ? ' is-open' : ''}`}
                >
                  <span className="topbar-account-avatar" aria-hidden>
                    {user?.name?.[0]?.toUpperCase() || 'U'}
                  </span>
                  <span className="topbar-account-meta">
                    <span className="topbar-account-name">{user?.name || 'Account'}</span>
                    <span className="topbar-account-role">{accountRoleLabel}</span>
                  </span>
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" className="topbar-account-chevron" aria-hidden>
                    <path d="M1 3l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>

                {accountMenuOpen && (
                  <div className="topbar-dropdown topbar-account-menu absolute" role="menu">
                    <div className="topbar-account-menu__head">
                      <span className="topbar-account-menu__avatar" aria-hidden>
                        {user?.name?.[0]?.toUpperCase() || 'U'}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <p className="topbar-account-menu__title">{user?.name}</p>
                        <p className="topbar-account-menu__sub">{branding.displayName}</p>
                        <span className="topbar-account-menu__badge">{accountRoleLabel}</span>
                      </div>
                    </div>
                    <div className="topbar-account-menu__actions">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setAccountMenuOpen(false); setChangePasswordOpen(true) }}
                        className="topbar-account-menu__item"
                      >
                        <span className="topbar-account-menu__item-ico" aria-hidden>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                            <rect x="5" y="11" width="14" height="10" rx="2" />
                            <path d="M8 11V8a4 4 0 018 0v3" strokeLinecap="round" />
                          </svg>
                        </span>
                        Change password
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setAccountMenuOpen(false); handleLogout() }}
                        className="topbar-account-menu__item topbar-account-menu__item--danger"
                      >
                        <span className="topbar-account-menu__item-ico" aria-hidden>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" strokeLinecap="round" />
                            <path d="M16 17l5-5-5-5M21 12H9" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                        {t('signOut')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

            </div>
          </div>
        </header>

        {/* Page content — 1.5rem inset matches ERP module padding; chat stays full-bleed inside scroll area */}
        <main
          className={`flex-1 flex flex-col min-h-0 ${activeTab === 'chat' ? 'overflow-hidden' : 'overflow-y-auto'}`}
          style={{ background: 'var(--bg-base)', color: 'var(--text-primary)' }}
        >
          {visitedKeepAliveTabs.has('overview') && (
            <div
              className="flex-1 min-h-0"
              style={{
                display: activeTab === 'overview' ? 'flex' : 'none',
                flexDirection: 'column',
                padding: '1.5rem',
                boxSizing: 'border-box',
              }}
              aria-hidden={activeTab !== 'overview'}
            >
              {renderTabContent('overview', navigateToTab, buildTabHref, setChatUnread, erpSubTab, chatTabRealtimeProps, erpTabRealtimeProps, tabRenderOptions)}
            </div>
          )}
          {visitedKeepAliveTabs.has('erp') && (
            <div
              className="flex-1 min-h-0"
              style={{
                display: activeTab === 'erp' ? 'flex' : 'none',
                flexDirection: 'column',
                padding: '1.5rem',
                boxSizing: 'border-box',
              }}
              aria-hidden={activeTab !== 'erp'}
            >
              {renderTabContent('erp', navigateToTab, buildTabHref, setChatUnread, erpSubTab, chatTabRealtimeProps, erpTabRealtimeProps, tabRenderOptions)}
            </div>
          )}
          {activeTab !== 'overview' && activeTab !== 'erp' && (
            activeTab === 'chat' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                {renderTabContent(activeTab, navigateToTab, buildTabHref, setChatUnread, erpSubTab, chatTabRealtimeProps, erpTabRealtimeProps, tabRenderOptions)}
              </div>
            ) : (
              <div className="flex-1 min-h-0" style={{ padding: '1.5rem', boxSizing: 'border-box' }}>
                {renderTabContent(activeTab, navigateToTab, buildTabHref, setChatUnread, erpSubTab, chatTabRealtimeProps, erpTabRealtimeProps, tabRenderOptions)}
              </div>
            )
          )}
        </main>

      </div>
      )}
    />
    {changePasswordOpen && (
      <ChangePasswordModal
        onClose={() => setChangePasswordOpen(false)}
        onSuccess={() => {
          setPasswordChangeNotice('Password updated.')
          window.setTimeout(() => setPasswordChangeNotice(''), 3500)
        }}
      />
    )}
    {passwordChangeNotice ? (
      <div
        role="status"
        style={{
          position: 'fixed',
          right: 16,
          bottom: 16,
          zIndex: 10001,
          background: '#065F46',
          color: '#fff',
          padding: '10px 14px',
          borderRadius: 10,
          fontSize: 13,
          fontWeight: 700,
          boxShadow: '0 8px 20px rgba(15,23,42,0.25)',
        }}
      >
        {passwordChangeNotice}
      </div>
    ) : null}
    </LiveMetalRatesProvider>
  )
}

export default Dashboard
