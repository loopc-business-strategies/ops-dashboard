const fs = require('fs')
const os = require('os')
const path = require('path')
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
const PayslipShare = require('../models/PayslipShare')

let mongo
let app
let uploadRoot

const TEST_TENANT = 'loopc'
const tokenFor = (user) => jwt.sign({ id: user._id.toString(), company: TEST_TENANT }, process.env.JWT_SECRET)

const createUser = async (overrides = {}) => {
  const now = Date.now().toString(36)
  return User.create({
    name: `user-${now}`,
    email: `user-${now}@example.com`,
    password: 'password123',
    role: 'department_user',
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
  uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'payslip-share-upload-'))
  process.env.UPLOAD_STORAGE_ROOT = uploadRoot

  mongo = await startMongoMemoryServer()
  const mongoUri = mongo.getUri()
  process.env.MONGO_URI = mongoUri
  process.env.MONGO_URI_LOOPC = mongoUri
  await mongoose.connect(mongoUri)
  app = createApp()
})

afterEach(async () => {
  if (!isMongooseConnected(mongoose)) return
  await User.deleteMany({})
  const TenantShare = await PayslipShare.getTenantModel(TEST_TENANT)
  await TenantShare.deleteMany({})
  try {
    await mongoose.connection.db.collection('uploadedFiles.files').deleteMany({})
    await mongoose.connection.db.collection('uploadedFiles.chunks').deleteMany({})
  } catch {
    /* bucket may not exist yet */
  }
})

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
  if (uploadRoot) fs.rmSync(uploadRoot, { recursive: true, force: true })
})

describe('Payslip share links', () => {
  test('HR can create a share and public GET returns the PDF', async () => {
    const hrUser = await createUser()
    const pdfBytes = Buffer.from('%PDF-1.4 payslip-test')

    const createRes = await request(app)
      .post('/api/hr/employees/payslip-shares')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .field('year', '2026')
      .field('month', '12')
      .field('employeeName', 'Test Employee')
      .field('employeeCode', 'EMP-001')
      .field('fileName', 'payslip-EMP-001-2026-12.pdf')
      .attach('pdf', pdfBytes, { filename: 'payslip.pdf', contentType: 'application/pdf' })

    expect(createRes.status).toBe(201)
    expect(createRes.body.success).toBe(true)
    expect(createRes.body.data.token).toHaveLength(48)
    expect(createRes.body.data.shareUrl).toContain(createRes.body.data.token)
    expect(createRes.body.data.shareUrl).toContain('company=loopc')

    const token = createRes.body.data.token
    const getRes = await request(app)
      .get(`/api/public/payslip-shares/${token}?company=loopc`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => callback(null, Buffer.concat(chunks)))
      })

    expect(getRes.status).toBe(200)
    expect(getRes.headers['content-type']).toMatch(/application\/pdf/)
    expect(Buffer.compare(getRes.body, pdfBytes)).toBe(0)
  })

  test('expired or missing share returns 404', async () => {
    const missing = await request(app).get(
      `/api/public/payslip-shares/${'ab'.repeat(24)}?company=loopc`,
    )
    expect(missing.status).toBe(404)

    const hrUser = await createUser()
    const pdfBytes = Buffer.from('%PDF-1.4 expired')
    const createRes = await request(app)
      .post('/api/hr/employees/payslip-shares')
      .set('Authorization', `Bearer ${tokenFor(hrUser)}`)
      .field('year', '2026')
      .field('month', '11')
      .attach('pdf', pdfBytes, { filename: 'payslip.pdf', contentType: 'application/pdf' })

    expect(createRes.status).toBe(201)
    const token = createRes.body.data.token
    const TenantShare = await PayslipShare.getTenantModel(TEST_TENANT)
    await TenantShare.updateOne({ token }, { $set: { expiresAt: new Date(Date.now() - 1000) } })

    const expired = await request(app).get(`/api/public/payslip-shares/${token}?company=loopc`)
    expect(expired.status).toBe(404)
  })
})
