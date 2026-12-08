const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const {
  summarizeDayEntries,
  alloyBatchMetals,
} = require('../services/mgFloor/plantProductionSummary')

describe('plantProductionSummary Gold Alloy collapse', () => {
  it('alloyBatchMetals counts Post Mix IN once and sums floor loss only', () => {
    const rows = [
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0001',
        batchNumber: 'BMG-0001',
        departmentKey: 'vault_room',
        transferFromDepartment: 'post_mix',
        metalIn: 552,
        metalOut: 552,
        metalLoss: 0,
        batchStartedAt: new Date('2026-03-08T08:00:00Z'),
        batchOverAt: new Date('2026-03-08T08:10:00Z'),
      },
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0001',
        batchNumber: 'BMG-0001',
        departmentKey: 'melting',
        transferFromDepartment: 'vault_room',
        metalIn: 552,
        metalOut: 551.61,
        metalLoss: 0.39,
        batchStartedAt: new Date('2026-03-08T09:00:00Z'),
        batchOverAt: new Date('2026-03-08T10:00:00Z'),
      },
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0001',
        batchNumber: 'BMG-0001',
        departmentKey: 'vault_room',
        transferFromDepartment: 'melting',
        metalIn: 551.61,
        metalOut: 551.61,
        metalLoss: 0,
        batchStartedAt: new Date('2026-03-08T10:05:00Z'),
        batchOverAt: new Date('2026-03-08T10:15:00Z'),
      },
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0001',
        batchNumber: 'BMG-0001',
        departmentKey: 'rolling',
        transferFromDepartment: 'vault_room',
        metalIn: 551.61,
        metalOut: 551.51,
        metalLoss: 0.1,
        batchStartedAt: new Date('2026-03-08T11:00:00Z'),
        batchOverAt: new Date('2026-03-08T12:00:00Z'),
      },
    ]

    const metals = alloyBatchMetals(rows)
    assert.equal(metals.metalIn, 552)
    assert.equal(metals.metalLoss, 0.49)
    assert.equal(metals.metalOut, 551.51)

    const day = summarizeDayEntries(rows)
    assert.equal(day.metalProcessed, 552)
    assert.equal(day.metalLoss, 0.49)
    // Naive sum would be 552+552+551.61+551.61 ≈ 2207
    assert.ok(day.metalProcessed < 600)
  })

  it('prefers latest Updated Mix vault weight for metal IN', () => {
    const rows = [
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0002',
        batchNumber: 'BMG-0002',
        departmentKey: 'vault_room',
        transferFromDepartment: 'post_mix',
        metalIn: 500,
        batchStartedAt: new Date('2026-03-08T08:00:00Z'),
        batchOverAt: new Date('2026-03-08T08:05:00Z'),
      },
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0002',
        batchNumber: 'BMG-0002',
        departmentKey: 'vault_room',
        transferFromDepartment: 'update_mix',
        metalIn: 480,
        batchStartedAt: new Date('2026-03-08T09:00:00Z'),
        batchOverAt: new Date('2026-03-08T09:05:00Z'),
      },
      {
        source: 'gold_alloy',
        alloyMixCode: 'BMG-0002',
        batchNumber: 'BMG-0002',
        departmentKey: 'melting',
        metalIn: 480,
        metalOut: 479,
        metalLoss: 1,
        batchStartedAt: new Date('2026-03-08T10:00:00Z'),
        batchOverAt: new Date('2026-03-08T11:00:00Z'),
      },
    ]
    const metals = alloyBatchMetals(rows)
    assert.equal(metals.metalIn, 480)
    assert.equal(metals.metalLoss, 1)
  })

  it('still sums non-alloy floor rows without collapsing across batches', () => {
    const rows = [
      {
        source: 'mg_floor',
        batchNumber: 'B1',
        departmentKey: 'melting',
        date: '2026-03-08',
        metalIn: 100,
        metalOut: 99,
        metalLoss: 1,
        batchStartedAt: new Date('2026-03-08T08:00:00Z'),
        batchOverAt: new Date('2026-03-08T09:00:00Z'),
      },
      {
        source: 'mg_floor',
        batchNumber: 'B2',
        departmentKey: 'melting',
        date: '2026-03-08',
        metalIn: 50,
        metalOut: 49.5,
        metalLoss: 0.5,
        batchStartedAt: new Date('2026-03-08T10:00:00Z'),
        batchOverAt: new Date('2026-03-08T10:30:00Z'),
      },
    ]
    const day = summarizeDayEntries(rows)
    assert.equal(day.metalProcessed, 150)
    assert.equal(day.metalLoss, 1.5)
    assert.equal(day.timeMinutes, 90)
    assert.equal(day.timedBatches, 2)
  })
})
