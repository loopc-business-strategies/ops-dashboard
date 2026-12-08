// FILE: src/hooks/usePermissions.js
// WHAT THIS DOES:
//   One place that defines what each role can/cannot do in the UI.
//   Import this in any component to check permissions.
//
// Usage:
//   const { canManageUsers, isReadOnly, canEditDepartment } = usePermissions()

import { useAuth } from '../context/AuthContext'
import {
  canViewERPModule,
  canViewErpSubTab,
  hasGranularModulePermissions,
} from '../utils/erpSubTabPermissions'
import { canPcc, resolveProductionRole } from '../components/production-dashboard/permissions'
import {
  canViewHrSubTab,
  canHrEmployeeAdd,
  canHrEmployeeEdit,
  canHrEmployeeDelete,
  canHrEmployeeExport,
  canViewSalaryField,
  canMarkHrAttendance,
  hasHrSecurityConfig,
} from '../utils/hrSecurityPermissions'

export function usePermissions() {
  const { user } = useAuth()
  const role = user?.role || ''
  const hasGranularPermissions = hasGranularModulePermissions(user)

  const canViewERPSubTab = (subTab) => canViewErpSubTab(user, subTab)

  return {
    isSuperAdmin:     role === 'super_admin',
    isManagement:     role === 'management',
    isDepartmentHead: role === 'department_head',
    isDepartmentUser: role === 'department_user',
    isExternal:       role === 'external',

    // Read-only roles cannot edit anything
    isReadOnly: ['management', 'external'].includes(role),

    // Can create/manage users (full CRUD — super_admin only)
    canManageUsers: role === 'super_admin',

    // Admin APIs are super-admin only, so do not expose the Admin tab to other roles.
    canViewAdmin: role === 'super_admin',

    // Can edit a specific department
    canEditDepartment: (dept) => {
      if (role === 'super_admin')     return true
      if (role === 'department_head') return user?.department === dept
      return false
    },

    // Can view a specific module
    // modulePermissions (granular) takes priority, then allowedModules, then role defaults
    canViewModule: (module) => {
      if (role === 'super_admin') return true
      if (hasGranularPermissions) {
        return user.modulePermissions[module]?.on === true
      }
      if ((user?.allowedModules || []).length > 0) return (user.allowedModules).includes(module)
      // fallback role-based defaults (no allowedModules set yet)
      if (role === 'management') return true
      if (role === 'department_head' || role === 'department_user') {
        const dept = user?.department
        if (!dept) return false
        return dept === module
      }
      return false
    },

    hasGranularPermissions,

    // MG Floor Managers approve tablet batches in Operations → FM, even without the Operations module.
    // Do not imply approve rights for management/super_admin when granular permissions restrict them
    // away from operations/production (ERP-only management must not see Operations).
    canApproveMgFloor: (() => {
      if (String(user?.company || '').toLowerCase() !== 'mg') return false
      const explicit = String(user?.productionRole || '').trim()
      const hasExplicitFloorRole = explicit === 'production_manager' || explicit === 'floor_manager'
      if (hasGranularPermissions && !hasExplicitFloorRole) {
        const opsOn = user?.modulePermissions?.operations?.on === true
        const prodOn = user?.modulePermissions?.production?.on === true
        if (!opsOn && !prodOn) return false
      }
      return canPcc(resolveProductionRole(user), 'approvePass')
    })(),

    // Can see risk panel and 7-day plan
    canViewStrategic: ['super_admin', 'management', 'department_head'].includes(role),

    // Attendance mark — mirrors backend canMarkHrAttendance
    canMarkAttendance: canMarkHrAttendance(user),

    // HR Security & Permissions (modulePermissions.hr)
    hasHrSecurityConfig: hasHrSecurityConfig(user),
    canViewHrSubTab: (tabId) => canViewHrSubTab(user, tabId),
    canHrEmployeeAdd: canHrEmployeeAdd(user),
    canHrEmployeeEdit: canHrEmployeeEdit(user),
    canHrEmployeeDelete: canHrEmployeeDelete(user),
    canHrEmployeeExport: canHrEmployeeExport(user),
    canViewSalaryField: (fieldKey) => canViewSalaryField(user, fieldKey),

    // ERP access — super_admin always; others via allowedModules or granular modulePermissions
    canViewERP: canViewERPModule(user),
    canViewERPSubTab,
  }
}
