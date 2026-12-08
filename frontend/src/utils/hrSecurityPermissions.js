/**
 * Frontend mirror of backend HR Security & Permissions (modulePermissions.hr).
 * Legacy: no hr security config beyond { on } → full HR staff access.
 */

export const HR_SUB_TAB_IDS = [
  'attendance_log',
  'employee_list',
  'activity_log',
  'remarks',
  'labour_law',
  'current_updates',
]

export const HR_SALARY_FIELD_KEYS = [
  'salaryAgreed',
  'salaryCardNumber',
  'accumulated',
  'rebate',
  'rebateAccumulated',
  'personalTax',
  'socialTax',
  'netPayable',
]

export const HR_SALARY_FIELD_LABELS = {
  salaryAgreed: 'Salary Agreed',
  salaryCardNumber: 'Salary Card Number',
  accumulated: 'Accumulated Salary',
  rebate: 'Rebate',
  rebateAccumulated: 'Rebate Accumulated',
  personalTax: 'Personal Tax',
  socialTax: 'Social Tax',
  netPayable: 'Net Payable',
}

export const HR_SUB_TAB_LABELS = {
  attendance_log: 'Attendance Log',
  employee_list: 'Employee List',
  activity_log: 'Activity Log',
  remarks: 'Remarks',
  labour_law: 'Labour Law',
  current_updates: 'Current Updates',
}

function normalize(value = '') {
  return String(value || '').trim().toLowerCase()
}

function isSuperAdmin(user) {
  return user?.role === 'super_admin'
}

function isHrStaff(user) {
  if (!user) return false
  if (normalize(user.department) !== 'hr') return false
  return user.role === 'department_head' || user.role === 'department_user'
}

export function hasHrSecurityConfig(user) {
  const hr = user?.modulePermissions?.hr
  if (!hr || typeof hr !== 'object') return false
  return Object.keys(hr).some((key) => !['on', 'view'].includes(key))
}

function getHr(user) {
  return user?.modulePermissions?.hr || null
}

function canManageEmployeesLegacy(user) {
  if (!user) return false
  if (isSuperAdmin(user)) return true
  const perm = getHr(user)
  if (perm !== undefined && perm !== null && Object.prototype.hasOwnProperty.call(user.modulePermissions || {}, 'hr')) {
    if (perm.on !== true) return false
    if (perm.edit === false) return false
    return true
  }
  return isHrStaff(user)
}

export function canViewHrModule(user) {
  if (!user) return false
  if (isSuperAdmin(user) || user.role === 'management') return true
  const perm = getHr(user)
  if (Object.prototype.hasOwnProperty.call(user.modulePermissions || {}, 'hr')) {
    return perm?.on === true
  }
  return isHrStaff(user) || Boolean(normalize(user.department))
}

export function canViewHrSubTab(user, tabId) {
  if (!user) return false
  if (isSuperAdmin(user)) return true
  if (!canViewHrModule(user)) return false
  if (!hasHrSecurityConfig(user)) return true
  const sub = getHr(user)?.subs?.[tabId]
  if (!sub) return true
  if (sub.view === false || sub.on === false) return false
  return true
}

/** Eligible HR actor when verbs allow (ignores coarse edit:false). */
function isHrEmployeeActor(user) {
  if (!user) return false
  if (isSuperAdmin(user)) return true
  if (Object.prototype.hasOwnProperty.call(user.modulePermissions || {}, 'hr')) {
    return user.modulePermissions.hr?.on === true
  }
  return isHrStaff(user)
}

export function canHrEmployeeAdd(user) {
  if (isSuperAdmin(user)) return true
  if (!isHrEmployeeActor(user)) return false
  if (!hasHrSecurityConfig(user)) return canManageEmployeesLegacy(user)
  const hr = getHr(user)
  return Boolean(hr && hr.on === true && hr.add !== false)
}

export function canHrEmployeeEdit(user) {
  if (isSuperAdmin(user)) return true
  if (!isHrEmployeeActor(user)) return false
  if (!hasHrSecurityConfig(user)) return canManageEmployeesLegacy(user)
  const hr = getHr(user)
  return Boolean(hr && hr.on === true && hr.edit !== false)
}

export function canHrEmployeeDelete(user) {
  if (isSuperAdmin(user)) return true
  if (!isHrEmployeeActor(user)) return false
  if (!hasHrSecurityConfig(user)) return canManageEmployeesLegacy(user)
  const hr = getHr(user)
  return Boolean(hr && hr.on === true && hr.delete !== false)
}

export function canHrEmployeeExport(user) {
  if (isSuperAdmin(user)) return true
  if (!hasHrSecurityConfig(user)) return canManageEmployeesLegacy(user) || canViewHrModule(user)
  const hr = getHr(user)
  if (!hr || hr.on !== true || hr.export === false) return false
  return canViewHrModule(user)
}

export function canViewSalaryField(user, fieldKey) {
  if (!user) return false
  if (isSuperAdmin(user)) return true
  if (!hasHrSecurityConfig(user)) {
    return canViewHrModule(user) || canManageEmployeesLegacy(user) || user.role === 'management'
  }
  const hr = getHr(user)
  if (!hr || hr.on !== true) return false
  if (hr.viewSalary === false) return false
  if (hr.salaryFields && Object.prototype.hasOwnProperty.call(hr.salaryFields, fieldKey)) {
    return hr.salaryFields[fieldKey] !== false
  }
  return true
}

export function canMarkHrAttendance(user) {
  if (isSuperAdmin(user)) return true
  const legacy = (() => {
    const dept = normalize(user?.department)
    if (dept === 'hr' && (user.role === 'department_head' || user.role === 'department_user')) return true
    const perm = getHr(user)
    if (Object.prototype.hasOwnProperty.call(user?.modulePermissions || {}, 'hr')) {
      return perm?.on === true && perm?.edit !== false
    }
    return false
  })()
  if (!legacy) return false
  if (!hasHrSecurityConfig(user)) return true
  const sub = getHr(user)?.subs?.attendance_log
  if (!sub) return true
  if (sub.add === false && sub.edit === false) return false
  if (sub.view === false || sub.on === false) return false
  return true
}

/** Build default HR security object for Admin editor (all allowed). */
export function defaultHrSecurityPerms() {
  const salaryFields = {}
  HR_SALARY_FIELD_KEYS.forEach((key) => { salaryFields[key] = true })
  const subs = {}
  HR_SUB_TAB_IDS.forEach((id) => {
    subs[id] = { view: true, add: true, edit: true, delete: true }
  })
  return {
    on: true,
    add: true,
    edit: true,
    delete: true,
    export: true,
    viewSalary: true,
    salaryFields,
    subs,
  }
}

export function mergeHrSecurityFromUser(user) {
  const base = defaultHrSecurityPerms()
  const hr = user?.modulePermissions?.hr
  if (!hr || typeof hr !== 'object') return base
  return {
    ...base,
    ...hr,
    on: hr.on !== false,
    salaryFields: { ...base.salaryFields, ...(hr.salaryFields || {}) },
    subs: {
      ...base.subs,
      ...Object.fromEntries(
        HR_SUB_TAB_IDS.map((id) => [
          id,
          { ...base.subs[id], ...(hr.subs?.[id] || {}) },
        ]),
      ),
    },
  }
}
