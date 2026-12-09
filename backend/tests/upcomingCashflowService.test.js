const {
  monthKey,
  classifyAlert,
  buildRateMap,
  toBaseAmount,
  resolveSalaryCurrency,
  buildUpcomingCashflow,
} = require('../services/erpAccounting/upcomingCashflowService')

describe('upcomingCashflowService helpers', () => {
  test('monthKey pads month', () => {
    expect(monthKey(2026, 0)).toBe('2026-01')
    expect(monthKey(2026, 11)).toBe('2026-12')
  })

  test('classifyAlert buckets', () => {
    expect(classifyAlert(-1)).toBe('overdue')
    expect(classifyAlert(3)).toBe('due_soon')
    expect(classifyAlert(20)).toBe('upcoming')
    expect(classifyAlert(45)).toBe('later')
  })

  test('toBaseAmount converts UZS via currency master rate', () => {
    const rates = buildRateMap([
      { code: 'USD', exchangeRate: 1, baseCurrency: true },
      { code: 'UZS', exchangeRate: 0.00008264462809917356 },
    ], 'USD')
    expect(resolveSalaryCurrency(rates, 'USD')).toBe('UZS')
    expect(toBaseAmount(17050000, 'UZS', rates, 'USD')).toBe(1409.09)
    expect(toBaseAmount(25000, 'USD', rates, 'USD')).toBe(25000)
  })
})

describe('buildUpcomingCashflow salaries', () => {
  test('converts UZS salaryAgreed to USD and skips soft-deleted employees', async () => {
    const Currency = {
      find: () => ({
        select: () => ({
          lean: async () => ([
            { code: 'USD', exchangeRate: 1, baseCurrency: true },
            { code: 'UZS', exchangeRate: 0.00008264462809917356 },
          ]),
        }),
      }),
    }
    const Employee = {
      find: () => ({
        select: () => ({
          lean: async () => ([
            { _id: 'live', name: 'MARUFJANOV JAHONGIR', salaryAgreed: 17050000, salaryPaidMonths: ['2026-11'] },
            { _id: 'gone', name: 'john', salaryAgreed: 25000, salaryPaidMonths: [] },
          ]),
        }),
      }),
    }

    // Simulate deletedAt filter by returning only non-deleted (service query includes deletedAt: null)
    Employee.find = (q) => {
      expect(q.deletedAt).toBe(null)
      return {
        select: () => ({
          lean: async () => ([
            { _id: 'live', name: 'MARUFJANOV JAHONGIR', salaryAgreed: 17050000, salaryPaidMonths: ['2026-11'] },
          ]),
        }),
      }
    }

    const payload = await buildUpcomingCashflow({
      Currency,
      Employee,
      Vendor: null,
      Transaction: null,
      horizonDays: 90,
      baseCurrency: 'USD',
      asOf: new Date('2026-12-09T12:00:00Z'),
    })

    expect(payload.salaryCurrency).toBe('UZS')
    expect(payload.byCategory.salary.count).toBe(3)
    const maruf = payload.items.filter((i) => i.title.includes('MARUFJANOV'))
    expect(maruf).toHaveLength(3)
    maruf.forEach((row) => {
      expect(row.sourceCurrency).toBe('UZS')
      expect(row.sourceAmount).toBe(17050000)
      expect(row.currency).toBe('USD')
      expect(row.amount).toBe(1409.09)
    })
    expect(payload.totalDue).toBe(4227.27)
    expect(payload.items.some((i) => i.title === 'john')).toBe(false)
  })
})
