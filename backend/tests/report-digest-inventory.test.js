const {
  resolveMetalLabel,
  summarizeInventoryByMetal,
  formatInventoryMetalParts,
} = require('../services/reportDigestInventory')
const { digestT } = require('../services/reportDigestI18n')

describe('reportDigestInventory', () => {
  test('resolveMetalLabel prefers mainStock / metalType pairs', () => {
    expect(resolveMetalLabel('mainStock=gold;recordType=product')).toBe('Gold')
    expect(resolveMetalLabel('metalType=silver;recordType=product')).toBe('Silver')
    expect(resolveMetalLabel('Copper')).toBe('Copper')
  })

  test('summarizeInventoryByMetal groups non-zero products and skips stock masters', () => {
    const rows = summarizeInventoryByMetal([
      { name: 'Gold Bar', category: 'mainStock=gold;recordType=product', quantity: 100 },
      { name: 'Gold Grain', category: 'mainStock=gold;recordType=product', quantity: 25.5 },
      { name: 'Silver', category: 'metalType=silver;recordType=product', quantity: 10 },
      { name: 'Zero Gold', category: 'mainStock=gold;recordType=product', quantity: 0 },
      { name: 'Vault lot', category: 'mainStock=BMG-0005', quantity: 999 },
    ])
    expect(rows.map((r) => r.metal)).toEqual(['Gold', 'Silver'])
    expect(rows[0].qty).toBeCloseTo(125.5)
    expect(rows[1].qty).toBeCloseTo(10)
  })

  test('formatInventoryMetalParts builds digest segment list', () => {
    const parts = formatInventoryMetalParts([
      { metal: 'Gold', qtyLabel: '1,234.5' },
      { metal: 'Silver', qtyLabel: '890.1' },
    ])
    expect(parts).toBe('Gold 1,234.5 g · Silver 890.1 g')
    expect(digestT('en', 'inventory', { parts })).toBe('Inventory: Gold 1,234.5 g · Silver 890.1 g')
    expect(digestT('ar', 'inventory', { parts })).toContain('المخزون:')
  })
})
