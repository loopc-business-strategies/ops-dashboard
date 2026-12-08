/**
 * Live MG verification: no oversized codes + soft-archive frees EMP for reuse.
 * Creates a disposable employee, archives code, checks allocateNext, then deletes the smoke row.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const {
  allocateNextEmployeeCode,
  releaseEmployeeCodeOnArchive,
  parseEmployeeCodeSuffix,
  employeeCodeExists,
} = require('../utils/employeeCode')

function withDbName(uri, dbName) {
  const raw = String(uri || '')
  const q = raw.indexOf('?')
  const noQuery = q >= 0 ? raw.slice(0, q) : raw
  const query = q >= 0 ? raw.slice(q) : ''
  const slash = noQuery.lastIndexOf('/')
  if (slash < 0) return raw
  return `${noQuery.slice(0, slash + 1)}${dbName}${query}`
}

async function run() {
  const uri = withDbName(getTenantUri('mg'), 'ops-dashboard')
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 20000 }).asPromise()
  const emp = conn.db.collection('employees')

  const all = await emp.find({ isDeleted: { $ne: true } }).project({ employeeCode: 1, name: 1 }).toArray()
  const oversized = all.filter((r) => /^EMP-\d{4,}$/i.test(String(r.employeeCode || '')))
  const codes = all.map((r) => r.employeeCode).sort((a, b) => {
    const sa = parseEmployeeCodeSuffix(a)
    const sb = parseEmployeeCodeSuffix(b)
    return sa - sb || String(a).localeCompare(String(b))
  })

  console.log(JSON.stringify({
    activeCount: all.length,
    oversizedActive: oversized.length,
    sampleSortedHead: codes.slice(0, 10),
    sampleSortedTail: codes.slice(-10),
  }, null, 2))

  const Model = {
    find: (q = {}) => ({
      select: () => ({
        lean: async () => emp.find(q).project({ employeeCode: 1 }).toArray(),
      }),
    }),
    findOne: (q) => ({
      select: () => ({
        lean: async () => emp.findOne(q, { projection: { _id: 1 } }),
      }),
    }),
    updateOne: async (filter, update) => emp.updateOne(filter, update),
  }

  const next1 = await allocateNextEmployeeCode(Model)
  const stamp = Date.now().toString(36)
  const inserted = await emp.insertOne({
    name: `EMP-REUSE-SMOKE ${stamp}`,
    idNumber: `SMOKE-EMP-${stamp}`,
    idNumberNormalized: `SMOKEEMP${stamp}`.toUpperCase(),
    employeeCode: next1,
    department: 'hr',
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const id = inserted.insertedId

  await emp.updateOne(
    { _id: id },
    { $set: { isDeleted: true, deletedAt: new Date(), deletionReason: 'smoke reuse test' } },
  )
  const archivedCode = await releaseEmployeeCodeOnArchive(Model, { _id: id, employeeCode: next1 })
  const next2 = await allocateNextEmployeeCode(Model)
  const stillTaken = await employeeCodeExists(Model, next1, id)

  console.log(JSON.stringify({
    allocateBefore: next1,
    archivedAs: archivedCode,
    allocateAfterArchive: next2,
    originalCodeStillOccupiedExcludingSelf: stillTaken,
    reuseOk: next2 === next1,
  }, null, 2))

  await emp.deleteOne({ _id: id })
  await conn.close()

  if (oversized.length) process.exit(3)
  if (next2 !== next1) process.exit(2)
  console.log('MG live EMP verification OK')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
