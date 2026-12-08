import { describe, expect, test } from 'vitest'
import {
  accountBalanceSections,
  accountBalancesAssetTotal,
  categorizeAccountBalances,
  collectAccountBalanceRows,
  hasNonZeroBalance,
} from '@/src/utils/accountBalanceSections'

describe('accountBalanceSections', () => {
  test('groups by account type and hides zero balances', () => {
    const sections = categorizeAccountBalances(
      [
        { accountCode: '1010', accountName: 'Main Bank', accountType: 'Asset', balance: -209.92 },
        { accountCode: '101003', accountName: 'KAPITAL BANK - USD', accountType: 'Asset', balance: 0 },
        { accountCode: '2000', accountName: 'Accounts Payable', accountType: 'Liability', balance: 500 },
        { accountCode: '3000', accountName: 'Owner Equity', accountType: 'Equity', balance: 1000 },
      ],
      { hideZero: true },
    )

    expect(sections.map((s) => s.key)).toEqual(['asset', 'liability', 'equity'])
    expect(sections.find((s) => s.key === 'asset')?.rows).toHaveLength(1)
    expect(hasNonZeroBalance({ balance: 0.004 }, 'USD')).toBe(false)
    expect(hasNonZeroBalance({ balance: 0.22 }, 'USD')).toBe(true)
  })

  test('prefers allAccountBalances over bank/cash fallback', () => {
    const sections = accountBalanceSections({
      allAccountBalances: [
        { accountCode: '1010', accountName: 'Main Bank', accountType: 'Asset', balance: 10 },
        { accountCode: '1190', accountName: 'VAT Receivable', accountType: 'Asset', balance: 5 },
        { accountCode: '2000', accountName: 'AP', accountType: 'Liability', balance: 0 },
      ],
      bankBalances: [{ accountCode: '9999', accountName: 'Should ignore', balance: 99 }],
    })
    expect(collectAccountBalanceRows({
      allAccountBalances: [{ accountCode: '1010', accountType: 'Asset', balance: 1 }],
    })).toHaveLength(1)
    expect(sections).toHaveLength(1)
    expect(sections[0].key).toBe('asset')
    expect(sections[0].rows.map((r) => r.accountCode)).toEqual(['1010', '1190'])
  })

  test('asset total prefers Asset section', () => {
    const sections = categorizeAccountBalances([
      { accountCode: '1010', accountType: 'Asset', balance: 100 },
      { accountCode: '2000', accountType: 'Liability', balance: 40 },
    ])
    expect(accountBalancesAssetTotal(sections)).toBe(100)
  })
})
