import React from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const listAlloyMixJobs = vi.fn()
const getStockLedger = vi.fn()
const clearAlloyMixHistory = vi.fn()
const reverseAlloyMix = vi.fn()

vi.mock('../../../../api/erp-accounting', () => ({
  default: {
    listAlloyMixJobs: (...args) => listAlloyMixJobs(...args),
    getStockLedger: (...args) => getStockLedger(...args),
    clearAlloyMixHistory: (...args) => clearAlloyMixHistory(...args),
    reverseAlloyMix: (...args) => reverseAlloyMix(...args),
    postAlloyMix: vi.fn(),
  },
}))

import ERPGoldAlloyTab from './ERPGoldAlloyTab'

const REASON_BASE = 'Gold alloy mix (14K 80 g)'

function ledgerFixture({ isHistory = false } = {}) {
  const deleted = Boolean(isHistory)
  return {
    movements: [
      {
        itemId: 'fin1',
        itemName: '14k alloyed gold',
        change: 80,
        quantityAfter: 80,
        reason: `${REASON_BASE} — receive 14k alloyed gold`,
        actorName: 'Beulah',
        createdAt: '2026-11-16T08:00:02.000Z',
        isDeleted: deleted,
        deletedAt: deleted ? '2026-11-16T09:00:00.000Z' : undefined,
      },
      {
        itemId: 'au1',
        itemName: 'Gold 24K Bar',
        change: -50,
        reason: `${REASON_BASE} — consume gold`,
        createdAt: '2026-11-16T08:00:01.000Z',
        isDeleted: deleted,
        deletedAt: deleted ? '2026-11-16T09:00:00.000Z' : undefined,
      },
      {
        itemId: 'ag1',
        itemName: 'Fine Silver',
        change: -35,
        reason: `${REASON_BASE} — consume silver`,
        createdAt: '2026-11-16T08:00:01.000Z',
        isDeleted: deleted,
        deletedAt: deleted ? '2026-11-16T09:00:00.000Z' : undefined,
      },
    ],
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  getStockLedger.mockResolvedValue(ledgerFixture())
  listAlloyMixJobs.mockResolvedValue({ jobs: [] })
  clearAlloyMixHistory.mockResolvedValue({ success: true, deletedCount: 2 })
  reverseAlloyMix.mockResolvedValue({ success: true })
})

describe('ERPGoldAlloyTab custody + purge', () => {
  test('blocks Edit/Update/Delete when vault parent has open floor descendants', async () => {
    listAlloyMixJobs.mockResolvedValue({
      jobs: [{
        id: 'job-1',
        mixCode: 'AMX-1',
        reasonBase: REASON_BASE,
        status: 'in_vault',
        currentDepartment: 'vault_room',
        canUpdateMix: false,
        hasOpenFloorDescendants: true,
      }],
    })

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    const edit = await screen.findByRole('button', { name: 'Edit' })
    const update = screen.getByRole('button', { name: 'Update' })
    const del = screen.getByRole('button', { name: 'Delete' })
    expect(edit.disabled).toBe(true)
    expect(update.disabled).toBe(true)
    expect(del.disabled).toBe(true)
    expect(edit.getAttribute('title')).toMatch(/Split portion still on floor/i)
    expect(update.getAttribute('title')).toMatch(/Allocate child mix/i)
    expect(await screen.findByText('AMX-1')).toBeTruthy()
    expect(screen.getByText('Batch')).toBeTruthy()
    expect(listAlloyMixJobs).toHaveBeenCalledWith('t', expect.objectContaining({ includeClosed: true }))
  })

  test('New mix dialog shows editable Batch No starting at BMG-0001', async () => {
    listAlloyMixJobs.mockResolvedValue({ jobs: [] })
    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    const newMix = await screen.findByRole('button', { name: '+ New mix' })
    fireEvent.click(newMix)

    const batch = await screen.findByLabelText('Batch number')
    expect(batch.value).toBe('BMG-0001')
    fireEvent.change(batch, { target: { value: '2' } })
    fireEvent.blur(batch)
    expect(batch.value).toBe('BMG-0002')
  })

  test('live floor job with archived ledger shows In vault + metal loss, not Reversed', async () => {
    getStockLedger.mockResolvedValue(ledgerFixture({ isHistory: true }))
    listAlloyMixJobs.mockResolvedValue({
      jobs: [{
        id: 'job-8',
        mixCode: 'BMG-0008',
        reasonBase: REASON_BASE,
        status: 'in_vault',
        currentDepartment: 'vault_room',
        canUpdateMix: true,
        targetGross: 36.24,
        metalLossGross: 0.22,
      }],
    })

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    expect(await screen.findByText('In vault')).toBeTruthy()
    expect(screen.getByText(/Floor remain in vault · remain 36\.24 g/i)).toBeTruthy()
    expect(screen.getByText(/metal loss -0\.22 g total/i)).toBeTruthy()
    expect(screen.queryByText('Reversed')).toBeNull()
  })

  test('closed reverse-only history shows Reversed', async () => {
    getStockLedger.mockResolvedValue(ledgerFixture({ isHistory: true }))
    listAlloyMixJobs.mockResolvedValue({
      jobs: [{
        id: 'job-9',
        mixCode: 'BMG-0009__REV__1',
        reasonBase: REASON_BASE,
        status: 'closed',
        isDeleted: true,
        currentDepartment: 'vault_room',
        canUpdateMix: false,
        metalLossGross: 0,
      }],
    })

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    expect(await screen.findByText('Reversed')).toBeTruthy()
    expect(screen.getByText(/Reversed · inventory restored/i)).toBeTruthy()
    expect(screen.getByText('BMG-0009')).toBeTruthy()
    expect(screen.queryByText(/BMG-0009__REV__/i)).toBeNull()
  })

  test('closed mix still shows Closed when ledger reason drifts from job reasonBase', async () => {
    // BMG-0002 case: job reasonBase stays on an older Updated weight; newest ledger row differs.
    const jobReason = 'Gold alloy mix (22K 538.63 g · updated)'
    const ledgerReason = 'Gold alloy mix (22K 538.49 g · updated)'
    getStockLedger.mockResolvedValue({
      movements: [
        {
          itemId: 'fin1',
          itemName: '22k alloyed gold',
          change: 538.49,
          quantityAfter: 538.49,
          reason: `${ledgerReason} — receive 22k alloyed gold`,
          actorName: 'Nan',
          createdAt: '2026-11-27T14:56:00.000Z',
          isDeleted: false,
          mixCode: 'BMG-0002',
          batchNumber: 'BMG-0002',
        },
        {
          itemId: 'au1',
          itemName: 'Gold 24K Bar',
          change: -493,
          reason: `${ledgerReason} — consume gold`,
          createdAt: '2026-11-27T14:55:00.000Z',
          isDeleted: false,
          mixCode: 'BMG-0002',
        },
      ],
    })
    listAlloyMixJobs.mockResolvedValue({
      jobs: [{
        id: 'job-2',
        mixCode: 'BMG-0002',
        reasonBase: jobReason,
        status: 'closed',
        isDeleted: false,
        currentDepartment: 'finished_goods',
        canUpdateMix: false,
        targetGross: 0,
        metalLossGross: 0,
        karat: 22,
        finishedProductName: '22k alloyed gold',
        history: [{
          action: 'transfer_finished',
          note: 'Closed to Balance 22K Alloy (536.95 g) · label corrected 2026-12-11 (was Finished jewelry → Balance)',
        }],
      }],
    })

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    expect(await screen.findByText('Closed')).toBeTruthy()
    expect(screen.getByText(/Closed to Balance 22K Alloy \(536\.95 g\)/i)).toBeTruthy()
    expect(screen.queryByText('Reversed')).toBeNull()
  })

  test('completed closed mix shows Closed, not Reversed', async () => {
    const bmgReason = 'Gold alloy mix (22K 564.2 g)'
    getStockLedger.mockResolvedValue({
      movements: [
        {
          itemId: 'bal1',
          itemName: 'Balance 22K Alloy',
          change: 563.98,
          quantityAfter: 1188.7686,
          reason: `${bmgReason} — receive Balance 22K Alloy`,
          actorName: 'Nan',
          createdAt: '2026-12-03T13:14:00.000Z',
          isDeleted: true,
          deletedAt: '2026-12-03T13:14:00.000Z',
          mixCode: 'BMG-0008',
          batchNumber: 'BMG-0008',
        },
        {
          itemId: 'au1',
          itemName: 'Gold 24K Bar',
          change: -400,
          reason: `${bmgReason} — consume gold`,
          createdAt: '2026-12-03T13:13:00.000Z',
          isDeleted: true,
          deletedAt: '2026-12-03T13:14:00.000Z',
          mixCode: 'BMG-0008',
        },
      ],
    })
    listAlloyMixJobs.mockResolvedValue({
      jobs: [{
        id: 'job-8',
        mixCode: 'BMG-0008',
        reasonBase: bmgReason,
        status: 'closed',
        isDeleted: false,
        currentDepartment: 'finished_goods',
        canUpdateMix: false,
        targetGross: 0,
        metalLossGross: 0.22,
        karat: 22,
        finishedProductName: 'Balance 22K Alloy',
        history: [{
          action: 'transfer_finished',
          note: 'Vault remain closed to Balance 22K Alloy (36.24 g)',
        }],
        linkedMixVersions: [
          { status: 'posted', targetGross: 564.2, metalLossGross: 0, cumulativeLoss: 0, at: '2026-12-03T13:13:00.000Z' },
          { status: 'updated', targetGross: 563.98, metalLossGross: 0.22, cumulativeLoss: 0.22, at: '2026-12-03T13:14:00.000Z' },
        ],
      }],
    })

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={vi.fn()}
        setError={vi.fn()}
      />,
    )

    expect(await screen.findByText('Closed')).toBeTruthy()
    expect(screen.getByText(/Vault remain closed to Balance 22K Alloy/i)).toBeTruthy()
    expect(screen.queryByText('Reversed')).toBeNull()
    // One real −0.22 loss — Updated/Closed row only (not also "floor Metal Out" on Posted).
    const lossNotes = screen.getAllByText((content, el) => (
      el?.tagName === 'DIV'
      && /metal loss/i.test(content)
      && /0\.22/.test(content)
    ))
    expect(lossNotes).toHaveLength(1)
    expect(screen.queryByText(/floor Metal Out/i)).toBeNull()
  })

  test('history purge toast includes deletedCount', async () => {
    const showNotification = vi.fn()
    getStockLedger.mockResolvedValue(ledgerFixture({ isHistory: true }))
    vi.stubGlobal('confirm', vi.fn(() => true))

    render(
      <ERPGoldAlloyTab
        activeTab="gold-alloy"
        token="t"
        tenantKey="mg"
        inventoryProducts={[]}
        mappings={[]}
        loadInventory={vi.fn()}
        showNotification={showNotification}
        setError={vi.fn()}
      />,
    )

    const del = await screen.findByRole('button', { name: 'Delete' })
    fireEvent.click(del)

    await waitFor(() => {
      expect(clearAlloyMixHistory).toHaveBeenCalledWith('t', expect.objectContaining({
        reason: REASON_BASE,
        karat: 14,
      }))
    })
    await waitFor(() => {
      expect(showNotification).toHaveBeenCalledWith(
        expect.stringMatching(/Prior mix removed from list \(2 history rows\)/),
      )
    })
  })
})
