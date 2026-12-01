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

  let employee = await Model.findOne({ ...query, idNumberNormalized })
    .select('_id name idNumber phoneNumber idNumberNormalized phoneNormalized isDeleted')
    .lean()

  if (!employee) {
    const legacy = await Model.find({
      ...query,
      $or: [
        { idNumberNormalized: { $in: [null, ''] } },
        { idNumberNormalized: { $exists: false } },
      ],
    })
      .select('_id name idNumber phoneNumber idNumberNormalized phoneNormalized isDeleted')
      .lean()

    for (const row of legacy) {
      const empId = row.idNumberNormalized || normalizeIdNumber(row.idNumber)
      if (empId && empId === idNumberNormalized) {
        employee = row
        break
      }
    }
  }

  if (!employee) return null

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
