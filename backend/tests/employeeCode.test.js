const {
  parseEmployeeCodeSuffix,
  formatEmployeeCode,
  normalizeEmployeeCodeFormat,
  isCanonicalEmployeeCode,
  collectOccupiedSuffixes,
  archiveEmployeeCodeLabel,
  allocateNextEmployeeCode,
} = require('../utils/employeeCode')

describe('employeeCode', () => {
  test('parses EMP-NNN and bare numbers', () => {
    expect(parseEmployeeCodeSuffix('EMP-003')).toBe(3)
    expect(parseEmployeeCodeSuffix('emp-12')).toBe(12)
    expect(parseEmployeeCodeSuffix('7')).toBe(7)
    expect(parseEmployeeCodeSuffix('ABC')).toBe(0)
  })

  test('formats padded codes within 1..999', () => {
    expect(formatEmployeeCode(1)).toBe('EMP-001')
    expect(formatEmployeeCode(42)).toBe('EMP-042')
    expect(formatEmployeeCode(999)).toBe('EMP-999')
    expect(() => formatEmployeeCode(1000)).toThrow(/1 to 999/)
    expect(() => formatEmployeeCode(0)).toThrow(/1 to 999/)
  })

  test('isCanonicalEmployeeCode requires EMP-NNN in range', () => {
    expect(isCanonicalEmployeeCode('EMP-001')).toBe(true)
    expect(isCanonicalEmployeeCode('EMP-999')).toBe(true)
    expect(isCanonicalEmployeeCode('EMP-5184152')).toBe(false)
    expect(isCanonicalEmployeeCode('ARCH-EMP-001-abc')).toBe(false)
    expect(isCanonicalEmployeeCode('001')).toBe(false)
  })

  test('normalizeEmployeeCodeFormat upgrades bare digits and rejects oversized', () => {
    expect(normalizeEmployeeCodeFormat('001')).toBe('EMP-001')
    expect(normalizeEmployeeCodeFormat('4')).toBe('EMP-004')
    expect(normalizeEmployeeCodeFormat('EMP-007')).toBe('EMP-007')
    expect(normalizeEmployeeCodeFormat('emp-008')).toBe('EMP-008')
    expect(normalizeEmployeeCodeFormat('5184152')).toBe('')
    expect(normalizeEmployeeCodeFormat('EMP-5184152')).toBe('')
  })

  test('collectOccupiedSuffixes ignores ARCH and oversized codes', () => {
    const occupied = collectOccupiedSuffixes([
      'EMP-001',
      'EMP-002',
      'EMP-004',
      'ARCH-EMP-003-abcdef',
      'EMP-5184152',
      'FIN-01',
    ])
    expect([...occupied].sort((a, b) => a - b)).toEqual([1, 2, 4])
  })

  test('archiveEmployeeCodeLabel builds unique-ish ARCH label', () => {
    const label = archiveEmployeeCodeLabel('EMP-056', 'abcdef0123456789abcdef01')
    expect(label.startsWith('ARCH-EMP-056-')).toBe(true)
    expect(label.length).toBeLessThanOrEqual(40)
  })

  test('allocateNextEmployeeCode returns smallest free gap', async () => {
    const rows = [
      { employeeCode: 'EMP-001' },
      { employeeCode: 'EMP-002' },
      { employeeCode: 'EMP-004' },
      { employeeCode: 'ARCH-EMP-003-x' },
      { employeeCode: 'EMP-5184152' },
    ]
    const Model = {
      find: () => ({
        select: () => ({
          lean: async () => rows,
        }),
      }),
    }
    await expect(allocateNextEmployeeCode(Model)).resolves.toBe('EMP-003')
  })

  test('allocateNextEmployeeCode starts at EMP-001 when empty', async () => {
    const Model = {
      find: () => ({
        select: () => ({
          lean: async () => [],
        }),
      }),
    }
    await expect(allocateNextEmployeeCode(Model)).resolves.toBe('EMP-001')
  })
})
