const mongoose = require('mongoose')
const {
  startMongoMemoryServer,
  isMongooseConnected,
  disconnectMongooseIfConnected,
} = require('./mongoMemoryTestServer')
const { createAlloyMixService } = require('../services/erpAccounting/alloyMixService')
const {
  allocateMixJob,
  receiveMixJob,
  listMixJobs,
  serializeJob,
  autoUpdateAlloyMixAfterMetalOut,
  addMetalToVaultMix,
  buildLinkedMixVersionsFromOpsRows,
} = require('../services/erpAccounting/alloyMixFloorBridge')
const InventoryItem = require('../models/InventoryItem')
const StockMovement = require('../models/StockMovement')
const User = require('../models/User')
const ChartOfAccount = require('../models/ChartOfAccount')
const AccountMapping = require('../models/AccountMapping')
const Ledger = require('../models/Ledger')
const Transaction = require('../models/Transaction')
const AlloyMixJob = require('../models/AlloyMixJob')
const ProductionStockLot = require('../models/ProductionStockLot')
const ProductionStockStatusEvent = require('../models/ProductionStockStatusEvent')
const OperationsProductionEntry = require('../models/OperationsProductionEntry')
const FloorBatchEntry = require('../models/FloorBatchEntry')
const { ALLOY_METAL_LOSS_MAPPING_TYPE } = require('../services/erpAccounting/alloyMixService')

let mongo

beforeAll(async () => {
  process.env.NODE_ENV = 'test'
  process.env.DEFAULT_TENANT = 'mg'
  mongo = await startMongoMemoryServer()
  await mongoose.connect(mongo.getUri())
})

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
})

afterEach(async () => {
  if (!isMongooseConnected(mongoose)) return
  await Promise.all([
    InventoryItem.deleteMany({}),
    StockMovement.deleteMany({}),
    ChartOfAccount.deleteMany({}),
    AccountMapping.deleteMany({}),
    Ledger.deleteMany({}),
    Transaction.deleteMany({}),
    User.deleteMany({}),
    AlloyMixJob.deleteMany({}),
    ProductionStockLot.deleteMany({}),
    ProductionStockStatusEvent.deleteMany({}),
    OperationsProductionEntry.deleteMany({}),
    FloorBatchEntry.deleteMany({}),
  ])
})

async function seedMixFixture() {
  const user = await User.create({
    name: 'alloy-floor-user',
    email: 'alloy-floor@example.com',
    password: 'password123',
    role: 'super_admin',
  })
  const invAcct = await ChartOfAccount.create({
    accountName: 'Metal Inventory',
    accountCode: '1300',
    accountType: 'Asset',
    createdBy: user._id,
  })
  const lossParty = await ChartOfAccount.create({
    accountName: 'Metal Loss',
    accountCode: 'AML',
    accountType: 'Expense',
    createdBy: user._id,
  })
  await AccountMapping.create({
    mappingType: ALLOY_METAL_LOSS_MAPPING_TYPE,
    debitAccountId: lossParty._id,
    creditAccountId: invAcct._id,
    isActive: true,
    description: 'alloy loss',
  })

  const fineGold = await InventoryItem.create({
    name: 'Gold 24K Bar',
    sku: 'AU-24K',
    category: 'mainStock=gold;metalType=gold;recordType=product;productPurity=1',
    quantity: 100,
    unit: 'grams',
    unitCost: 50,
    ledgerAccountId: invAcct._id,
    createdBy: user._id,
    updatedBy: user._id,
  })
  await StockMovement.create({
    itemId: fineGold._id,
    itemName: fineGold.name,
    change: 100,
    quantityBefore: 0,
    quantityAfter: 100,
    reason: 'seed',
    actorId: user._id,
    actorName: user.name,
  })

  const silver = await InventoryItem.create({
    name: 'Fine Silver',
    sku: 'AG-FINE',
    category: 'mainStock=silver;metalType=silver;recordType=product;productPurity=0.999',
    quantity: 100,
    unit: 'grams',
    unitCost: 1,
    ledgerAccountId: invAcct._id,
    createdBy: user._id,
    updatedBy: user._id,
  })
  await StockMovement.create({
    itemId: silver._id,
    itemName: silver.name,
    change: 100,
    quantityBefore: 0,
    quantityAfter: 100,
    reason: 'seed',
    actorId: user._id,
    actorName: user.name,
  })

  const finished = await InventoryItem.create({
    name: '14k alloyed gold',
    sku: 'AU-14K',
    category: 'mainStock=gold;metalType=gold;recordType=product;productPurity=0.585',
    quantity: 0,
    unit: 'grams',
    unitCost: 0,
    ledgerAccountId: invAcct._id,
    createdBy: user._id,
    updatedBy: user._id,
  })

  const service = createAlloyMixService({
    InventoryItem,
    StockMovement,
    Ledger,
    AccountMapping,
    Transaction,
    ChartOfAccount,
  })

  return { user, fineGold, silver, finished, service }
}

describe('alloy mix floor bridge', () => {
  test('buildLinkedMixVersionsFromOpsRows rebuilds Posted → Updated chain', () => {
    const versions = buildLinkedMixVersionsFromOpsRows([
      { departmentKey: 'melting', metalIn: 1090.513, metalOut: 1090.513, metalLoss: 0, date: '2026-12-03', createdAt: '2026-12-03T11:00:00.000Z' },
      { departmentKey: 'melting', metalIn: 1090.513, metalOut: 1090.25, metalLoss: 0.263, date: '2026-12-03', createdAt: '2026-12-03T11:10:00.000Z' },
      { departmentKey: 'rolling', metalIn: 1090.25, metalOut: 1089.93, metalLoss: 0.32, date: '2026-12-03', createdAt: '2026-12-03T13:00:00.000Z' },
      { departmentKey: 'finished_goods', metalIn: 1089.93, metalOut: 1089.93, metalLoss: 0, date: '2026-12-03', createdAt: '2026-12-03T13:10:00.000Z' },
    ])
    expect(versions.map((v) => [v.status, v.targetGross, v.cumulativeLoss])).toEqual([
      ['posted', 1090.513, 0],
      ['updated', 1090.25, 0.263],
      ['updated', 1089.93, 0.583],
    ])
  })

  test('post mix creates Mix Job in vault + lot + Ops vault IN', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 35, role: 'silver', label: 'silver' },
      ],
    })

    expect(result.success).toBe(true)
    expect(result.mixJob?.mixCode).toMatch(/^BMG-\d{4}$/)
    expect(result.mixJob?.status).toBe('in_vault')
    expect(result.mixJob?.currentDepartment).toBe('vault_room')

    const jobs = await listMixJobs({ department: 'vault_room' })
    expect(jobs).toHaveLength(1)
    expect(serializeJob(jobs[0]).canUpdateMix).toBe(true)
    // Prefer remain grams in the finished bar (target 80; consume 85 → metal loss scaled).
    const inputs = serializeJob(jobs[0]).inputComponents
    const goldIn = inputs.find((row) => row.name === 'Gold 24K Bar')
    const silverIn = inputs.find((row) => row.name === 'Fine Silver')
    expect(goldIn).toBeTruthy()
    expect(silverIn).toBeTruthy()
    // 80 g target × karat split — tolerate 4-dp rounding (47.0588 / 32.9412).
    expect(Number(goldIn.gross)).toBeCloseTo(47.059, 2)
    expect(Number(silverIn.gross)).toBeCloseTo(32.941, 2)

    const lots = await ProductionStockLot.find({ inventoryItemId: finished._id })
    expect(lots).toHaveLength(1)
    expect(lots[0].status).toBe('NEW_STOCK')
    expect(Number(lots[0].grossWeight)).toBe(80)

    const ops = await OperationsProductionEntry.find({ source: 'gold_alloy' })
    expect(ops.length).toBeGreaterThanOrEqual(1)
    expect(ops.some((r) => r.departmentKey === 'vault_room' && Number(r.metalIn) === 80)).toBe(true)
  })

  test('vault add metal bumps job, finished stock, and Ops vault Metal IN', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const cadmium = await InventoryItem.create({
      name: 'cadmium',
      sku: 'CD-FINE',
      category: 'mainStock=cadmium;metalType=cadmium;recordType=product;productPurity=1',
      quantity: 50,
      unit: 'grams',
      unitCost: 2,
      ledgerAccountId: fineGold.ledgerAccountId,
      createdBy: user._id,
      updatedBy: user._id,
    })
    await StockMovement.create({
      itemId: cadmium._id,
      itemName: cadmium.name,
      change: 50,
      quantityBefore: 0,
      quantityAfter: 50,
      reason: 'seed',
      actorId: user._id,
      actorName: user.name,
    })

    const posted = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 30, role: 'silver', label: 'silver' },
      ],
    })
    expect(posted.success).toBe(true)
    const mixId = posted.mixJob?.id || posted.mixJob?._id
    expect(mixId).toBeTruthy()

    const beforeFin = await InventoryItem.findById(finished._id)
    const beforeFinQty = Number(beforeFin.quantity)

    const job = await addMetalToVaultMix({
      user,
      mixId,
      productId: String(cadmium._id),
      gross: 20,
      purity: 100,
    })

    expect(Number(job.targetGross)).toBe(100)
    expect(job.inputComponents).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'cadmium', gross: 20, role: 'extra' }),
    ]))

    const ops = await OperationsProductionEntry.find({
      source: 'gold_alloy',
      departmentKey: 'vault_room',
      alloyMixCode: job.mixCode,
      $or: [{ metalOut: null }, { metalOut: { $exists: false } }],
    })
    expect(ops).toHaveLength(1)
    expect(Number(ops[0].metalIn)).toBe(100)

    const lot = await ProductionStockLot.findById(job.stockLotId)
    expect(Number(lot.grossWeight)).toBe(100)

    const afterCd = await InventoryItem.findById(cadmium._id)
    expect(Number(afterCd.quantity)).toBe(30)

    const afterFin = await InventoryItem.findById(finished._id)
    expect(Number(afterFin.quantity)).toBe(beforeFinQty + 20)

    // Formal Updated Mix re-post (not vault-add movements).
    const moves = await StockMovement.find({
      isDeleted: { $ne: true },
      reason: /updated/i,
    })
    expect(moves.some((m) => Number(m.change) === -20 && /consume/i.test(m.reason) && /cadmium/i.test(m.reason))).toBe(true)
    expect(moves.some((m) => Number(m.change) === 100 && /receive/i.test(m.reason))).toBe(true)
    expect(String(job.reasonBase || '')).toMatch(/updated/i)

    const opsNote = await OperationsProductionEntry.findOne({
      source: 'gold_alloy',
      departmentKey: 'vault_room',
      alloyMixCode: job.mixCode,
      $or: [{ metalOut: null }, { metalOut: { $exists: false } }],
    })
    expect(Number(opsNote?.metalIn)).toBe(100)
    expect(String(opsNote?.breakdown || '')).toMatch(/Add metal:.*cadmium.*\+20/i)
    expect(String(opsNote?.transferFromDepartment || '')).toBe('update_mix')
  })

  test('serializeJobs heals stale Ops vault Metal IN after prior vault add', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const posted = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 30, role: 'silver', label: 'silver' },
      ],
    })
    const mixCode = posted.mixJob.mixCode
    await AlloyMixJob.updateOne(
      { mixCode },
      { $set: { targetGross: 100, fineGold: 50 } },
    )
    const open = await OperationsProductionEntry.findOne({
      source: 'gold_alloy',
      alloyMixCode: mixCode,
      departmentKey: 'vault_room',
    })
    expect(Number(open.metalIn)).toBe(80)

    const { serializeJobs } = require('../services/erpAccounting/alloyMixFloorBridge')
    const jobs = await listMixJobs({ department: 'vault_room' })
    await serializeJobs(jobs)

    const healed = await OperationsProductionEntry.findById(open._id)
    expect(Number(healed.metalIn)).toBe(100)
    expect(Number(healed.fineGold)).toBe(50)
  })

  test('serializeJobs opens Vault Ops IN when mix is in vault but visit was closed', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const posted = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 30, role: 'silver', label: 'silver' },
      ],
    })
    const mixCode = posted.mixJob.mixCode
    await AlloyMixJob.updateOne(
      { mixCode },
      { $set: { targetGross: 95, fineGold: 48 } },
    )
    // Close the only vault visit (as if allocate OUT already happened).
    await OperationsProductionEntry.updateMany(
      { source: 'gold_alloy', alloyMixCode: mixCode, departmentKey: 'vault_room' },
      { $set: { metalOut: 80, batchOverAt: new Date(), metalLoss: 0 } },
    )

    const { serializeJobs } = require('../services/erpAccounting/alloyMixFloorBridge')
    await serializeJobs(await listMixJobs({ department: 'vault_room' }))

    const open = await OperationsProductionEntry.findOne({
      source: 'gold_alloy',
      alloyMixCode: mixCode,
      departmentKey: 'vault_room',
      metalIn: { $ne: null },
      $or: [{ metalOut: null }, { metalOut: { $exists: false } }],
    })
    expect(open).toBeTruthy()
    expect(Number(open.metalIn)).toBe(95)
    expect(Number(open.fineGold)).toBe(48)
  })

  test('allocate to melting then back to vault; update blocked while on floor', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 35, role: 'silver', label: 'silver' },
      ],
    })

    const jobId = result.mixJob.id
    const offered = await allocateMixJob({
      user,
      mixId: jobId,
      toDepartment: 'melting',
    })
    expect(offered.currentDepartment).toBe('melting')
    expect(offered.status).toBe('pending_receive')
    expect(serializeJob(offered).canUpdateMix).toBe(false)
    expect(serializeJob(offered).pendingReceive).toBe(true)

    const { job: onFloor } = await receiveMixJob({
      user,
      mixId: jobId,
      decision: 'APPROVED',
      actorDepartment: 'melting',
    })
    expect(onFloor.currentDepartment).toBe('melting')
    expect(onFloor.status).toBe('in_department')
    expect(serializeJob(onFloor).canUpdateMix).toBe(false)

    await expect(
      service.reverseAlloyMix({ user, tenant: 'mg', reason: result.reason }),
    ).rejects.toMatchObject({ status: 400 })

    const back = await allocateMixJob({
      user,
      mixId: jobId,
      toDepartment: 'vault_room',
    })
    expect(back.currentDepartment).toBe('vault_room')
    expect(back.status).toBe('in_vault')
    expect(serializeJob(back).canUpdateMix).toBe(true)

    const reversed = await service.reverseAlloyMix({
      user,
      tenant: 'mg',
      reason: result.reason,
    })
    expect(reversed.success).toBe(true)
    // Reverse archives the live BMG code so Update can reuse it.
    expect(String(reversed.mixJobClosed || '')).toMatch(
      new RegExp(`^${result.mixJob.mixCode}__REV__`),
    )
  })

  test('partial allocate splits child job and leaves remainder', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 35, role: 'silver', label: 'silver' },
      ],
    })

    const split = await allocateMixJob({
      user,
      mixId: result.mixJob.id,
      toDepartment: 'melting',
      weight: 30,
    })
    expect(split.partial).toBe(true)
    expect(Number(split.parent.targetGross)).toBe(50)
    expect(split.parent.currentDepartment).toBe('vault_room')
    expect(Number(split.child.targetGross)).toBe(30)
    expect(split.child.currentDepartment).toBe('melting')
    expect(split.child.status).toBe('pending_receive')
    expect(split.pendingReceive).toBe(true)

    const vaultJobs = await listMixJobs({ department: 'vault_room' })
    const meltJobs = await listMixJobs({ department: 'melting' })
    expect(vaultJobs.some((j) => String(j._id) === String(split.parent._id))).toBe(true)
    expect(meltJobs.some((j) => String(j._id) === String(split.child._id))).toBe(true)

    const { serializeJobs } = require('../services/erpAccounting/alloyMixFloorBridge')
    const annotated = await serializeJobs(vaultJobs)
    const parentRow = annotated.find((j) => j.id === String(split.parent._id))
    expect(parentRow.hasOpenFloorDescendants).toBe(true)
    expect(parentRow.canUpdateMix).toBe(false)

    // Ops: the moved visit is closed at the moved weight (no false loss), and the
    // remainder stays open in the source department.
    const vaultOps = await OperationsProductionEntry.find({
      source: 'gold_alloy',
      alloyMixCode: String(split.parent.mixCode).toUpperCase(),
      departmentKey: 'vault_room',
    }).lean()
    const movedVisit = vaultOps.find((r) => r.metalOut != null)
    expect(Number(movedVisit.metalIn)).toBe(30)
    expect(Number(movedVisit.metalOut)).toBe(30)
    expect(Number(movedVisit.metalLoss)).toBe(0)
    const remainderVisit = vaultOps.find((r) => r.metalOut == null && r.metalIn != null)
    expect(Number(remainderVisit.metalIn)).toBe(50)

    // Ops label: the split child's rows show the parent batch code (same batch).
    const childOps = await OperationsProductionEntry.find({
      source: 'gold_alloy',
      alloyMixCode: String(split.child.mixCode).toUpperCase(),
    }).lean()
    expect(childOps.length).toBeGreaterThan(0)
    for (const r of childOps) {
      expect(r.batchNumber).toBe(String(split.parent.mixCode).toUpperCase())
    }
  })

  test('partial allocate blocks ERP reverse until child returns to vault', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 35, role: 'silver', label: 'silver' },
      ],
    })

    const split = await allocateMixJob({
      user,
      mixId: result.mixJob.id,
      toDepartment: 'melting',
      weight: 30,
    })

    await expect(
      service.reverseAlloyMix({ user, tenant: 'mg', reason: result.reason }),
    ).rejects.toMatchObject({ status: 400 })

    await receiveMixJob({
      user,
      mixId: String(split.child._id),
      decision: 'APPROVED',
      actorDepartment: 'melting',
    })
    await allocateMixJob({
      user,
      mixId: String(split.child._id),
      toDepartment: 'vault_room',
    })

    const reversed = await service.reverseAlloyMix({
      user,
      tenant: 'mg',
      reason: result.reason,
    })
    expect(reversed.success).toBe(true)

    const openJobs = await AlloyMixJob.find({
      isDeleted: { $ne: true },
      status: { $ne: 'closed' },
    }).lean()
    expect(openJobs).toHaveLength(0)
  })

  test('FM approve of seeded AMX Metal In does not create a second Melting Ops Metal IN', async () => {
    const { applyApprovedEntryToWorkbook } = require('../services/mgFloor/workbookLink')
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 80,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 50, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 35, role: 'silver', label: 'silver' },
      ],
    })
    const mixCode = result.mixJob.mixCode
    await allocateMixJob({ user, mixId: result.mixJob.id, toDepartment: 'melting' })
    const { metalInEntry } = await receiveMixJob({
      user,
      mixId: result.mixJob.id,
      decision: 'APPROVED',
      actorDepartment: 'melting',
    })
    expect(metalInEntry).toBeTruthy()
    expect(metalInEntry.status).toBe('PENDING')
    // Seed one finished-alloy line (Post Mix product), not Gold/Silver inputs.
    expect(metalInEntry.lines).toEqual([
      expect.objectContaining({
        metal: expect.stringMatching(/alloyed gold/i),
        qty: 80,
        purity: 58.5,
      }),
    ])

    const meltingBefore = await OperationsProductionEntry.find({
      departmentKey: 'melting',
      alloyMixCode: mixCode,
      metalIn: { $ne: null },
    }).lean()
    expect(meltingBefore).toHaveLength(1)
    expect(meltingBefore[0].source).toBe('gold_alloy')
    expect(Number(meltingBefore[0].metalIn)).toBe(80)

    const approved = {
      ...metalInEntry,
      status: 'APPROVED',
      decidedByName: 'Floor Manager',
      decidedById: user._id,
      entryId: metalInEntry.entryId,
    }
    const linked = await applyApprovedEntryToWorkbook(approved)
    expect(linked).toBeTruthy()
    expect(linked.source).toBe('gold_alloy')
    expect(linked.floorInEntryId).toBe(metalInEntry.entryId)

    const meltingAfter = await OperationsProductionEntry.find({
      departmentKey: 'melting',
      $or: [
        { alloyMixCode: mixCode },
        { batchNumber: mixCode },
        { floorBatchKey: { $regex: mixCode } },
      ],
      metalIn: { $ne: null },
    }).lean()
    expect(meltingAfter).toHaveLength(1)
    expect(meltingAfter[0].source).toBe('gold_alloy')
    expect(Number(meltingAfter[0].metalIn)).toBe(80)
    expect(meltingAfter.every((r) => r.source !== 'mg_floor')).toBe(true)

    const totalMetalIn = meltingAfter.reduce((s, r) => s + Number(r.metalIn || 0), 0)
    expect(totalMetalIn).toBe(80)
  })

  test('FM Metal Out gross < target stamps Melting OUT and auto Updated Mix + AML', async () => {
    const { applyApprovedEntryToWorkbook } = require('../services/mgFloor/workbookLink')
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 14,
      targetGross: 100,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 75, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 25, role: 'silver', label: 'silver' },
      ],
      reuseMixCode: 'BMG-0099',
    })
    const mixCode = result.mixJob.mixCode
    expect(mixCode).toBe('BMG-0099')

    await allocateMixJob({ user, mixId: result.mixJob.id, toDepartment: 'melting' })
    await receiveMixJob({
      user,
      mixId: result.mixJob.id,
      decision: 'APPROVED',
      actorDepartment: 'melting',
    })

    const meltingOpen = await OperationsProductionEntry.findOne({
      departmentKey: 'melting',
      alloyMixCode: mixCode,
      metalIn: { $ne: null },
      metalOut: null,
    })
    expect(meltingOpen).toBeTruthy()
    expect(Number(meltingOpen.metalIn)).toBe(100)

    const floorOut = {
      direction: 'OUT',
      status: 'APPROVED',
      department: 'melting',
      batchLabel: mixCode,
      entryId: 'floor-out-bmg-0099',
      entryDate: '2026-11-21',
      decidedByName: 'Floor Manager',
      decidedById: user._id,
      decidedAt: new Date('2026-11-21T12:00:00.000Z'),
      lines: [{ metal: '14k alloyed gold', qty: 99.3, purity: 58.5 }],
    }
    const linked = await applyApprovedEntryToWorkbook(floorOut)
    expect(Number(linked.metalOut)).toBe(99.3)
    expect(Number(linked.metalLoss)).toBeCloseTo(0.7, 5)
    expect(Number(linked.purityOut)).toBe(58.5)

    await allocateMixJob({
      user,
      mixId: result.mixJob.id,
      toDepartment: 'vault_room',
    })
    const meltingAfterReturn = await OperationsProductionEntry.findById(linked._id).lean()
    // Floor OUT preserved (not overwritten by full allocate targetGross).
    expect(Number(meltingAfterReturn.metalOut)).toBe(99.3)
    expect(Number(meltingAfterReturn.metalLoss)).toBeCloseTo(0.7, 5)

    const updated = await autoUpdateAlloyMixAfterMetalOut({
      user,
      batchLabel: mixCode,
      outGross: 99.3,
      tenant: 'mg',
      lossDepartment: 'melting',
    })
    expect(updated?.success).toBe(true)
    expect(Number(updated.targetGross)).toBe(99.3)
    expect(Number(updated.metalLossGross)).toBeCloseTo(0.7, 5)
    expect(updated.reason).toMatch(/updated/i)
    expect(updated.mixJob?.mixCode).toBe(mixCode)

    const amlMelting = await Transaction.find({
      isDeleted: { $ne: true },
      type: 'metal_payment',
      'voucherMeta.vocNo': { $regex: /^AML-BMG-0099-MELTING-/i },
    }).lean()
    expect(amlMelting.length).toBeGreaterThan(0)
    expect(amlMelting.every((t) => /MELTING/i.test(t.voucherMeta?.vocNo || ''))).toBe(true)
    expect(amlMelting.some((t) => /MELTING/i.test(
      (t.voucherMeta?.lineItems || []).map((li) => li.narration).join(' '),
    ))).toBe(true)

    const liveJob = await AlloyMixJob.findOne({ mixCode, isDeleted: { $ne: true }, status: 'in_vault' }).lean()
    expect(liveJob).toBeTruthy()
    expect(Number(liveJob.targetGross)).toBe(99.3)

    // Post Mix vault + one back-from-Melting vault (promoted) — no extra Updated Mix row.
    const vaultRows = await OperationsProductionEntry.find({
      source: 'gold_alloy',
      departmentKey: 'vault_room',
      alloyMixCode: mixCode,
    }).sort({ batchStartedAt: 1 }).lean()
    expect(vaultRows).toHaveLength(2)
    const openVault = vaultRows.find((r) => r.metalOut == null)
    expect(openVault).toBeTruthy()
    expect(Number(openVault.metalIn)).toBeCloseTo(99.3, 5)
    expect(String(openVault.transferFromDepartment || '').toLowerCase()).toBe('melting')
    expect(vaultRows.filter((r) => String(r.transferFromDepartment || '').toLowerCase() === 'update_mix')).toHaveLength(0)

    // Original vault take kept for inventory re-consume on later Updates.
    expect(liveJob.inputComponents.every((c) => Number(c.consumeGross) > 0)).toBe(true)
    const amlAfterFirst = await Transaction.find({
      isDeleted: { $ne: true },
      type: 'metal_payment',
      'voucherMeta.vocNo': { $regex: /^AML-/i },
    }).lean()
    const firstAmlGrams = amlAfterFirst.reduce(
      (s, tx) => s + (tx.voucherMeta?.lineItems || []).reduce((a, li) => a + Number(li.pureWeight || 0), 0),
      0,
    )
    expect(firstAmlGrams).toBeCloseTo(0.7, 5)
    const firstAmlCount = amlAfterFirst.length

    // Second floor OUT (e.g. Rolling): keep Melting AML + add this-step ~0.1 → two bookings.
    const second = await autoUpdateAlloyMixAfterMetalOut({
      user,
      batchLabel: mixCode,
      outGross: 99.2,
      tenant: 'mg',
      lossDepartment: 'rolling',
    })
    expect(second?.success).toBe(true)
    const amlRolling = await Transaction.find({
      isDeleted: { $ne: true },
      type: 'metal_payment',
      'voucherMeta.vocNo': { $regex: /^AML-BMG-0099-ROLLING-/i },
    }).lean()
    expect(amlRolling.length).toBeGreaterThan(0)

    const amlLive = await Transaction.find({
      isDeleted: { $ne: true },
      type: 'metal_payment',
      'voucherMeta.vocNo': { $regex: /^AML-/i },
    }).lean()
    const liveAmlGrams = amlLive.reduce(
      (s, tx) => s + (tx.voucherMeta?.lineItems || []).reduce((a, li) => a + Number(li.pureWeight || 0), 0),
      0,
    )
    expect(amlLive.length).toBeGreaterThan(firstAmlCount)
    expect(liveAmlGrams).toBeCloseTo(0.8, 5)
  })

  test('Metal Out below target shrinks Vault IN to OUT weight (not prior floor IN)', async () => {
    const { applyApprovedEntryToWorkbook } = require('../services/mgFloor/workbookLink')
    const { returnAlloyMixToVaultAfterMetalOut } = require('../services/mgFloor/batchEntries')
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 18,
      targetGross: 100,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 75, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 25, role: 'silver', label: 'silver' },
      ],
      reuseMixCode: 'BMG-5600',
    })
    const mixCode = result.mixJob.mixCode
    await allocateMixJob({ user, mixId: result.mixJob.id, toDepartment: 'rolling' })
    await receiveMixJob({
      user,
      mixId: result.mixJob.id,
      decision: 'APPROVED',
      actorDepartment: 'rolling',
    })

    const floorOut = {
      direction: 'OUT',
      status: 'APPROVED',
      department: 'rolling',
      batchLabel: mixCode,
      entryId: 'floor-out-bmg-5600',
      entryDate: '2026-12-03',
      decidedByName: 'Floor Manager',
      decidedById: user._id,
      decidedAt: new Date('2026-12-03T12:00:00.000Z'),
      lines: [{ metal: '18k alloyed gold', qty: 99.78, purity: 75 }],
    }
    const linked = await applyApprovedEntryToWorkbook(floorOut)
    expect(Number(linked.metalOut)).toBe(99.78)

    await returnAlloyMixToVaultAfterMetalOut({
      user,
      batchLabel: mixCode,
      department: 'rolling',
      outGross: 99.78,
      fineGoldOut: 74.835,
    })

    const openVault = await OperationsProductionEntry.findOne({
      source: 'gold_alloy',
      departmentKey: 'vault_room',
      alloyMixCode: mixCode,
      metalOut: null,
    }).lean()
    expect(openVault).toBeTruthy()
    expect(Number(openVault.metalIn)).toBeCloseTo(99.78, 5)
    expect(String(openVault.transferFromDepartment || '').toLowerCase()).toBe('rolling')

    const liveJob = await AlloyMixJob.findOne({
      mixCode,
      isDeleted: { $ne: true },
      status: 'in_vault',
    }).lean()
    expect(Number(liveJob.targetGross)).toBeCloseTo(99.78, 5)

    // Return path already shrunk targetGross to OUT; auto Updated Mix must still
    // recover prior from inputComponents and book AML (BMG-0008-style gap).
    const updated = await autoUpdateAlloyMixAfterMetalOut({
      user,
      batchLabel: mixCode,
      outGross: 99.78,
      tenant: 'mg',
      lossDepartment: 'rolling',
    })
    expect(updated?.success).toBe(true)
    expect(Number(updated.metalLossGross)).toBeCloseTo(0.22, 5)
    expect(updated.reason).toMatch(/updated/i)

    const amlRolling = await Transaction.find({
      isDeleted: { $ne: true },
      type: 'metal_payment',
      'voucherMeta.vocNo': { $regex: /^AML-BMG-5600-ROLLING-/i },
    }).lean()
    expect(amlRolling.length).toBeGreaterThan(0)

    const afterUpdate = await AlloyMixJob.findOne({
      mixCode,
      isDeleted: { $ne: true },
      status: 'in_vault',
    }).lean()
    expect(Number(afterUpdate.targetGross)).toBeCloseTo(99.78, 5)
    expect(Number(afterUpdate.metalLossGross)).toBeCloseTo(0.22, 5)
  })

  test('reconcile syncs stale Vault IN down to Rolling Metal OUT', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 18,
      targetGross: 100,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 75, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 25, role: 'silver', label: 'silver' },
      ],
      reuseMixCode: 'BMG-5601',
    })
    const mixCode = result.mixJob.mixCode
    await allocateMixJob({ user, mixId: result.mixJob.id, toDepartment: 'rolling' })
    await receiveMixJob({
      user,
      mixId: result.mixJob.id,
      decision: 'APPROVED',
      actorDepartment: 'rolling',
    })
    await allocateMixJob({
      user,
      mixId: result.mixJob.id,
      toDepartment: 'vault_room',
    })

    // Rolling OUT stamped after a stale full-target Vault return (100).
    await OperationsProductionEntry.updateOne(
      { alloyMixCode: mixCode, departmentKey: 'rolling' },
      {
        $set: {
          metalOut: 99.78,
          fineGoldOut: 74.835,
          purityOut: 75,
          batchOverAt: new Date(),
        },
      },
    )
    const staleVault = await OperationsProductionEntry.findOne({
      alloyMixCode: mixCode,
      departmentKey: 'vault_room',
      metalOut: null,
    })
    expect(Number(staleVault.metalIn)).toBeCloseTo(100, 5)

    await listMixJobs({})

    const fixedVault = await OperationsProductionEntry.findById(staleVault._id).lean()
    expect(Number(fixedVault.metalIn)).toBeCloseTo(99.78, 5)
    const liveJob = await AlloyMixJob.findOne({
      mixCode,
      isDeleted: { $ne: true },
      status: 'in_vault',
    }).lean()
    expect(Number(liveJob.targetGross)).toBeCloseTo(99.78, 5)
  })

  test('reconcile reopens archived __REV__ job when Vault still has open floor return', async () => {
    const { user, fineGold, silver, finished, service } = await seedMixFixture()
    const result = await service.postAlloyMix({
      user,
      tenant: 'mg',
      karat: 18,
      targetGross: 100,
      finishedProductId: String(finished._id),
      lines: [
        { itemId: String(fineGold._id), gross: 75, role: 'gold', label: 'gold' },
        { itemId: String(silver._id), gross: 25, role: 'silver', label: 'silver' },
      ],
      reuseMixCode: 'BMG-0008',
    })
    const mixCode = result.mixJob.mixCode
    expect(mixCode).toBe('BMG-0008')

    await allocateMixJob({ user, mixId: result.mixJob.id, toDepartment: 'rolling' })
    await receiveMixJob({
      user,
      mixId: result.mixJob.id,
      decision: 'APPROVED',
      actorDepartment: 'rolling',
    })
    await allocateMixJob({
      user,
      mixId: result.mixJob.id,
      toDepartment: 'vault_room',
    })

    const openVault = await OperationsProductionEntry.findOne({
      source: 'gold_alloy',
      departmentKey: 'vault_room',
      alloyMixCode: mixCode,
      metalOut: null,
    }).lean()
    expect(openVault).toBeTruthy()
    expect(String(openVault.transferFromDepartment || '').toLowerCase()).toBe('rolling')

    // Reverse/Update archives mixCode to BMG-0008__REV__… and soft-deletes the job,
    // while softDeleteOps keeps the open Vault "from Rolling" visit.
    const archived = `${mixCode}__REV__${Date.now()}`
    await AlloyMixJob.updateOne(
      { mixCode },
      {
        $set: {
          mixCode: archived,
          status: 'closed',
          isDeleted: true,
          closedAt: new Date(),
          deletedAt: new Date(),
        },
      },
    )
    expect(
      await AlloyMixJob.countDocuments({
        mixCode,
        isDeleted: { $ne: true },
        status: { $ne: 'closed' },
      }),
    ).toBe(0)

    // listMixJobs restores BMG-0008 from the __REV__ archive into Vault Allocate.
    const jobs = await listMixJobs({})
    const vaultJobs = jobs.filter((j) => j.currentDepartment === 'vault_room' && j.status === 'in_vault')
    expect(vaultJobs.some((j) => j.mixCode === mixCode)).toBe(true)
  })
})
