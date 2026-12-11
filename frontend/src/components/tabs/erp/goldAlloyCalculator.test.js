import { describe, expect, test } from 'vitest'
import {
  applyAlloyRecipeToLines,
  computeAlloyComponentGross,
  computeAlloyPure,
  createEmptyAlloyLines,
  addAlloyLineByKey,
  buildAlloyInputStockOptions,
  buildAlloyInputStockOptionsForLine,
  matchesAlloyLineMetal,
  createBlankAlloyMixLines,
  buildAlloyStockOptions,
  findFinishedAlloyProductHint,
  listAvailableAlloyLineTemplates,
  listFinishedAlloyOptionsForKarat,
  normalizeAlloyPurity,
  pickPreferredFineGoldStock,
  removeAlloyExtraLine,
  summarizeAlloyLines,
  validateAlloyMixPost,
  visibleAlloyLines,
  buildPostedAlloyMixEntryFromResult,
  buildPostedAlloyMixListFromMovements,
  mergePostedMixWithFloorJob,
  groupPostedAlloyMixes,
  buildAlloyLinesFromPostedMix,
  alloyPurityToPercent,
  alloyPercentToPurityFraction,
  alloyMixStatusFromReason,
  buildAlloyMixReasonBase,
  buildAlloyMixPayload,
  addAvailableFinishedStockToMixLines,
  buildAvailableStockWashMix,
  inferKaratFromFinishedAlloyOption,
  listAvailableFinishedAlloyStock,
  suggestAvailableStockAddGross,
  displayAlloyMixBatchNo,
  indexAlloyMixJobsByReasonAndMixCode,
  resolveAlloyMixJobForPostedRow,
  injectLinkedMixVersionsFromFloor,
  normalizeAlloyMixBatchNo,
  suggestNextAlloyMixBatchNo,
  computeCalculatedGrossFromGoldWeight,
  computeAlloyMetalLoss,
  computeAlloyMixShare,
  patchInventoryCategoryPurity,
  buildFinishedUpdateFormFromPosted,
  buildAlloyLinesForFinishedGrossUpdate,
  rebalanceAlloyUpdateLinesAfterShareChange,
  applyOxidationRemainToConsumedDisplay,
  resolveAlloyUpdateOriginalGross,
} from './goldAlloyCalculator'

describe('goldAlloyCalculator', () => {
  test('22k ratios on 100 g match the reference sheet', () => {
    expect(computeAlloyComponentGross(100, 91.6)).toBe(91.6)
    expect(computeAlloyComponentGross(100, 8.4)).toBe(8.4)
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'silver')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: 100,
      goldRatio: 91.6,
      alloyRatio: 8.4,
    })
    expect(lines.find((l) => l.role === 'gold')).toMatchObject({ gross: 91.6, pure: 91.6 })
    expect(lines.find((l) => l.role === 'alloy')).toMatchObject({ gross: 8.4, pure: 8.4 })
    const summary = summarizeAlloyLines(lines, 100)
    expect(summary.balanced).toBe(true)
    expect(summary.percent).toBe(100)
    expect(summary.checkLabel).toBe('100%')
  })

  test('18k splits alloy share across silver and copper when both rows exist', () => {
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'silver')
    lines = addAlloyLineByKey(lines, 'copper')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: 10,
      goldRatio: 75,
      alloyRatio: 25,
    })
    expect(lines.find((l) => l.key === 'gold')).toMatchObject({ gross: 7.5 })
    expect(lines.find((l) => l.key === 'silver')).toMatchObject({ gross: 1.25 })
    expect(lines.find((l) => l.key === 'copper')).toMatchObject({ gross: 1.25 })
    expect(summarizeAlloyLines(lines, 10)).toMatchObject({ balanced: true, checkLabel: '100%' })
  })

  test('scales with target gross weight', () => {
    expect(computeAlloyComponentGross(250, 91.6)).toBe(229)
    expect(computeAlloyComponentGross(250, 8.4)).toBe(21)
  })

  test('calculated gross from gold weight matches allowing-gold sheet', () => {
    // 18K: gold ratio 75% → 200 / 0.75 = 266.6667
    expect(computeCalculatedGrossFromGoldWeight(200, 75)).toBe('266.6667')
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'silver')
    lines = addAlloyLineByKey(lines, 'copper')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: computeCalculatedGrossFromGoldWeight(200, 75),
      goldRatio: 75,
      alloyRatio: 25,
    })
    expect(lines.find((l) => l.key === 'gold')).toMatchObject({ gross: 200 })
    expect(summarizeAlloyLines(lines, 266.6667).balanced).toBe(true)
  })

  test('22K gold 505.91 keeps 4 dp mix target and copper (no 3 dp cut-off)', () => {
    // 505.91 ÷ 0.916 = 552.303493… → 552.3035; copper share 46.3935 (not 46.394).
    const target = computeCalculatedGrossFromGoldWeight(505.91, 91.6)
    expect(target).toBe('552.3035')
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'copper')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: target,
      goldRatio: 91.6,
      alloyRatio: 8.4,
    })
    const gold = lines.find((l) => l.key === 'gold')
    const copper = lines.find((l) => l.key === 'copper')
    expect(gold.gross).toBe(505.91)
    expect(copper.gross).toBe(46.3935)
    const summary = summarizeAlloyLines(lines, Number(target))
    expect(summary.totalGross).toBe(552.3035)
    expect(summary.balanced).toBe(true)
  })

  test('normalizes purity and computes pure', () => {
    expect(normalizeAlloyPurity(1)).toBe(1)
    expect(normalizeAlloyPurity(0.916)).toBe(0.916)
    expect(normalizeAlloyPurity(91.6)).toBeCloseTo(0.916)
    expect(normalizeAlloyPurity(916)).toBeCloseTo(0.916)
    expect(computeAlloyPure(100, 0.916)).toBe(91.6)
  })

  test('hides unused extra metals until shown or filled', () => {
    const lines = createEmptyAlloyLines()
    expect(visibleAlloyLines(lines, { showExtras: false }).map((l) => l.key)).toEqual(['gold', 'silver'])
    expect(visibleAlloyLines(lines, { showExtras: true }).map((l) => l.key)).toEqual([
      'gold', 'silver', 'copper', 'cadmium', 'platinum',
    ])
  })

  test('prefers fine gold stock and hints finished 22k alloy product', () => {
    const options = [
      { id: 'a', name: 'Gold 22K Bar', mainStock: 'gold', purity: '0.916', kind: 'product' },
      { id: 'b', name: 'Fine Gold Bar', mainStock: 'gold', purity: '1', kind: 'product' },
      { id: 'c', name: '22k Alloyed Gold', mainStock: 'alloy', purity: '0.916', kind: 'product' },
    ]
    expect(pickPreferredFineGoldStock(options)?.id).toBe('b')
    expect(findFinishedAlloyProductHint(22, options).id).toBe('c')
    expect(findFinishedAlloyProductHint(22, options).message).toMatch(/22k Alloyed Gold/)
  })

  test('finished options lock to selected karat inventory product', () => {
    const options = [
      { id: '14', name: '14K alloy', mainStock: 'alloy', purity: '0.5833', kind: 'product', quantity: 1000 },
      { id: '18', name: '18K Alloyed Gold', mainStock: 'alloy', purity: '0.75', kind: 'product', quantity: 50 },
      { id: '22', name: '22K Alloyed Gold', mainStock: 'alloy', purity: '0.916', kind: 'product', quantity: 0 },
      { id: 'au', name: 'Gold 24K Bar', mainStock: 'gold', purity: '1', kind: 'product', quantity: 500 },
    ]
    expect(listFinishedAlloyOptionsForKarat(14, options).map((r) => r.id)).toEqual(['14'])
    expect(listFinishedAlloyOptionsForKarat(18, options).map((r) => r.id)).toEqual(['18'])
    expect(findFinishedAlloyProductHint(14, options).id).toBe('14')
    expect(findFinishedAlloyProductHint(14, options).name).toMatch(/14K alloy/i)
  })

  test('hides soft-deleted / duplicate finished products and prefers canonical 14k', () => {
    const products = [
      {
        _id: 'title',
        name: '14K Alloyed Gold (duplicate — use 14k alloyed gold)',
        category: 'mainStock=gold;recordType=product;productPurity=0.585',
        quantity: 0,
        isDeleted: true,
      },
      {
        _id: 'keep',
        name: '14k alloyed gold',
        category: 'mainStock=gold;recordType=product;productPurity=0.585',
        quantity: 0,
      },
      {
        _id: 'alt',
        name: '14K Alloyed Gold',
        category: 'mainStock=gold;recordType=product;productPurity=0.585',
        quantity: 0,
      },
    ]
    const options = buildAlloyStockOptions(products)
    expect(options.map((r) => r.id).sort()).toEqual(['alt', 'keep'])
    // Same normalized name collapses to the canonical lowercase SKU.
    expect(listFinishedAlloyOptionsForKarat(14, options).map((r) => r.id)).toEqual(['keep'])
    expect(findFinishedAlloyProductHint(14, options).id).toBe('keep')
  })

  test('blank mix starts empty; user picks which row to add', () => {
    const blank = createBlankAlloyMixLines()
    expect(blank).toEqual([])
    expect(listAvailableAlloyLineTemplates(blank).map((r) => r.key)).toEqual([
      'gold', 'silver', 'copper', 'cadmium', 'platinum',
    ])
    const withSilver = addAlloyLineByKey(blank, 'silver')
    expect(withSilver.map((l) => l.key)).toEqual(['silver'])
    expect(listAvailableAlloyLineTemplates(withSilver).map((r) => r.key)).toEqual([
      'gold', 'copper', 'cadmium', 'platinum',
    ])
    const withGold = addAlloyLineByKey(withSilver, 'gold')
    expect(withGold.map((l) => l.key)).toEqual(['silver', 'gold'])
    expect(removeAlloyExtraLine(withGold, 'gold').map((l) => l.key)).toEqual(['silver'])
  })

  test('Add stock menu only lists metals with matching created products', () => {
    const options = [
      { id: 'au', name: 'Gold 24K Bar', mainStock: 'gold', kind: 'product', quantity: 500 },
      { id: 'ag', name: 'Fine Silver', mainStock: 'silver', kind: 'product', quantity: 500 },
      { id: 'cu', name: 'Fine Copper', mainStock: 'copper', kind: 'product', quantity: 500 },
      { id: 'alloy', name: '18K Alloyed Gold', mainStock: 'alloy', kind: 'product', quantity: 500 },
      { id: 'st', name: 'Gold', mainStock: 'gold', kind: 'stock-type', quantity: 0 },
    ]
    expect(listAvailableAlloyLineTemplates([], { stockOptions: options }).map((r) => r.key)).toEqual([
      'gold', 'silver', 'copper',
    ])
    expect(listAvailableAlloyLineTemplates(
      [{ key: 'gold' }],
      { stockOptions: options },
    ).map((r) => r.key)).toEqual(['silver', 'copper'])
    expect(listAvailableAlloyLineTemplates([], { stockOptions: [] }).map((r) => r.key)).toEqual([])
  })

  test('input select lists catalog products only and can exclude finished id', () => {
    const options = [
      { id: 'p1', name: 'Gold 24K', kind: 'product', quantity: 12 },
      { id: 't1', name: 'Gold Main Stock', kind: 'stock-type', quantity: 0 },
      { id: 'f1', name: '22K Alloyed Gold', kind: 'product', quantity: 0 },
    ]
    expect(buildAlloyInputStockOptions(options).map((r) => r.id)).toEqual(['p1', 'f1'])
    expect(buildAlloyInputStockOptions(options, { excludeIds: ['p1'] }).map((r) => r.id)).toEqual(['f1'])
  })

  test('stock product dropdown matches line metal only', () => {
    const options = [
      { id: 'au22', name: 'Gold 22K Bar', mainStock: 'gold', kind: 'product', quantity: 10 },
      { id: 'au24', name: 'Gold 24K Bar', mainStock: 'gold', kind: 'product', quantity: 40 },
      { id: 'ag', name: 'Fine Silver', mainStock: 'silver', kind: 'product', quantity: 14 },
      { id: 'cu', name: 'Fine Copper', mainStock: 'copper', kind: 'product', quantity: 16 },
      { id: 'alloy', name: '18K Alloyed Gold', mainStock: 'alloy', kind: 'product', quantity: 5 },
      { id: 'bal', name: 'Balance 22K Alloy', mainStock: 'gold', kind: 'product', quantity: 1188.77 },
      { id: 'alloonly', name: '14K alloy', mainStock: 'alloy', kind: 'product', quantity: 1000 },
    ]
    expect(matchesAlloyLineMetal(options[0], 'gold')).toBe(true)
    expect(matchesAlloyLineMetal(options[2], 'gold')).toBe(false)
    expect(matchesAlloyLineMetal(options[5], 'gold')).toBe(true)
    expect(matchesAlloyLineMetal(options[6], 'gold')).toBe(false)
    expect(buildAlloyInputStockOptionsForLine(options, 'gold').map((r) => r.id)).toEqual([
      'au22', 'au24', 'alloy', 'bal',
    ])
    expect(buildAlloyInputStockOptionsForLine(options, 'silver').map((r) => r.id)).toEqual(['ag'])
    expect(buildAlloyInputStockOptionsForLine(options, 'copper').map((r) => r.id)).toEqual(['cu'])
  })

  test('builds posted mix list from stock movements and post result', () => {
    const fromResult = buildPostedAlloyMixEntryFromResult({
      karat: 18,
      targetGross: 10,
      reason: 'Gold alloy mix (18K 10 g)',
      finishedProduct: { name: '18K Alloyed Gold', quantity: 20 },
      consumed: [
        { name: 'Gold 24K Bar', gross: 7.5 },
        { name: 'Fine Silver', gross: 1.25 },
        { name: 'Fine Copper', gross: 1.25 },
      ],
    }, { at: '2026-10-30T10:00:00.000Z' })
    expect(fromResult).toMatchObject({
      karat: 18,
      targetGross: 10,
      finishedName: '18K Alloyed Gold',
      finishedQtyAfter: 20,
    })
    expect(fromResult.consumed).toHaveLength(3)

    const fromLedger = buildPostedAlloyMixListFromMovements([
      {
        itemId: 'fin1',
        itemName: '18K Alloyed Gold',
        change: 10,
        quantityAfter: 20,
        reason: 'Local 18K mix example — gold + silver + copper — receive 18K Alloyed Gold',
        actorName: 'Nan',
        createdAt: '2026-10-30T10:00:02.000Z',
      },
      {
        itemId: 'cu1',
        itemName: 'Fine Copper',
        change: -1.25,
        reason: 'Local 18K mix example — gold + silver + copper — consume copper',
        createdAt: '2026-10-30T10:00:01.000Z',
      },
      {
        itemId: 'ag1',
        itemName: 'Fine Silver',
        change: -1.25,
        reason: 'Local 18K mix example — gold + silver + copper — consume silver',
        createdAt: '2026-10-30T10:00:01.000Z',
      },
      {
        itemId: 'au1',
        itemName: 'Gold 24K Bar',
        change: -7.5,
        reason: 'Local 18K mix example — gold + silver + copper — consume gold',
        createdAt: '2026-10-30T10:00:01.000Z',
      },
      {
        itemName: 'Other',
        change: 1,
        reason: 'Purchase voucher',
        createdAt: '2026-10-30T09:00:00.000Z',
      },
    ])
    expect(fromLedger).toHaveLength(1)
    expect(fromLedger[0]).toMatchObject({
      karat: 18,
      targetGross: 10,
      finishedName: '18K Alloyed Gold',
      actorName: 'Nan',
    })
    expect(fromLedger[0].consumed.map((r) => r.name).sort()).toEqual([
      'Fine Copper', 'Fine Silver', 'Gold 24K Bar',
    ])
    expect(fromLedger[0].finishedProductId).toBeTruthy()
    const editLines = buildAlloyLinesFromPostedMix(fromLedger[0])
    expect(editLines.map((l) => l.key).sort()).toEqual(['copper', 'gold', 'silver'])
    expect(editLines.find((l) => l.key === 'gold').gross).toBe(7.5)
  })

  test('validateAlloyMixPost requires balance, stocks, and finished product', () => {
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'silver')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: 100,
      goldRatio: 91.6,
      alloyRatio: 8.4,
    }).map((line) => {
      if (line.role === 'gold') return { ...line, stockId: 'g1' }
      if (line.role === 'alloy') return { ...line, stockId: 's1' }
      return line
    })
    const stockOptions = [
      { id: 'g1', name: 'Fine Gold', quantity: 200 },
      { id: 's1', name: 'Silver', quantity: 50 },
      { id: 'f1', name: '22K Alloyed Gold', quantity: 0 },
    ]
    expect(validateAlloyMixPost({
      karat: 22,
      targetGross: 100,
      lines,
      finishedProductId: 'f1',
      stockOptions,
    }).ok).toBe(true)
    expect(validateAlloyMixPost({
      karat: 22,
      targetGross: 100,
      lines,
      finishedProductId: 'f1',
      stockOptions: [
        { id: 'g1', name: 'Fine Gold', quantity: 10 },
        { id: 's1', name: 'Silver', quantity: 50 },
        { id: 'f1', name: '22K Alloyed Gold', quantity: 0 },
      ],
    }).ok).toBe(false)
  })

  test('mix reason encodes posted vs updated status', () => {
    expect(buildAlloyMixReasonBase({ karat: 18, targetGross: 12 })).toBe('Gold alloy mix (18K 12 g)')
    expect(buildAlloyMixReasonBase({ karat: 18, targetGross: 12, status: 'updated' }))
      .toBe('Gold alloy mix (18K 12 g · updated)')
    expect(alloyMixStatusFromReason('Gold alloy mix (18K 12 g)')).toBe('posted')
    expect(alloyMixStatusFromReason('Gold alloy mix (18K 12 g · updated)')).toBe('updated')

    const updatedList = buildPostedAlloyMixListFromMovements([
      {
        itemId: 'fin1',
        itemName: '18K Alloyed Gold',
        change: 12,
        quantityAfter: 12,
        reason: 'Gold alloy mix (18K 12 g · updated) — receive 18K Alloyed Gold',
        actorName: 'Nan',
        createdAt: '2026-10-30T12:00:02.000Z',
      },
      {
        itemId: 'au1',
        itemName: 'Gold 24K Bar',
        change: -9,
        reason: 'Gold alloy mix (18K 12 g · updated) — consume gold',
        createdAt: '2026-10-30T12:00:01.000Z',
      },
      {
        itemId: 'fin1',
        itemName: '18K Alloyed Gold',
        change: 10,
        quantityAfter: 10,
        reason: 'Gold alloy mix (18K 10 g) — receive 18K Alloyed Gold',
        actorName: 'Nan',
        createdAt: '2026-10-30T11:00:02.000Z',
        isDeleted: true,
        deletedAt: '2026-10-30T12:00:00.000Z',
      },
      {
        itemId: 'au1',
        itemName: 'Gold 24K Bar',
        change: -7.5,
        reason: 'Gold alloy mix (18K 10 g) — consume gold',
        createdAt: '2026-10-30T11:00:01.000Z',
        isDeleted: true,
        deletedAt: '2026-10-30T12:00:00.000Z',
      },
    ])
    expect(updatedList).toHaveLength(2)
    expect(updatedList[0]).toMatchObject({
      status: 'updated',
      finishedName: '18K Alloyed Gold',
      targetGross: 12,
      isHistory: false,
    })
    expect(updatedList[1]).toMatchObject({
      status: 'posted',
      targetGross: 10,
      isHistory: true,
    })
    expect(updatedList[1].consumed.map((r) => r.name).sort()).toEqual(['Gold 24K Bar'])

    // Every prior history row for the same finished product stays visible.
    const withExtraPrior = buildPostedAlloyMixListFromMovements([
      ...[
        {
          itemId: 'fin1',
          itemName: '18K Alloyed Gold',
          change: 12,
          reason: 'Gold alloy mix (18K 12 g · updated) — receive 18K Alloyed Gold',
          createdAt: '2026-10-30T12:00:02.000Z',
        },
      ],
      {
        itemId: 'fin1',
        itemName: '18K Alloyed Gold',
        change: 10,
        reason: 'Gold alloy mix (18K 10 g) — receive 18K Alloyed Gold',
        createdAt: '2026-10-30T11:00:02.000Z',
        isDeleted: true,
        deletedAt: '2026-10-30T12:00:00.000Z',
      },
      {
        itemId: 'fin1',
        itemName: '18K Alloyed Gold',
        change: 8,
        reason: 'Gold alloy mix (18K 8 g) — receive 18K Alloyed Gold',
        createdAt: '2026-10-30T10:00:02.000Z',
        isDeleted: true,
        deletedAt: '2026-10-30T10:30:00.000Z',
      },
    ])
    expect(withExtraPrior.filter((r) => r.isHistory).map((r) => r.targetGross)).toEqual([10, 8])
    expect(withExtraPrior).toHaveLength(3)

    const grouped = groupPostedAlloyMixes(withExtraPrior)
    expect(grouped).toHaveLength(1)
    expect(grouped[0].finishedName).toBe('18K Alloyed Gold')
    expect(grouped[0].rows.map((r) => r.targetGross)).toEqual([12, 10, 8])
    expect(grouped[0].rows[0].isGroupHead).toBe(true)
    expect(grouped[0].rows[1].linkedPrior).toBe(true)
    expect(grouped[0].hasActive).toBe(true)
  })

  test('finished update form uses single product with purity percent', () => {
    expect(alloyPurityToPercent(0.75)).toBe('75')
    expect(alloyPercentToPurityFraction(75)).toBe('0.75')
    expect(patchInventoryCategoryPurity(
      'mainStock=alloy;recordType=product;productPurity=0.75',
      0.76,
    )).toMatch(/productPurity=0\.76/)

    const posted = {
      karat: 18,
      targetGross: 10,
      finishedName: '18K Alloyed Gold',
      finishedProductId: 'fin18',
      consumed: [
        { itemId: 'au', name: 'Gold 24K Bar', gross: 7.5, key: 'gold', role: 'gold' },
        { itemId: 'ag', name: 'Fine Silver', gross: 2.5, key: 'silver', role: 'alloy' },
      ],
    }
    const form = buildFinishedUpdateFormFromPosted(posted, [
      { id: 'fin18', name: '18K Alloyed Gold', purity: '0.75' },
    ])
    expect(form).toMatchObject({
      finishedName: '18K Alloyed Gold',
      gross: '10',
      purityPercent: '75',
    })

    const scaled = buildAlloyLinesForFinishedGrossUpdate(posted, { targetGross: 20 })
    expect(scaled.find((l) => l.key === 'gold').gross).toBe(15)
    expect(scaled.find((l) => l.key === 'silver').gross).toBe(5)
  })

  test('update mix sheet example: 266.6667→266 keeps shares and metal loss', () => {
    const posted = {
      karat: 18,
      targetGross: 266.6667,
      finishedName: '18K Alloyed Gold',
      finishedProductId: 'fin18',
      consumed: [
        { itemId: 'au', name: 'gold bar', gross: 200, key: 'gold', role: 'gold' },
        { itemId: 'ag', name: 'silver pure', gross: 36.6, key: 'silver', role: 'alloy' },
        { itemId: 'cu', name: 'cop pure', gross: 30, key: 'copper', role: 'extra' },
      ],
    }
    const scaled = buildAlloyLinesForFinishedGrossUpdate(posted, { targetGross: 266 })
    const gold = scaled.find((l) => l.key === 'gold')
    const silver = scaled.find((l) => l.key === 'silver')
    const copper = scaled.find((l) => l.key === 'copper')
    const metalSum = Number(gold.gross) + Number(silver.gross) + Number(copper.gross)

    expect(gold.gross).toBe(199.5)
    expect(computeAlloyMetalLoss(gold.gross, 200)).toBe(-0.5)
    expect(computeAlloyMixShare(gold.gross, 266)).toBe('0.75')

    expect(silver.gross).toBe(36.5085)
    expect(computeAlloyMetalLoss(silver.gross, 36.6)).toBe(-0.0915)

    // Last metal absorbs rounding so metals always equal finished target.
    expect(metalSum).toBe(266)
    expect(copper.gross).toBe(29.9915)
    expect(computeAlloyMetalLoss(copper.gross, 30)).toBe(-0.0085)
  })

  test('gold input 7.5 @ 18K → mix target 10; update 10→9.5 stays balanced', () => {
    expect(computeCalculatedGrossFromGoldWeight(7.5, 75)).toBe('10')
    const posted = {
      karat: 18,
      targetGross: 10,
      finishedName: '18K Alloyed Gold',
      finishedProductId: 'fin18',
      consumed: [
        { itemId: 'au', name: 'gold', gross: 7.5, key: 'gold', role: 'gold' },
        { itemId: 'ag', name: 'silver', gross: 1.25, key: 'silver', role: 'alloy' },
        { itemId: 'cu', name: 'copper', gross: 1.25, key: 'copper', role: 'extra' },
      ],
    }
    const scaled = buildAlloyLinesForFinishedGrossUpdate(posted, { targetGross: 9.5 })
    const sum = scaled.reduce((s, l) => s + Number(l.gross || 0), 0)
    expect(sum).toBe(9.5)
    expect(computeAlloyMetalLoss(9.5, 10)).toBe(-0.5)
    expect(computeAlloyMixShare(scaled.find((l) => l.key === 'gold').gross, 9.5)).toBe('0.75')
  })

  test('normalize + suggest next BMG batch no', () => {
    expect(normalizeAlloyMixBatchNo('1')).toBe('BMG-0001')
    expect(normalizeAlloyMixBatchNo('0002')).toBe('BMG-0002')
    expect(normalizeAlloyMixBatchNo('bmg-12')).toBe('BMG-0012')
    expect(normalizeAlloyMixBatchNo('BMG-0001')).toBe('BMG-0001')
    expect(normalizeAlloyMixBatchNo('')).toBe('')
    expect(displayAlloyMixBatchNo('BMG-0002__REV__ASSEMBLY')).toBe('BMG-0002')
    expect(displayAlloyMixBatchNo('BMG-0009__REV__1')).toBe('BMG-0009')
    expect(displayAlloyMixBatchNo('BMG-0008')).toBe('BMG-0008')
    expect(suggestNextAlloyMixBatchNo([])).toBe('BMG-0001')

    expect(suggestNextAlloyMixBatchNo(['BMG-0001', 'BMG-0001__REV__9'])).toBe('BMG-0002')
    expect(suggestNextAlloyMixBatchNo(['BMG-0003'])).toBe('BMG-0004')
  })

  test('resolveAlloyMixJobForPostedRow falls back to mix code when reason drifts', () => {
    const job = {
      mixCode: 'BMG-0002',
      reasonBase: 'Gold alloy mix (22K 538.63 g · updated)',
      status: 'closed',
      history: [{ action: 'transfer_finished', note: 'Closed to Balance 22K Alloy (536.95 g)' }],
    }
    const { byReason, byMixCode } = indexAlloyMixJobsByReasonAndMixCode([job])
    expect(byReason[job.reasonBase]).toBe(job)
    expect(byMixCode['BMG-0002']).toBe(job)

    const drifted = resolveAlloyMixJobForPostedRow(
      {
        reason: 'Gold alloy mix (22K 538.49 g · updated)',
        mixCode: 'BMG-0002',
        batchNumber: 'BMG-0002',
      },
      byReason,
      byMixCode,
    )
    expect(drifted).toBe(job)
    expect(drifted.status).toBe('closed')
  })

  test('injectLinkedMixVersionsFromFloor restores Posted → Updated linked rows', () => {
    const posted = [{
      id: 'active-1',
      reason: 'Gold alloy mix (22K 1089.93 g · updated)',
      at: '2026-12-03T13:08:00.000Z',
      karat: 22,
      targetGross: 1089.93,
      finishedName: '22k alloyed gold',
      finishedProductId: 'fin',
      consumed: [{ itemId: 'au', name: 'Gold Bar', gross: 999.4654 }],
      status: 'updated',
      isHistory: false,
      mixCode: 'BMG-0005',
      batchNumber: 'BMG-0005',
      actorName: 'ADMIN',
    }]
    const jobsByReason = {
      'Gold alloy mix (22K 1089.93 g · updated)': {
        mixCode: 'BMG-0005',
        rootMixCode: 'BMG-0005',
        reasonBase: 'Gold alloy mix (22K 1089.93 g · updated)',
        karat: 22,
        finishedProductName: '22k alloyed gold',
        linkedMixVersions: [
          { status: 'posted', targetGross: 1090.513, metalLossGross: 0, cumulativeLoss: 0, department: 'melting', at: '2026-12-03T11:00:00.000Z' },
          { status: 'updated', targetGross: 1090.25, metalLossGross: 0.263, cumulativeLoss: 0.263, department: 'melting', at: '2026-12-03T11:10:00.000Z' },
          { status: 'updated', targetGross: 1089.93, metalLossGross: 0.32, cumulativeLoss: 0.583, department: 'rolling', at: '2026-12-03T13:08:00.000Z' },
        ],
      },
    }
    const expanded = injectLinkedMixVersionsFromFloor(posted, jobsByReason)
    expect(expanded).toHaveLength(3)
    const grouped = groupPostedAlloyMixes(expanded)
    expect(grouped).toHaveLength(1)
    expect(grouped[0].rows.map((r) => r.targetGross)).toEqual([1089.93, 1090.25, 1090.513])
    expect(grouped[0].rows.filter((r) => r.isHistory)).toHaveLength(2)
  })

  test('buildAlloyMixPayload includes reuseMixCode for chosen batch', () => {
    const payload = buildAlloyMixPayload({
      karat: 22,
      targetGross: 100,
      finishedProductId: 'fin',
      reuseMixCode: 'bmg-1',
      lines: [{ stockId: 'au', gross: 91.6, role: 'gold', label: 'gold' }],
    })
    expect(payload.reuseMixCode).toBe('BMG-0001')
  })

  test('buildAlloyMixPayload consumes originalGross when oxidation reduced the line', () => {
    const payload = buildAlloyMixPayload({
      karat: 18,
      targetGross: 261.18,
      finishedProductId: 'fin18',
      lines: [
        { stockId: 'au', gross: 198.45, originalGross: 199.05, role: 'gold', label: 'gold' },
        { stockId: 'ag', gross: 43.5, originalGross: 47.12, role: 'alloy', label: 'silver' },
        { stockId: 'cu', gross: 19.23, originalGross: 19.23, role: 'extra', label: 'copper' },
      ],
    })
    expect(payload.targetGross).toBe(261.18)
    expect(payload.lines.find((l) => l.itemId === 'au').gross).toBe(199.05)
    expect(payload.lines.find((l) => l.itemId === 'ag').gross).toBe(47.12)
    expect(payload.lines.find((l) => l.itemId === 'cu').gross).toBe(19.23)
    const consumeSum = payload.lines.reduce((s, l) => s + l.gross, 0)
    expect(consumeSum - payload.targetGross).toBeCloseTo(4.22, 2)
  })

  test('resolveAlloyUpdateOriginalGross keeps first consume so vault re-consume stays full', () => {
    // After 1st Update, display gross is remain (99); vault take stays on consumeGross (100).
    expect(resolveAlloyUpdateOriginalGross({ gross: 99, consumeGross: 100 })).toBe(100)
    expect(resolveAlloyUpdateOriginalGross({ gross: 99 })).toBe(99)
    // 2nd Update: vault still consumes original; AML lossGross is this step only.
    const payload = buildAlloyMixPayload({
      karat: 14,
      targetGross: 98.5,
      finishedProductId: 'fin14',
      lines: [
        {
          stockId: 'au',
          gross: 70,
          originalGross: resolveAlloyUpdateOriginalGross({ gross: 70.5, consumeGross: 71 }),
          priorRemainGross: 70.5,
          role: 'gold',
          label: 'gold',
        },
        {
          stockId: 'ag',
          gross: 28.5,
          originalGross: resolveAlloyUpdateOriginalGross({ gross: 28.5, consumeGross: 29 }),
          priorRemainGross: 28.5,
          role: 'alloy',
          label: 'silver',
        },
      ],
    })
    const consumeSum = payload.lines.reduce((s, l) => s + l.gross, 0)
    expect(consumeSum).toBeCloseTo(100, 3)
    expect(consumeSum - payload.targetGross).toBeCloseTo(1.5, 3)
    expect(payload.lines.find((l) => l.itemId === 'au').remainGross).toBe(70)
    // This step: 70.5 − 70 = 0.5 (prior Melting AML stays on account 5500).
    expect(payload.lines.find((l) => l.itemId === 'au').lossGross).toBeCloseTo(0.5, 3)
    expect(payload.lines.find((l) => l.itemId === 'ag').lossGross).toBe(0)
  })

  test('buildAlloyMixPayload AML lossGross is this Update step vs prior remain', () => {
    const payload = buildAlloyMixPayload({
      karat: 22,
      targetGross: 551.6,
      finishedProductId: 'fin22',
      lines: [
        {
          stockId: 'au',
          gross: 505.828,
          originalGross: 506.038,
          priorRemainGross: 505.91,
          role: 'gold',
          label: 'gold',
        },
        {
          stockId: 'cu',
          gross: 45.772,
          originalGross: 45.791,
          priorRemainGross: 45.791,
          role: 'extra',
          label: 'copper',
        },
      ],
    })
    expect(payload.lines.find((l) => l.itemId === 'au').gross).toBe(506.038)
    expect(payload.lines.find((l) => l.itemId === 'au').remainGross).toBe(505.828)
    // This step vs prior: 505.91 − 505.828 = 0.082 (not full 0.210 from original).
    expect(payload.lines.find((l) => l.itemId === 'au').lossGross).toBeCloseTo(0.082, 3)
    expect(payload.lines.find((l) => l.itemId === 'cu').lossGross).toBeCloseTo(0.019, 3)
  })

  test('buildPostedAlloyMixEntryFromResult keeps consumeGross when remain is encoded', () => {
    const entry = buildPostedAlloyMixEntryFromResult({
      karat: 14,
      targetGross: 99,
      finishedProduct: { id: 'fin', name: '14k', quantity: 99 },
      reason: 'Gold alloy mix (14K 99 g · updated)',
      consumed: [
        { itemId: 'au', name: 'Gold 24K Bar', label: 'gold', gross: 71, remainGross: 70.5, lossGross: 0.5 },
      ],
    })
    expect(entry.consumed[0].consumeGross).toBe(71)
    expect(entry.consumed[0].gross).toBe(70.5)
    expect(resolveAlloyUpdateOriginalGross(entry.consumed[0])).toBe(71)
  })

  test('changing gold mix share rebalances silver/copper so metals still equal finished', () => {
    const lines = [
      { key: 'gold', stockId: 'au', metalPurity: '1', purityPercent: '0.75', gross: 199.05, pure: 199.05 },
      { key: 'silver', stockId: 'ag', metalPurity: '1', purityPercent: '0.177543', gross: 47.12, pure: 47.12 },
      { key: 'copper', stockId: 'cu', metalPurity: '1', purityPercent: '0.072457', gross: 19.23, pure: 19.23 },
    ]
    const next = rebalanceAlloyUpdateLinesAfterShareChange(lines, {
      changedKey: 'gold',
      nextShare: '0.70',
      finishedGross: 265.4,
    })
    const gold = next.find((l) => l.key === 'gold')
    const silver = next.find((l) => l.key === 'silver')
    const copper = next.find((l) => l.key === 'copper')
    const shareSum = Number(gold.purityPercent) + Number(silver.purityPercent) + Number(copper.purityPercent)
    const metalSum = Number(gold.gross) + Number(silver.gross) + Number(copper.gross)

    expect(Number(gold.purityPercent)).toBeCloseTo(0.7, 5)
    expect(Number(gold.gross)).toBeCloseTo(185.78, 2)
    expect(shareSum).toBeCloseTo(1, 5)
    expect(metalSum).toBeCloseTo(265.4, 2)
    // Remaining 0.30 split in prior silver:copper ratio (~0.177543:0.072457).
    expect(Number(silver.purityPercent) / Number(copper.purityPercent)).toBeCloseTo(0.177543 / 0.072457, 3)
  })

  test('Inputs OUT scales consume→remain when finished is lower (oxidation update)', () => {
    const displayed = applyOxidationRemainToConsumedDisplay(
      [
        { itemId: 'au', name: 'Gold 24K Bar', gross: 50 },
        { itemId: 'ag', name: 'Fine Silver', gross: 35.715 },
      ],
      81.715,
    )
    const gold = displayed.find((r) => r.itemId === 'au')
    const silver = displayed.find((r) => r.itemId === 'ag')
    expect(gold.consumeGross).toBe(50)
    expect(silver.consumeGross).toBe(35.715)
    expect(Number(gold.gross) + Number(silver.gross)).toBeCloseTo(81.715, 3)
    expect(Number(gold.gross)).toBeCloseTo(50 * (81.715 / 85.715), 2)
    expect(Number(silver.gross)).toBeCloseTo(35.715 * (81.715 / 85.715), 2)
  })

  test('posted list Inputs OUT uses remain grams after oxidation update', () => {
    const rows = buildPostedAlloyMixListFromMovements([
      {
        itemId: 'au',
        itemName: 'Gold 24K Bar',
        change: -50,
        reason: 'Gold alloy mix (14K 81.715 g · updated) — consume gold',
        createdAt: '2026-11-13T07:19:21.690Z',
        isDeleted: false,
      },
      {
        itemId: 'ag',
        itemName: 'Fine Silver',
        change: -35.715,
        reason: 'Gold alloy mix (14K 81.715 g · updated) — consume silver',
        createdAt: '2026-11-13T07:19:21.921Z',
        isDeleted: false,
      },
      {
        itemId: 'fin',
        itemName: '14k alloyed gold',
        change: 81.715,
        quantityAfter: 81.715,
        reason: 'Gold alloy mix (14K 81.715 g · updated) — receive 14k alloyed gold (metal loss 4 g)',
        createdAt: '2026-11-13T07:19:22.059Z',
        isDeleted: false,
      },
    ])
    expect(rows).toHaveLength(1)
    const gold = rows[0].consumed.find((c) => c.name === 'Gold 24K Bar')
    const silver = rows[0].consumed.find((c) => c.name === 'Fine Silver')
    expect(rows[0].targetGross).toBe(81.715)
    expect(Number(gold.gross) + Number(silver.gross)).toBeCloseTo(81.715, 3)
    expect(Number(gold.gross)).not.toBe(50)
    expect(Number(silver.gross)).not.toBe(35.715)
  })

  test('vault add metal consume+receive bumps posted target and Inputs', () => {
    const rows = buildPostedAlloyMixListFromMovements([
      {
        itemId: 'fin',
        itemName: '22k alloyed gold',
        change: 20,
        quantityAfter: 571.51,
        reason: 'Gold alloy mix (22K 551.51 g) — receive 22k alloyed gold (vault add)',
        createdAt: '2026-11-21T12:00:02.000Z',
      },
      {
        itemId: 'cd',
        itemName: 'cadmium',
        change: -20,
        reason: 'Gold alloy mix (22K 551.51 g) — consume cadmium (vault add)',
        createdAt: '2026-11-21T12:00:01.000Z',
      },
      {
        itemId: 'fin',
        itemName: '22k alloyed gold',
        change: 551.51,
        quantityAfter: 551.51,
        reason: 'Gold alloy mix (22K 551.51 g) — receive 22k alloyed gold',
        createdAt: '2026-11-21T10:00:02.000Z',
      },
      {
        itemId: 'au',
        itemName: 'Gold 24K Bar',
        change: -505.5,
        reason: 'Gold alloy mix (22K 551.51 g) — consume gold',
        createdAt: '2026-11-21T10:00:01.000Z',
      },
      {
        itemId: 'ag',
        itemName: 'Fine Silver',
        change: -46.01,
        reason: 'Gold alloy mix (22K 551.51 g) — consume silver',
        createdAt: '2026-11-21T10:00:01.000Z',
      },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0].targetGross).toBe(571.51)
    expect(rows[0].consumed.map((c) => c.name).sort()).toEqual([
      'Fine Silver', 'Gold 24K Bar', 'cadmium',
    ])
    expect(rows[0].consumed.find((c) => c.name === 'cadmium').gross).toBe(20)
  })

  test('legacy vault add metal reason still bumps targetGross', () => {
    const rows = buildPostedAlloyMixListFromMovements([
      {
        itemId: 'cd',
        itemName: 'cadmium',
        change: -20,
        reason: 'Gold alloy mix (22K 551.51 g) — vault add metal cadmium',
        createdAt: '2026-11-21T12:00:00.000Z',
      },
      {
        itemId: 'fin',
        itemName: '22k alloyed gold',
        change: 551.51,
        reason: 'Gold alloy mix (22K 551.51 g) — receive 22k alloyed gold',
        createdAt: '2026-11-21T10:00:00.000Z',
      },
      {
        itemId: 'au',
        itemName: 'Gold 24K Bar',
        change: -500,
        reason: 'Gold alloy mix (22K 551.51 g) — consume gold',
        createdAt: '2026-11-21T10:00:00.000Z',
      },
    ])
    expect(rows[0].targetGross).toBe(571.51)
    expect(rows[0].consumed.some((c) => c.name === 'cadmium')).toBe(true)
  })

  test('mergePostedMixWithFloorJob prefers vault-bumped job gross and extras', () => {
    const posted = {
      reason: 'Gold alloy mix (22K 551.51 g)',
      targetGross: 551.51,
      finishedProductId: 'fin',
      consumed: [
        { itemId: 'au', name: 'Gold 24K Bar', gross: 505.5, role: 'gold' },
        { itemId: 'ag', name: 'Fine Silver', gross: 46.01, role: 'alloy' },
      ],
    }
    const merged = mergePostedMixWithFloorJob(posted, {
      targetGross: 571.51,
      inputComponents: [
        { itemId: 'au', name: 'Gold 24K Bar', gross: 505.5, role: 'gold' },
        { itemId: 'ag', name: 'Fine Silver', gross: 46.01, role: 'alloy' },
        { itemId: 'cd', name: 'cadmium', gross: 20, role: 'extra' },
      ],
    })
    expect(merged.targetGross).toBe(571.51)
    expect(merged.consumed.some((c) => c.name === 'cadmium' && c.gross === 20)).toBe(true)
  })

  test('Available stock lists finished alloy on hand and infers karat', () => {
    const options = [
      {
        id: 'f22',
        name: '22K Alloyed Gold',
        mainStock: 'gold',
        purity: '0.916',
        kind: 'product',
        quantity: 42.5,
      },
      {
        id: 'f18',
        name: '18K Alloyed Gold',
        mainStock: 'gold',
        purity: '0.75',
        kind: 'product',
        quantity: 0,
      },
      {
        id: 'au',
        name: 'Fine Gold',
        mainStock: 'gold',
        purity: '1',
        kind: 'product',
        quantity: 100,
      },
      {
        id: 'bare14',
        name: '14K alloy',
        mainStock: 'alloy',
        purity: '0.583333',
        kind: 'product',
        quantity: 1000,
      },
      {
        id: 'bal22',
        name: 'Balance 22K Alloy',
        mainStock: 'gold',
        purity: '0.916667',
        kind: 'product',
        quantity: 1188.7686,
      },
    ]
    expect(inferKaratFromFinishedAlloyOption(options[0])).toBe(22)
    const available = listAvailableFinishedAlloyStock(options, { karat: 22 })
    expect(available.map((r) => r.id).sort()).toEqual(['bal22', 'f22'])
    expect(available.find((r) => r.id === 'f22')).toMatchObject({ onHand: 42.5, karat: 22 })
    expect(listAvailableFinishedAlloyStock(options, { karat: 18 })).toHaveLength(0)
    // Bare "14K alloy" is not an Available stock wash product.
    expect(listAvailableFinishedAlloyStock(options).map((r) => r.id)).not.toContain('bare14')
  })

  test('Available stock wash can include Balance + extra metal (cadmium)', () => {
    const balance = {
      id: 'bal22',
      name: 'Balance 22K Alloy',
      purity: '0.916667',
      quantity: 1188.7686,
      onHand: 1188.7686,
      karat: 22,
    }
    const stockOptions = [
      { id: 'bal22', name: 'Balance 22K Alloy', quantity: 1188.7686, kind: 'product', purity: '0.916667' },
      { id: 'cd', name: 'Cadmium', quantity: 50, kind: 'product', purity: '1' },
    ]
    const wash = buildAvailableStockWashMix({
      option: balance,
      balanceGross: 100,
      extras: [{ key: 'wash-cd', stockId: 'cd', gross: 2.5, purity: '1' }],
      stockOptions,
    })
    expect(wash.targetGross).toBe(102.5)
    expect(wash.lines).toHaveLength(2)
    expect(wash.lines[0]).toMatchObject({
      stockId: 'bal22',
      gross: 100,
      purity: '0.916667',
      fromAvailableStock: true,
    })
    expect(wash.lines[1]).toMatchObject({
      stockId: 'cd',
      gross: 2.5,
      fromAvailableWashExtra: true,
    })
    expect(validateAlloyMixPost({
      karat: 22,
      targetGross: wash.targetGross,
      lines: wash.lines,
      finishedProductId: 'bal22',
      stockOptions,
    }).ok).toBe(true)
  })

  test('Available stock add-on balances shortfall and wash post allows finished as input', () => {
    let lines = createBlankAlloyMixLines()
    lines = addAlloyLineByKey(lines, 'gold')
    lines = addAlloyLineByKey(lines, 'silver')
    lines = applyAlloyRecipeToLines(lines, {
      targetGross: 100,
      goldRatio: 91.6,
      alloyRatio: 8.4,
    }).map((line) => {
      if (line.role === 'gold') return { ...line, stockId: 'g1', gross: 70, pure: 70 }
      if (line.role === 'alloy') return { ...line, stockId: 's1', gross: 10, pure: 10 }
      return line
    })
    expect(suggestAvailableStockAddGross({ onHand: 42.5, lines, targetGross: 100 })).toBe(20)

    const finished = {
      id: 'f22',
      name: '22K Alloyed Gold',
      purity: '0.916',
      quantity: 42.5,
      onHand: 42.5,
      karat: 22,
    }
    lines = addAvailableFinishedStockToMixLines(lines, finished, { gross: 20 })
    expect(lines.find((l) => l.fromAvailableStock)).toMatchObject({
      stockId: 'f22',
      gross: 20,
      fromAvailableStock: true,
    })
    expect(summarizeAlloyLines(lines, 100).balanced).toBe(true)

    const stockOptions = [
      { id: 'g1', name: 'Fine Gold', quantity: 200, kind: 'product' },
      { id: 's1', name: 'Silver', quantity: 50, kind: 'product' },
      { id: 'f22', name: '22K Alloyed Gold', quantity: 42.5, kind: 'product', purity: '0.916' },
    ]
    expect(validateAlloyMixPost({
      karat: 22,
      targetGross: 100,
      lines,
      finishedProductId: 'f22',
      stockOptions,
    }).ok).toBe(true)

    const washLines = addAvailableFinishedStockToMixLines([], finished, { gross: 42.5 })
    const washCheck = validateAlloyMixPost({
      karat: 22,
      targetGross: 42.5,
      lines: washLines,
      finishedProductId: 'f22',
      stockOptions,
    })
    expect(washCheck.ok).toBe(true)
    const payload = buildAlloyMixPayload({
      karat: 22,
      targetGross: 42.5,
      finishedProductId: 'f22',
      lines: washLines,
      reuseMixCode: 'BMG-0009',
    })
    expect(payload.allowFinishedAsInput).toBe(true)
    expect(payload.lines[0].fromAvailableStock).toBe(true)
  })
})
