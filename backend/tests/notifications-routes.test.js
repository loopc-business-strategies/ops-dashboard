jest.mock('../services/reportDigestService', () => ({
  buildReportDigestText: jest.fn(async () => 'Sample digest text for tests'),
}))

jest.mock('../services/notificationDispatch', () => ({
  notifyUsers: jest.fn(async () => ({ delivered: 1, skipped: 0 })),
}))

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
const UserNotification = require('../models/UserNotification')
const { buildReportDigestText } = require('../services/reportDigestService')
const { notifyUsers } = require('../services/notificationDispatch')
const { persistUserNotification } = require('../services/userNotificationInbox')

let mongo
let app

const TEST_TENANT = 'loopc'
const tokenFor = (user) => jwt.sign({ id: user._id.toString(), company: TEST_TENANT }, process.env.JWT_SECRET)

const createUser = async (overrides = {}) => {
  const now = Date.now().toString(36)
  return User.create({
    name: `user-${now}`,
    email: `user-${now}@example.com`,
    password: 'password123',
    role: 'department_user',
    department: 'operations',
    ...overrides,
  })
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test'
  process.env.JWT_SECRET = 'test-secret'
  process.env.RATE_LIMIT_MAX = '100000'
  process.env.AUTH_RATE_LIMIT_MAX = '100000'
  process.env.DEFAULT_TENANT = TEST_TENANT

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
  const TenantNotification = await UserNotification.getTenantModel(TEST_TENANT)
  await TenantNotification.deleteMany({})
  jest.clearAllMocks()
})

afterAll(async () => {
  await disconnectMongooseIfConnected(mongoose)
  if (mongo) await mongo.stop()
})

describe('Notifications routes', () => {
  test('POST /api/notifications/report-digest/preview requires authentication', async () => {
    const res = await request(app).post('/api/notifications/report-digest/preview')
    expect(res.status).toBe(401)
  })

  test('authenticated user can preview report digest', async () => {
    const user = await createUser({ role: 'department_head', department: 'finance' })
    const res = await request(app)
      .post('/api/notifications/report-digest/preview')
      .set('Authorization', `Bearer ${tokenFor(user)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.text).toBe('Sample digest text for tests')
    expect(buildReportDigestText).toHaveBeenCalled()
  })

  test('authenticated user can send report digest', async () => {
    const user = await createUser({ role: 'department_head', department: 'finance' })
    const res = await request(app)
      .post('/api/notifications/report-digest/send')
      .set('Authorization', `Bearer ${tokenFor(user)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(notifyUsers).toHaveBeenCalled()
  })

  test('GET /api/notifications returns inbox newest first', async () => {
    const user = await createUser({ role: 'department_head', department: 'finance' })
    await persistUserNotification(TEST_TENANT, user._id, 'voucher_approved', {
      message: 'Older voucher note',
      type: 'payment',
    })
    await new Promise((r) => setTimeout(r, 20))
    await persistUserNotification(TEST_TENANT, user._id, 'report_digest', {
      title: 'Nexa report',
      message: 'Newer digest body',
    })

    const res = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenFor(user)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.notifications).toHaveLength(2)
    expect(res.body.notifications[0].type).toBe('report_digest')
    expect(res.body.notifications[0].message).toContain('Newer digest body')
    expect(res.body.notifications[1].type).toBe('voucher_approved')
  })

  test('PATCH /api/notifications/:id/read marks one notification read', async () => {
    const user = await createUser()
    const row = await persistUserNotification(TEST_TENANT, user._id, 'chat_message', {
      message: 'hello',
      senderName: 'Beulah',
      channelType: 'dm',
    })

    const res = await request(app)
      .patch(`/api/notifications/${row._id}/read`)
      .set('Authorization', `Bearer ${tokenFor(user)}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)

    const list = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenFor(user)}`)
    expect(list.body.notifications[0].read).toBe(true)
  })
})
