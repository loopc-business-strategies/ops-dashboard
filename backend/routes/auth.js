// ==========================================
// FILE: backend/routes/auth.js
// WHAT THIS DOES:
//   Handles all user authentication API endpoints.
//   No public signup — Super Admin creates all users.
//
// ROUTES:
//   POST /api/auth/setup            ← one-time first admin creation
//   POST /api/auth/login            ← login with name + password
//   GET  /api/auth/me               ← get my own profile
//   PUT  /api/auth/change-password  ← change own password (any logged-in user)
//   GET/PUT /api/auth/me/nav-layout ← MG/VB sidebar order (own account)
//   GET/POST/DELETE /api/auth/me/favorites (+ PUT .../order) ← per-user favorites
//   GET/POST/DELETE /api/auth/me/recent ← per-user recently used nav pages
//   POST /api/auth/me/push-token    ← register Expo push token (mobile)
//   DELETE /api/auth/me/push-token  ← remove Expo push token
//   POST /api/auth/me/web-push-subscription   ← register Web Push (browser)
//   DELETE /api/auth/me/web-push-subscription ← remove Web Push subscription
//   GET  /api/auth/users            ← list all users (super_admin only)
//   POST /api/auth/users            ← create new user (super_admin only)
//   PUT  /api/auth/users/:id/role   ← change role (super_admin only)
//   PUT  /api/auth/users/:id/toggle ← activate/deactivate (super_admin only)
// ==========================================

const crypto  = require('crypto')
const express = require('express')
const jwt     = require('jsonwebtoken')
const QRCode  = require('qrcode')
const User    = require('../models/User')
const Employee = require('../models/Employee')
const { protect, restrictTo } = require('../middleware/auth')
const { auditLog, auditLogForTenant } = require('../middleware/audit')
const { isLocalDevEnv, isProductionEnv } = require('../utils/securityEnv')
const { timingSafeEqualString } = require('../utils/timingSafeEqualString')
const { Joi, validateBody, validateParams } = require('../middleware/validate')
const { normalizeTenant, getDefaultTenant } = require('../config/tenants')
const { getTenantKeys } = require('../config/tenantRegistry')
const { FLOOR_DEPARTMENTS, normalizeFloorDepartment } = require('../constants/mgFloorBatchEntry')
const { resolveTenantFromRequest } = require('../utils/requestTenant')
const { setCsrfCookie, clearCsrfCookie, generateCsrfToken } = require('../middleware/csrf')
const {
  clearTenantSessionCookies,
  readCsrfToken,
  setTenantSessionCookies,
} = require('../utils/tenantSessionCookies')
const {
  loadAdminSettings,
  validatePasswordPolicy,
  resolveSessionMaxAgeMs,
  resolveJwtExpiresIn,
  buildWebSessionPolicy,
} = require('../services/adminSettings')
const { isLikelyExpoPushToken } = require('../services/expoPushNotifications')
const { mergeNotificationPreferences } = require('../services/notificationPreferences')
const { escapeRegex } = require('../utils/escapeRegex')
const { resolveProductionRole } = require('../services/productionControl/permissions')

const router = express.Router()

function resolveRequestTenant(req, requestedCompany) {
  return resolveTenantFromRequest(req, requestedCompany)
}

// Helper: create a JWT token for a user
const createToken = (id, company, expiresIn = process.env.JWT_EXPIRES_IN || '8h') =>
  jwt.sign({ id, company }, process.env.JWT_SECRET, { expiresIn })

// Helper: send user data + token as response
const isMobileClientRequest = (req) => {
  const client = String(req?.headers?.['x-client'] || req?.headers?.['X-Client'] || '').trim().toLowerCase()
  return client === 'mobile' || client === 'mg-mobile' || client === 'mg-floor'
}

const sendToken = async (user, status, res, company, req = null) => {
  const tenant = normalizeTenant(company) || getDefaultTenant()
  const settings = await loadAdminSettings(tenant)
  const maxAgeMs = resolveSessionMaxAgeMs(settings)
  const expiresIn = resolveJwtExpiresIn(maxAgeMs)
  const token = createToken(user._id, tenant, expiresIn)
  const mobile = Boolean(req && isMobileClientRequest(req))

  // Mobile uses Bearer + SecureStore only. Avoid Set-Cookie sessionToken: native fetch may persist
  // it and then mutating /api/* hits CSRF (session cookie without x-csrf-token from the app).
  let csrfToken = null
  if (!mobile) {
    csrfToken = generateCsrfToken()
    setTenantSessionCookies(res, tenant, { token, csrfToken, maxAgeMs })
    res.setHeader('X-CSRF-Token', csrfToken)
  }
  user.password = undefined // never send password
  const payload = {
    success: true,
    user: {
      id:             user._id,
      name:           user.name,
      fullName:       user.fullName,
      email:          user.email,
      role:           user.role,
      department:     user.department,
      floorDepartment: normalizeFloorDepartment(user.floorDepartment),
      allowedModules: user.allowedModules,
      assignedTasks:  user.assignedTasks,
      title:          user.title,
      phone:          user.phone,
      location:       user.location,
      timezone:       user.timezone,
      employeeCode:   user.employeeCode,
      notes:          user.notes,
      modulePermissions: user.modulePermissions,
      company: tenant,
    },
  }
  if (!mobile && csrfToken) payload.csrfToken = csrfToken
  if (!mobile) payload.sessionPolicy = buildWebSessionPolicy(settings)
  if (mobile) {
    payload.token = token
    payload.expiresIn = expiresIn
  }
  res.status(status).json(payload)
}

const validatePasswordForTenant = async (tenant, password) => {
  const settings = await loadAdminSettings(tenant)
  return validatePasswordPolicy(password, settings.passwordPolicy)
}

/** Prefer a clear 503 when a tenant Mongo URI is missing or unreachable (local misconfig). */
function sendAuthCatchError(res, err, logLabel) {
  console.error(logLabel, err)
  const msg = String(err?.message || '')
  if (/Mongo URI not configured/i.test(msg)) {
    return res.status(503).json({
      success: false,
      code: 'TENANT_DB_NOT_CONFIGURED',
      message: 'Database not configured for this company. Set MONGO_URI_<TENANT> in backend/.env and restart the API.',
    })
  }
  if (/Tenant DB connection failed|IP that isn't whitelisted|ENOTFOUND|ECONNREFUSED|MongoNetworkError|MongoServerSelectionError/i.test(msg)) {
    return res.status(503).json({
      success: false,
      code: 'TENANT_DB_UNREACHABLE',
      message: 'Cannot reach the company database. Check MongoDB Atlas Network Access (whitelist your current IP), then try again.',
    })
  }
  return res.status(500).json({ success: false, message: 'Server error.' })
}

const setupSchema = Joi.object({
  company: Joi.string().trim().valid(...getTenantKeys()).optional(),
  name: Joi.string().trim().min(2).max(80).required(),
  password: Joi.string().min(6).max(128).required(),
  setupToken: Joi.string().trim().max(256).optional(),
})

const loginSchema = Joi.object({
  company: Joi.string().trim().valid(...getTenantKeys()).optional(),
  name: Joi.string().trim().min(2).max(80).required(),
  password: Joi.string().min(1).max(128).required(),
  floorDepartment: Joi.string().trim().allow('').max(80).optional(),
})

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().min(1).max(128).required(),
  newPassword: Joi.string().min(6).max(128).required(),
})

const expoPushTokenSchema = Joi.object({
  token: Joi.string().trim().min(24).max(512).required(),
})

const webPushSubscriptionSchema = Joi.object({
  endpoint: Joi.string().trim().min(8).max(2048).required(),
  keys: Joi.object({
    p256dh: Joi.string().trim().min(16).max(200).required(),
    auth: Joi.string().trim().min(8).max(200).required(),
  }).required(),
})

const webPushDeleteSchema = Joi.object({
  endpoint: Joi.string().trim().min(8).max(2048).required(),
})

const userIdParamSchema = Joi.object({
  id: Joi.string().hex().length(24).required(),
})

const createUserSchema = Joi.object({
  name: Joi.string().trim().min(2).max(80).required(),
  password: Joi.string().min(6).max(128).required(),
  role: Joi.string().valid('super_admin', 'management', 'department_head', 'department_user', 'external').optional(),
  department: Joi.string().allow('').max(80).optional(),
  floorDepartment: Joi.string().valid('', ...FLOOR_DEPARTMENTS).optional(),
  allowedModules: Joi.array().items(Joi.string().trim().max(80)).max(30).optional(),
  assignedTasks: Joi.array().items(Joi.string().trim().max(120)).max(200).optional(),
  fullName: Joi.string().allow('').trim().max(120).optional(),
  title: Joi.string().allow('').trim().max(80).optional(),
  phone: Joi.string().allow('').trim().max(40).optional(),
  location: Joi.string().allow('').trim().max(120).optional(),
  timezone: Joi.string().allow('').trim().max(80).optional(),
  employeeCode: Joi.string().allow('').trim().max(40).optional(),
  notes: Joi.string().allow('').trim().max(600).optional(),
})

const updateRoleSchema = Joi.object({
  role: Joi.string().valid('super_admin', 'management', 'department_head', 'department_user', 'external').required(),
  department: Joi.string().allow('').max(80).optional(),
  floorDepartment: Joi.string().valid('', ...FLOOR_DEPARTMENTS).optional(),
  allowedModules: Joi.array().items(Joi.string().trim().max(80)).max(30).optional(),
  assignedTasks: Joi.array().items(Joi.string().trim().max(120)).max(200).optional(),
  name: Joi.string().trim().min(2).max(80).optional(),
  fullName: Joi.string().allow('').trim().max(120).optional(),
  title: Joi.string().allow('').trim().max(80).optional(),
  phone: Joi.string().allow('').trim().max(40).optional(),
  location: Joi.string().allow('').trim().max(120).optional(),
  timezone: Joi.string().allow('').trim().max(80).optional(),
  employeeCode: Joi.string().allow('').trim().max(40).optional(),
  notes: Joi.string().allow('').trim().max(600).optional(),
  password: Joi.string().min(6).max(128).allow('').optional(),
})

function enableSetupFlag() {
  return String(process.env.ENABLE_SETUP || '').trim().toLowerCase()
}

function providedSetupToken(req) {
  return String(
    req.headers['x-setup-token']
    || req.body?.setupToken
    || req.query?.setupToken
    || '',
  ).trim()
}

function setupTokenMatches(req) {
  const expectedToken = String(process.env.SETUP_TOKEN || '').trim()
  if (!expectedToken) return false
  return timingSafeEqualString(providedSetupToken(req), expectedToken)
}

function rejectSetupIfLocked(req, res, { userCount }) {
  const enable = enableSetupFlag()
  const tokenConfigured = Boolean(String(process.env.SETUP_TOKEN || '').trim())
  const emptyTenant = userCount === 0

  if (isProductionEnv()) {
    if (enable === 'false') {
      res.status(403).json({ success: false, message: 'Setup is disabled in production.' })
      return true
    }
    if (!emptyTenant) {
      res.status(403).json({ success: false, message: 'Setup is disabled in production.' })
      return true
    }
    if (tokenConfigured && !setupTokenMatches(req)) {
      res.status(403).json({ success: false, message: 'Invalid or missing setup token.' })
      return true
    }
    return false
  }

  if (!isLocalDevEnv() || tokenConfigured) {
    if (!tokenConfigured || !setupTokenMatches(req)) {
      res.status(403).json({ success: false, message: 'Invalid or missing setup token.' })
      return true
    }
    return false
  }

  if (enable !== 'true') {
    res.status(403).json({
      success: false,
      message: 'Setup requires SETUP_TOKEN or ENABLE_SETUP=true in local development.',
    })
    return true
  }
  return false
}

// ==========================================
// GET /api/auth/setup-status
// Public: whether this tenant still needs a first Super Admin.
// ==========================================
router.get('/setup-status', async (req, res) => {
  try {
    const tenant = resolveRequestTenant(req, req.query.company)
    if (!tenant) {
      return res.status(400).json({ success: false, message: 'Valid company could not be resolved.' })
    }
    const TenantUser = await User.getTenantModel(tenant)
    const count = await TenantUser.countDocuments({ isDeleted: { $ne: true } })
    return res.json({
      success: true,
      tenant,
      needsSetup: count === 0,
    })
  } catch (err) {
    return sendAuthCatchError(res, err, 'setup-status error:')
  }
})

// ==========================================
// POST /api/auth/setup
// Creates the FIRST Super Admin account.
// Only works when database has zero users.
// After first use, this endpoint is permanently blocked.
// Empty production tenants can complete first-admin setup (SETUP_TOKEN if configured).
// ==========================================
router.post('/setup', validateBody(setupSchema), async (req, res) => {
  try {
    const tenant = resolveRequestTenant(req, req.body.company)
    if (!tenant) {
      return res.status(400).json({ success: false, message: 'Valid company could not be resolved.' })
    }

    const TenantUser = await User.getTenantModel(tenant)
    const count = await TenantUser.countDocuments()
    if (count > 0) {
      return res.status(400).json({
        success: false,
        message: `Setup already done for ${tenant.toUpperCase()}. Super Admin already exists.`,
      })
    }

    if (rejectSetupIfLocked(req, res, { userCount: count })) return

    const { name, password } = req.body
    if (!name || !password)
      return res.status(400).json({ success: false, message: 'Name and password are required.' })
    const passwordError = await validatePasswordForTenant(tenant, password)
    if (passwordError)
      return res.status(400).json({ success: false, message: passwordError })

    // Create super admin — use name as login identifier (no email needed)
    const user = await TenantUser.create({
      name:  name.trim(),
      email: `${name.trim().toLowerCase().replace(/\s+/g, '.')}@system.local`,
      password,
      role: 'super_admin',
    })

    await sendToken(user, 201, res, tenant, req)
  } catch (err) {
    console.error('Setup error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/login
// Login using name + password (no email needed)
// ==========================================
router.post('/login', validateBody(loginSchema), async (req, res) => {
  try {
    const { company, name, password } = req.body
    const tenant = resolveRequestTenant(req, company)

    if (!tenant) {
      return res.status(400).json({ success: false, message: 'Valid company could not be resolved.' })
    }

    if (!name || !password)
      return res.status(400).json({ success: false, message: 'Username and password are required.' })

    // Find user by name (case-insensitive, schema-validated above).
    // Prefer non-floorOnly accounts so QR shadow users with the same display name
    // cannot steal password login via unordered findOne.
    const safeName = escapeRegex(name.trim())
    const TenantUser = await User.getTenantModel(tenant)
    const nameFilter = {
      name: { $regex: new RegExp(`^${safeName}$`, 'i') },
      isDeleted: { $ne: true },
    }
    let user = await TenantUser.findOne({
      ...nameFilter,
      floorOnly: { $ne: true },
    }).select('+password')
    if (!user) {
      user = await TenantUser.findOne(nameFilter).select('+password')
    }

    if (!user || !(await user.comparePassword(password))) {
      if (!user) {
        const remaining = await TenantUser.countDocuments({ isDeleted: { $ne: true } })
        if (remaining === 0) {
          return res.status(401).json({
            success: false,
            code: 'TENANT_NEEDS_SETUP',
            message: 'This company has no admin account yet. Open /setup to create the first Super Admin.',
          })
        }
      }
      return res.status(401).json({ success: false, message: 'Invalid credentials.' })
    }

    if (user.isDeleted)
      return res.status(401).json({ success: false, message: 'User no longer exists.' })

    if (!user.isActive)
      return res.status(401).json({ success: false, message: 'Account deactivated. Contact your admin.' })

    const targetDept = normalizeFloorDepartment(req.body?.floorDepartment || '')
    if (targetDept && normalizeFloorDepartment(user.floorDepartment) !== targetDept) {
      user.floorDepartment = targetDept
    }

    user.lastLogin = new Date()
    await user.save({ validateBeforeSave: false })

    await auditLogForTenant(tenant, user, {
      resource: 'Auth',
      resourceId: user._id,
      action: 'login',
      detail: targetDept
        ? `Signed in as ${user.name} (floor department ${targetDept})`
        : `Signed in as ${user.name}`,
      module: 'auth',
      ip: req.ip || req.headers?.['x-forwarded-for'] || '',
      userAgent: req.headers?.['user-agent'] || '',
    })

    await sendToken(user, 200, res, tenant, req)
  } catch (err) {
    return sendAuthCatchError(res, err, 'Login error:')
  }
})

// ==========================================
// POST /api/auth/qr-login
// Login on MG Floor tablet using an employee's printed QR badge
// ==========================================
const hashFloorQrToken = (raw) =>
  crypto.createHash('sha256').update(String(raw || '').trim()).digest('hex')

/** Auto-provisioned MG Floor shadow accounts from HR employee QR (not Admin-created users). */
const isAutoFloorShadowEmail = (email) => /^floor\.[^@]+@.+\.local$/i.test(String(email || ''))

const qrLoginSchema = Joi.object({
  qrToken: Joi.string().trim().min(16).max(256).required(),
  company: Joi.string().trim().max(40).optional(),
  floorDepartment: Joi.string().trim().allow('').max(80).optional(),
})

router.post('/qr-login', validateBody(qrLoginSchema), async (req, res) => {
  try {
    const { company, qrToken, floorDepartment: requestedDept } = req.body
    const tenant = resolveRequestTenant(req, company)

    if (!tenant) {
      return res.status(400).json({ success: false, message: 'Valid company could not be resolved.' })
    }

    const tokenHash = hashFloorQrToken(qrToken)
    const TenantUser = await User.getTenantModel(tenant)
    let user = await TenantUser.findOne({
      floorQrTokenHash: tokenHash,
      isDeleted: { $ne: true },
    })

    // Fallback: also accept personal HR Employee QR badges (mgemp_...)
    let matchedEmployee = null
    if (!user) {
      const TenantEmployee = await Employee.getTenantModel(tenant)
      const emp = await TenantEmployee.findOne({
        qrTokenHash: tokenHash,
        isDeleted: { $ne: true },
      }).lean()

      if (emp) {
        if (emp.status === 'TERMINATED' || emp.status === 'INACTIVE') {
          return res.status(401).json({ success: false, message: 'Employee account is inactive. Contact HR.' })
        }
        matchedEmployee = emp
        if (emp.employeeCode) {
          const escapedCode = String(emp.employeeCode).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          user = await TenantUser.findOne({
            employeeCode: new RegExp(`^${escapedCode}$`, 'i'),
            isDeleted: { $ne: true },
          })
        }
        const targetDept = normalizeFloorDepartment(requestedDept || emp.floorDepartment || '')
        if (user && !resolveProductionRole(user)) {
          user.productionRole = 'operator'
          await user.save({ validateBeforeSave: false })
        }
        if (user && targetDept && normalizeFloorDepartment(user.floorDepartment) !== targetDept) {
          user.floorDepartment = targetDept
          await user.save({ validateBeforeSave: false })
        }
        // Existing auto-provisioned floor shadow users: keep them off Admin → Users.
        if (user && (user.floorOnly || isAutoFloorShadowEmail(user.email))) {
          if (!user.floorOnly) {
            user.floorOnly = true
            await user.save({ validateBeforeSave: false })
          }
        }
        if (!user && targetDept) {
          // Tablet auth still needs a User JWT, but mark floorOnly so Admin → Users stays clean.
          const cleanName = String(emp.name || emp.employeeCode || 'Employee').trim()
          const safeCode = String(emp.employeeCode || emp._id).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
          const uniqueEmail = `floor.${safeCode}.${crypto.randomBytes(3).toString('hex')}@${tenant}.local`
          const randomPassword = `MgFloor!${crypto.randomBytes(12).toString('hex')}9`
          user = await TenantUser.create({
            name: cleanName,
            fullName: cleanName,
            email: uniqueEmail,
            password: randomPassword,
            role: 'department_user',
            department: 'operations',
            productionRole: 'operator',
            floorDepartment: targetDept,
            employeeCode: emp.employeeCode || '',
            isActive: true,
            floorOnly: true,
          })
        }
        if (!user) {
          return res.status(403).json({
            success: false,
            message: 'Please select a Department first, then scan your QR badge.',
          })
        }
      }
    }

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid or revoked QR badge.' })
    }

    if (!user.isActive) {
      return res.status(401).json({ success: false, message: 'Account deactivated. Contact your admin.' })
    }

    // Dedicated floor QR users: apply the tablet department chip when provided.
    const qrDept = normalizeFloorDepartment(requestedDept || '')
    if (qrDept && normalizeFloorDepartment(user.floorDepartment) !== qrDept) {
      user.floorDepartment = qrDept
    }

    user.lastLogin = new Date()
    await user.save({ validateBeforeSave: false })

    await auditLogForTenant(tenant, user, {
      resource: 'Auth',
      resourceId: user._id,
      action: 'login',
      detail: matchedEmployee
        ? `Signed in as ${user.name} via employee QR badge (${matchedEmployee.name} / ${matchedEmployee.employeeCode || matchedEmployee._id})`
        : `Signed in as ${user.name} (QR badge)`,
      module: 'auth',
      ip: req.ip || req.headers?.['x-forwarded-for'] || '',
      userAgent: req.headers?.['user-agent'] || '',
    })

    await sendToken(user, 200, res, tenant, req)
  } catch (err) {
    return sendAuthCatchError(res, err, 'QR login error:')
  }
})

// ==========================================
// GET /api/auth/me — get my profile
// ==========================================
router.get('/me', protect, async (req, res) => {
  const mobile = isMobileClientRequest(req)
  let csrfToken = null
  if (!mobile) {
    const existing = readCsrfToken(req, req.tenant)
    if (existing) {
      csrfToken = existing
      res.setHeader('X-CSRF-Token', csrfToken)
    } else {
      csrfToken = generateCsrfToken()
      setCsrfCookie(res, csrfToken, req.tenant)
      res.setHeader('X-CSRF-Token', csrfToken)
    }
  }
  const settings = await loadAdminSettings(req.tenant)
  res.json({
    success: true,
    ...(csrfToken ? { csrfToken } : {}),
    ...(!mobile ? { sessionPolicy: buildWebSessionPolicy(settings) } : {}),
    user: {
      id:             req.user._id,
      name:           req.user.name,
      fullName:       req.user.fullName,
      email:          req.user.email,
      role:           req.user.role,
      department:     req.user.department,
      floorDepartment: normalizeFloorDepartment(req.user.floorDepartment),
      allowedModules: req.user.allowedModules,
      assignedTasks:  req.user.assignedTasks,
      title:          req.user.title,
      phone:          req.user.phone,
      location:       req.user.location,
      timezone:       req.user.timezone,
      employeeCode:   req.user.employeeCode,
      notes:          req.user.notes,
      modulePermissions: req.user.modulePermissions,
      company: req.tenant,
      lastLogin:      req.user.lastLogin,
      createdAt:      req.user.createdAt,
    },
  })
})

// ==========================================
// PUT /api/auth/change-password — any authenticated user
// Requires current password; re-issues session so this device stays signed in
// while other devices are revoked via sessionInvalidatedAt on password save.
// ==========================================
router.put('/change-password', protect, validateBody(changePasswordSchema), async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || '')
    const newPassword = String(req.body.newPassword || '')

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from the current password.',
      })
    }

    const passwordError = await validatePasswordForTenant(req.tenant, newPassword)
    if (passwordError) {
      return res.status(400).json({ success: false, message: passwordError })
    }

    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id).select('+password')
    if (!user || user.isDeleted) {
      return res.status(404).json({ success: false, message: 'User not found.' })
    }
    if (!user.isActive) {
      return res.status(403).json({ success: false, message: 'Account has been deactivated.' })
    }

    if (!(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect.' })
    }

    user.password = newPassword
    await user.save()

    // protect() rejects JWTs with iat < ceil(sessionInvalidatedAt). Wait until the
    // next whole second so the re-issued token is not treated as revoked.
    const invalidatedAt = user.sessionInvalidatedAt
    if (invalidatedAt) {
      const invalidatedAtSec = Math.ceil(invalidatedAt.getTime() / 1000)
      const waitMs = (invalidatedAtSec * 1000) - Date.now() + 50
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
    }

    return sendToken(user, 200, res, req.tenant, req)
  } catch (err) {
    console.error('Change password error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// GET/PUT /api/auth/me/notification-preferences — per-user topic toggles
// ==========================================
router.get('/me/notification-preferences', protect, (req, res) => {
  res.json({
    success: true,
    notificationPreferences: mergeNotificationPreferences(req.user.notificationPreferences),
  })
})

router.put('/me/notification-preferences', protect, async (req, res) => {
  try {
    const merged = mergeNotificationPreferences(req.body?.notificationPreferences || req.body || {})
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    user.notificationPreferences = merged
    user.markModified('notificationPreferences')
    await user.save({ validateBeforeSave: false })
    req.user.notificationPreferences = merged
    res.json({ success: true, notificationPreferences: merged })
  } catch (err) {
    console.error('PUT /me/notification-preferences error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// GET/PUT /api/auth/me/nav-layout — MG/VB sidebar section + item order (ids only)
// ==========================================
const NAV_SECTIONS = ['workspace', 'departments', 'erp', 'admin']
const NAV_LAYOUT_TENANTS = new Set(['mg', 'vb'])
const navIdList = Joi.array().items(Joi.string().trim().max(60).pattern(/^[A-Za-z0-9_-]+$/)).max(60).unique()
const navLayoutSchema = Joi.object({
  sections: Joi.array().items(Joi.string().valid(...NAV_SECTIONS)).max(NAV_SECTIONS.length).unique().default([]),
  items: Joi.object({
    main: navIdList,
    departments: navIdList,
    erp: navIdList,
    admin: navIdList,
  }).default({}),
})

const requireNavLayoutTenant = (req, res, next) => {
  if (!NAV_LAYOUT_TENANTS.has(req.tenant)) {
    return res.status(403).json({ success: false, message: 'Sidebar customization is not available for this tenant.' })
  }
  return next()
}

router.get('/me/nav-layout', protect, requireNavLayoutTenant, (req, res) => {
  res.json({ success: true, navLayout: req.user.navLayout || {} })
})

router.put('/me/nav-layout', protect, requireNavLayoutTenant, validateBody(navLayoutSchema), async (req, res) => {
  try {
    const navLayout = { sections: req.body.sections || [], items: req.body.items || {} }
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    user.navLayout = navLayout
    user.markModified('navLayout')
    await user.save({ validateBeforeSave: false })
    req.user.navLayout = navLayout
    res.json({ success: true, navLayout })
  } catch (err) {
    console.error('PUT /me/nav-layout error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/me/push-token — register Expo push token (mobile)
// ==========================================
router.post('/me/push-token', protect, validateBody(expoPushTokenSchema), async (req, res) => {
  try {
    const token = String(req.body.token).trim()
    if (!isLikelyExpoPushToken(token)) {
      return res.status(400).json({ success: false, message: 'Invalid Expo push token format.' })
    }
    const TenantUser = await User.getTenantModel(req.tenant)
    const isMobileClient = String(req.headers['x-client'] || '').toLowerCase() === 'mobile'
    const now = new Date()

    if (isMobileClient) {
      // Mobile keeps one active Expo token per user after the Expo/Firebase app identity migration.
      const result = await TenantUser.updateOne(
        { _id: req.user._id },
        { $set: { expoPushTokens: [{ token, updatedAt: now }] } },
      )
      if (!result.matchedCount) return res.status(404).json({ success: false, message: 'User not found.' })
      return res.json({ success: true })
    }

    const user = await TenantUser.findById(req.user._id).select('expoPushTokens').lean()
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    const existing = Array.isArray(user.expoPushTokens)
      ? user.expoPushTokens.map((e) => ({ token: String(e.token || ''), updatedAt: e.updatedAt || now }))
      : []
    const deduped = [{ token, updatedAt: now }, ...existing.filter((e) => e.token && e.token !== token)].slice(0, 8)
    await TenantUser.updateOne(
      { _id: req.user._id },
      { $set: { expoPushTokens: deduped } },
    )
    res.json({ success: true })
  } catch (err) {
    console.error('Push token registration error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// DELETE /api/auth/me/push-token — remove token (e.g. on logout)
// ==========================================
router.delete('/me/push-token', protect, validateBody(expoPushTokenSchema), async (req, res) => {
  try {
    const token = String(req.body.token).trim()
    const TenantUser = await User.getTenantModel(req.tenant)
    const result = await TenantUser.updateOne(
      { _id: req.user._id },
      { $pull: { expoPushTokens: { token } } },
    )
    if (!result.matchedCount) return res.status(404).json({ success: false, message: 'User not found.' })
    res.json({ success: true })
  } catch (err) {
    console.error('Push token delete error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/me/web-push-subscription — register Web Push (browser)
// ==========================================
router.post('/me/web-push-subscription', protect, validateBody(webPushSubscriptionSchema), async (req, res) => {
  try {
    const { endpoint, keys } = req.body
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    const ep = String(endpoint).trim()
    const row = {
      endpoint: ep,
      keys: { p256dh: String(keys.p256dh).trim(), auth: String(keys.auth).trim() },
      updatedAt: new Date(),
    }
    const existing = Array.isArray(user.webPushSubscriptions) ? [...user.webPushSubscriptions] : []
    const deduped = existing.filter((e) => String(e?.endpoint || '') !== ep)
    deduped.unshift(row)
    user.webPushSubscriptions = deduped.slice(0, 5)
    await user.save({ validateBeforeSave: false })
    res.json({ success: true })
  } catch (err) {
    console.error('Web push subscription error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// DELETE /api/auth/me/web-push-subscription — remove one browser subscription
// ==========================================
router.delete('/me/web-push-subscription', protect, validateBody(webPushDeleteSchema), async (req, res) => {
  try {
    const ep = String(req.body.endpoint).trim()
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    user.webPushSubscriptions = (user.webPushSubscriptions || []).filter((e) => String(e?.endpoint || '') !== ep)
    await user.save({ validateBeforeSave: false })
    res.json({ success: true })
  } catch (err) {
    console.error('Web push delete error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

router.post('/logout', protect, async (req, res) => {
  await auditLog(req, {
    resource: 'Auth',
    resourceId: req.user?._id,
    action: 'logout',
    detail: `Signed out (${req.user?.name || 'user'})`,
    module: 'auth',
  })
  clearTenantSessionCookies(res, req.tenant)
  clearCsrfCookie(res, req.tenant)
  res.json({ success: true, message: 'Logged out.' })
})

// ==========================================
// POST /api/auth/logout-all-devices
// Invalidates all existing JWTs for this user.
// ==========================================
router.post('/logout-all-devices', protect, async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    user.sessionInvalidatedAt = new Date()
    await user.save({ validateBeforeSave: false })

    await auditLog(req, {
      resource: 'Auth',
      resourceId: req.user?._id,
      action: 'logout_all',
      detail: `Signed out on all devices (${req.user?.name || 'user'})`,
      module: 'auth',
    })

    clearTenantSessionCookies(res, req.tenant)
    clearCsrfCookie(res, req.tenant)
    res.json({ success: true, message: 'Signed out on all devices.' })
  } catch (err) {
    console.error('Logout all devices error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/refresh
// Re-issues a fresh session token if the current
// token is valid and within the refresh window.
// Call this on app focus to silently extend sessions.
// ==========================================
router.post('/refresh', protect, async (req, res) => {
  try {
    // Verify user still exists and is active (already done by protect, but re-check freshness)
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.user._id).select('-password')
    if (!user || !user.isActive) {
      clearTenantSessionCookies(res, req.tenant)
      return res.status(401).json({ success: false, message: 'Session revoked.' })
    }
    const settings = await loadAdminSettings(req.tenant)
    const maxAgeMs = resolveSessionMaxAgeMs(settings)
    const expiresIn = resolveJwtExpiresIn(maxAgeMs)
    const token = createToken(user._id, req.tenant, expiresIn)
    const mobile = isMobileClientRequest(req)
    // Must return the same CSRF value we Set-Cookie, or cross-origin browsers (SPA → api.*)
    // cannot read the cookie and will keep sending a stale x-csrf-token from memory.
    let csrfToken = null
    if (!mobile) {
      csrfToken = generateCsrfToken()
      setTenantSessionCookies(res, req.tenant, { token, csrfToken, maxAgeMs })
      res.setHeader('X-CSRF-Token', csrfToken)
    }
    res.json({
      success: true,
      message: 'Session refreshed.',
      ...(csrfToken ? { csrfToken } : {}),
      ...(mobile ? { token, expiresIn } : {}),
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// GET /api/auth/users — list all users
// All authenticated users
// ==========================================
router.get('/users', protect, restrictTo('super_admin'), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    // Hide MG Floor shadow accounts (HR employee QR auto-provision) from Admin → Users
    const users = await TenantUser.find({
      isDeleted: { $ne: true },
      floorOnly: { $ne: true },
      email: { $not: /^floor\.[^@]+@.+\.local$/i },
    }).select('-password').sort({ createdAt: -1 })
    res.json({ success: true, count: users.length, users })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/users — create a new user
// SUPER ADMIN only — no public signup exists
// ==========================================
router.post('/users', protect, restrictTo('super_admin'), validateBody(createUserSchema), async (req, res) => {
  try {
    const { name, password, role, department, floorDepartment, allowedModules, assignedTasks, fullName, title, phone, location, timezone, employeeCode, notes } = req.body

    if (!name || !password)
      return res.status(400).json({ success: false, message: 'Name and password are required.' })
    const passwordError = await validatePasswordForTenant(req.tenant, password)
    if (passwordError)
      return res.status(400).json({ success: false, message: passwordError })

    const TenantUser = await User.getTenantModel(req.tenant)

    // Check if name already taken
    const safeName = escapeRegex(name.trim())
    const exists = await TenantUser.findOne({ name: { $regex: new RegExp(`^${safeName}$`, 'i') } })
    if (exists)
      return res.status(400).json({ success: false, message: 'A user with this name already exists.' })

    const username = name.trim()
    const displayName = String(fullName || '').trim() || username
    const user = await TenantUser.create({
      name:           username,
      email:          `${username.toLowerCase().replace(/\s+/g, '.')}@system.local`,
      password,
      role:           role           || 'department_user',
      department:     department     || '',
      floorDepartment: floorDepartment || '',
      allowedModules: allowedModules || [],
      assignedTasks:  assignedTasks  || [],
      fullName:       displayName,
      title:          title          || '',
      phone:          phone          || '',
      location:       location       || '',
      timezone:       timezone       || 'Africa/Johannesburg',
      employeeCode:   employeeCode   || '',
      notes:          notes          || '',
    })

    user.password = undefined
    res.status(201).json({ success: true, user })
  } catch (err) {
    console.error('Create user error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// PUT /api/auth/users/:id/role — update role
// SUPER ADMIN only
// ==========================================
router.put('/users/:id/role', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), validateBody(updateRoleSchema), async (req, res) => {
  try {
    const { role, department, floorDepartment, allowedModules, assignedTasks, name, fullName, title, phone, location, timezone, employeeCode, notes, password } = req.body

    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.params.id).select('+password')

    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    // Allow case-only username edits (mo → MO). Uniqueness stays case-insensitive vs other users.
    if (name && name.trim() !== user.name) {
      const nextName = name.trim()
      const safeName = escapeRegex(nextName)
      const exists = await TenantUser.findOne({ _id: { $ne: user._id }, name: { $regex: new RegExp(`^${safeName}$`, 'i') } })
      if (exists)
        return res.status(400).json({ success: false, message: 'A user with this name already exists.' })
      user.name = nextName
      user.email = `${nextName.toLowerCase().replace(/\s+/g, '.')}@system.local`
    }

    user.role = role
    user.department = department || ''
    if (floorDepartment !== undefined) user.floorDepartment = floorDepartment
    user.allowedModules = allowedModules || []
    user.assignedTasks = assignedTasks || []
    user.fullName = String(fullName || '').trim() || user.name
    user.title = title || ''
    user.phone = phone || ''
    user.location = location || ''
    user.timezone = timezone || 'Africa/Johannesburg'
    user.employeeCode = employeeCode || ''
    user.notes = notes || ''
    if (password) {
      const passwordError = await validatePasswordForTenant(req.tenant, password)
      if (passwordError)
        return res.status(400).json({ success: false, message: passwordError })
      user.password = password
    }

    await user.save()
    user.password = undefined

    res.json({ success: true, user })
  } catch (err) {
    console.error('Update user error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// DELETE /api/auth/users/:id — deactivate and soft-delete a user
// SUPER ADMIN only
// ==========================================
router.delete('/users/:id', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    if (user._id.toString() === req.user._id.toString())
      return res.status(400).json({ success: false, message: 'Cannot delete your own account.' })

    const reason = String(req.body?.reason || req.body?.comment || '').trim()
    user.isActive = false
    user.isDeleted = true
    user.deletedAt = new Date()
    user.deletedBy = req.user._id
    user.deletedByName = req.user.name
    user.deletionReason = reason
    await user.save({ validateBeforeSave: false })
    res.json({ success: true, message: 'User deactivated and removed from active user list.' })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// PUT /api/auth/users/:id/permissions — update granular module permissions
// SUPER ADMIN only
// ==========================================
const hrSubTabPermissionSchema = Joi.object({
  on: Joi.boolean().optional(),
  view: Joi.boolean().optional(),
  add: Joi.boolean().optional(),
  edit: Joi.boolean().optional(),
  delete: Joi.boolean().optional(),
}).min(1).unknown(false)

const modulePermissionEntrySchema = Joi.object({
  on: Joi.boolean().required(),
  view: Joi.boolean().optional(),
  edit: Joi.boolean().optional(),
  add: Joi.boolean().optional(),
  delete: Joi.boolean().optional(),
  export: Joi.boolean().optional(),
  viewSalary: Joi.boolean().optional(),
  salaryFields: Joi.object()
    .pattern(
      Joi.string().valid(
        'salaryAgreed',
        'salaryCardNumber',
        'accumulated',
        'rebate',
        'rebateAccumulated',
        'personalTax',
        'socialTax',
        'netPayable',
      ),
      Joi.boolean(),
    )
    .unknown(false)
    .optional(),
  subs: Joi.object()
    .pattern(
      Joi.string().valid(
        // ERP subs
        'dashboard',
        'accounts',
        'mappings',
        'settings',
        'currencies',
        'enquiry',
        'customers',
        'customer-margin',
        'supplier-margin',
        'ledger',
        'period-closing',
        'transactions',
        'reports',
        'activity-log',
        'vendors',
        'inventory',
        'stock-master',
        'gold-alloy',
        'vouchers',
        'direct-deals',
        'forming-register',
        // HR subs
        'attendance_log',
        'employee_list',
        'remarks',
        'labour_law',
        'current_updates',
      ),
      hrSubTabPermissionSchema,
    )
    .unknown(false)
    .optional(),
}).min(1).unknown(false)

const updatePermissionsSchema = Joi.object({
  modulePermissions: Joi.object()
    .pattern(
      Joi.string().valid(
        'overview',
        'chat',
        'admin',
        'production',
        'hr',
        'finance',
        'government',
        'sales',
        'operations',
        'training',
        'procurement-plus',
        'erp'
      ),
      modulePermissionEntrySchema,
    )
    .unknown(false)
    .required(),
})

router.put('/users/:id/permissions', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), validateBody(updatePermissionsSchema), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    const before = user.modulePermissions
      ? JSON.parse(JSON.stringify(user.modulePermissions))
      : {}
    user.modulePermissions = req.body.modulePermissions
    user.markModified('modulePermissions')
    await user.save({ validateBeforeSave: false })

    await auditLog(req, {
      resource: 'User',
      resourceId: user._id,
      action: 'permissions_updated',
      module: 'admin',
      detail: `Updated module permissions for ${user.name}`,
      changes: {
        before,
        after: user.modulePermissions,
      },
    })

    res.json({ success: true, message: 'Permissions updated.', modulePermissions: user.modulePermissions })
  } catch (err) {
    console.error('Update permissions error:', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// PUT /api/auth/users/:id/toggle — activate/deactivate
// SUPER ADMIN only
// ==========================================
router.put('/users/:id/toggle', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    if (user._id.toString() === req.user._id.toString())
      return res.status(400).json({ success: false, message: 'Cannot deactivate your own account.' })

    user.isActive = !user.isActive
    await user.save({ validateBeforeSave: false })

    res.json({ success: true, message: `User ${user.isActive ? 'activated' : 'deactivated'}.`, isActive: user.isActive })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// ==========================================
// POST /api/auth/users/:id/floor-qr — generate (or regenerate) an employee's MG Floor QR badge
// SUPER ADMIN only
// ==========================================
router.post('/users/:id/floor-qr', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    const rawToken = `mgqr_${crypto.randomBytes(24).toString('hex')}`
    const issuedAt = new Date()
    user.floorQrTokenHash = hashFloorQrToken(rawToken)
    user.floorQrIssuedAt = issuedAt
    await user.save({ validateBeforeSave: false })

    const qrDataUrl = await QRCode.toDataURL(rawToken, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
    })

    await auditLog(req, {
      resource: 'User',
      resourceId: user._id,
      action: 'update',
      detail: `Generated floor QR badge for ${user.name}`,
      module: 'admin',
    })

    res.json({
      success: true,
      qrToken: rawToken,
      qrDataUrl,
      issuedAt,
      user: {
        id: user._id,
        name: user.name,
        employeeCode: user.employeeCode || '',
        floorDepartment: user.floorDepartment || '',
        role: user.role,
      },
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to generate floor QR badge.' })
  }
})

// ==========================================
// DELETE /api/auth/users/:id/floor-qr — revoke an employee's MG Floor QR badge
// SUPER ADMIN only
// ==========================================
router.delete('/users/:id/floor-qr', protect, restrictTo('super_admin'), validateParams(userIdParamSchema), async (req, res) => {
  try {
    const TenantUser = await User.getTenantModel(req.tenant)
    const user = await TenantUser.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })

    user.floorQrTokenHash = undefined
    user.floorQrIssuedAt = null
    await user.save({ validateBeforeSave: false })

    await auditLog(req, {
      resource: 'User',
      resourceId: user._id,
      action: 'update',
      detail: `Revoked floor QR badge for ${user.name}`,
      module: 'admin',
    })

    res.json({ success: true, message: 'Floor QR badge revoked.' })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to revoke floor QR badge.' })
  }
})

// Favorites + Recently Used (per-user nav shortcuts)
router.use(require('./userNavShortcuts'))

module.exports = router
