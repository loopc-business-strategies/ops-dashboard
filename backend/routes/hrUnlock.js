const express = require('express')
const { protect, restrictTo } = require('../middleware/auth')
const { Joi, validateBody } = require('../middleware/validate')
const { auditLog } = require('../middleware/audit')
const {
  findActiveUnlock,
  statusFromSession,
  grantUnlock,
  revokeUnlock,
  revokeAllActiveUnlocks,
  HR_UNLOCK_MS,
} = require('../services/hr/hrUnlockService')
const {
  getCredentialStatus,
  findActiveCredentialByUsername,
  upsertCredential,
  updateUsernameOnly,
  updatePasswordOnly,
  setCredentialActive,
  regenerateCredentials,
  toPublicStatus,
} = require('../services/hr/hrUnlockCredentialService')

const router = express.Router()

const unlockBodySchema = Joi.object({
  hrAdminUsername: Joi.string().trim().min(1).max(80).required(),
  hrAdminPassword: Joi.string().min(1).max(200).required(),
})

const putCredentialsSchema = Joi.object({
  username: Joi.string().trim().min(2).max(80).required(),
  password: Joi.string().min(1).max(200).required(),
})

const patchUsernameSchema = Joi.object({
  username: Joi.string().trim().min(2).max(80).required(),
})

const patchPasswordSchema = Joi.object({
  password: Joi.string().min(1).max(200).required(),
  confirmPassword: Joi.string().min(1).max(200).required(),
})

const regenerateSchema = Joi.object({
  regenerateUsername: Joi.boolean().default(true),
  regeneratePassword: Joi.boolean().default(true),
  username: Joi.string().trim().min(2).max(80).optional().allow(''),
  password: Joi.string().min(1).max(200).optional().allow(''),
})

const activeSchema = Joi.object({
  isActive: Joi.boolean().required(),
})

function managedByFromReq(req) {
  return {
    _id: req.user._id,
    name: req.user.name || '',
  }
}

async function afterCredentialRotate(req, doc, detail, changes) {
  const revoked = await revokeAllActiveUnlocks()
  await auditLog(req, {
    resource: 'HrUnlockCredential',
    resourceId: doc._id,
    action: 'hr_auth_credential_updated',
    module: 'hr',
    detail,
    changes: { ...changes, unlockedSessionsRevoked: revoked },
  })
}

// GET /api/hr/unlock-status
router.get('/unlock-status', protect, async (req, res) => {
  try {
    const session = await findActiveUnlock(req.user._id)
    const status = statusFromSession(session)
    res.json({
      success: true,
      ...status,
      unlockDurationMs: HR_UNLOCK_MS,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// GET /api/hr/auth-credentials — super_admin only (no secrets)
router.get('/auth-credentials', protect, restrictTo('super_admin'), async (req, res) => {
  try {
    const status = await getCredentialStatus()
    res.json({ success: true, ...status })
  } catch (err) {
    console.error('[hrUnlock credentials GET]', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// PUT /api/hr/auth-credentials — username + password both required
router.put('/auth-credentials', protect, restrictTo('super_admin'), validateBody(putCredentialsSchema), async (req, res) => {
  try {
    const { username, password } = req.body
    const doc = await upsertCredential({
      username,
      password,
      managedBy: managedByFromReq(req),
      requirePassword: true,
      tenant: req.tenant,
    })

    await afterCredentialRotate(
      req,
      doc,
      `HR auth credentials saved by ${req.user.name}`,
      { username: doc.username, passwordRotated: true },
    )

    res.json({
      success: true,
      message: 'HR authorization credentials saved.',
      ...toPublicStatus(doc.toObject ? doc.toObject() : doc),
    })
  } catch (err) {
    const status = err.status || 500
    if (status >= 500) console.error('[hrUnlock credentials PUT]', err)
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// PATCH /api/hr/auth-credentials/username
router.patch('/auth-credentials/username', protect, restrictTo('super_admin'), validateBody(patchUsernameSchema), async (req, res) => {
  try {
    const doc = await updateUsernameOnly({
      username: req.body.username,
      managedBy: managedByFromReq(req),
      tenant: req.tenant,
    })

    await afterCredentialRotate(
      req,
      doc,
      `HR auth username changed by ${req.user.name}`,
      { username: doc.username, passwordRotated: false },
    )

    res.json({
      success: true,
      message: 'HR authorization username updated.',
      ...toPublicStatus(doc.toObject ? doc.toObject() : doc),
    })
  } catch (err) {
    const status = err.status || 500
    if (status >= 500) console.error('[hrUnlock credentials username]', err)
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// PATCH /api/hr/auth-credentials/password
router.patch('/auth-credentials/password', protect, restrictTo('super_admin'), validateBody(patchPasswordSchema), async (req, res) => {
  try {
    const { password, confirmPassword } = req.body
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match.',
      })
    }

    const doc = await updatePasswordOnly({
      password,
      managedBy: managedByFromReq(req),
      tenant: req.tenant,
    })

    await afterCredentialRotate(
      req,
      doc,
      `HR auth password reset by ${req.user.name}`,
      { username: doc.username, passwordRotated: true },
    )

    res.json({
      success: true,
      message: 'HR authorization password updated.',
      ...toPublicStatus(doc.toObject ? doc.toObject() : doc),
    })
  } catch (err) {
    const status = err.status || 500
    if (status >= 500) console.error('[hrUnlock credentials password]', err)
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// POST /api/hr/auth-credentials/regenerate
router.post('/auth-credentials/regenerate', protect, restrictTo('super_admin'), validateBody(regenerateSchema), async (req, res) => {
  try {
    const {
      regenerateUsername,
      regeneratePassword,
      username,
      password,
    } = req.body

    if (!regenerateUsername && !regeneratePassword && !username && !password) {
      return res.status(400).json({
        success: false,
        message: 'Select at least username or password to regenerate.',
      })
    }

    // First-time / full generate with explicit fields: both required when provided as generate path
    if (username != null || password != null) {
      if (!String(username || '').trim() || !String(password || '')) {
        return res.status(400).json({
          success: false,
          message: !String(username || '').trim()
            ? 'Username is required.'
            : 'Password is required.',
        })
      }
    }

    const { doc, username: nextUser, plainPassword } = await regenerateCredentials({
      regenerateUsername: regenerateUsername !== false,
      regeneratePassword: regeneratePassword !== false,
      username: username || undefined,
      password: password || undefined,
      managedBy: managedByFromReq(req),
      tenant: req.tenant,
    })

    await afterCredentialRotate(
      req,
      doc,
      `HR auth credentials regenerated by ${req.user.name}`,
      {
        usernameRegenerated: Boolean(regenerateUsername),
        passwordRegenerated: Boolean(regeneratePassword || plainPassword),
        username: nextUser,
      },
    )

    const payload = {
      success: true,
      message: plainPassword
        ? 'Credentials regenerated. Copy any new password now; it will not be shown again.'
        : 'Credentials regenerated.',
      ...toPublicStatus(doc.toObject ? doc.toObject() : doc),
    }
    if (plainPassword) payload.plainPassword = plainPassword
    res.json(payload)
  } catch (err) {
    const status = err.status || 500
    if (status >= 500) console.error('[hrUnlock credentials regenerate]', err)
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// PATCH /api/hr/auth-credentials/active
router.patch('/auth-credentials/active', protect, restrictTo('super_admin'), validateBody(activeSchema), async (req, res) => {
  try {
    const doc = await setCredentialActive({
      isActive: req.body.isActive,
      managedBy: managedByFromReq(req),
    })

    await auditLog(req, {
      resource: 'HrUnlockCredential',
      resourceId: doc._id,
      action: req.body.isActive ? 'hr_auth_credential_activated' : 'hr_auth_credential_deactivated',
      module: 'hr',
      detail: `HR auth credentials ${req.body.isActive ? 'activated' : 'deactivated'} by ${req.user.name}`,
      changes: { isActive: doc.isActive },
    })

    res.json({
      success: true,
      message: doc.isActive ? 'HR authorization credentials activated.' : 'HR authorization credentials deactivated.',
      ...toPublicStatus(doc.toObject ? doc.toObject() : doc),
    })
  } catch (err) {
    const status = err.status || 500
    if (status >= 500) console.error('[hrUnlock credentials active]', err)
    res.status(status).json({ success: false, message: err.message || 'Server error.' })
  }
})

// POST /api/hr/unlock — separate HR auth credentials authorize current user for 5 minutes
router.post('/unlock', protect, validateBody(unlockBodySchema), async (req, res) => {
  try {
    const { hrAdminUsername, hrAdminPassword } = req.body
    const status = await getCredentialStatus()

    if (!status.configured) {
      await auditLog(req, {
        resource: 'HrUnlockSession',
        action: 'hr_module_unlock_denied',
        module: 'hr',
        detail: `Unlock denied for ${req.user.name} (credentials not configured)`,
        changes: { hrAdminUsername: String(hrAdminUsername || '').trim() },
      })
      return res.status(403).json({
        success: false,
        message: 'HR authorization credentials are not configured.',
        code: 'HR_UNLOCK_DENIED',
      })
    }

    const credential = await findActiveCredentialByUsername(hrAdminUsername)
    const ok = credential && (await credential.comparePassword(hrAdminPassword))

    if (!ok) {
      await auditLog(req, {
        resource: 'HrUnlockSession',
        action: 'hr_module_unlock_denied',
        module: 'hr',
        detail: `Unlock denied for ${req.user.name} (invalid HR auth credentials)`,
        changes: { hrAdminUsername: String(hrAdminUsername || '').trim() },
      })
      return res.status(403).json({
        success: false,
        message: 'HR authorization failed. Enter the separate HR Admin username and password.',
        code: 'HR_UNLOCK_DENIED',
      })
    }

    const approvedBy = {
      _id: credential.managedById || credential._id,
      name: credential.managedByName || credential.username || 'HR Auth',
    }

    const session = await grantUnlock({
      actorUserId: req.user._id,
      approvedBy,
    })
    const unlockStatus = statusFromSession(session)

    await auditLog(req, {
      resource: 'HrUnlockSession',
      resourceId: session._id,
      action: 'hr_module_unlocked',
      module: 'hr',
      detail: `HR unlocked for ${req.user.name} via HR auth credentials (managed by ${approvedBy.name}) until ${new Date(session.expiresAt).toISOString()}`,
      changes: {
        approvedById: String(approvedBy._id),
        approvedByName: approvedBy.name,
        hrAdminUsername: credential.username,
        expiresAt: session.expiresAt,
        unlockDurationMs: HR_UNLOCK_MS,
      },
    })

    res.json({
      success: true,
      message: 'HR module unlocked for 5 minutes.',
      ...unlockStatus,
      unlockDurationMs: HR_UNLOCK_MS,
    })
  } catch (err) {
    console.error('[hrUnlock]', err)
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

// POST /api/hr/lock — manual Lock Now
router.post('/lock', protect, async (req, res) => {
  try {
    const modified = await revokeUnlock(req.user._id)
    await auditLog(req, {
      resource: 'HrUnlockSession',
      action: 'hr_module_locked',
      module: 'hr',
      detail: `HR locked manually by ${req.user.name}`,
      changes: { revokedSessions: modified },
    })
    res.json({
      success: true,
      message: 'HR module locked.',
      locked: true,
      remainingMs: 0,
      expiresAt: null,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error.' })
  }
})

module.exports = router
