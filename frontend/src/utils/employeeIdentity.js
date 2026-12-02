/** Normalize employee National ID / phone for duplicate detection (mirrors backend). */

export function normalizeIdNumber(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]/g, '')
}

export function normalizePhoneNumber(value) {
  return String(value || '')
    .trim()
    .replace(/\D/g, '')
}

/**
 * Find an existing employee colliding on National ID only.
 * Phone numbers may be shared across employees and are intentionally not unique.
 * @returns {{ field: 'idNumber', employee }|null}
 */
export function findLocalEmployeeIdentityConflict(employees = [], { idNumber, excludeId = null } = {}) {
  const idNorm = normalizeIdNumber(idNumber)
  if (!idNorm) return null

  for (const emp of employees) {
    if (!emp || (excludeId && String(emp._id) === String(excludeId))) continue
    if (emp.isDeleted === true) continue

    const empIdNorm = emp.idNumberNormalized
      ? String(emp.idNumberNormalized)
      : normalizeIdNumber(emp.idNumber)

    if (empIdNorm && idNorm === empIdNorm) {
      return { field: 'idNumber', employee: emp }
    }
  }
  return null
}
