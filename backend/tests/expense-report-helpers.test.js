const {
  classifyPaymentSource,
  buildExpensePaymentRoute,
  paymentSourceToMethodLabel,
  mapExpenseLedgerEntry,
  resolveLedgerRef,
  buildExpenseRegisterFromLedger,
} = require('../utils/expenseReportHelpers')

describe('expenseReportHelpers', () => {
  const accountMetaMap = new Map([
    ['debit1', { accountCode: '6100', accountName: 'Operating Expenses', accountType: 'Expense' }],
    ['credit-bank', { accountCode: '1010', accountName: 'HSBC Current', accountType: 'Asset' }],
    ['credit-cash', { accountCode: '1020', accountName: 'Petty Cash', accountType: 'Asset' }],
  ])

  it('classifies bank payment from credit account name', () => {
    expect(classifyPaymentSource(
      { accountCode: '1010', accountName: 'HSBC Current' },
      {},
    )).toBe('bank')
  })

  it('classifies cash payment from credit account name', () => {
    expect(classifyPaymentSource(
      { accountCode: '1020', accountName: 'Petty Cash' },
      {},
    )).toBe('cash')
  })

  it('classifies transfer from paymentType', () => {
    expect(classifyPaymentSource({}, { paymentType: 'transfer' })).toBe('transfer')
  })

  it('classifies bank from referenceType', () => {
    expect(classifyPaymentSource({}, { referenceType: 'bank_jv' })).toBe('bank')
  })

  it('builds payment route from credit to debit accounts', () => {
    const route = buildExpensePaymentRoute(
      { debitAccountId: 'debit1', creditAccountId: 'credit-bank' },
      accountMetaMap,
    )
    expect(route).toBe('HSBC Current (1010) → Operating Expenses (6100)')
  })

  it('maps payment source to method label', () => {
    expect(paymentSourceToMethodLabel('bank')).toBe('Bank')
    expect(paymentSourceToMethodLabel('cash')).toBe('Cash')
  })

  it('resolves ledger reference from voucher fields', () => {
    expect(resolveLedgerRef({ autoTxNo: 'JV-1024', txRefNo: 'REF-1', chequeNo: 'CHQ-9' })).toBe('JV-1024')
    expect(resolveLedgerRef({ txRefNo: 'REF-1', chequeNo: 'CHQ-9' })).toBe('REF-1')
    expect(resolveLedgerRef({ chequeNo: 'CHQ-9' })).toBe('CHQ-9')
    expect(resolveLedgerRef({})).toBe('')
  })

  it('maps expense ledger entry with account labels and ledger ref', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const getType = (accountId) => accountMetaMap.get(String(accountId))?.accountType || ''
    const mapped = mapExpenseLedgerEntry(
      {
        _id: 'e1',
        date: new Date('2026-03-01'),
        amount: 100,
        exchangeRate: 1,
        debitAccountId: 'debit1',
        creditAccountId: 'credit-bank',
        description: 'Office rent',
        referenceType: 'expense',
        autoTxNo: 'JV-1024',
      },
      accountMetaMap,
      getType,
      toMoney,
    )
    expect(mapped.paymentRoute).toBe('HSBC Current (1010) → Operating Expenses (6100)')
    expect(mapped.fundingAccount).toBe('HSBC Current (1010)')
    expect(mapped.expenseAccount).toBe('Operating Expenses (6100)')
    expect(mapped.ledgerRef).toBe('JV-1024')
  })

  it('maps credit-to-expense reversals as negative register rows', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const getType = (accountId) => accountMetaMap.get(String(accountId))?.accountType || ''
    const mapped = mapExpenseLedgerEntry(
      {
        _id: 'e3',
        date: new Date('2026-03-10'),
        amount: 40,
        exchangeRate: 1,
        debitAccountId: 'credit-bank',
        creditAccountId: 'debit1',
        description: 'Advance applied',
        referenceType: 'journal',
      },
      accountMetaMap,
      getType,
      toMoney,
    )
    expect(mapped.amount).toBe(-40)
    expect(mapped.category).toBe('Operating Expenses')
    expect(mapped.paymentRoute).toBe('Operating Expenses (6100) → HSBC Current (1010)')
  })

  it('builds expense register sorted newest first with filters', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const ledgerEntries = [
      {
        _id: 'e1',
        date: new Date('2026-03-01'),
        amount: 100,
        exchangeRate: 1,
        debitAccountId: 'debit1',
        creditAccountId: 'credit-bank',
        description: 'Office rent',
        referenceType: 'expense',
        currency: 'USD',
      },
      {
        _id: 'e2',
        date: new Date('2026-02-15'),
        amount: 50,
        exchangeRate: 1,
        debitAccountId: 'debit1',
        creditAccountId: 'credit-cash',
        description: 'Supplies',
        referenceType: 'expense',
        currency: 'USD',
      },
    ]

    const periodStart = new Date('2026-01-01')
    const periodEnd = new Date('2026-12-31T23:59:59')

    const all = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap,
      periodStart,
      periodEnd,
      toMoney,
    })
    expect(all.total).toBe(2)
    expect(all.items[0].description).toBe('Office rent')
    expect(all.items[0].paymentSource).toBe('bank')
    expect(all.categories).toContain('Operating Expenses')

    const bankOnly = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap,
      periodStart,
      periodEnd,
      paymentSourceFilter: 'bank',
      toMoney,
    })
    expect(bankOnly.total).toBe(1)
    expect(bankOnly.items[0].paymentRoute).toContain('HSBC Current')
  })

  it('includes credit-to-expense rows in register output', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const payrollId = 'payroll-620001'
    const bankId = 'credit-bank'
    const payrollMetaMap = new Map([
      [payrollId, { accountCode: '620001', accountName: 'advance payment- payroll', accountType: 'Expense' }],
      [bankId, { accountCode: '1010', accountName: 'HSBC Current', accountType: 'Asset' }],
    ])
    const ledgerEntries = [
      {
        _id: 'debit-row',
        date: new Date('2026-03-01'),
        amount: 6544,
        exchangeRate: 1,
        debitAccountId: payrollId,
        creditAccountId: bankId,
        description: 'Advance paid',
        referenceType: 'expense',
      },
      {
        _id: 'credit-row',
        date: new Date('2026-03-10'),
        amount: 4000,
        exchangeRate: 1,
        debitAccountId: bankId,
        creditAccountId: payrollId,
        description: 'Advance applied',
        referenceType: 'journal',
      },
    ]

    const register = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap: payrollMetaMap,
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-12-31T23:59:59'),
      toMoney,
    })

    expect(register.total).toBe(2)
    expect(register.items.some((row) => row.amount === -4000)).toBe(true)
    const net = register.items.reduce((sum, row) => sum + Number(row.amount || 0), 0)
    expect(net).toBe(2544)
  })

  it('hides voided originals and reversal rows from the expense register', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const payrollId = 'payroll-620001'
    const profId = 'prof-6400'
    const creditorId = 'creditor-2308'
    const payrollMetaMap = new Map([
      [payrollId, { accountCode: '620001', accountName: 'advance payment- payroll', accountType: 'Expense' }],
      [profId, { accountCode: '6400', accountName: 'Professional Fees', accountType: 'Expense' }],
      [creditorId, { accountCode: '2308', accountName: 'LOOP C Creditor', accountType: 'Liability' }],
    ])
    const ledgerEntries = [
      {
        _id: 'orig-payroll',
        date: new Date('2026-05-25'),
        amount: 1800,
        exchangeRate: 1,
        debitAccountId: payrollId,
        creditAccountId: creditorId,
        description: 'Jv/2026/0019',
        referenceType: 'journal',
      },
      {
        _id: 'rev-payroll',
        date: new Date('2026-05-25'),
        amount: 1800,
        exchangeRate: 1,
        debitAccountId: creditorId,
        creditAccountId: payrollId,
        description: 'REVERSAL of Entry orig-payroll: Jv/2026/0018',
        referenceType: 'reversal',
        referenceId: 'orig-payroll',
      },
      {
        _id: 'repost-payroll',
        date: new Date('2026-05-25'),
        amount: 1800,
        exchangeRate: 1,
        debitAccountId: payrollId,
        creditAccountId: creditorId,
        description: 'Jv/2026/0020',
        referenceType: 'journal',
      },
    ]

    const register = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap: payrollMetaMap,
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-12-31T23:59:59'),
      toMoney,
    })

    expect(register.total).toBe(1)
    expect(register.items[0].description).toBe('Jv/2026/0020')
    expect(register.items[0].amount).toBe(1800)
  })

  it('computes uncapped summary totals across all filtered rows even when limit slices items', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const ledgerEntries = [
      { _id: 'e1', date: new Date('2026-07-10'), amount: 100, exchangeRate: 1, debitAccountId: 'exp-1', creditAccountId: 'cash-1', referenceType: 'payment' },
      { _id: 'e2', date: new Date('2026-08-15'), amount: 200, exchangeRate: 1, debitAccountId: 'exp-1', creditAccountId: 'cash-1', referenceType: 'payment' },
      { _id: 'e3', date: new Date('2026-10-05'), amount: 300, exchangeRate: 1, debitAccountId: 'exp-2', creditAccountId: 'bank-1', referenceType: 'payment' },
      { _id: 'e4', date: new Date('2026-11-20'), amount: 400, exchangeRate: 1, debitAccountId: 'exp-2', creditAccountId: 'bank-1', referenceType: 'payment' },
    ]
    const meta = new Map([
      ['exp-1', { accountCode: '6100', accountName: 'Rent', accountType: 'Expense' }],
      ['exp-2', { accountCode: '6200', accountName: 'Utilities', accountType: 'Expense' }],
      ['cash-1', { accountCode: '1010', accountName: 'Cash', accountType: 'Asset' }],
      ['bank-1', { accountCode: '1020', accountName: 'Bank', accountType: 'Asset' }],
    ])

    const register = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap: meta,
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-12-31T23:59:59'),
      limit: 2,
      toMoney,
    })

    expect(register.total).toBe(4)
    expect(register.items).toHaveLength(2)
    expect(register.summary.totalCount).toBe(4)
    expect(register.summary.totalAmount).toBe(1000)
    expect(register.summary.avgAmount).toBe(250)
    expect(register.summary.breakdown).toEqual([
      { name: 'Utilities', amount: 700 },
      { name: 'Rent', amount: 300 },
    ])
    expect(register.summary.monthlyTotals).toEqual([
      { year: 2026, monthIndex: 6, amount: 100, count: 1 },
      { year: 2026, monthIndex: 7, amount: 200, count: 1 },
      { year: 2026, monthIndex: 9, amount: 300, count: 1 },
      { year: 2026, monthIndex: 10, amount: 400, count: 1 },
    ])
  })

  it('keeps asset-debited purchases (gold stock) out of expenses but reports them as inventory purchases', () => {
    const toMoney = (n) => Math.round(Number(n) * 100) / 100
    const ledgerEntries = [
      { _id: 'exp-entry', date: new Date('2026-07-10'), amount: 100, exchangeRate: 1, debitAccountId: 'exp-1', creditAccountId: 'cash-1', referenceType: 'payment' },
      { _id: 'gold-buy', date: new Date('2026-10-17'), amount: 26077.81, exchangeRate: 1, debitAccountId: 'gold-stock', creditAccountId: 'debtor-1', referenceType: 'purchase', description: '200 grams bought from uzex' },
    ]
    const meta = new Map([
      ['exp-1', { accountCode: '6100', accountName: 'Rent', accountType: 'Expense' }],
      ['cash-1', { accountCode: '1010', accountName: 'Cash', accountType: 'Asset' }],
      ['gold-stock', { accountCode: '12007', accountName: 'Gold Bar Stock', accountType: 'Asset' }],
      ['debtor-1', { accountCode: '1316', accountName: 'UZEX (Debtor)', accountType: 'Asset' }],
    ])

    const register = buildExpenseRegisterFromLedger({
      ledgerEntries,
      accountMetaMap: meta,
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-12-31T23:59:59'),
      toMoney,
    })

    expect(register.total).toBe(1)
    expect(register.items.map((i) => i.category)).toEqual(['Rent'])
    expect(register.summary.totalAmount).toBe(100)
    expect(register.summary.inventoryPurchases).toEqual({ total: 26077.81, count: 1 })
  })
})
