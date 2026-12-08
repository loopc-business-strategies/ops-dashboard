import { describe, expect, it } from 'vitest'
import {
  buildInventoryReportGroups,
  isInventoryReportProduct,
} from '@/src/utils/inventoryReportHelpers'

describe('inventoryReportHelpers', () => {
  it('includes catalog products and legacy rows, skips stock masters', () => {
    expect(isInventoryReportProduct('recordType=product;mainStock=gold;productPurity=0.999')).toBe(true)
    expect(isInventoryReportProduct('Gold Bar')).toBe(true)
    expect(isInventoryReportProduct('mainStock=gold;itemType=stock')).toBe(false)
  })

  it('groups non-zero stock by metal and computes pure qty', () => {
    const groups = buildInventoryReportGroups([
      {
        _id: '1',
        name: 'Gold Bar',
        category: 'recordType=product;mainStock=gold;productPurity=0.995',
        quantity: 100,
      },
      {
        _id: '2',
        name: 'Empty Silver',
        category: 'recordType=product;mainStock=silver;productPurity=0.999',
        quantity: 0,
      },
      {
        _id: '3',
        name: 'Silver Grain',
        category: 'recordType=product;mainStock=silver;productPurity=0.999',
        quantity: 50,
      },
    ])

    expect(groups.map((g) => g.metal)).toEqual(['Gold', 'Silver'])
    expect(groups[0].products).toHaveLength(1)
    expect(groups[0].totalGross).toBe(100)
    expect(groups[0].totalPure).toBeCloseTo(99.5, 5)
    expect(groups[1].products).toHaveLength(1)
    expect(groups[1].totalGross).toBe(50)
  })
})
