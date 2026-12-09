const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const HrUnlockCredential = require('../../models/HrUnlockCredential')
const {
  loadAdminSettings,
  validatePasswordPolicy,
  DEFAULT_ADMIN_SETTINGS,
} = require('../adminSettings')
const { getActiveTenantKey } = require('../../db/tenantModelProxy')

const CREDENTIAL_KEY = 'default'
const BCRYPT_ROUNDS = 12

function generateUsername() {
  const suffix = crypto.randomBytes(4).toString('hex')
  return `hr-auth-${suffix}`
}

/** Always meets strong policy (letters + digits + symbol, length >= 8). */
function generatePassword(length = 20) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const symbols = '!@#$%^&*'
  const alphabet = letters + digits + symbols
  const bytes = crypto.randomBytes(Math.max(length, 12))
  let out = [
    letters[bytes[0] % letters.length],
    digits[bytes[1] % digits.length],
    symbols[bytes[2] % symbols.length],
  ]
  for (let i = 3; i < length; i += 1) {
    out.push(alphabet[bytes[i] % alphabet.length])
  }
  // Shuffle
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = bytes[i % bytes.length] % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out.join('')
}

function toPublicStatus(doc) {
  if (!doc) {
    return {
      configured: false,
      username: '',
      isActive: false,
      managedByName: '',
      managedById: null,
      lastRotatedAt: null,
    }
  }
  return {
    configured: true,
    username: doc.username || '',
    isActive: doc.isActive !== false,
    managedByName: doc.managedByName || '',
    managedById: doc.managedById ? String(doc.managedById) : null,
    lastRotatedAt: doc.lastRotatedAt || null,
  }
}

function isDuplicateKeyError(err) {
  return Boolean(err && (err.code === 11000 || err.code === 11001))
}

function duplicateIndexName(err) {
  const key = err?.keyPattern ? Object.keys(err.keyPattern)[0] : ''
  const msg = String(err?.message || '')
  if (key) return key
  if (msg.includes('username')) return 'username'
  if (msg.includes('key_1') || msg.includes('{ key:')) return 'key'
  return ''
}

async function resolvePasswordPolicy(tenant) {
  const key = tenant || getActiveTenantKey() || ''
  if (!key) return DEFAULT_ADMIN_SETTINGS.passwordPolicy
  const settings = await loadAdminSettings(key)
  return settings.passwordPolicy || DEFAULT_ADMIN_SETTINGS.passwordPolicy
}

async function assertPasswordStrength(plain, tenant) {
  const policy = await resolvePasswordPolicy(tenant)
  const message = validatePasswordPolicy(plain, policy)
  if (message) {
    throw Object.assign(new Error(message), { status: 400 })
  }
}

async function hashPassword(plain, tenant) {
  await assertPasswordStrength(plain, tenant)
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS)
}

async function getCredentialDoc({ withHash = false } = {}) {
  const q = HrUnlockCredential.findOne({ key: CREDENTIAL_KEY })
  if (withHash) q.select('+passwordHash')
  return q
}

async function getCredentialStatus() {
  const doc = await getCredentialDoc()
  return toPublicStatus(doc ? (doc.toObject ? doc.toObject() : doc) : null)
}

async function findActiveCredentialByUsername(username) {
  const raw = String(username || '').trim().toLowerCase()
  if (!raw) return null
  return HrUnlockCredential.findOne({
    key: CREDENTIAL_KEY,
    username: raw,
    isActive: true,
  }).select('+passwordHash')
}

/**
 * Atomic upsert of the tenant singleton credential (key=default).
 * @param {{ requirePassword?: boolean }} opts — when true, password is mandatory even for updates
 */
async function upsertCredential({
  username,
  password,
  managedBy,
  isActive,
  requirePassword = false,
  tenant,
} = {}) {
  const existing = await getCredentialDoc({ withHash: true })
  const now = new Date()

  const nextUsername = username != null
    ? String(username).trim().toLowerCase()
    : (existing?.username || '')

  if (!nextUsername) {
    throw Object.assign(new Error('Username is required.'), { status: 400 })
  }

  if (requirePassword || !existing) {
    if (!password) {
      throw Object.assign(new Error('Password is required.'), { status: 400 })
    }
  }

  const $set = {
    username: nextUsername,
  }
  if (typeof isActive === 'boolean') {
    $set.isActive = isActive
  } else if (!existing) {
    $set.isActive = true
  }

  if (managedBy?._id) {
    $set.managedById = managedBy._id
    $set.managedByName = managedBy.name || ''
  } else if (managedBy?.name) {
    $set.managedByName = managedBy.name
  }

  if (password) {
    $set.passwordHash = await hashPassword(password, tenant)
    $set.lastRotatedAt = now
  }

  const filter = { key: CREDENTIAL_KEY }
  const update = {
    $set,
    $setOnInsert: {
      key: CREDENTIAL_KEY,
    },
  }
  const options = {
    upsert: true,
    returnDocument: 'after',
    runValidators: true,
    setDefaultsOnInsert: true,
    context: 'query',
  }

  try {
    const doc = await HrUnlockCredential.findOneAndUpdate(filter, update, options)
    if (!doc) {
      throw Object.assign(new Error('Failed to save HR authorization credentials.'), { status: 500 })
    }
    return doc
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err

    const index = duplicateIndexName(err)
    if (index === 'username') {
      throw Object.assign(new Error('Username already exists.'), { status: 400 })
    }

    if (index === 'key' || !index) {
      const doc = await HrUnlockCredential.findOneAndUpdate(filter, { $set: { ...$set } }, {
        returnDocument: 'after',
        runValidators: true,
        context: 'query',
      })
      if (!doc) {
        throw Object.assign(new Error('HR authorization credentials are not configured.'), { status: 404 })
      }
      return doc
    }

    throw Object.assign(new Error('Could not save HR authorization credentials (duplicate key).'), {
      status: 400,
    })
  }
}

async function updateUsernameOnly({ username, managedBy, tenant }) {
  const nextUsername = String(username || '').trim().toLowerCase()
  if (!nextUsername || nextUsername.length < 2) {
    throw Object.assign(new Error('Username is required.'), { status: 400 })
  }
  const existing = await getCredentialDoc()
  if (!existing) {
    throw Object.assign(new Error('HR authorization credentials are not configured.'), { status: 404 })
  }
  return upsertCredential({
    username: nextUsername,
    managedBy,
    isActive: existing.isActive,
    tenant,
  })
}

async function updatePasswordOnly({ password, managedBy, tenant }) {
  if (!password) {
    throw Object.assign(new Error('Password is required.'), { status: 400 })
  }
  const existing = await getCredentialDoc()
  if (!existing) {
    throw Object.assign(new Error('HR authorization credentials are not configured.'), { status: 404 })
  }
  return upsertCredential({
    username: existing.username,
    password,
    managedBy,
    isActive: existing.isActive,
    requirePassword: true,
    tenant,
  })
}

async function setCredentialActive({ isActive, managedBy }) {
  const $set = { isActive: Boolean(isActive) }
  if (managedBy?._id) {
    $set.managedById = managedBy._id
    $set.managedByName = managedBy.name || ''
  }

  const doc = await HrUnlockCredential.findOneAndUpdate(
    { key: CREDENTIAL_KEY },
    { $set },
    { returnDocument: 'after', runValidators: true, context: 'query' },
  )
  if (!doc) {
    throw Object.assign(new Error('HR authorization credentials are not configured.'), { status: 404 })
  }
  return doc
}

async function regenerateCredentials({
  regenerateUsername = true,
  regeneratePassword = true,
  username,
  password,
  managedBy,
  tenant,
} = {}) {
  const existing = await getCredentialDoc({ withHash: true })
  const providedUser = username != null ? String(username).trim().toLowerCase() : ''
  const providedPass = password != null ? String(password) : ''

  let nextUsername = providedUser
  let plainPassword = providedPass || null

  if (regenerateUsername && !nextUsername) {
    nextUsername = generateUsername()
  }
  if (!nextUsername) {
    nextUsername = existing?.username || ''
  }
  if (!nextUsername) {
    throw Object.assign(new Error('Username is required.'), { status: 400 })
  }

  if (regeneratePassword && !plainPassword) {
    plainPassword = generatePassword()
  }
  if (!existing && !plainPassword) {
    throw Object.assign(new Error('Password is required.'), { status: 400 })
  }
  if (regeneratePassword && !plainPassword) {
    throw Object.assign(new Error('Password is required.'), { status: 400 })
  }

  // Password-only regenerate must always set a new password
  if (!regenerateUsername && regeneratePassword && !plainPassword) {
    plainPassword = generatePassword()
  }

  const doc = await upsertCredential({
    username: nextUsername,
    password: plainPassword || undefined,
    managedBy,
    isActive: existing ? existing.isActive : true,
    requirePassword: Boolean(plainPassword) || !existing,
    tenant,
  })

  return {
    doc,
    username: doc.username,
    plainPassword: plainPassword || null,
  }
}

module.exports = {
  CREDENTIAL_KEY,
  generateUsername,
  generatePassword,
  toPublicStatus,
  getCredentialStatus,
  getCredentialDoc,
  findActiveCredentialByUsername,
  upsertCredential,
  updateUsernameOnly,
  updatePasswordOnly,
  setCredentialActive,
  regenerateCredentials,
  assertPasswordStrength,
}
