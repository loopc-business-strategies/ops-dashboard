const { buildUiCounts } = require('../services/hr/employeePermanentDeleteService')

describe('buildUiCounts', () => {
  test('sums attendance, payroll, and other buckets', () => {
    const ui = buildUiCounts({
      attendancerecords: 5,
      payslips: 2,
      payrollrun_lines: 3,
      salarybalances: 1,
      employeeadvances: 1,
      employeeremarks: 0,
      employeesalaryassignments: 1,
      leaverequests: 2,
      financepayrolls: 0,
    })
    expect(ui.attendance).toBe(5)
    expect(ui.payroll).toBe(6)
    expect(ui.other).toBe(4)
    expect(ui.total).toBe(15)
  })

  test('handles missing keys as zero', () => {
    expect(buildUiCounts({})).toEqual({
      attendance: 0,
      payroll: 0,
      other: 0,
      total: 0,
    })
  })
})
