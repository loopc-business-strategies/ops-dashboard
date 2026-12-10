import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { render, screen, fireEvent } from '@testing-library/react'
import Dashboard from '../pages/Dashboard'

const useAuthMock = vi.fn()
const usePermissionsMock = vi.fn()
const useLanguageMock = vi.fn()

const notifSocket = { onNotification: null }

vi.mock('../utils/realtimeSocket', () => ({
  startUserNotifications: (opts) => {
    notifSocket.onNotification = opts.onNotification
    return () => {
      notifSocket.onNotification = null
    }
  },
  startProjectsSse: () => () => {},
}))

vi.mock('../context/LiveMetalRatesContext', () => ({
  LiveMetalRatesProvider: ({ children }) => <>{children}</>,
}))

vi.mock('../components/TopbarMetalTickers', () => ({
  default: () => null,
}))

vi.mock('../context/AuthContext', () => ({
  useAuth: () => useAuthMock(),
}))

vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => usePermissionsMock(),
}))

vi.mock('../context/LanguageContext', () => ({
  LANGUAGES: [
    { code: 'en', nativeLabel: 'English', flag: 'EN' },
    { code: 'ar', nativeLabel: 'Arabic', flag: 'AR' },
  ],
  useLanguage: () => useLanguageMock(),
}))

vi.mock('../components/BuildInfoBadge', () => ({
  default: () => <div>build-info</div>,
}))

vi.mock('../components/tabs/OverviewTab', () => ({
  default: ({ onNavigate, buildTabHref }) => (
    <div>
      <div>overview-tab</div>
      {buildTabHref ? (
        <a
          href={buildTabHref('finance')}
          onClick={(event) => {
            event.preventDefault()
            onNavigate?.('finance')
          }}
        >
          Revenue
        </a>
      ) : null}
    </div>
  ),
}))
vi.mock('../components/tabs/AdminTab', () => ({
  default: () => <div>admin-tab</div>,
}))
vi.mock('../components/tabs/HRTab', () => ({
  default: () => <div>hr-tab</div>,
}))
vi.mock('../components/tabs/FinanceTab', () => ({
  default: () => <div>finance-tab</div>,
}))
vi.mock('../components/tabs/ProductionNewTab', () => ({
  default: () => <div>production-new-tab</div>,
}))
vi.mock('../components/tabs/ChatTab', () => ({
  default: () => <div>chat-tab</div>,
}))
vi.mock('../components/tabs/TrainingTab', () => ({
  default: () => <div>training-tab</div>,
}))
vi.mock('../components/tabs/OperationsTab', () => ({
  default: () => <div>operations-tab</div>,
}))
vi.mock('../components/tabs/SalesTab', () => ({
  default: () => <div>sales-tab</div>,
}))
vi.mock('../components/tabs/ComplianceTab', () => ({
  default: () => <div>compliance-tab</div>,
}))
vi.mock('../components/tabs/ProcurementPlusTab', () => ({
  default: () => <div>procurement-plus-tab</div>,
}))
vi.mock('../components/tabs/PlaceholderTab', () => ({
  default: ({ title, description }) => (
    <div>{`placeholder-tab:${title || ''}:${description || ''}`}</div>
  ),
}))
vi.mock('../components/tabs/ERPTab', () => ({
  default: ({ focusTab, jumpToTransactionId }) => {
    const jumpId =
      jumpToTransactionId && typeof jumpToTransactionId === 'object'
        ? jumpToTransactionId.id
        : jumpToTransactionId
    return (
      <div>
        {`erp-tab-focus:${focusTab}`}
        {jumpId ? `|jump:${jumpId}` : ''}
      </div>
    )
  },
}))

function renderDashboard(initialEntry = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Dashboard />
    </MemoryRouter>
  )
}

describe('Dashboard navigation behavior', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'mg', _id: '507f1f77bcf86cd799439011' },
      company: 'mg',
      token: 'test-token',
      logout: vi.fn(),
    })

    usePermissionsMock.mockReturnValue({
      canViewModule: () => true,
      canViewERP: true,
      isReadOnly: false,
      isSuperAdmin: true,
      isManagement: false,
    })

    useLanguageMock.mockReturnValue({
      t: (key) => {
        const map = {
          overview: 'Overview',
          chat: 'Chat',
          admin: 'Admin',
          hr: 'HR',
          compliance: 'Compliance',
          production: 'Production',
          productionDashboard: 'Production Dashboard',
          finance: 'Finance',
          sales: 'Sales',
          operations: 'Operations',
          training: 'Training',
          adminSection: 'Admin',
          departments: 'Departments',
          comingSoon: 'Coming Soon',
          erp: 'ERP',
          dashboard: 'Dashboard',
          signOut: 'Sign out',
          controlSystem: 'Control System',
          language: 'Language',
          superAdmin: 'Super Admin',
          moduleUnderConstruction: 'Module Under Construction',
          plannedSections: 'Planned Sections',
          builtAsRequired: 'This section will be built as requirements are confirmed.',
          workspace: 'Workspace',
          modules: 'Modules',
          masterSettings: 'Master Settings',
          procurementPlus: 'Procurement Plus',
          customizeSidebar: 'Customize sidebar',
          resetToDefault: 'Reset to default',
          settings: 'Settings',
          saving: 'Saving...',
          done: 'Done',
          notifications: 'Notifications',
          noNotificationsYet: 'No notifications yet.',
          erpDashboard: 'Dashboard',
          erpAccounts: 'Accounts',
          erpMappings: 'Mappings',
          erpCurrencyMaster: 'Currency Master',
          erpAccountSummary: 'Account Summary',
          erpCustomers: 'Customers',
          erpCustomerMargin: 'Customer Margin',
          erpSupplierMargin: 'Supplier Margin',
          erpLedger: 'Ledger',
          erpPeriodClosing: 'Period Closing',
          erpTransactions: 'Transactions',
          erpReports: 'Reports',
          erpVendors: 'Vendors',
          erpInventory: 'Inventory',
          erpVouchers: 'Vouchers',
          erpDirectDeals: 'Fixing Deals',
          erpNetPosition: 'Net Position',
        }
        return map[key] || key
      },
      isRTL: false,
      switchLanguage: vi.fn(),
      langMeta: { code: 'en', nativeLabel: 'English', flag: 'EN' },
    })
  })

  it('renders overview tab by default', async () => {
    renderDashboard()
    expect(await screen.findByText('overview-tab')).toBeTruthy()
  })

  it('sidebar ERP ledger link navigates in the same tab', async () => {
    renderDashboard()

    const ledgerLink = await screen.findByRole('link', { name: 'Ledger' })
    expect(ledgerLink.getAttribute('href')).toContain('tab=erp-ledger')
    expect(ledgerLink.getAttribute('target')).toBeNull()

    fireEvent.click(ledgerLink)
    expect(await screen.findByText('erp-tab-focus:ledger')).toBeTruthy()
  })

  it('sidebar department link navigates in the same tab', async () => {
    renderDashboard()

    const hrLink = await screen.findByRole('link', { name: 'HR' })
    expect(hrLink.getAttribute('href')).toContain('tab=hr')
    expect(hrLink.getAttribute('target')).toBeNull()

    fireEvent.click(hrLink)
    expect(await screen.findByText('hr-tab')).toBeTruthy()
  })

  it('sidebar chat link navigates in the same tab', async () => {
    renderDashboard()

    const chatLink = await screen.findByRole('link', { name: 'Chat' })
    expect(chatLink.getAttribute('href')).toContain('tab=chat')
    expect(chatLink.getAttribute('target')).toBeNull()

    fireEvent.click(chatLink)
    expect(await screen.findByText('chat-tab')).toBeTruthy()
  })

  it('shows Master Settings in MG tenant sidebar', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'mg', _id: '507f1f77bcf86cd799439011' },
      company: 'mg',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()
    expect(await screen.findByRole('link', { name: 'Master Settings' })).toBeTruthy()
  })

  it('shows Master Settings in CG tenant sidebar', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'cg', _id: '507f1f77bcf86cd799439011' },
      company: 'cg',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()
    expect(await screen.findByRole('link', { name: 'Master Settings' })).toBeTruthy()
  })

  it('shows Master Settings in LOOPC tenant sidebar', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'loopc', _id: '507f1f77bcf86cd799439011' },
      company: 'loopc',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()
    expect(await screen.findByRole('link', { name: 'Master Settings' })).toBeTruthy()
  })

  it('shows Master Settings in VB tenant sidebar', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'vb', _id: '507f1f77bcf86cd799439011' },
      company: 'vb',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()
    expect(await screen.findByRole('link', { name: 'Master Settings' })).toBeTruthy()
  })

  it('VB shows Departments Coming Soon instead of HR modules', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'vb', _id: '507f1f77bcf86cd799439011' },
      company: 'vb',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()

    const departmentsLink = await screen.findByRole('link', { name: 'Departments' })
    expect(departmentsLink.getAttribute('href')).toContain('tab=departments')
    expect(screen.queryByRole('link', { name: 'HR' })).toBeNull()

    fireEvent.click(departmentsLink)
    expect(await screen.findByText('placeholder-tab:Departments:Coming Soon')).toBeTruthy()
  })

  it('VB shows Chat, Operations, and Production as Coming Soon', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'vb', _id: '507f1f77bcf86cd799439011' },
      company: 'vb',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard()

    expect(await screen.findByRole('link', { name: 'Chat' })).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Operations' })).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Production Dashboard' })).toBeTruthy()

    const chatLink = screen.getByRole('link', { name: 'Chat' })
    fireEvent.click(chatLink)
    expect(await screen.findByText('placeholder-tab:Chat:Coming Soon')).toBeTruthy()

    const operationsLink = screen.getByRole('link', { name: 'Operations' })
    fireEvent.click(operationsLink)
    expect(await screen.findByText('placeholder-tab:Operations:Coming Soon')).toBeTruthy()
  })

  it('VB Production Dashboard deep link is Coming Soon', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'vb', _id: '507f1f77bcf86cd799439011' },
      company: 'vb',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard('/dashboard?tab=production-new')
    expect(await screen.findByText('placeholder-tab:Production Dashboard:Coming Soon')).toBeTruthy()
  })

  it('VB redirects HR deep link away from real department modules', async () => {
    useAuthMock.mockReturnValue({
      user: { name: 'Nan', role: 'super_admin', company: 'vb', _id: '507f1f77bcf86cd799439011' },
      company: 'vb',
      token: 'test-token',
      logout: vi.fn(),
    })
    renderDashboard('/dashboard?tab=hr')
    expect(screen.queryByText('hr-tab')).toBeNull()
    expect(await screen.findByText('placeholder-tab:Departments:Coming Soon')).toBeTruthy()
  })

  it('loads ERP supplier margin from URL deep link', async () => {
    renderDashboard('/dashboard?tab=erp-supplier-margin')
    expect(await screen.findByText('erp-tab-focus:supplier-margin')).toBeTruthy()
  })

  it('loads HR tab from URL deep link', async () => {
    renderDashboard('/dashboard?tab=hr&sub=labour_law')
    expect(await screen.findByText('hr-tab')).toBeTruthy()
  })

  it('loads Account Summary from URL deep link with account param', async () => {
    renderDashboard('/dashboard?tab=erp-enquiry&account=1000&view=statement')
    expect(await screen.findByText('erp-tab-focus:enquiry')).toBeTruthy()
  })

  it('overview finance KPI link includes tab query for open in new tab', async () => {
    renderDashboard()
    await screen.findByText('overview-tab')

    const financeLink = screen.getByRole('link', { name: /Revenue/i })
    expect(financeLink.getAttribute('href')).toContain('tab=finance')
    fireEvent.click(financeLink)

    expect(await screen.findByText('finance-tab')).toBeTruthy()
  })

  it('bell lists chat notification and opens Chat tab when row is clicked', async () => {
    renderDashboard()
    await screen.findByText('overview-tab')

    const senderId = '507f1f77bcf86cd799439012'
    notifSocket.onNotification?.({
      type: 'chat_message',
      data: {
        channelType: 'dm',
        senderId,
        senderName: 'Alex',
        message: 'Hello there',
      },
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }))
    expect(await screen.findByText('Message from Alex')).toBeTruthy()

    fireEvent.click(screen.getByText('Hello there'))
    expect(await screen.findByText('chat-tab')).toBeTruthy()
  })

  it('bell transaction mention opens ERP transactions with jump id', async () => {
    renderDashboard()
    await screen.findByText('overview-tab')

    const txId = '507f1f77bcf86cd799439099'
    notifSocket.onNotification?.({
      type: 'transaction_chat_mention',
      data: {
        transactionId: txId,
        message: '@you fix this',
        senderName: 'Alex',
      },
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }))
    fireEvent.click(screen.getByText('Transaction chat mention'))

    expect(await screen.findByText(`erp-tab-focus:transactions|jump:${txId}`)).toBeTruthy()
  })
})
