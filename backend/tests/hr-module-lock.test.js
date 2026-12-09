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
const HrUnlockCredential = require('../models/HrUnlockCredential')
const {
  grantTestHrUnlock,
  seedHrAuthCredentials,
  unlockHrViaApi,
} = require('./helpers/hrUnlockTest')
const { HR_UNLOCK_MS } = require('../services/hr/hrUnlockService')

let mongo
let app

const TEST_TENANT = 'loopc'
const HR_USER = 'hr-auth-test'
const HR_PASS = 'HrAuthPass!234'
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
  process.env.HR_UNLOCK_RATE_LIMIT_MAX = '100000'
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
    (async () => {
      const TenantCred = await HrUnlockCredential.getTenantModel(TEST_TENANT)
      await TenantCred.deleteMany({})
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
        employeeCode: 'EMP-801',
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

  test('ERP super_admin login password cannot unlock HR', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Tenant Super Admin',
      email: 'super-admin-unlock@example.com',
    })
    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
    })

    const denied = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: admin.email,
      hrAdminPassword: 'password123',
    })
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('HR_UNLOCK_DENIED')
  })

  test('separate HR auth credentials unlock creates 5-minute session', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr', name: 'HR Actor' })
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Tenant Super Admin',
      email: 'super-admin-unlock@example.com',
    })
    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
    })

    const unlockRes = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: HR_USER,
      hrAdminPassword: HR_PASS,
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

  test('inactive or wrong HR credentials are denied', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
      isActive: true,
    })

    const wrong = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: HR_USER,
      hrAdminPassword: 'WrongPass!999',
    })
    expect(wrong.status).toBe(403)
    expect(wrong.body.code).toBe('HR_UNLOCK_DENIED')

    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
      isActive: false,
    })

    const inactive = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: HR_USER,
      hrAdminPassword: HR_PASS,
    })
    expect(inactive.status).toBe(403)
    expect(inactive.body.code).toBe('HR_UNLOCK_DENIED')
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
        employeeCode: 'EMP-802',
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
        employeeCode: 'EMP-803',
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
        employeeCode: 'EMP-804',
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

  test('super_admin still needs HR auth unlock for own HR writes', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Solo Admin',
      email: 'solo-admin@example.com',
    })
    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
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
      hrAdminUsername: HR_USER,
      hrAdminPassword: HR_PASS,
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

  test('only super_admin can manage HR auth credentials; HR user cannot', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Cred Admin',
      email: 'cred-admin@example.com',
    })
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })

    const denied = await request(app)
      .get('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
    expect(denied.status).toBe(403)

    const gen = await request(app)
      .post('/api/hr/auth-credentials/regenerate')
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .send({ regenerateUsername: true, regeneratePassword: true })
    expect(gen.status).toBe(200)
    expect(gen.body.configured).toBe(true)
    expect(gen.body.username).toBeTruthy()
    expect(gen.body.plainPassword).toBeTruthy()
    expect(gen.body.passwordHash).toBeUndefined()

    const status = await request(app)
      .get('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
    expect(status.status).toBe(200)
    expect(status.body.plainPassword).toBeUndefined()
    expect(status.body.username).toBe(gen.body.username)
  })

  test('PUT requires both username and password', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Cred Admin',
      email: 'cred-required@example.com',
    })
    const token = tokenFor(admin)

    const noUser = await request(app)
      .put('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'CustomPass!234' })
    expect(noUser.status).toBe(400)

    const noPass = await request(app)
      .put('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'hr-auth-x' })
    expect(noPass.status).toBe(400)

    const weak = await request(app)
      .put('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'hr-auth-x', password: 'short' })
    expect(weak.status).toBe(400)
  })

  test('PATCH username and password independently; old password stops working', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Cred Admin',
      email: 'cred-patch@example.com',
    })
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const token = tokenFor(admin)
    await seedHrAuthCredentials(TEST_TENANT, {
      username: HR_USER,
      password: HR_PASS,
      managedBy: admin,
    })

    const userPatch = await request(app)
      .patch('/api/hr/auth-credentials/username')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'hr-auth-renamed' })
    expect(userPatch.status).toBe(200)
    expect(userPatch.body.username).toBe('hr-auth-renamed')

    const oldUserUnlock = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: HR_USER,
      hrAdminPassword: HR_PASS,
    })
    expect(oldUserUnlock.status).toBe(403)

    const mismatch = await request(app)
      .patch('/api/hr/auth-credentials/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'NewPass!234', confirmPassword: 'OtherPass!234' })
    expect(mismatch.status).toBe(400)
    expect(String(mismatch.body.message || '')).toMatch(/match/i)

    const pwPatch = await request(app)
      .patch('/api/hr/auth-credentials/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'NewPass!234', confirmPassword: 'NewPass!234' })
    expect(pwPatch.status).toBe(200)
    expect(pwPatch.body.plainPassword).toBeUndefined()
    expect(pwPatch.body.passwordHash).toBeUndefined()

    const oldPwUnlock = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: 'hr-auth-renamed',
      hrAdminPassword: HR_PASS,
    })
    expect(oldPwUnlock.status).toBe(403)

    const newUnlock = await unlockHrViaApi(app, {
      token: tokenFor(hrUser),
      hrAdminUsername: 'hr-auth-renamed',
      hrAdminPassword: 'NewPass!234',
    })
    expect(newUnlock.status).toBe(200)
    expect(newUnlock.body.locked).toBe(false)
  })

  test('generate/save/regenerate keep a single default credential document', async () => {
    const admin = await createUser({
      role: 'super_admin',
      department: '',
      name: 'Cred Admin',
      email: 'cred-singleton@example.com',
    })
    const token = tokenFor(admin)
    const TenantCred = await HrUnlockCredential.getTenantModel(TEST_TENANT)

    const gen1 = await request(app)
      .post('/api/hr/auth-credentials/regenerate')
      .set('Authorization', `Bearer ${token}`)
      .send({ regenerateUsername: true, regeneratePassword: true })
    expect(gen1.status).toBe(200)
    expect(gen1.body.plainPassword).toBeTruthy()
    const id1 = (await TenantCred.findOne({ key: 'default' }).lean())._id.toString()

    const gen2 = await request(app)
      .post('/api/hr/auth-credentials/regenerate')
      .set('Authorization', `Bearer ${token}`)
      .send({ regenerateUsername: true, regeneratePassword: true })
    expect(gen2.status).toBe(200)
    expect(gen2.body.username).not.toBe(gen1.body.username)

    const save = await request(app)
      .put('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: 'hr-auth-custom', password: 'CustomPass!234' })
    expect(save.status).toBe(200)
    expect(save.body.username).toBe('hr-auth-custom')
    expect(save.body.plainPassword).toBeUndefined()

    const regenPw = await request(app)
      .post('/api/hr/auth-credentials/regenerate')
      .set('Authorization', `Bearer ${token}`)
      .send({ regenerateUsername: false, regeneratePassword: true })
    expect(regenPw.status).toBe(200)
    expect(regenPw.body.username).toBe('hr-auth-custom')
    expect(regenPw.body.plainPassword).toBeTruthy()

    const docs = await TenantCred.find({}).lean()
    expect(docs).toHaveLength(1)
    expect(docs[0].key).toBe('default')
    expect(docs[0]._id.toString()).toBe(id1)
    expect(docs[0].username).toBe('hr-auth-custom')
    expect(docs[0].passwordHash).toBeUndefined()

    const status = await request(app)
      .get('/api/hr/auth-credentials')
      .set('Authorization', `Bearer ${token}`)
    expect(status.status).toBe(200)
    expect(status.body.configured).toBe(true)
    expect(status.body.username).toBe('hr-auth-custom')
    expect(status.body.plainPassword).toBeUndefined()
  })

  test('logout revokes active HR unlock session', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const admin = await createUser({ role: 'super_admin', department: '', name: 'Approver' })
    await grantTestHrUnlock(TEST_TENANT, hrHead, admin)

    const before = await request(app)
      .get('/api/hr/unlock-status')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(before.body.locked).toBe(false)

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(logout.status).toBe(200)

    const after = await request(app)
      .get('/api/hr/unlock-status')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(after.body.locked).toBe(true)

    const write = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'After Logout',
        idNumber: 'ID-LO',
        employeeCode: 'EMP-905',
        department: 'hr',
      })
    expect(write.status).toBe(403)
    expect(write.body.code).toBe('HR_MODULE_LOCKED')
  })
})
