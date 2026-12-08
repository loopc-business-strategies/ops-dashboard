export type ErpDashWidgetId =
  | 'bank'
  | 'inventoryReport'
  | 'expenses'
  | 'expenseReport'
  | 'margins'
  | 'netting'
  | 'volume'
  | 'production'

export type ErpDashWidgetMeta = {
  id: ErpDashWidgetId
  /** i18n key in mobile locales */
  labelKey: string
  icon: string
}

/**
 * Home dashboard order (no AP/AR, no expense report — detail is on Transactions):
 * bank → inventory → expenses → margins → netting → volume → production
 */
export const ERP_DASH_WIDGETS: ErpDashWidgetMeta[] = [
  { id: 'bank', labelKey: 'widgetBank', icon: '🏦' },
  { id: 'inventoryReport', labelKey: 'widgetInventoryReport', icon: '📦' },
  { id: 'expenses', labelKey: 'widgetExpenses', icon: '📋' },
  { id: 'margins', labelKey: 'widgetMargins', icon: '📊' },
  { id: 'netting', labelKey: 'widgetNetting', icon: '📌' },
  { id: 'volume', labelKey: 'widgetVolume', icon: '📈' },
  { id: 'production', labelKey: 'widgetProduction', icon: '🏭' },
]
