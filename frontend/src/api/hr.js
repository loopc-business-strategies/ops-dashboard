// FILE: src/api/hr.js
// API calls for HR employee records.

import axios, { API_ORIGIN } from './client'

const BASE = `${API_ORIGIN}/api/hr/employees`
const HR_ROOT = `${API_ORIGIN}/api/hr`

const getEmployees = async (_token, opts = {}) => {
  const params = {}
  if (opts.asOf) params.asOf = opts.asOf
  if (opts.activeOnly) params.activeOnly = '1'
  if (opts.page) params.page = opts.page
  if (opts.limit) params.limit = opts.limit
  return (await axios.get(BASE, { params })).data
}
const getEmployee = async (_token, id, opts = {}) => {
  const params = {}
  if (opts.includeArchived) params.includeArchived = '1'
  return (await axios.get(`${BASE}/${id}`, { params })).data
}
const getNextEmployeeCode = async (_token) => (await axios.get(`${BASE}/next-code`)).data
const createEmployee = async (_token, data) => (await axios.post(BASE, data)).data
const updateEmployee = async (_token, id, data) => (await axios.put(`${BASE}/${id}`, data)).data
const deleteEmployee = async (_token, id) => (await axios.delete(`${BASE}/${id}`)).data
const previewPermanentDelete = async (_token, id) =>
  (await axios.get(`${BASE}/${id}/permanent-delete-preview`)).data
const permanentDeleteEmployee = async (_token, id, body) =>
  (await axios.post(`${BASE}/${id}/permanent-delete`, body)).data
const reactivateEmployee = async (_token, id) => (await axios.post(`${BASE}/${id}/reactivate`)).data
const setRebateCollected = async (_token, id, data) =>
  (await axios.patch(`${BASE}/${id}/rebate-collected`, data)).data
const setSalaryPaid = async (_token, id, data) =>
  (await axios.patch(`${BASE}/${id}/salary-paid`, data)).data
const getSalaryAssignment = async (_token, id) => (await axios.get(`${BASE}/${id}/salary-assignment`)).data
const putSalaryAssignment = async (_token, id, data) => (await axios.put(`${BASE}/${id}/salary-assignment`, data)).data
const getEmployeeRemarks = async (_token, id) => (await axios.get(`${BASE}/${id}/remarks`)).data
const addEmployeeRemark = async (_token, id, data) => (await axios.post(`${BASE}/${id}/remarks`, data)).data
const generateEmployeeQr = async (_token, id) => (await axios.post(`${BASE}/${id}/qr`)).data
const revokeEmployeeQr = async (_token, id) => (await axios.delete(`${BASE}/${id}/qr`)).data
const bulkGenerateEmployeeQr = async (_token, opts = { onlyMissing: true }) =>
  (await axios.post(`${BASE}/qr/bulk-generate`, opts)).data
const getEmployeeActivity = async (_token, opts = {}) => {
  const params = {}
  if (opts.page) params.page = opts.page
  if (opts.limit) params.limit = opts.limit
  if (opts.action) params.action = opts.action
  if (opts.q) params.q = opts.q
  return (await axios.get(`${BASE}/activity`, { params })).data
}

const createPayslipShare = async ({
  blob,
  fileName,
  year,
  month,
  employeeId,
  employeeName,
  employeeCode,
} = {}) => {
  const form = new FormData()
  form.append('pdf', blob, fileName || 'payslip.pdf')
  form.append('year', String(year))
  form.append('month', String(month))
  if (fileName) form.append('fileName', fileName)
  if (employeeId) form.append('employeeId', String(employeeId))
  if (employeeName) form.append('employeeName', String(employeeName))
  if (employeeCode) form.append('employeeCode', String(employeeCode))
  return (await axios.post(`${BASE}/payslip-shares`, form)).data
}

const getHrUnlockStatus = async () => (await axios.get(`${HR_ROOT}/unlock-status`)).data
const unlockHr = async (data) => (await axios.post(`${HR_ROOT}/unlock`, data)).data
const lockHr = async () => (await axios.post(`${HR_ROOT}/lock`)).data

const getHrAuthCredentials = async () => (await axios.get(`${HR_ROOT}/auth-credentials`)).data
const putHrAuthCredentials = async ({ username, password }) => (
  await axios.put(`${HR_ROOT}/auth-credentials`, { username, password })
).data
const patchHrAuthUsername = async ({ username }) => (
  await axios.patch(`${HR_ROOT}/auth-credentials/username`, { username })
).data
const patchHrAuthPassword = async ({ password, confirmPassword }) => (
  await axios.patch(`${HR_ROOT}/auth-credentials/password`, { password, confirmPassword })
).data
const regenerateHrAuthCredentials = async (data) => (
  await axios.post(`${HR_ROOT}/auth-credentials/regenerate`, data)
).data
const setHrAuthCredentialsActive = async (data) => (
  await axios.patch(`${HR_ROOT}/auth-credentials/active`, data)
).data

const hrAPI = {
  getEmployees,
  getEmployee,
  getNextEmployeeCode,
  createEmployee,
  updateEmployee,
  deleteEmployee,
  previewPermanentDelete,
  permanentDeleteEmployee,
  reactivateEmployee,
  setRebateCollected,
  setSalaryPaid,
  getSalaryAssignment,
  putSalaryAssignment,
  getEmployeeRemarks,
  addEmployeeRemark,
  generateEmployeeQr,
  revokeEmployeeQr,
  bulkGenerateEmployeeQr,
  getEmployeeActivity,
  createPayslipShare,
  getHrUnlockStatus,
  unlockHr,
  lockHr,
  getHrAuthCredentials,
  putHrAuthCredentials,
  patchHrAuthUsername,
  patchHrAuthPassword,
  regenerateHrAuthCredentials,
  setHrAuthCredentialsActive,
}
export default hrAPI
