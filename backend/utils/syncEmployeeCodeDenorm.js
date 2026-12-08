/**
 * Update denormalized employeeCode snapshots keyed by employeeId (never by code alone).
 */

async function syncEmployeeCodeDenorm(tenant, employeeId, employeeCode) {
  if (!tenant || !employeeId) return { updated: {} }
  const code = String(employeeCode || '').trim()
  const filter = { employeeId }
  const update = { $set: { employeeCode: code } }
  const updated = {}

  const tryUpdate = async (label, loader) => {
    try {
      const Model = await loader()
      if (!Model?.updateMany) {
        updated[label] = 0
        return
      }
      const res = await Model.updateMany(filter, update)
      updated[label] = res.modifiedCount || res.nModified || 0
    } catch {
      updated[label] = 0
    }
  }

  await tryUpdate('Payslip', async () => {
    const Payslip = require('../models/Payslip')
    return Payslip.getTenantModel(tenant)
  })
  await tryUpdate('PayrollRun', async () => {
    const PayrollRun = require('../models/PayrollRun')
    return PayrollRun.getTenantModel ? PayrollRun.getTenantModel(tenant) : null
  })
  await tryUpdate('SalaryBalance', async () => {
    const SalaryBalance = require('../models/SalaryBalance')
    return SalaryBalance.getTenantModel ? SalaryBalance.getTenantModel(tenant) : null
  })
  await tryUpdate('EmployeeAdvance', async () => {
    const EmployeeAdvance = require('../models/EmployeeAdvance')
    return EmployeeAdvance.getTenantModel ? EmployeeAdvance.getTenantModel(tenant) : null
  })
  await tryUpdate('PayslipShare', async () => {
    const PayslipShare = require('../models/PayslipShare')
    return PayslipShare.getTenantModel ? PayslipShare.getTenantModel(tenant) : null
  })

  return { updated }
}

module.exports = { syncEmployeeCodeDenorm }
