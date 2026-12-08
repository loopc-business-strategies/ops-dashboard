import type { InventoryReportGroup } from '@/src/utils/inventoryReportHelpers'
import { formatInventoryQty } from '@/src/utils/inventoryReportHelpers'

export type InventoryExportPayload = {
  fileBase: string
  itemCount: number
  /** Excel-friendly CSV (opens in Excel / Sheets). */
  csv: string
  /** Readable plain-text report for Share sheets. */
  text: string
}

function csvCell(value: string | number) {
  const raw = String(value ?? '')
  if (/[",\n\r]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`
  return raw
}

/**
 * Build inventory export in the same shape as web Inventory Report
 * (category sections + Item / PCS / Gross / Purity / Pure).
 */
export function buildInventoryExportPayload(
  groups: InventoryReportGroup[] | undefined | null,
  labels?: {
    title?: string
    generated?: string
    groupedBy?: string
    item?: string
    pcs?: string
    gross?: string
    purity?: string
    pure?: string
    total?: string
  },
): InventoryExportPayload | null {
  const list = Array.isArray(groups) ? groups : []
  if (!list.length) return null

  const stamp = new Date().toISOString().slice(0, 10)
  const title = labels?.title || 'Inventory Report'
  const generatedLabel = labels?.generated || 'Generated'
  const groupedBy = labels?.groupedBy || 'Grouped by metal category'
  const header = [
    labels?.item || 'Item',
    labels?.pcs || 'PCS',
    labels?.gross || 'Gross Qty',
    labels?.purity || 'Purity',
    labels?.pure || 'Pure Qty',
  ]
  const totalLabel = labels?.total || 'TOTAL'
  const generatedAt = new Date().toLocaleString()

  const csvRows: string[][] = [
    [title],
    [generatedLabel, generatedAt],
    [groupedBy],
    [],
    header,
  ]
  const textLines: string[] = [
    title,
    `${generatedLabel}: ${generatedAt}`,
    groupedBy,
    '',
  ]

  let itemCount = 0
  for (const group of list) {
    const category = group.metal || group.metalKey || 'Unmapped'
    csvRows.push([category, '', '', '', ''])
    textLines.push(`## ${category}`)
    textLines.push(`${header.join(' | ')}`)

    for (const product of group.products || []) {
      itemCount += 1
      const pcs = product.pcs == null ? '' : String(product.pcs)
      const purity = product.purity === '' || product.purity == null ? '' : String(product.purity)
      csvRows.push([
        `  ${product.name || '—'}`,
        pcs,
        String(Number(product.grossQty || 0)),
        purity,
        String(Number(product.pureQty || 0)),
      ])
      textLines.push(
        [
          product.name || '—',
          product.pcs == null ? '—' : formatInventoryQty(product.pcs, 0),
          formatInventoryQty(product.grossQty),
          product.purity || '—',
          formatInventoryQty(product.pureQty),
        ].join(' | '),
      )
    }

    csvRows.push([
      `  ${totalLabel}`,
      group.totalPcs == null ? '' : String(Number(group.totalPcs)),
      String(Number(group.totalGross || 0)),
      group.totalPurity == null ? '' : String(Number(group.totalPurity)),
      String(Number(group.totalPure || 0)),
    ])
    csvRows.push([])
    textLines.push(
      [
        totalLabel,
        group.totalPcs == null ? '—' : formatInventoryQty(group.totalPcs, 0),
        formatInventoryQty(group.totalGross),
        group.totalPurity == null ? '—' : formatInventoryQty(group.totalPurity, 6),
        formatInventoryQty(group.totalPure),
      ].join(' | '),
    )
    textLines.push('')
  }

  textLines.push(`${itemCount} item${itemCount === 1 ? '' : 's'}`)

  const csv = csvRows.map((row) => row.map(csvCell).join(',')).join('\n')

  return {
    fileBase: `inventory-report-${stamp}`,
    itemCount,
    csv,
    text: textLines.join('\n'),
  }
}
