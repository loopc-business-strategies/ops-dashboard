const request = require('supertest')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const {
  startMongoMemoryServer,
  isMongooseConnected,
  disconnectMongooseIfConnected,
} = require('./mongoMemoryTestServer')

const createApp = require('../app')
const User = require('../models/User')
const MgFloorAttendance = require('../models/MgFloorAttendance')

let mongo
let app

const HOST = 'api.loopcstrategies.com'
const tokenFor = (user, tenant) => jwt.sign({ id: user._id.toString(), company: tenant }, process.env.JWT_SECRET)

function withDbName(uri, dbName) {
  const parsed = new URL(uri)
  parsed.pathname = `/${dbName}`
  return parsed.toString()
}

let seq = 0
const createUser = async (overrides = {}) => {
  const TenantUser = await User.getTenantModel('mg')
  seq += 1
  const tag = `${Date.now().toString(36)}${seq}`
  return TenantUser.create({
    name: `mg-user-${tag}`,
    email: `mg-user-${tag}@example.com`,
    password: 'password123',
    role: 'department_user',
    department: 'production',
    productionRole: 'operator',
    ...overrides,
  })
}
const createOperator = (overrides = {}) => createUser({ productionRole: 'operator', floorDepartment: 'melting', ...overrides })
const createFloorManager = (overrides = {}) => createUser({ role: 'department_head', productionRole: 'floor_manager', ...overrides })

const headers = (user) => ({
  Host: HOST,
  'x-tenant': 'mg',
  Authorization: `Bearer ${tokenFor(user, 'mg')}`,
})

const assign = (user, department, managerId) =>
  request(app).put(`/api/mg-floor/department-managers/${department}`).set(headers(user)).send({ managerId })
const assigned = (user) => request(app).get('/api/mg-floor/department-managers').set(headers(user))
const options = (user) => request(app).get('/api/mg-floor/department-managers/options').set(headers(user))

async function openLogin(user, floorDepartment) {
  const TenantAttendance = await MgFloorAttendance.getTenantModel('mg')
  return TenantAttendance.create({
    userId: user._id,
    name: user.name,
    employeeCode: user.employeeCode || '',
    productionRole: user.productionRole || 'operator',
    floorDepartment,
    loginAt: new Date(),
    lastActivityAt: new Date(),
    status: 'OPEN',
  })
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test'
  process.env.JWT_SECRET = 'test-secret'
  process.env.RATE_LIMIT_MAX = '100000'
  process.env.AUTH_RATE_LIMIT_MAX = '100000'
  process.env.DEFAULT_TENANT = 'loopc'

  mongo = await startMongoMemoryServer()
  const baseUri = mongo.getUri()
  process.env.MONGO_URI = withDbName(baseUri, 'default')
  process.env.MONGO_URI_LOOPC = withDbName(baseUri, 'loopc')
  process.env.MONGO_URI_MG = withDbName(baseUri, 'mg')
  process.env.MONGO_URI_CG = withDbName(baseUri, 'cg')
  process.env.MONGO_URI_VB = withDbName(baseUri, 'vb')

  await mongoose.connect(process.env.MONGO_URI_MG)
  app = createApp()
  process.env.NODE_ENV = 'test'
}, 120000)

afterEach(async () => {
  if (!isMongooseConnected(mongoose)) return
  const models = ['MgFloorSetting', 'AuditLog', 'User', 'MgFloorAttendance']
  await Promise.all(models.map(async (name) => (await require(`../models/${name}`).getTenantModel('mg')).deleteMany({})))
}, 60000)

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
}, 60000)

describe('MG Floor assigned manager per department', () => {
  test('only Super Admin / Floor Manager can assign; dropdown is logged-in employees only', async () => {
    const opMelting = await createOperator({ name: 'Emp Melting', floorDepartment: 'melting' })
    const opRolling = await createOperator({ name: 'Emp Rolling', floorDepartment: 'rolling' })
    const fm = await createFloorManager({ name: 'mgFM' })
    const pm = await createUser({ name: 'ADMIN', role: 'department_user', productionRole: 'production_manager' })
    const nan = await createUser({ name: 'Nan', role: 'department_user', productionRole: 'production_manager' })
    const sa = await createUser({ name: 'Boss', role: 'super_admin', department: '', productionRole: undefined })

    await openLogin(opMelting, 'melting')
    await openLogin(opMelting, 'melting') // duplicate OPEN row — must not double-list
    await openLogin(opRolling, 'rolling')
    await openLogin(fm, 'melting')
    await openLogin(pm, 'melting')
    await openLogin(nan, 'melting')
    const opMelting2 = await createOperator({ name: 'Emp Melting Two', employeeCode: 'EMP-5184158', floorDepartment: 'melting' })
    await openLogin(opMelting2, 'melting')

    expect((await options(opMelting)).status).toBe(403)
    expect((await options(pm)).status).toBe(403)

    const fmOpts = await options(fm)
    expect(fmOpts.status).toBe(200)
    expect(fmOpts.body.byDepartment.melting.map((m) => m.name).sort()).toEqual(['Emp Melting', 'Emp Melting Two'])
    expect(fmOpts.body.byDepartment.rolling.map((m) => m.name)).toEqual(['Emp Rolling'])
    expect(fmOpts.body.managers.map((m) => m.name).sort()).toEqual(['Emp Melting', 'Emp Melting Two', 'Emp Rolling'])

    const saOpts = await options(sa)
    expect(saOpts.status).toBe(200)
    expect(saOpts.body.byDepartment.melting).toHaveLength(2)

    expect((await assigned(fm)).body.canAssign).toBe(true)
    expect((await assigned(sa)).body.canAssign).toBe(true)
    expect((await assigned(pm)).body.canAssign).toBe(false)
    expect((await assigned(opMelting)).body.canAssign).toBe(false)
  })

  test('assign logged-in employee; promote them; they keep approval access; PM cannot assign', async () => {
    const op = await createOperator({ name: 'Ravi Emp', floorDepartment: 'melting' })
    const other = await createOperator({ name: 'Other Emp', floorDepartment: 'rolling' })
    const fm = await createFloorManager({ name: 'mgFM' })
    const pm = await createUser({ name: 'ADMIN', productionRole: 'production_manager' })
    const sa = await createUser({ name: 'Boss', role: 'super_admin', department: '', productionRole: undefined })

    await openLogin(op, 'melting')
    await openLogin(other, 'rolling')

    expect((await assign(pm, 'melting', String(op._id))).status).toBe(403)
    expect((await assign(fm, 'melting', String(other._id))).status).toBe(400)
    expect((await assign(fm, 'melting', String(fm._id))).status).toBe(400)

    const set = await assign(fm, 'melting', String(op._id))
    expect(set.status).toBe(200)
    expect(set.body).toMatchObject({
      department: 'melting',
      manager: { id: String(op._id), name: 'Ravi Emp', assignedByName: fm.name },
    })

    const TenantUser = await User.getTenantModel('mg')
    expect((await TenantUser.findById(op._id).lean()).productionRole).toBe('floor_manager')
    // Promoted employee may approve for their dept, but cannot open Assign Managers.
    expect((await assigned(op)).body.canAssign).toBe(false)
    expect((await assigned(op)).body.managers.melting).toMatchObject({ id: String(op._id), name: 'Ravi Emp' })

    const saClear = await assign(sa, 'melting', null)
    expect(saClear.status).toBe(200)
    expect(saClear.body.manager).toBeNull()
  })

  test('when a manager is assigned, only they can approve that department batch', async () => {
    const {
      assertAssignedDepartmentManager,
      isAssignedDepartmentManager,
      getDepartmentManagers,
    } = require('../services/mgFloor/departmentManagers')
    const op = await createOperator({ name: 'Dept Mgr' })
    const fm = await createFloorManager({ name: 'FM One' })
    const other = await createFloorManager({ name: 'FM Two' })
    await openLogin(op, 'melting')
    await assign(fm, 'melting', String(op._id))

    const managers = await getDepartmentManagers()
    expect(isAssignedDepartmentManager(op, 'melting', managers)).toBe(true)
    expect(isAssignedDepartmentManager(other, 'melting', managers)).toBe(false)
    await expect(assertAssignedDepartmentManager(other, 'melting')).rejects.toMatchObject({
      code: 'NOT_ASSIGNED_DEPARTMENT_MANAGER',
    })
    await expect(assertAssignedDepartmentManager(op, 'melting')).resolves.toBe('melting')
  })

  test('assigning a manager leaves the loss limit and its last-changed time alone', async () => {
    const fm = await createFloorManager()
    const op = await createOperator({ name: 'Limit Emp' })
    await openLogin(op, 'melting')
    await request(app).put('/api/mg-floor/batch-stats/loss-limit').set(headers(fm)).send({ department: 'melting', lossLimitPct: 0.5 })
    const settings = () => request(app).get('/api/mg-floor/batch-stats/loss-limit-settings').set(headers(fm))
    const before = (await settings()).body.departments.find((d) => d.department === 'melting')

    await new Promise((r) => setTimeout(r, 20))
    await assign(fm, 'melting', String(op._id))

    const after = (await settings()).body.departments
    expect(after.find((d) => d.department === 'melting')).toMatchObject({ lossLimitPct: 0.5, lossLimitSetAt: before.lossLimitSetAt })
  })
})
