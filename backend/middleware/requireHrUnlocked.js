const {
  findActiveUnlock,
  statusFromSession,
} = require('../services/hr/hrUnlockService')

const LOCKED_MESSAGE = 'HR module is locked. Admin authorization is required to make changes.'

/**
 * After protect: require an active Admin-approved HR unlock for req.user.
 */
async function requireHrUnlocked(req, res, next) {
  try {
    // Existing suites that exercise HR permissions (not the lock itself) can opt in.
    if (process.env.NODE_ENV === 'test' && process.env.HR_UNLOCK_TEST_BYPASS === '1') {
      return next()
    }
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: 'Not authenticated.', code: 'HR_MODULE_LOCKED' })
    }
    const session = await findActiveUnlock(req.user._id)
    const status = statusFromSession(session)
    if (status.locked) {
      return res.status(403).json({
        success: false,
        message: LOCKED_MESSAGE,
        code: 'HR_MODULE_LOCKED',
      })
    }
    req.hrUnlock = session
    return next()
  } catch (err) {
    console.error('[requireHrUnlocked]', err.message)
    return res.status(500).json({ success: false, message: 'Server error.' })
  }
}

module.exports = {
  requireHrUnlocked,
  LOCKED_MESSAGE,
}
