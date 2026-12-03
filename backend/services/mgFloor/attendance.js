const MgFloorAttendance = require('../../models/MgFloorAttendance')
const { resolveProductionRole } = require('../productionControl/permissions')
const { normalizeFloorDepartment } = require('../../constants/mgFloorBatchEntry')

/** A tablet login left open longer than this is treated as forgotten and closed at its last activity. */
const STALE_OPEN_MS = 16 * 60 * 60 * 1000

/** System admin "Nan" — can use MG Floor, but stay off attendance / TV employee lists. */
function isHiddenFloorAttendanceAccount(userOrName) {
  const name = String(userOrName?.name || userOrName || '').trim().toLowerCase()
  if (name === 'nan') return true
  if (String(userOrName?._id || userOrName?.id || '') === '69f833b58fdc6aceda8ee2fa') return true
  return false
}

function closeRow(row, at, closedBy) {
  row.logoutAt = at
  row.lastActivityAt = at
  row.status = 'CLOSED'
  row.closedBy = closedBy
  row.durationMinutes = Math.max(0, Math.round((at - row.loginAt) / 60000))
}

async function maybeUpdateUserFloorDepartment(user, department) {
  const dept = normalizeFloorDepartment(department)
  if (!dept || !user?._id) return dept || ''
  if (normalizeFloorDepartment(user.floorDepartment) === dept) return dept
  user.floorDepartment = dept
  if (typeof user.save === 'function') {
    await user.save({ validateBeforeSave: false })
  }
  return dept
}

async function recordLogin(user, { loginMethod = '', deviceLabel = '', floorDepartment = '' } = {}, now = new Date()) {
  if (isHiddenFloorAttendanceAccount(user)) {
    return { attendance: null, reused: false, hidden: true }
  }

  const dept =
    (await maybeUpdateUserFloorDepartment(
      user,
      floorDepartment || user?.floorDepartment || '',
    )) || normalizeFloorDepartment(user?.floorDepartment) || ''

  const open = await MgFloorAttendance.findOne({ userId: user._id, status: 'OPEN' }).sort({ loginAt: -1 })
  if (open) {
    if (now - open.loginAt < STALE_OPEN_MS) {
      open.lastActivityAt = now
      // Keep OPEN row aligned with current user assignment (QR / switch dept / profile).
      const nextDept = normalizeFloorDepartment(user.floorDepartment) || dept || ''
      if (nextDept && open.floorDepartment !== nextDept) open.floorDepartment = nextDept
      if (user.name) open.name = user.name
      if (user.employeeCode != null) open.employeeCode = user.employeeCode || ''
      const role = resolveProductionRole(user) || ''
      if (role) open.productionRole = role
      await open.save()
      return { attendance: open, reused: true }
    }
    closeRow(open, open.lastActivityAt || open.loginAt, 'auto')
    await open.save()
  }

  const row = await MgFloorAttendance.create({
    userId: user._id,
    name: user.name,
    employeeCode: user.employeeCode || '',
    productionRole: resolveProductionRole(user) || '',
    floorDepartment: dept,
    loginMethod,
    deviceLabel,
    loginAt: now,
    lastActivityAt: now,
  })
  return { attendance: row, reused: false }
}

async function recordLogout(user, now = new Date()) {
  if (isHiddenFloorAttendanceAccount(user)) {
    return { closed: 0, attendance: null, hidden: true }
  }
  const open = await MgFloorAttendance.find({ userId: user._id, status: 'OPEN' })
  for (const row of open) {
    closeRow(row, now, 'user')
    await row.save()
  }
  return { closed: open.length, attendance: open[0] || null }
}

/**
 * `from` / `to` (a local day sent by the browser) return everyone on the floor during that window:
 * logged in before it ended and not logged out before it started (still-open logins included).
 * `date` is the older server-day filter, kept for existing callers.
 */
async function listAttendance({ date, from, to, status, limit } = {}) {
  const filter = {}
  if (status) filter.status = status
  if (from && to) {
    filter.loginAt = { $lt: new Date(to) }
    filter.$or = [{ logoutAt: null }, { logoutAt: { $gte: new Date(from) } }]
  } else if (date) {
    const day = new Date(`${date}T00:00:00`)
    const next = new Date(day)
    next.setDate(next.getDate() + 1)
    filter.loginAt = { $gte: day, $lt: next }
  }
  const max = Math.min(500, Math.max(1, Number(limit) || 200))
  // Fetch extra when OPEN so we can collapse duplicate open rows per user after filter.
  const fetchLimit = filter.status === 'OPEN' ? Math.min(500, max * 3) : max
  const rows = await MgFloorAttendance.find(filter).sort({ loginAt: -1 }).limit(fetchLimit).lean()
  const visible = (rows || []).filter((row) => !isHiddenFloorAttendanceAccount(row))
  // Multiple OPEN rows for the same person (re-login / stale) — keep the latest only.
  if (filter.status === 'OPEN') {
    const seen = new Set()
    const deduped = []
    for (const row of visible) {
      const id = String(row.userId || '')
      if (!id || seen.has(id)) continue
      seen.add(id)
      deduped.push(row)
      if (deduped.length >= max) break
    }
    return deduped
  }
  return visible.slice(0, max)
}

module.exports = {
  STALE_OPEN_MS,
  isHiddenFloorAttendanceAccount,
  recordLogin,
  recordLogout,
  listAttendance,
}
