const {
  hasHrSecurityConfig,
  canViewHrSubTab,
  canHrEmployeeAdd,
  canHrEmployeeEdit,
  canHrEmployeeDelete,
  canHrEmployeeExport,
  canViewSalaryField,
  sanitizeEmployeeSalaryFields,
  canMarkHrAttendance,
  canManageEmployees,
} = require('../services/permissions/moduleAccessPolicy')

const hrUser = (overrides = {}) => ({
  role: 'department_user',
  department: 'hr',
  modulePermissions: {},
  ...overrides,
})

describe('HR security policy helpers', () => {
  test('legacy HR staff (no granular hr config) keeps full access', () => {
    const user = hrUser({ modulePermissions: { hr: { on: true } } })
    expect(hasHrSecurityConfig(user)).toBe(false)
    expect(canManageEmployees(user)).toBe(true)
    expect(canHrEmployeeEdit(user)).toBe(true)
    expect(canHrEmployeeAdd(user)).toBe(true)
    expect(canHrEmployeeDelete(user)).toBe(true)
    expect(canHrEmployeeExport(user)).toBe(true)
    expect(canViewSalaryField(user, 'salaryAgreed')).toBe(true)
    expect(canViewHrSubTab(user, 'employee_list')).toBe(true)
    expect(canMarkHrAttendance(user)).toBe(true)
  })

  test('locked edit returns false while list view stays allowed', () => {
    const user = hrUser({
      modulePermissions: {
        hr: {
          on: true,
          add: true,
          edit: false,
          delete: false,
          export: true,
          viewSalary: true,
          salaryFields: { salaryAgreed: true },
          subs: {
            employee_list: { view: true, add: true, edit: false, delete: false },
            attendance_log: { view: true, add: true, edit: true, delete: false },
          },
        },
      },
    })
    expect(hasHrSecurityConfig(user)).toBe(true)
    expect(canViewHrSubTab(user, 'employee_list')).toBe(true)
    expect(canHrEmployeeEdit(user)).toBe(false)
    expect(canHrEmployeeDelete(user)).toBe(false)
    expect(canHrEmployeeAdd(user)).toBe(true)
  })

  test('viewSalary false strips salary fields via sanitizer', () => {
    const user = hrUser({
      modulePermissions: {
        hr: {
          on: true,
          edit: true,
          viewSalary: false,
          salaryFields: {
            salaryAgreed: false,
            salaryCardNumber: false,
            rebate: false,
          },
          subs: { employee_list: { view: true } },
        },
      },
    })
    expect(canViewSalaryField(user, 'salaryAgreed')).toBe(false)
    expect(canViewSalaryField(user, 'salaryCardNumber')).toBe(false)

    const sanitized = sanitizeEmployeeSalaryFields(user, {
      name: 'Ada',
      salaryAgreed: 5000,
      salaryCardNumber: 'CARD-1',
      rebate: 100,
      employeeCode: 'EMP-001',
    })
    expect(sanitized.name).toBe('Ada')
    expect(sanitized.employeeCode).toBe('EMP-001')
    expect(sanitized.salaryAgreed).toBeUndefined()
    expect(sanitized.salaryCardNumber).toBeUndefined()
    expect(sanitized.rebate).toBeUndefined()
  })

  test('per-field salary lock hides only that field', () => {
    const user = hrUser({
      modulePermissions: {
        hr: {
          on: true,
          viewSalary: true,
          salaryFields: { salaryAgreed: true, salaryCardNumber: false, rebate: true },
          subs: { employee_list: { view: true } },
        },
      },
    })
    expect(canViewSalaryField(user, 'salaryAgreed')).toBe(true)
    expect(canViewSalaryField(user, 'salaryCardNumber')).toBe(false)
    const sanitized = sanitizeEmployeeSalaryFields(user, {
      salaryAgreed: 10,
      salaryCardNumber: 'X',
      rebate: 1,
    })
    expect(sanitized.salaryAgreed).toBe(10)
    expect(sanitized.salaryCardNumber).toBeUndefined()
    expect(sanitized.rebate).toBe(1)
  })

  test('attendance mark blocked when attendance_log add+edit false', () => {
    const user = hrUser({
      modulePermissions: {
        hr: {
          on: true,
          edit: true,
          subs: {
            attendance_log: { view: true, add: false, edit: false, delete: false },
          },
        },
      },
    })
    expect(canMarkHrAttendance(user)).toBe(false)
  })

  test('locked sub-tab view returns false', () => {
    const user = hrUser({
      modulePermissions: {
        hr: {
          on: true,
          subs: {
            remarks: { view: false, add: false, edit: false, delete: false },
            employee_list: { view: true },
          },
        },
      },
    })
    expect(canViewHrSubTab(user, 'remarks')).toBe(false)
    expect(canViewHrSubTab(user, 'employee_list')).toBe(true)
  })
})
