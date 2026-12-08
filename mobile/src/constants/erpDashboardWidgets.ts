export type ErpDashWidgetId =
  | 'bank'
  | 'inventoryReport'
  | 'expenses'
  | 'expenseReport'
  | 'margins'
  | 'netting'
  | 'volume'

export type ErpDashWidgetMeta = {
  id: ErpDashWidgetId
  /** i18n key in mobile locales */
  labelKey: string
  icon: string
}

/**
 * Home dashboard order (no AP/AR):
 * 1 bank/cash → 2 inventory report → 3 expenses → 4 expense report → 5 margins → 6 net position → 7 volume
 */
export const ERP_DASH_WIDGETS: ErpDashWidgetMeta[] = [
  { id: 'bank', labelKey: 'widgetBank', icon: '🏦' },
  { id: 'inventoryReport', labelKey: 'widgetInventoryReport', icon: '📦' },
  { id: 'expenses', labelKey: 'widgetExpenses', icon: '📋' },
  { id: 'expenseReport', labelKey: 'widgetExpenseReport', icon: '🧾' },
  { id: 'margins', labelKey: 'widgetMargins', icon: '📊' },
  { id: 'netting', labelKey: 'widgetNetting', icon: '📌' },
  { id: 'volume', labelKey: 'widgetVolume', icon: '📈' },
]
