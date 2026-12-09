const express = require('express')
const User = require('../models/User')
const { protect } = require('../middleware/auth')
const { Joi, validateBody } = require('../middleware/validate')
const { auditLog } = require('../middleware/audit')
const {
  findActiveUnlock,
  statusFromSession,
  grantUnlock,
  revokeUnlock,
  HR_UNLOCK_MS,
} = require('../services/hr/hrUnlockService')

const router = express.Router()

const unlockBodySchema = Joi.object({
  adminNameOrEmail: Joi.string().trim().min(1).max(160).required(),
  password: Joi.string().min(1).max(200).required(),
})

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Resolve tenant super_admin by login name or email (case-insensitive).
 */
async function findSuperAdminByIdentifier(tenant, identifier) {
  const raw = String(identifier || '').trim()
  if (!raw || !tenant) return null
  const TenantUser = await User.getTenantModel(tenant)
  const re = new RegExp(`^${escapeRegex(raw)}$`, 'i')
  return TenantUser.findOne({
    role: 'super_admin',
    isActive: { $ne: false },
    isDeleted: { $ne: true },
    $or: [{ name: re }, { email: re }],
  }).select('+password')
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

// POST /api/hr/unlock — Admin password authorizes current user for 5 minutes
router.post('/unlock', protect, validateBody(unlockBodySchema), async (req, res) => {
  try {
    const { adminNameOrEmail, password } = req.body
    const admin = await findSuperAdminByIdentifier(req.tenant, adminNameOrEmail)

    if (!admin || !(await admin.comparePassword(password))) {
      await auditLog(req, {
        resource: 'HrUnlockSession',
        action: 'hr_module_unlock_denied',
        module: 'hr',
        detail: `Unlock denied for ${req.user.name} (invalid admin credentials)`,
        changes: { adminNameOrEmail: String(adminNameOrEmail || '').trim() },
      })
      return res.status(403).json({
        success: false,
        message: 'Admin authorization failed. Only a Super Admin can unlock HR.',
        code: 'HR_UNLOCK_DENIED',
      })
    }

    if (admin.role !== 'super_admin') {
      return res.status(403).json({
        success: false,
        message: 'Admin authorization failed. Only a Super Admin can unlock HR.',
        code: 'HR_UNLOCK_DENIED',
      })
    }

    const session = await grantUnlock({
      actorUserId: req.user._id,
      approvedBy: admin,
    })
    const status = statusFromSession(session)

    await auditLog(req, {
      resource: 'HrUnlockSession',
      resourceId: session._id,
      action: 'hr_module_unlocked',
      module: 'hr',
      detail: `HR unlocked for ${req.user.name} by ${admin.name} until ${new Date(session.expiresAt).toISOString()}`,
      changes: {
        approvedById: String(admin._id),
        approvedByName: admin.name,
        expiresAt: session.expiresAt,
        unlockDurationMs: HR_UNLOCK_MS,
      },
    })

    res.json({
      success: true,
      message: 'HR module unlocked for 5 minutes.',
      ...status,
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
