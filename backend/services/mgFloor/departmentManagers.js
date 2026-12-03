const User = require('../../models/User')
const MgFloorSetting = require('../../models/MgFloorSetting')
const { ProductionError } = require('../productionControl/errors')
const { writeProductionAudit } = require('../productionControl/audit')
const { resolveProductionRole } = require('../productionControl/permissions')
const { normalizeFloorDepartment } = require('../../constants/mgFloorBatchEntry')
const { listAttendance } = require('./attendance')

const MANAGER_ROLES = ['floor_manager', 'production_manager']

const ACTIVE = { isActive: { $ne: false }, isDeleted: { $ne: true } }
const FIELDS = 'name role department productionRole isActive isDeleted floorOnly email employeeCode'

function isSuperAdmin(user) {
  return String(user?.role || '').toLowerCase() === 'super_admin'
}

function isShadowFloorUser(user) {
  if (user?.floorOnly === true) return true
  return /^floor\.[^@]+@.+\.local$/i.test(String(user?.email || ''))
}

/**
 * Dedicated Floor Manager (mgFM) or Super Admin — only they may use Assign Managers.
 * Production Managers (ADMIN / Nan) and operators promoted for a department cannot.
 */
function canAssignManagers(user) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isSuperAdmin(user)) return true
  if (isShadowFloorUser(user)) return false
  if (resolveProductionRole(user) !== 'floor_manager') return false
  // Promoted department managers stay department_user + floor_manager — they approve, they do not assign.
  return String(user.role || '').toLowerCase() !== 'department_user'
}

/**
 * Already has Floor / Production Manager authority (approvals when no assignment, etc.).
 */
function isFloorManager(user) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isShadowFloorUser(user)) return false
  if (isSuperAdmin(user)) return true
  if (!user.productionRole && user.role !== 'department_head') return false
  return MANAGER_ROLES.includes(resolveProductionRole(user))
}

/**
 * Floor employees who may be *selected* as a department manager:
 * anyone signed into the department except Super Admin / Production Manager / dedicated mgFM.
 */
function isFloorEmployeeAssignable(user) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isSuperAdmin(user)) return false
  const role = String(user.role || '').toLowerCase()
  if (role === 'management') return false
  const explicit = String(user.productionRole || '').trim().toLowerCase()
  if (explicit === 'production_manager') return false
  // Dedicated mgFM only (explicit floor_manager on a non-employee account).
  if (explicit === 'floor_manager' && role !== 'department_user') return false
  // Name-based exclusions for known non-floor accounts that sometimes appear on tablets.
  const name = String(user.name || '').trim().toLowerCase()
  if (name === 'nan' || name === 'admin' || name === 'mgfm') return false
  return true
}

function isManagerAttendanceRole(productionRole) {
  const role = String(productionRole || '').trim().toLowerCase()
  return role === 'production_manager' || role === 'floor_manager'
}

/**
 * Open tablet logins grouped by floor department (employees only).
 * Source of truth = unique OPEN attendance per department (same people as the Logged-In column).
 * @returns {Promise<Record<string, Array<{ id: string, name: string, employeeCode: string, productionRole: string|null }>>>}
 */
async function listLoggedInEmployeesByDepartment() {
  const rows = await listAttendance({ status: 'OPEN', limit: 500 })
  if (!rows.length) return {}

  const ids = [...new Set(rows.map((r) => String(r.userId)).filter(Boolean))]
  const users = await User.find({ _id: { $in: ids } }).select(FIELDS).lean()
  const byId = new Map(users.map((u) => [String(u._id), u]))

  // Attendance may still point at a replaced shadow user — recover by employee code.
  const missingCodes = [...new Set(
    rows
      .filter((r) => r.userId && !byId.get(String(r.userId)) && String(r.employeeCode || '').trim())
      .map((r) => String(r.employeeCode).trim()),
  )]
  if (missingCodes.length) {
    const byCode = await User.find({ employeeCode: { $in: missingCodes }, ...ACTIVE }).select(FIELDS).lean()
    for (const u of byCode) {
      const code = String(u.employeeCode || '').trim()
      if (code) byId.set(`code:${code}`, u)
    }
  }

  const out = {}
  for (const row of rows) {
    const dept = normalizeFloorDepartment(row.floorDepartment)
    if (!dept) continue

    let user = byId.get(String(row.userId))
    if (!user) {
      const code = String(row.employeeCode || '').trim()
      if (code) user = byId.get(`code:${code}`)
    }

    if (user) {
      if (!isFloorEmployeeAssignable(user)) continue
    } else {
      // No user doc — still offer the attendance row unless it looks like a manager login.
      if (isManagerAttendanceRole(row.productionRole)) continue
      const name = String(row.name || '').trim().toLowerCase()
      if (name === 'nan' || name === 'admin' || name === 'mgfm') continue
    }

    const id = String(user?._id || row.userId)
    if (!id) continue
    if (!out[dept]) out[dept] = []
    if (out[dept].some((m) => m.id === id)) continue
    // Also dedupe by employee code when the same person has multiple user ids.
    const code = String(user?.employeeCode || row.employeeCode || '').trim()
    if (code && out[dept].some((m) => String(m.employeeCode || '').trim() === code)) continue

    out[dept].push({
      id,
      name: user?.name || row.name || '—',
      employeeCode: code,
      productionRole: (user ? resolveProductionRole(user) : null) || row.productionRole || null,
      role: user?.role || '',
    })
  }
  for (const dept of Object.keys(out)) {
    out[dept].sort((a, b) => String(a.name).localeCompare(String(b.name)))
  }
  return out
}

/** Flat unique list (legacy / tablet); prefer byDepartment for Assign Managers. */
async function listFloorManagers() {
  const byDepartment = await listLoggedInEmployeesByDepartment()
  const seen = new Set()
  const managers = []
  for (const list of Object.values(byDepartment)) {
    for (const m of list) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      managers.push(m)
    }
  }
  managers.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  return managers
}

async function listAssignableOptions() {
  const byDepartment = await listLoggedInEmployeesByDepartment()
  return { byDepartment, managers: await listFloorManagers() }
}

/**
 * Assigned manager per department. Keeps whoever was assigned while they stay active.
 */
async function getDepartmentManagers() {
  const settings = await MgFloorSetting.find({ managerId: { $ne: null } }).lean()
  if (!settings.length) return {}
  const users = await User.find({ _id: { $in: settings.map((s) => s.managerId) }, ...ACTIVE }).select(FIELDS).lean()
  const current = new Map(users.map((u) => [String(u._id), u]))
  const out = {}
  for (const s of settings) {
    const user = current.get(String(s.managerId))
    if (!user) continue
    out[s.department] = {
      id: String(user._id),
      name: user.name,
      assignedByName: s.managerAssignedByName || '',
      assignedAt: s.managerAssignedAt || null,
    }
  }
  return out
}

/**
 * Super Admin / Floor Manager (mgFM) assign a logged-in floor employee for a department.
 * That employee is promoted to productionRole=floor_manager so they can approve Metal In/Out
 * and accept incoming on the MG Floor tablet for that department.
 */
async function setDepartmentManager(req, { department: rawDepartment, managerId }) {
  if (!canAssignManagers(req.user)) {
    throw new ProductionError('Only Super Admin or Floor Manager can assign department managers', 403)
  }

  const department = normalizeFloorDepartment(rawDepartment)
  if (!department) {
    const err = new ProductionError('A valid floor department is required', 400)
    err.code = 'INVALID_DEPARTMENT'
    throw err
  }

  let manager = null
  if (managerId) {
    const byDept = await listLoggedInEmployeesByDepartment()
    const allowed = byDept[department] || []
    if (!allowed.some((m) => m.id === String(managerId))) {
      throw new ProductionError(
        'Pick an employee who is currently logged in on this department',
        400,
      )
    }

    let user = await User.findById(managerId).select(FIELDS)
    if (!user || !isFloorEmployeeAssignable(user)) {
      throw new ProductionError('Pick an active floor employee logged in on this department', 400)
    }

    // Promote so tablet / web approval permissions work for Metal In/Out.
    if (!MANAGER_ROLES.includes(resolveProductionRole(user))) {
      user.productionRole = 'floor_manager'
      await user.save({ validateBeforeSave: false })
    }
    manager = user.toObject ? user.toObject() : user
  }

  const before = await MgFloorSetting.findOne({ department }).lean()
  // timestamps off: the record's updatedAt is when the loss limit last changed.
  const setting = await MgFloorSetting.findOneAndUpdate(
    { department },
    {
      $set: {
        managerId: manager?._id || null,
        managerName: manager?.name || '',
        managerAssignedByName: req.user?.name || '',
        managerAssignedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true, timestamps: false },
  ).lean()
  await writeProductionAudit(req, {
    resource: 'MgFloorSetting',
    resourceId: setting._id,
    action: 'mg_floor_manager_assigned',
    detail: manager ? `${manager.name} assigned as manager for ${department}` : `Manager removed for ${department}`,
    changes: { department, from: before?.managerName || null, to: manager?.name || null },
  }).catch((err) => console.warn('[mg-floor] manager audit failed', err?.message || err))

  return { department, manager: (await getDepartmentManagers())[department] || null }
}

/**
 * Whether this user may act as department manager for approvals / incoming receive.
 * - Super Admin: always
 * - Department has an assigned manager: only that person
 * - Department unassigned: any Floor/Production Manager (`approvePass` caller still checked separately)
 */
function isAssignedDepartmentManager(user, department, managers = null, { requireAssignment = false } = {}) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isSuperAdmin(user)) return true
  const dept = normalizeFloorDepartment(department)
  if (!dept || !managers) return false
  const assigned = managers[dept]
  if (!assigned?.id) return !requireAssignment
  return String(user._id || user.id) === String(assigned.id)
}

function isAssignedManagerOf(user, department, managers) {
  const dept = normalizeFloorDepartment(department)
  const assigned = managers?.[dept]
  return Boolean(assigned?.id && String(user?._id || user?.id) === String(assigned.id))
}

/**
 * Incoming receive + FM batch approve/undo for a department.
 * When a manager is assigned, only they may act (Super Admin excepted).
 * When none is assigned, Floor/Production Managers may still act until someone is assigned.
 */
async function assertAssignedDepartmentManager(user, department, { requireAssignment = false } = {}) {
  const dept = normalizeFloorDepartment(department)
  if (!dept) {
    const err = new ProductionError('A valid floor department is required', 400)
    err.code = 'INVALID_DEPARTMENT'
    throw err
  }
  if (isSuperAdmin(user)) return dept
  const managers = await getDepartmentManagers()
  const assigned = managers[dept]
  if (!assigned?.id) {
    if (requireAssignment) {
      const err = new ProductionError(
        `Assign a manager for ${dept} in Floor Manager before incoming approve.`,
        403,
      )
      err.code = 'ASSIGNED_MANAGER_REQUIRED'
      throw err
    }
    return dept
  }
  if (String(user._id || user.id) !== String(assigned.id)) {
    const err = new ProductionError(
      `Only the assigned manager (${assigned.name}) can do this for ${dept}.`,
      403,
    )
    err.code = 'NOT_ASSIGNED_DEPARTMENT_MANAGER'
    throw err
  }
  return dept
}

module.exports = {
  canAssignManagers,
  getDepartmentManagers,
  isFloorManager,
  isFloorEmployeeAssignable,
  isAssignedDepartmentManager,
  isAssignedManagerOf,
  assertAssignedDepartmentManager,
  listFloorManagers,
  listAssignableOptions,
  listLoggedInEmployeesByDepartment,
  setDepartmentManager,
}
