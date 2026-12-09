const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const HrUnlockCredential = require('../../models/HrUnlockCredential')

const CREDENTIAL_KEY = 'default'
const BCRYPT_ROUNDS = 12

function generateUsername() {
  const suffix = crypto.randomBytes(4).toString('hex')
  return `hr-auth-${suffix}`
}

function generatePassword(length = 20) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*'
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return out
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

async function hashPassword(plain) {
  const raw = String(plain || '')
  if (raw.length < 8) {
    throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 })
  }
  return bcrypt.hash(raw, BCRYPT_ROUNDS)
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
 * Never inserts a second default row; concurrent callers converge on one doc.
 */
async function upsertCredential({
  username,
  password,
  managedBy,
  isActive,
} = {}) {
  const existing = await getCredentialDoc({ withHash: true })
  const now = new Date()

  const nextUsername = username != null
    ? String(username).trim().toLowerCase()
    : (existing?.username || generateUsername())

  if (!nextUsername) {
    throw Object.assign(new Error('Username is required.'), { status: 400 })
  }

  if (!existing && !password) {
    throw Object.assign(new Error('Password is required when creating credentials.'), { status: 400 })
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
    $set.passwordHash = await hashPassword(password)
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
      throw Object.assign(new Error('That HR auth username is already in use.'), { status: 400 })
    }

    // Rare upsert race on key_1: retry as update-only against the existing singleton.
    if (index === 'key' || !index) {
      const retryUpdate = { $set: { ...$set } }
      // key must not be in $set for a pure update; already filtered by key
      const doc = await HrUnlockCredential.findOneAndUpdate(filter, retryUpdate, {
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
  managedBy,
} = {}) {
  const plainPassword = regeneratePassword ? generatePassword() : null
  const username = regenerateUsername ? generateUsername() : undefined
  const existing = await getCredentialDoc({ withHash: true })

  if (!existing && !plainPassword) {
    throw Object.assign(new Error('Password must be generated when creating credentials.'), { status: 400 })
  }

  const doc = await upsertCredential({
    username: username != null ? username : existing?.username,
    password: plainPassword || undefined,
    managedBy,
    isActive: existing ? existing.isActive : true,
  })

  return {
    doc,
    username: doc.username,
    plainPassword,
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
  setCredentialActive,
  regenerateCredentials,
}
