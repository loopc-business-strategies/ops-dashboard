import { describe, expect, it } from 'vitest'
import { buildInventoryExportPayload } from '@/src/utils/inventoryExport'
import type { InventoryReportGroup } from '@/src/utils/inventoryReportHelpers'

const sampleGroups: InventoryReportGroup[] = [
  {
    metal: 'Gold',
    metalKey: 'gold',
    products: [
      {
        id: '1',
        name: 'Gold Bar',
        metal: 'Gold',
        grossQty: 100,
        pureQty: 99.5,
        purity: '0.995',
        pcs: 2,
        unit: 'g',
      },
    ],
    totalGross: 100,
    totalPure: 99.5,
    totalPurity: 0.995,
    totalPcs: 2,
  },
]

describe('buildInventoryExportPayload', () => {
  it('returns null for empty groups', () => {
    expect(buildInventoryExportPayload([])).toBeNull()
  })

  it('builds CSV and text with category sections', () => {
    const payload = buildInventoryExportPayload(sampleGroups)
    expect(payload).not.toBeNull()
    expect(payload!.itemCount).toBe(1)
    expect(payload!.csv).toContain('Inventory Report')
    expect(payload!.csv).toContain('Gold')
    expect(payload!.csv).toContain('Gold Bar')
    expect(payload!.csv).toContain('Item,PCS,Gross Qty,Purity,Pure Qty')
    expect(payload!.text).toContain('## Gold')
    expect(payload!.text).toContain('Gold Bar')
    expect(payload!.fileBase).toMatch(/^inventory-report-\d{4}-\d{2}-\d{2}$/)
  })
})
