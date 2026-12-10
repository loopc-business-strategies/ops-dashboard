const HrUnlockSession = require('../../models/HrUnlockSession')

const HR_UNLOCK_MS = 60 * 60 * 1000

function remainingMs(expiresAt, now = new Date()) {
  const end = new Date(expiresAt).getTime()
  if (!Number.isFinite(end)) return 0
  return Math.max(0, end - now.getTime())
}

/**
 * Active unlock for a user, or null.
 */
async function findActiveUnlock(userId) {
  if (!userId) return null
  const now = new Date()
  return HrUnlockSession.findOne({
    userId,
    active: true,
    expiresAt: { $gt: now },
  }).sort({ expiresAt: -1 }).lean()
}

function statusFromSession(session, now = new Date()) {
  if (!session) {
    return {
      locked: true,
      expiresAt: null,
      remainingMs: 0,
      approvedByName: '',
      unlockedAt: null,
    }
  }
  const rem = remainingMs(session.expiresAt, now)
  if (rem <= 0) {
    return {
      locked: true,
      expiresAt: session.expiresAt,
      remainingMs: 0,
      approvedByName: session.approvedByName || '',
      unlockedAt: session.unlockedAt || null,
    }
  }
  return {
    locked: false,
    expiresAt: session.expiresAt,
    remainingMs: rem,
    approvedByName: session.approvedByName || '',
    unlockedAt: session.unlockedAt || null,
  }
}

/**
 * Create/replace unlock for actorUser (the HR user receiving temporary write access).
 */
async function grantUnlock({ actorUserId, approvedBy }) {
  const now = new Date()
  const expiresAt = new Date(now.getTime() + HR_UNLOCK_MS)

  // Invalidate any prior active sessions for this user
  await HrUnlockSession.updateMany(
    { userId: actorUserId, active: true },
    { $set: { active: false, lockedAt: now } },
  )

  const session = await HrUnlockSession.create({
    userId: actorUserId,
    approvedById: approvedBy._id,
    approvedByName: approvedBy.name || '',
    unlockedAt: now,
    expiresAt,
    lockedAt: null,
    active: true,
  })

  return session.toObject ? session.toObject() : session
}

async function revokeUnlock(userId) {
  const now = new Date()
  const result = await HrUnlockSession.updateMany(
    { userId, active: true },
    { $set: { active: false, lockedAt: now } },
  )
  return result.modifiedCount || 0
}

/** Invalidate every active HR unlock session in the current tenant DB. */
async function revokeAllActiveUnlocks() {
  const now = new Date()
  const result = await HrUnlockSession.updateMany(
    { active: true },
    { $set: { active: false, lockedAt: now } },
  )
  return result.modifiedCount || 0
}

module.exports = {
  HR_UNLOCK_MS,
  remainingMs,
  findActiveUnlock,
  statusFromSession,
  grantUnlock,
  revokeUnlock,
  revokeAllActiveUnlocks,
}
