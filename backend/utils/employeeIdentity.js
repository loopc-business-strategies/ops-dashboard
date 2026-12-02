/**
 * Normalize employee identity fields for duplicate detection.
 */

function normalizeIdNumber(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]/g, '')
}

function normalizePhoneNumber(value) {
  return String(value || '')
    .trim()
    .replace(/\D/g, '')
}

function applyEmployeeIdentityNormalizedFields(payload = {}) {
  const out = { ...payload }
  if (Object.prototype.hasOwnProperty.call(payload, 'idNumber')) {
    out.idNumberNormalized = normalizeIdNumber(payload.idNumber)
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'phoneNumber')) {
    out.phoneNormalized = normalizePhoneNumber(payload.phoneNumber)
  }
  return out
}

const DUPLICATE_EMPLOYEE_MESSAGE =
  'This employee is already registered. Please check the existing employee record.'

const ARCHIVED_EMPLOYEE_MESSAGE =
  'This employee was previously archived. Reactivate the existing record instead of creating a duplicate.'

function duplicateEmployeeError(field, existingEmployeeId) {
  return {
    success: false,
    code: 'DUPLICATE_EMPLOYEE',
    field,
    existingEmployeeId: existingEmployeeId ? String(existingEmployeeId) : null,
    message: DUPLICATE_EMPLOYEE_MESSAGE,
  }
}

function archivedEmployeeError(field, existingEmployeeId) {
  return {
    success: false,
    code: 'ARCHIVED_EMPLOYEE',
    field,
    existingEmployeeId: existingEmployeeId ? String(existingEmployeeId) : null,
    message: ARCHIVED_EMPLOYEE_MESSAGE,
  }
}

/**
 * Find any employee (active or archived) colliding on normalized ID number.
 * Prefers an active match over archived when both exist.
 * Phone numbers may be shared across employees and are intentionally not unique.
 * @returns {{ field, employee, archived: boolean }|null}
 */
async function findEmployeeIdentityConflict(Model, {
  idNumberNormalized = '',
  excludeId = null,
} = {}) {
  if (!idNumberNormalized) return null

  const query = {}
  if (excludeId) query._id = { $ne: excludeId }

  const candidates = await Model.find(query)
    .select('_id name idNumber phoneNumber idNumberNormalized phoneNormalized isDeleted createdAt')
    .lean()

  const matches = candidates.filter((row) => {
    const empId = row.idNumberNormalized || normalizeIdNumber(row.idNumber)
    return Boolean(empId && empId === idNumberNormalized)
  })
  if (!matches.length) return null

  matches.sort((a, b) => {
    const aArch = a.isDeleted === true ? 1 : 0
    const bArch = b.isDeleted === true ? 1 : 0
    if (aArch !== bArch) return aArch - bArch
    const at = a.createdAt ? new Date(a.createdAt).getTime() : 0
    const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0
    return at - bt
  })

  const employee = matches[0]
  return {
    field: 'idNumber',
    employee,
    archived: employee.isDeleted === true,
  }
}

/** @deprecated use findEmployeeIdentityConflict — kept as alias for active-only callers that still import the name */
async function findActiveEmployeeIdentityConflict(Model, opts) {
  const conflict = await findEmployeeIdentityConflict(Model, opts)
  if (!conflict || conflict.archived) return null
  return { field: conflict.field, employee: conflict.employee }
}

function isDuplicateKeyError(err) {
  return Boolean(err && err.code === 11000)
}

function duplicateFieldFromMongoError(err) {
  const key = err?.keyPattern || {}
  if (key.idNumberNormalized || key.idNumber) return 'idNumber'
  if (key.phoneNormalized || key.phoneNumber) return 'phoneNumber'
  if (key.employeeCode) return 'employeeCode'
  const msg = String(err?.message || '')
  if (/idNumberNormalized|idNumber/i.test(msg)) return 'idNumber'
  if (/phoneNormalized|phoneNumber/i.test(msg)) return 'phoneNumber'
  if (/employeeCode/i.test(msg)) return 'employeeCode'
  return null
}

module.exports = {
  normalizeIdNumber,
  normalizePhoneNumber,
  applyEmployeeIdentityNormalizedFields,
  DUPLICATE_EMPLOYEE_MESSAGE,
  ARCHIVED_EMPLOYEE_MESSAGE,
  duplicateEmployeeError,
  archivedEmployeeError,
  findEmployeeIdentityConflict,
  findActiveEmployeeIdentityConflict,
  isDuplicateKeyError,
  duplicateFieldFromMongoError,
}
