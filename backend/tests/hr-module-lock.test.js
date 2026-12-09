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
const Employee = require('../models/Employee')
const HrUnlockSession = require('../models/HrUnlockSession')
const { grantTestHrUnlock, unlockHrViaApi } = require('./helpers/hrUnlockTest')
const { HR_UNLOCK_MS } = require('../services/hr/hrUnlockService')

let mongo
let app

const TEST_TENANT = 'loopc'
const tokenFor = (user) => jwt.sign({ id: user._id.toString(), company: TEST_TENANT }, process.env.JWT_SECRET)

const createUser = async (overrides = {}) => {
  const now = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 8)
  const base = {
    name: `user-${now}-${rand}`,
    email: `user-${now}-${rand}@example.com`,
    password: 'password123',
    role: 'department_user',
    department: 'hr',
  }
  return User.create({ ...base, ...overrides })
}

const createEmployee = async (overrides = {}) => {
  const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
  const now = Date.now().toString(36)
  return TenantEmployee.create({
    name: `Employee ${now}`,
    idNumber: `ID-${now}`,
    employeeCode: `EMP-${now}`,
    department: 'hr',
    ...overrides,
  })
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test'
  process.env.JWT_SECRET = 'test-secret'
  process.env.RATE_LIMIT_MAX = '100000'
  process.env.AUTH_RATE_LIMIT_MAX = '100000'
  process.env.DEFAULT_TENANT = TEST_TENANT
  delete process.env.HR_UNLOCK_TEST_BYPASS

  mongo = await startMongoMemoryServer()
  const mongoUri = mongo.getUri()
  process.env.MONGO_URI = mongoUri
  process.env.MONGO_URI_LOOPC = mongoUri
  await mongoose.connect(mongoUri)
  const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
  await TenantEmployee.syncIndexes()
  app = createApp()
})

afterEach(async () => {
  delete process.env.HR_UNLOCK_TEST_BYPASS
  if (!isMongooseConnected(mongoose)) return
  await Promise.all([
    User.deleteMany({}),
    (async () => {
      const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
      await TenantEmployee.deleteMany({})
    })(),
    (async () => {
      const TenantSession = await HrUnlockSession.getTenantModel(TEST_TENANT)
      await TenantSession.deleteMany({})
    })(),
  ])
})

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
})

describe('HR module lock', () => {
  test('unlock-status defaults to locked', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const res = await request(app)
      .get('/api/hr/unlock-status')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)

    expect(res.status).toBe(200)
    expect(res.body.locked).toBe(true)
    expect(res.body.remainingMs).toBe(0)
  })

  test('write without unlock session returns HR_MODULE_LOCKED', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })

    const empRes = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Locked Create',
        idNumber: 'ID-LOCK-1',
        employeeCode: 'EMP-LOCK-1',
        department: 'hr',
      })

    expect(empRes.status).toBe(403)
    expect(empRes.body.code).toBe('HR_MODULE_LOCKED')

    const attRes = await request(app)
      .post('/api/attendance/records')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        employeeName: 'Someone',
        department: 'hr',
        status: 'present',
      })

    expect(attRes.status).toBe(403)
    expect(attRes.body.code).toBe('HR_MODULE_LOCKED')
  })

  test('super_admin password unlock creates 5-minute session for current user', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr', name: 'HR Actor' })
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Tenant Super Admin',
      email: 'super-admin-unlock@example.com',
    })

    const unlockRes = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      adminNameOrEmail: admin.email,
    })

    expect(unlockRes.status).toBe(200)
    expect(unlockRes.body.locked).toBe(false)
    expect(unlockRes.body.approvedByName).toBe('Tenant Super Admin')
    expect(unlockRes.body.remainingMs).toBeGreaterThan(0)
    expect(unlockRes.body.remainingMs).toBeLessThanOrEqual(HR_UNLOCK_MS)
    expect(unlockRes.body.expiresAt).toBeTruthy()

    const status = await request(app)
      .get('/api/hr/unlock-status')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
    expect(status.body.locked).toBe(false)
  })

  test('unlock by admin name works; non-super_admin credentials denied', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Unique Admin Name',
      email: 'unique-admin@example.com',
    })
    const hrOther = await createUser({
      role: 'department_user',
      department: 'hr',
      name: 'Not An Admin',
      email: 'hr-other@example.com',
    })

    const denied = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      adminNameOrEmail: hrOther.email,
    })
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('HR_UNLOCK_DENIED')

    const byName = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      adminNameOrEmail: 'Unique Admin Name',
    })
    expect(byName.status).toBe(200)
    expect(byName.body.locked).toBe(false)
    expect(admin._id).toBeTruthy()
  })

  test('with active unlock, HR write succeeds when permissions allow', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    await grantTestHrUnlock(TEST_TENANT, hrHead, admin)

    const createRes = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Unlocked Staff',
        idNumber: 'ID-UNLOCK-1',
        employeeCode: 'EMP-801',
        department: 'hr',
      })
    expect(createRes.status).toBe(201)

    const attRes = await request(app)
      .post('/api/attendance/records')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        employeeName: 'Unlocked Staff',
        department: 'hr',
        status: 'present',
        checkIn: '09:00',
        checkOut: '18:00',
      })
    expect(attRes.status).toBe(200)
  })

  test('another user cannot use a different user’s unlock session', async () => {
    const hrA = await createUser({ role: 'department_head', department: 'hr', name: 'HR A' })
    const hrB = await createUser({ role: 'department_head', department: 'hr', name: 'HR B' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    await grantTestHrUnlock(TEST_TENANT, hrA, admin)

    const res = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrB)}`)
      .send({
        name: 'Should Fail',
        idNumber: 'ID-B',
        employeeCode: 'EMP-B',
        department: 'hr',
      })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('HR_MODULE_LOCKED')
  })

  test('Lock Now invalidates session; writes return locked', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    await grantTestHrUnlock(TEST_TENANT, hrHead, admin)

    const lockRes = await request(app)
      .post('/api/hr/lock')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(lockRes.status).toBe(200)
    expect(lockRes.body.locked).toBe(true)

    const createRes = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'After Lock',
        idNumber: 'ID-AL',
        employeeCode: 'EMP-AL',
        department: 'hr',
      })
    expect(createRes.status).toBe(403)
    expect(createRes.body.code).toBe('HR_MODULE_LOCKED')
  })

  test('expired session blocks writes', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    const session = await grantTestHrUnlock(TEST_TENANT, hrHead, admin)

    const TenantSession = await HrUnlockSession.getTenantModel(TEST_TENANT)
    await TenantSession.updateOne(
      { _id: session._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    )

    const createRes = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Expired',
        idNumber: 'ID-EX',
        employeeCode: 'EMP-EX',
        department: 'hr',
      })
    expect(createRes.status).toBe(403)
    expect(createRes.body.code).toBe('HR_MODULE_LOCKED')
  })

  test('GET employees remains available while locked', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    await createEmployee({ department: 'hr' })

    const res = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
  })

  test('super_admin still needs unlock for own HR writes', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Solo Admin',
      email: 'solo-admin@example.com',
    })

    const lockedWrite = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .send({
        name: 'Admin Locked',
        idNumber: 'ID-SA',
        employeeCode: 'EMP-901',
        department: 'hr',
      })
    expect(lockedWrite.status).toBe(403)
    expect(lockedWrite.body.code).toBe('HR_MODULE_LOCKED')

    const unlockRes = await unlockHrViaApi(app, {
      token: tokenFor(admin),
      adminNameOrEmail: admin.email,
    })
    expect(unlockRes.status).toBe(200)

    const okWrite = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .send({
        name: 'Admin Unlocked',
        idNumber: 'ID-SA2',
        employeeCode: 'EMP-902',
        department: 'hr',
      })
    expect(okWrite.status).toBe(201)
  })
})
