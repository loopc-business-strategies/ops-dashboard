/**
 * Smallest-available EMP-001..EMP-999 allocation per tenant.
 * ARCH-* and oversized numeric codes do not occupy the 001–999 pool.
 */

const CODE_RE = /^(?:EMP-)?(\d+)$/i
const CANONICAL_RE = /^EMP-(\d{3})$/i
const MAX_SUFFIX = 999

function parseEmployeeCodeSuffix(code) {
  const match = String(code || '').trim().match(CODE_RE)
  if (!match) return 0
  return Number(match[1]) || 0
}

/** True when code is EMP-001 .. EMP-999 (exactly three digits). */
function isCanonicalEmployeeCode(code) {
  const raw = String(code || '').trim()
  const match = raw.match(CANONICAL_RE)
  if (!match) return false
  const n = Number(match[1])
  return Number.isInteger(n) && n >= 1 && n <= MAX_SUFFIX
}

/**
 * Format n as EMP-NNN. Throws if n is outside 1..999.
 */
function formatEmployeeCode(n) {
  const num = Number(n)
  if (!Number.isInteger(num) || num < 1 || num > MAX_SUFFIX) {
    throw new Error(`Employee code suffix must be an integer from 1 to ${MAX_SUFFIX}`)
  }
  return `EMP-${String(num).padStart(3, '0')}`
}

/**
 * Occupied suffixes in the EMP-001..EMP-999 pool from a list of codes.
 * Ignores ARCH-*, non-EMP codes, and oversized EMP-NNNNNN.
 */
function collectOccupiedSuffixes(codes = []) {
  const occupied = new Set()
  for (const code of codes) {
    const raw = String(code || '').trim()
    const match = raw.match(/^EMP-(\d{1,3})$/i)
    if (!match) continue
    const n = Number(match[1])
    if (Number.isInteger(n) && n >= 1 && n <= MAX_SUFFIX) {
      occupied.add(n)
    }
  }
  return occupied
}

/**
 * Smallest free EMP-NNN among all docs (canonical EMP-001..999 only occupy slots).
 */
async function allocateNextEmployeeCode(Model) {
  const rows = await Model.find({})
    .select('employeeCode')
    .lean()
  const occupied = collectOccupiedSuffixes(rows.map((row) => row.employeeCode))
  for (let n = 1; n <= MAX_SUFFIX; n += 1) {
    if (!occupied.has(n)) {
      return formatEmployeeCode(n)
    }
  }
  const err = new Error(`No free employee codes left (EMP-001 to EMP-${MAX_SUFFIX}).`)
  err.code = 'EMP_CODE_POOL_EXHAUSTED'
  throw err
}

async function employeeCodeExists(Model, code, excludeId = null) {
  const normalized = String(code || '').trim()
  if (!normalized) return false
  const q = { employeeCode: new RegExp(`^${normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
  if (excludeId) q._id = { $ne: excludeId }
  const hit = await Model.findOne(q).select('_id').lean()
  return Boolean(hit)
}

/**
 * Normalize bare digits or EMP-N to canonical EMP-NNN when in 1..999.
 * Oversized numeric codes return '' (invalid for assignment).
 * Non-numeric codes are left unchanged (legacy labels).
 */
function normalizeEmployeeCodeFormat(code) {
  const raw = String(code || '').trim()
  if (!raw) return ''
  if (/^(?:EMP-)?\d+$/i.test(raw)) {
    const digits = String(raw).replace(/^EMP-/i, '')
    if (digits.length > 3) return ''
    const n = Number(digits)
    if (!Number.isInteger(n) || n < 1 || n > MAX_SUFFIX) return ''
    return formatEmployeeCode(n)
  }
  return raw
}

/**
 * Build unique ARCH-EMP-NNN-shortId (or ARCH-{code}-shortId) for soft-deleted rows.
 */
function archiveEmployeeCodeLabel(code, employeeId) {
  const shortId = String(employeeId || '').slice(-6) || 'x'
  const raw = String(code || '').trim() || 'CODE'
  const base = `ARCH-${raw}-${shortId}`
  return base.slice(0, 40)
}

/**
 * Prefer client code when canonical + unique; otherwise allocate smallest free EMP-N.
 */
async function resolveEmployeeCodeForCreate(Model, requestedCode, excludeId = null) {
  const requested = normalizeEmployeeCodeFormat(String(requestedCode || '').trim())
  if (requested && isCanonicalEmployeeCode(requested) && !(await employeeCodeExists(Model, requested, excludeId))) {
    return requested
  }
  return allocateNextEmployeeCode(Model)
}

/**
 * Free EMP codes on soft-delete by renaming to ARCH-… (history stays on the same _id).
 * Archives any non-ARCH code (canonical EMP-NNN and oversized EMP-518415x alike).
 * Returns the new archived code, or null if no rename was needed.
 */
async function releaseEmployeeCodeOnArchive(Model, employee) {
  if (!employee?._id) return null
  const current = String(employee.employeeCode || '').trim()
  if (!current) return null
  if (/^ARCH-/i.test(current)) return null

  let archived = archiveEmployeeCodeLabel(current, employee._id)
  let attempts = 0
  while (await employeeCodeExists(Model, archived, employee._id)) {
    attempts += 1
    archived = archiveEmployeeCodeLabel(`${current}-${attempts}`, employee._id)
    if (attempts > 20) break
  }

  await Model.updateOne(
    { _id: employee._id },
    { $set: { employeeCode: archived } },
    { strict: false },
  )
  return archived
}

const ARCH_ORIGINAL_RE = /^ARCH-(EMP-\d{3})(?:-|$)/i

/** Prefer original EMP-NNN encoded in ARCH-EMP-NNN-… when reactivating. */
function originalCodeFromArchived(code) {
  const raw = String(code || '').trim()
  if (isCanonicalEmployeeCode(raw)) return raw
  const match = raw.match(ARCH_ORIGINAL_RE)
  if (!match) return ''
  if (!isCanonicalEmployeeCode(match[1])) return ''
  return formatEmployeeCode(parseEmployeeCodeSuffix(match[1]))
}

/**
 * Reactivate: restore original EMP-NNN if free; otherwise allocate smallest available.
 */
async function restoreOrAllocateOnReactivate(Model, employee) {
  const preferred = originalCodeFromArchived(employee?.employeeCode)
  if (preferred && !(await employeeCodeExists(Model, preferred, employee._id))) {
    return preferred
  }
  if (isCanonicalEmployeeCode(employee?.employeeCode)
    && !(await employeeCodeExists(Model, employee.employeeCode, employee._id))) {
    return employee.employeeCode
  }
  return allocateNextEmployeeCode(Model)
}

module.exports = {
  MAX_SUFFIX,
  parseEmployeeCodeSuffix,
  formatEmployeeCode,
  isCanonicalEmployeeCode,
  collectOccupiedSuffixes,
  normalizeEmployeeCodeFormat,
  archiveEmployeeCodeLabel,
  allocateNextEmployeeCode,
  employeeCodeExists,
  resolveEmployeeCodeForCreate,
  releaseEmployeeCodeOnArchive,
  originalCodeFromArchived,
  restoreOrAllocateOnReactivate,
}
