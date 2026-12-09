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
const EmployeeRemark = require('../models/EmployeeRemark')
const AuditLog = require('../models/AuditLog')

let mongo
let app

const TEST_TENANT = 'loopc'
const tokenFor = (user) => jwt.sign({ id: user._id.toString(), company: TEST_TENANT }, process.env.JWT_SECRET)

const createUser = async (overrides = {}) => {
  const now = Date.now().toString(36)
  const base = {
    name: `user-${now}-${Math.random().toString(36).slice(2, 8)}`,
    email: `user-${now}-${Math.random().toString(36).slice(2, 8)}@example.com`,
    password: 'password123',
    role: 'department_user',
    department: 'operations',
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
  process.env.HR_UNLOCK_TEST_BYPASS = '1'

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
  if (!isMongooseConnected(mongoose)) return
  await Promise.all([
    User.deleteMany({}),
    (async () => {
      const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
      await TenantEmployee.deleteMany({})
    })(),
    (async () => {
      const TenantRemark = await EmployeeRemark.getTenantModel(TEST_TENANT)
      await TenantRemark.deleteMany({})
    })(),
  ])
})

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
})

describe('HR employees routes', () => {
  test('GET /api/hr/employees requires authentication', async () => {
    const res = await request(app).get('/api/hr/employees')
    expect(res.status).toBe(401)
  })

  test('GET supports pagination metadata', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    await createEmployee({ department: 'hr' })
    await createEmployee({ department: 'hr' })

    const res = await request(app)
      .get('/api/hr/employees?page=1&limit=1')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.page).toBe(1)
    expect(res.body.limit).toBe(1)
    expect(res.body.total).toBeGreaterThanOrEqual(2)
    expect(res.body.employees).toHaveLength(1)
  })

  test('department user cannot update employees', async () => {
    const opsUser = await createUser({ role: 'department_user', department: 'operations' })
    const employee = await createEmployee({ department: 'hr' })

    const res = await request(app)
      .put(`/api/hr/employees/${employee._id.toString()}`)
      .set('Authorization', `Bearer ${tokenFor(opsUser)}`)
      .send({ name: 'Updated Name' })

    expect(res.status).toBe(403)
  })

  test('department user cannot delete employees', async () => {
    const opsUser = await createUser({ role: 'department_user', department: 'operations' })
    const employee = await createEmployee({ department: 'hr' })

    const res = await request(app)
      .delete(`/api/hr/employees/${employee._id.toString()}`)
      .set('Authorization', `Bearer ${tokenFor(opsUser)}`)

    expect(res.status).toBe(403)
  })

  test('hr department user sees company-wide employees including salaries', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    await createEmployee({ department: 'hr', name: 'HR Staff', salaryAgreed: 1000 })
    await createEmployee({ department: 'finance', name: 'Finance Staff', employeeCode: 'EMP-FIN', salaryAgreed: 2000 })

    const res = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)

    expect(res.status).toBe(200)
    expect(res.body.employees.some((row) => row.name === 'HR Staff')).toBe(true)
    expect(res.body.employees.some((row) => row.name === 'Finance Staff')).toBe(true)
    const finance = res.body.employees.find((row) => row.name === 'Finance Staff')
    expect(finance.salaryAgreed).toBe(2000)
  })

  test('hr department user can update hr employees', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const employee = await createEmployee({ department: 'hr', name: 'HR Before' })

    const res = await request(app)
      .put(`/api/hr/employees/${employee._id.toString()}`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({ name: 'HR After' })

    expect(res.status).toBe(200)
    expect(res.body.employee.name).toBe('HR After')
  })

  test('hr head can update and delete hr employees', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const employee = await createEmployee({ department: 'hr', name: 'Before Update' })

    const updateRes = await request(app)
      .put(`/api/hr/employees/${employee._id.toString()}`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({ name: 'After Update' })

    expect(updateRes.status).toBe(200)
    expect(updateRes.body.employee.name).toBe('After Update')

    const deleteRes = await request(app)
      .delete(`/api/hr/employees/${employee._id.toString()}`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)

    expect(deleteRes.status).toBe(200)
    expect(deleteRes.body.success).toBe(true)
  })

  test('create and list round-trip spreadsheet HR fields', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const payload = {
      name: 'Spreadsheet Staff',
      idNumber: '8501015009087',
      employeeCode: 'EMP-201',
      department: 'hr',
      joiningDate: '2024-03-15',
      salaryAgreed: 25000,
      lastIncrement: '2025-01-01',
      rebate: 500,
    }

    const createRes = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send(payload)

    expect(createRes.status).toBe(201)
    expect(createRes.body.success).toBe(true)
    expect(createRes.body.employee.name).toBe(payload.name)
    expect(createRes.body.employee.salaryAgreed).toBe(25000)
    expect(createRes.body.employee.rebate).toBe(500)
    expect(String(createRes.body.employee.joiningDate)).toContain('2024-03-15')
    expect(String(createRes.body.employee.lastIncrement)).toContain('2025-01-01')

    const listRes = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)

    expect(listRes.status).toBe(200)
    const row = listRes.body.employees.find((e) => e.employeeCode === 'EMP-201')
    expect(row).toBeTruthy()
    expect(row.salaryAgreed).toBe(25000)
    expect(row.rebate).toBe(500)
  })

  test('hr staff can set salary status paid/unpaid for a payroll month', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const employee = await createEmployee({
      department: 'finance',
      name: 'Salary Paid Target',
      salaryAgreed: 5000,
    })

    const paidRes = await request(app)
      .patch(`/api/hr/employees/${employee._id.toString()}/salary-paid`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({ year: 2026, month: 12, status: 'paid' })

    expect(paidRes.status).toBe(200)
    expect(paidRes.body.employee.salaryPaidMonths).toContain('2026-12')
    expect(
      (paidRes.body.employee.salaryPayments || []).find((p) => p.month === '2026-12')?.status,
    ).toBe('paid')

    const unpaidRes = await request(app)
      .patch(`/api/hr/employees/${employee._id.toString()}/salary-paid`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({ year: 2026, month: 12, status: 'unpaid' })

    expect(unpaidRes.status).toBe(200)
    expect(unpaidRes.body.employee.salaryPaidMonths || []).not.toContain('2026-12')
    expect(
      (unpaidRes.body.employee.salaryPayments || []).find((p) => p.month === '2026-12')?.status,
    ).toBe('unpaid')

    // Legacy "processing" request is accepted and stored as unpaid
    const processingRes = await request(app)
      .patch(`/api/hr/employees/${employee._id.toString()}/salary-paid`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({ year: 2026, month: 12, status: 'processing' })
    expect(processingRes.status).toBe(200)
    expect(
      (processingRes.body.employee.salaryPayments || []).find((p) => p.month === '2026-12')?.status,
    ).toBe('unpaid')
  })

  test('hr staff can record rebate collection amount and date for any department', async () => {
    const hrUser = await createUser({ role: 'department_user', department: 'hr' })
    const employee = await createEmployee({
      department: 'finance',
      name: 'Finance Rebate Emp',
      employeeCode: 'EMP-202',
      rebate: 400,
    })

    const collectRes = await request(app)
      .patch(`/api/hr/employees/${employee._id.toString()}/rebate-collected`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({
        year: 2026,
        month: 11,
        collected: true,
        amount: 250,
        collectedAt: '2026-11-05',
      })

    expect(collectRes.status).toBe(200)
    expect(collectRes.body.success).toBe(true)
    expect(collectRes.body.employee.rebateCollectedMonths).toContain('2026-11')
    const entry = (collectRes.body.employee.rebateCollections || []).find((c) => c.month === '2026-11')
    expect(entry).toBeTruthy()
    expect(entry.amount).toBe(250)
    expect(String(entry.collectedAt)).toContain('2026-11-05')

    const clearRes = await request(app)
      .patch(`/api/hr/employees/${employee._id.toString()}/rebate-collected`)
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .send({ year: 2026, month: 11, collected: false })

    expect(clearRes.status).toBe(200)
    expect(clearRes.body.employee.rebateCollectedMonths || []).not.toContain('2026-11')
    expect((clearRes.body.employee.rebateCollections || []).some((c) => c.month === '2026-11')).toBe(false)
  })

  test('legacy rebateCollectedMonths without rebateCollections still marks month collected', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const employee = await createEmployee({
      department: 'hr',
      name: 'Legacy Rebate Emp',
      employeeCode: 'EMP-203',
      rebate: 100,
    })
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    await TenantEmployee.updateOne(
      { _id: employee._id },
      { $set: { rebateCollectedMonths: ['2026-10'], rebateCollections: [] } },
    )

    const listRes = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)

    expect(listRes.status).toBe(200)
    const row = listRes.body.employees.find((e) => e.employeeCode === 'EMP-203')
    expect(row).toBeTruthy()
    expect(row.rebateCollectedMonths).toContain('2026-10')
  })

  test('hr head can append and list employee remarks', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr', name: 'HR Head' })
    const employee = await createEmployee({ department: 'hr', name: 'Remark Target' })

    const createRes = await request(app)
      .post(`/api/hr/employees/${employee._id.toString()}/remarks`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({ text: 'Completed probation review' })

    expect(createRes.status).toBe(201)
    expect(createRes.body.success).toBe(true)
    expect(createRes.body.remark.text).toBe('Completed probation review')
    expect(createRes.body.remark.createdByName).toBe('HR Head')
    expect(createRes.body.remark.employeeName).toBe('Remark Target')

    const listRes = await request(app)
      .get(`/api/hr/employees/${employee._id.toString()}/remarks`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)

    expect(listRes.status).toBe(200)
    expect(listRes.body.remarks).toHaveLength(1)
    expect(listRes.body.remarks[0].text).toBe('Completed probation review')
  })

  test('rejects create with duplicate national ID', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const first = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'First Person',
        idNumber: 'AC-2076035',
        phoneNumber: '+998901111111',
        employeeCode: 'EMP-204',
        department: 'hr',
      })
    expect(first.status).toBe(201)

    const second = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Other Person',
        idNumber: 'ac 2076035',
        phoneNumber: '+998902222222',
        employeeCode: 'EMP-205',
        department: 'hr',
      })

    expect(second.status).toBe(409)
    expect(second.body.code).toBe('DUPLICATE_EMPLOYEE')
    expect(second.body.field).toBe('idNumber')
    expect(second.body.message).toMatch(/already registered/i)
    expect(second.body.existingEmployeeId).toBe(String(first.body.employee._id))
  })

  test('allows create with shared phone number across employees', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const first = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Phone One',
        idNumber: 'ID-PHONE-1',
        phoneNumber: '+998 90 333-4444',
        employeeCode: 'EMP-206',
        department: 'hr',
      })
    expect(first.status).toBe(201)

    const second = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Phone Two',
        idNumber: 'ID-PHONE-2',
        phoneNumber: '998903334444',
        employeeCode: 'EMP-207',
        department: 'hr',
      })

    expect(second.status).toBe(201)
    expect(second.body.employee.phoneNormalized).toBe('998903334444')
  })

  test('rejects create when same national ID is already active', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const first = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Active Twin One',
        idNumber: 'ID-ACTIVE-TWIN-1',
        phoneNumber: '+998901111000',
        employeeCode: 'EMP-208',
        department: 'hr',
      })
    expect(first.status).toBe(201)

    const second = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Active Twin Two',
        idNumber: 'id-active-twin-1',
        phoneNumber: '+998901111001',
        employeeCode: 'EMP-209',
        department: 'hr',
      })
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('DUPLICATE_EMPLOYEE')
    expect(second.body.field).toBe('idNumber')
    expect(second.body.existingEmployeeId).toBe(String(first.body.employee._id))
  })

  test('delete soft-archives employee; recreate-by-id reactivates same record', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Soft Delete Target Via API',
        idNumber: 'ID-HARD-DEL-1',
        phoneNumber: '+998905555555',
        employeeCode: 'EMP-210',
        department: 'hr',
      })
    expect(created.status).toBe(201)
    const deletedId = created.body.employee._id

    const deleted = await request(app)
      .delete(`/api/hr/employees/${deletedId}`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(deleted.status).toBe(200)
    expect(deleted.body.softDeleted).toBe(true)

    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    const archived = await TenantEmployee.findById(deletedId).select('+qrTokenHash')
    expect(archived).toBeTruthy()
    expect(archived.isDeleted).toBe(true)
    expect(archived.status).toBe('TERMINATED')
    expect(archived.qrTokenHash).toBeFalsy()
    expect(archived.qrIssuedAt).toBeNull()

    const list = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(list.status).toBe(200)
    expect((list.body.employees || []).some((e) => String(e._id) === String(deletedId))).toBe(false)

    const recreated = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Rehired Person',
        idNumber: 'ID-HARD-DEL-1',
        phoneNumber: '+998906666666',
        employeeCode: 'EMP-211',
        department: 'hr',
        salaryAgreed: 5650000,
        salaryCardNumber: '22618000994700527101',
        rebate: 4472000,
      })
    expect(recreated.status).toBe(200)
    expect(recreated.body.reactivated).toBe(true)
    expect(String(recreated.body.employee._id)).toBe(String(deletedId))
    expect(recreated.body.employee.isDeleted).toBe(false)
    expect(recreated.body.employee.name).toBe('Rehired Person')
    expect(recreated.body.employee.employeeCode).toBe('EMP-211')
    expect(recreated.body.employee.salaryCardNumber).toBe('22618000994700527101')
  })

  test('reactivate endpoint restores a soft-deleted employee', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Reactivate Me',
        idNumber: 'ID-REACTIVATE-1',
        phoneNumber: '+998907777001',
        employeeCode: 'EMP-212',
        department: 'hr',
      })
    expect(created.status).toBe(201)
    const id = created.body.employee._id

    const deleted = await request(app)
      .delete(`/api/hr/employees/${id}`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(deleted.status).toBe(200)

    expect(String(deleted.body.archivedEmployeeCode || '')).toMatch(/^ARCH-EMP-212-/i)

    const reactivated = await request(app)
      .post(`/api/hr/employees/${id}/reactivate`)
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect(reactivated.status).toBe(200)
    expect(reactivated.body.employee.isDeleted).toBe(false)
    expect(reactivated.body.employee.status).toBe('ACTIVE')
    expect(reactivated.body.employee.employeeCode).toBe('EMP-212')

    const list = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
    expect((list.body.employees || []).some((e) => String(e._id) === String(id))).toBe(true)
  })

  test('recreating legacy soft-deleted identity reactivates and merges form payload', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Soft Delete Target',
        idNumber: 'ID-SOFT-DEL-1',
        phoneNumber: '+998905555555',
        employeeCode: 'EMP-213',
        department: 'hr',
      })
    expect(created.status).toBe(201)
    const archivedId = created.body.employee._id

    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    await TenantEmployee.updateOne(
      { _id: archivedId },
      { $set: { isDeleted: true, deletedAt: new Date('2026-10-01T12:00:00.000Z') } },
    )

    const recreated = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Rehired Person',
        idNumber: 'ID-SOFT-DEL-1',
        phoneNumber: '+998906666666',
        employeeCode: 'EMP-214',
        department: 'hr',
        salaryAgreed: 5650000,
        salaryCardNumber: '22618000994700527101',
        rebate: 4472000,
      })
    expect(recreated.status).toBe(200)
    expect(recreated.body.reactivated).toBe(true)
    expect(recreated.body.employee._id).toBe(String(archivedId))
    expect(recreated.body.employee.isDeleted).toBe(false)
    expect(recreated.body.employee.name).toBe('Rehired Person')
    expect(recreated.body.employee.phoneNumber).toBe('+998906666666')
    expect(recreated.body.employee.employeeCode).toBe('EMP-214')
    expect(recreated.body.employee.salaryCardNumber).toBe('22618000994700527101')
    expect(Number(recreated.body.employee.salaryAgreed)).toBe(5650000)
  })

  test('asOf list includes archived employees employed on that date', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)

    const early = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Early Hire',
        idNumber: 'ID-ASOF-EARLY',
        phoneNumber: '+998901010101',
        employeeCode: 'EMP-215',
        department: 'hr',
        joiningDate: '2026-05-01',
      })
    expect(early.status).toBe(201)

    const late = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Late Hire',
        idNumber: 'ID-ASOF-LATE',
        phoneNumber: '+998902020202',
        employeeCode: 'EMP-216',
        department: 'hr',
        joiningDate: '2026-11-05',
      })
    expect(late.status).toBe(201)

    const may = await request(app)
      .get('/api/hr/employees')
      .query({ asOf: '2026-05-15' })
      .set('Authorization', `Bearer ${token}`)
    expect(may.status).toBe(200)
    const mayNames = (may.body.employees || []).map((e) => e.name)
    expect(mayNames).toContain('Early Hire')
    expect(mayNames).not.toContain('Late Hire')

    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    // Legacy soft-archive (API delete is now hard-delete); seed archive for as-of history tests.
    await TenantEmployee.updateOne(
      { _id: early.body.employee._id },
      { $set: { deletedAt: new Date('2026-10-20T12:00:00.000Z'), isDeleted: true } },
    )

    const oct = await request(app)
      .get('/api/hr/employees')
      .query({ asOf: '2026-10-10' })
      .set('Authorization', `Bearer ${token}`)
    expect(oct.status).toBe(200)
    const octNames = (oct.body.employees || []).map((e) => e.name)
    expect(octNames).toContain('Early Hire')

    const nov = await request(app)
      .get('/api/hr/employees')
      .query({ asOf: '2026-11-01' })
      .set('Authorization', `Bearer ${token}`)
    expect(nov.status).toBe(200)
    const novNames = (nov.body.employees || []).map((e) => e.name)
    expect(novNames).not.toContain('Early Hire')
    expect(novNames).not.toContain('Late Hire')

    await TenantEmployee.create({
      name: 'No Join Date',
      idNumber: 'ID-ASOF-BLANK',
      employeeCode: 'EMP-ASOF-BLANK',
      department: 'hr',
    })
    const blankAsOf = await request(app)
      .get('/api/hr/employees')
      .query({ asOf: '2026-11-01' })
      .set('Authorization', `Bearer ${token}`)
    expect(blankAsOf.status).toBe(200)
    // Missing joiningDate stays on the HR as-of list (duplicate / incomplete records).
    expect((blankAsOf.body.employees || []).map((e) => e.name)).toContain('No Join Date')
  })

  test('soft-delete frees EMP code for reuse; history stays on original _id', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)

    await TenantEmployee.create({
      name: 'Active One',
      idNumber: 'ID-CODE-1',
      employeeCode: 'EMP-001',
      department: 'hr',
    })
    const emp56 = await TenantEmployee.create({
      name: 'To Delete',
      idNumber: 'ID-CODE-56',
      employeeCode: 'EMP-056',
      department: 'hr',
      salaryAgreed: 1000,
    })
    const oldId = String(emp56._id)

    const deleted = await request(app)
      .delete(`/api/hr/employees/${emp56._id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(deleted.status).toBe(200)
    expect(deleted.body.archivedEmployeeCode).toMatch(/^ARCH-EMP-056-/i)

    const archived = await TenantEmployee.findById(emp56._id).lean()
    expect(archived.isDeleted).toBe(true)
    expect(String(archived.employeeCode)).toMatch(/^ARCH-EMP-056-/i)

    const next = await request(app)
      .get('/api/hr/employees/next-code')
      .set('Authorization', `Bearer ${token}`)
    expect(next.status).toBe(200)
    expect(next.body.employeeCode).toBe('EMP-002')

    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Reuse Fifty Six',
        idNumber: 'ID-CODE-NEW-56',
        phoneNumber: '+998909090909',
        department: 'hr',
        employeeCode: 'EMP-056',
      })
    expect(created.status).toBe(201)
    expect(created.body.employee.employeeCode).toBe('EMP-056')
    expect(String(created.body.employee._id)).not.toBe(oldId)

    const stillArchived = await TenantEmployee.findById(oldId).lean()
    expect(stillArchived).toBeTruthy()
    expect(stillArchived.isDeleted).toBe(true)
    expect(Number(stillArchived.salaryAgreed)).toBe(1000)
  })

  test('five-step: create EMP-056, soft-delete, recreate EMP-056, then EMP-057', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)

    for (let n = 1; n <= 55; n += 1) {
      await TenantEmployee.create({
        name: `Seed ${n}`,
        idNumber: `ID-SEED-${n}`,
        employeeCode: `EMP-${String(n).padStart(3, '0')}`,
        department: 'hr',
      })
    }

    const first56 = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Fifty Six Original',
        idNumber: 'ID-56-ORIG',
        phoneNumber: '+998901110056',
        department: 'hr',
      })
    expect(first56.status).toBe(201)
    expect(first56.body.employee.employeeCode).toBe('EMP-056')
    const oldId = String(first56.body.employee._id)

    const deleted = await request(app)
      .delete(`/api/hr/employees/${oldId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(deleted.status).toBe(200)
    expect(deleted.body.archivedEmployeeCode).toMatch(/^ARCH-EMP-056-/i)

    const reused = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Fifty Six Reused',
        idNumber: 'ID-56-NEW',
        phoneNumber: '+998901110057',
        department: 'hr',
      })
    expect(reused.status).toBe(201)
    expect(reused.body.employee.employeeCode).toBe('EMP-056')
    expect(String(reused.body.employee._id)).not.toBe(oldId)

    const next57 = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Fifty Seven',
        idNumber: 'ID-57-NEW',
        phoneNumber: '+998901110058',
        department: 'hr',
      })
    expect(next57.status).toBe(201)
    expect(next57.body.employee.employeeCode).toBe('EMP-057')

    const archived = await TenantEmployee.findById(oldId).lean()
    expect(archived.isDeleted).toBe(true)
    expect(String(archived.employeeCode)).toMatch(/^ARCH-EMP-056-/i)
  })

  test('allocate fills EMP-003 gap when 001/002/004 exist', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    await TenantEmployee.create({
      name: 'One',
      idNumber: 'ID-GAP-1',
      employeeCode: 'EMP-001',
      department: 'hr',
    })
    await TenantEmployee.create({
      name: 'Two',
      idNumber: 'ID-GAP-2',
      employeeCode: 'EMP-002',
      department: 'hr',
    })
    await TenantEmployee.create({
      name: 'Four',
      idNumber: 'ID-GAP-4',
      employeeCode: 'EMP-004',
      department: 'hr',
    })

    const next = await request(app)
      .get('/api/hr/employees/next-code')
      .set('Authorization', `Bearer ${token}`)
    expect(next.status).toBe(200)
    expect(next.body.employeeCode).toBe('EMP-003')

    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Three',
        idNumber: 'ID-GAP-3',
        phoneNumber: '+998909090910',
        department: 'hr',
      })
    expect(created.status).toBe(201)
    expect(created.body.employee.employeeCode).toBe('EMP-003')
  })

  test('rejects oversized employee codes on create', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const res = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Bad Code',
        idNumber: 'ID-BAD-CODE',
        phoneNumber: '+998909090911',
        department: 'hr',
        employeeCode: 'EMP-5184152',
      })
    expect(res.status).toBe(400)
  })

  test('list returns employees in numeric EMP ascending order', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    await TenantEmployee.create({
      name: 'Ten',
      idNumber: 'ID-SORT-10',
      employeeCode: 'EMP-010',
      department: 'hr',
    })
    await TenantEmployee.create({
      name: 'Two',
      idNumber: 'ID-SORT-2',
      employeeCode: 'EMP-002',
      department: 'hr',
    })
    await TenantEmployee.create({
      name: 'One',
      idNumber: 'ID-SORT-1',
      employeeCode: 'EMP-001',
      department: 'hr',
    })

    const list = await request(app)
      .get('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
    expect(list.status).toBe(200)
    const codes = (list.body.employees || []).map((e) => e.employeeCode)
    expect(codes.slice(0, 3)).toEqual(['EMP-001', 'EMP-002', 'EMP-010'])
  })

  test('parallel duplicate creates yield one success and one conflict', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const payloadA = {
      name: 'Race A',
      idNumber: 'ID-RACE-001',
      phoneNumber: '+998907777001',
      employeeCode: 'EMP-101',
      department: 'hr',
    }
    const payloadB = {
      name: 'Race B',
      idNumber: 'ID-RACE-001',
      phoneNumber: '+998907777002',
      employeeCode: 'EMP-102',
      department: 'hr',
    }

    const [a, b] = await Promise.all([
      request(app).post('/api/hr/employees').set('Authorization', `Bearer ${tokenFor(hrHead)}`).send(payloadA),
      request(app).post('/api/hr/employees').set('Authorization', `Bearer ${tokenFor(hrHead)}`).send(payloadB),
    ])

    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([201, 409])
    const conflict = a.status === 409 ? a : b
    expect(conflict.body.code).toBe('DUPLICATE_EMPLOYEE')
  })

  test('parallel auto-allocate creates get unique EMP codes', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const token = tokenFor(hrHead)
    const TenantEmployee = await Employee.getTenantModel(TEST_TENANT)
    await TenantEmployee.create({
      name: 'Seed',
      idNumber: 'ID-PAR-SEED',
      employeeCode: 'EMP-001',
      department: 'hr',
    })

    const payloads = Array.from({ length: 5 }, (_, i) => ({
      name: `Parallel ${i}`,
      idNumber: `ID-PAR-${i}`,
      phoneNumber: `+9989077700${10 + i}`,
      department: 'hr',
    }))

    const results = await Promise.all(
      payloads.map((body) => request(app).post('/api/hr/employees').set('Authorization', `Bearer ${token}`).send(body)),
    )
    const ok = results.filter((r) => r.status === 201)
    expect(ok.length).toBe(5)
    const codes = ok.map((r) => r.body.employee.employeeCode)
    expect(new Set(codes).size).toBe(5)
    codes.forEach((code) => expect(code).toMatch(/^EMP-\d{3}$/))
  })

  test('distinct national ID and phone still create successfully', async () => {
    const hrHead = await createUser({ role: 'department_head', department: 'hr' })
    const res = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${tokenFor(hrHead)}`)
      .send({
        name: 'Unique Person',
        idNumber: 'ID-UNIQUE-99',
        phoneNumber: '+998908888999',
        employeeCode: 'EMP-217',
        department: 'hr',
      })
    expect(res.status).toBe(201)
    expect(res.body.employee.idNumberNormalized).toBe('IDUNIQUE99')
    expect(res.body.employee.phoneNormalized).toBe('998908888999')
  })

  test('create/update/delete write activity log with actor info', async () => {
    const hrHead = await createUser({
      role: 'department_head',
      department: 'hr',
      name: 'HR Auditor',
    })
    const token = tokenFor(hrHead)

    const created = await request(app)
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Logged Employee',
        idNumber: 'ID-AUDIT-1',
        phoneNumber: '+998901112233',
        employeeCode: 'EMP-218',
        department: 'hr',
      })
    expect(created.status).toBe(201)
    const empId = created.body.employee._id

    const updated = await request(app)
      .put(`/api/hr/employees/${empId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Logged Employee Updated', salaryAgreed: 1000 })
    expect(updated.status).toBe(200)

    const deleted = await request(app)
      .delete(`/api/hr/employees/${empId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(deleted.status).toBe(200)

    const activity = await request(app)
      .get('/api/hr/employees/activity')
      .set('Authorization', `Bearer ${token}`)
    expect(activity.status).toBe(200)
    expect(activity.body.success).toBe(true)
    const actions = (activity.body.items || []).map((row) => row.action)
    expect(actions).toEqual(expect.arrayContaining(['create', 'update', 'delete']))

    const createRow = (activity.body.items || []).find((row) => row.action === 'create' && row.documentNo === 'EMP-218')
    expect(createRow).toBeTruthy()
    expect(createRow.actorName).toBe('HR Auditor')
    expect(createRow.actorRole).toBe('department_head')
    expect(createRow.module).toBe('hr')
    expect(createRow.detail).toMatch(/Logged Employee/)

    const TenantAudit = await AuditLog.getTenantModel(TEST_TENANT)
    const stored = await TenantAudit.findOne({ action: 'delete', documentNo: 'EMP-218' }).lean()
    expect(stored).toBeTruthy()
    expect(stored.actorName).toBe('HR Auditor')
  })
})
