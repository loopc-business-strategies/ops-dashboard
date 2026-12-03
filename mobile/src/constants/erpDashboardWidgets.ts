export type ErpDashWidgetId =
  | 'bank'
  | 'expenses'
  | 'expenseReport'
  | 'margins'
  | 'fixing'
  | 'volume'

export type ErpDashWidgetMeta = {
  id: ErpDashWidgetId
  label: string
  icon: string
}

/** Home dashboard order: bank/cash → expenses → expense report → margins → net position → other. */
export const ERP_DASH_WIDGETS: ErpDashWidgetMeta[] = [
  { id: 'bank', label: 'Bank & Cash Balances', icon: '🏦' },
  { id: 'expenses', label: 'Expenses', icon: '📋' },
  { id: 'expenseReport', label: 'Expense Report', icon: '🧾' },
  { id: 'margins', label: 'Customer & Supplier Margins', icon: '📊' },
  { id: 'fixing', label: 'Net Position', icon: '📌' },
  { id: 'volume', label: 'Total Volume Traded', icon: '📦' },
]
