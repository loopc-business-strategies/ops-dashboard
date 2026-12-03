const User = require('../../models/User')
const MgFloorSetting = require('../../models/MgFloorSetting')
const { ProductionError } = require('../productionControl/errors')
const { writeProductionAudit } = require('../productionControl/audit')
const { resolveProductionRole } = require('../productionControl/permissions')
const { normalizeFloorDepartment } = require('../../constants/mgFloorBatchEntry')

const MANAGER_ROLES = ['floor_manager', 'production_manager']
const EMPLOYEE_DEPTS = new Set(['production', 'operations'])

const ACTIVE = { isActive: { $ne: false }, isDeleted: { $ne: true } }
const FIELDS = 'name role department productionRole isActive isDeleted floorOnly email'

function isSuperAdmin(user) {
  return String(user?.role || '').toLowerCase() === 'super_admin'
}

function isShadowFloorUser(user) {
  if (user?.floorOnly === true) return true
  return /^floor\.[^@]+@.+\.local$/i.test(String(user?.email || ''))
}

/**
 * Already has Floor / Production Manager authority (used after assignment + approvals).
 */
function isFloorManager(user) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isShadowFloorUser(user)) return false
  if (isSuperAdmin(user)) return true
  if (!user.productionRole && user.role !== 'department_head') return false
  return MANAGER_ROLES.includes(resolveProductionRole(user))
}

/**
 * Who may appear in Assign Managers dropdown:
 * - Super Admin
 * - Floor / Production Managers (+ production department heads)
 * - Active production/operations employees (promoted to floor_manager on assign)
 */
function isAssignableManagerCandidate(user) {
  if (!user || user.isActive === false || user.isDeleted) return false
  if (isShadowFloorUser(user)) return false
  if (isSuperAdmin(user)) return true
  if (isFloorManager(user)) return true
  const role = String(user.role || '').toLowerCase()
  const dept = String(user.department || '').toLowerCase()
  if (role === 'department_user' && EMPLOYEE_DEPTS.has(dept)) return true
  return false
}

async function listFloorManagers() {
  const users = await User.find({
    ...ACTIVE,
    floorOnly: { $ne: true },
    $or: [
      { productionRole: { $in: MANAGER_ROLES } },
      { role: 'super_admin' },
      { productionRole: null, role: 'department_head', department: 'production' },
      { role: 'department_user', department: { $in: [...EMPLOYEE_DEPTS] } },
    ],
  })
    .select(FIELDS)
    .sort({ name: 1 })
    .lean()

  return users
    .filter(isAssignableManagerCandidate)
    .map((u) => ({
      id: String(u._id),
      name: u.name,
      productionRole: resolveProductionRole(u) || null,
      role: u.role,
    }))
}

/**
 * Assigned manager per department, e.g. { melting: { id, name, assignedByName, assignedAt } }.
 * Uses the manager's current name and leaves out anyone no longer assignable.
 */
async function getDepartmentManagers() {
  const settings = await MgFloorSetting.find({ managerId: { $ne: null } }).lean()
  if (!settings.length) return {}
  const users = await User.find({ _id: { $in: settings.map((s) => s.managerId) } }).select(FIELDS).lean()
  // Keep assigned people who are still active managers (incl. promoted employees / super admin).
  const current = new Map(
    users
      .filter((u) => isFloorManager(u) || isAssignableManagerCandidate(u))
      .map((u) => [String(u._id), u]),
  )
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
 * Floor / Production Managers / Super Admin put someone in charge of a department.
 * Employees selected here are promoted to productionRole=floor_manager so they can approve.
 */
async function setDepartmentManager(req, { department: rawDepartment, managerId }) {
  const department = normalizeFloorDepartment(rawDepartment)
  if (!department) {
    const err = new ProductionError('A valid floor department is required', 400)
    err.code = 'INVALID_DEPARTMENT'
    throw err
  }
  let manager = null
  if (managerId) {
    let user = await User.findById(managerId).select(FIELDS)
    if (!user || !isAssignableManagerCandidate(user)) {
      throw new ProductionError('Pick an active Super Admin, Floor Manager, or floor employee', 400)
    }
    // Promote floor employees so assigned-manager approvals keep working.
    const resolved = resolveProductionRole(user)
    if (!isSuperAdmin(user) && !MANAGER_ROLES.includes(resolved)) {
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
  getDepartmentManagers,
  isFloorManager,
  isAssignableManagerCandidate,
  isAssignedDepartmentManager,
  assertAssignedDepartmentManager,
  listFloorManagers,
  setDepartmentManager,
}
