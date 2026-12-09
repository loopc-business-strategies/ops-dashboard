const crypto = require('crypto')
const HrUnlockCredential = require('../../models/HrUnlockCredential')

const CREDENTIAL_KEY = 'default'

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

async function upsertCredential({
  username,
  password,
  managedBy,
  isActive,
} = {}) {
  let doc = await getCredentialDoc({ withHash: true })
  const now = new Date()
  const nextUsername = username != null
    ? String(username).trim().toLowerCase()
    : (doc?.username || generateUsername())

  if (!nextUsername) {
    throw Object.assign(new Error('Username is required.'), { status: 400 })
  }

  if (!doc) {
    if (!password) {
      throw Object.assign(new Error('Password is required when creating credentials.'), { status: 400 })
    }
    doc = new HrUnlockCredential({
      key: CREDENTIAL_KEY,
      username: nextUsername,
      passwordHash: 'pending',
      isActive: isActive !== false,
      managedById: managedBy?._id || null,
      managedByName: managedBy?.name || '',
      lastRotatedAt: now,
    })
    await doc.setPassword(password)
  } else {
    doc.username = nextUsername
    if (password) await doc.setPassword(password)
    if (typeof isActive === 'boolean') doc.isActive = isActive
    doc.managedById = managedBy?._id || doc.managedById
    doc.managedByName = managedBy?.name || doc.managedByName || ''
  }

  await doc.save()
  return doc
}

async function setCredentialActive({ isActive, managedBy }) {
  const doc = await getCredentialDoc()
  if (!doc) {
    throw Object.assign(new Error('HR authorization credentials are not configured.'), { status: 404 })
  }
  doc.isActive = Boolean(isActive)
  if (managedBy?._id) {
    doc.managedById = managedBy._id
    doc.managedByName = managedBy.name || doc.managedByName || ''
  }
  await doc.save()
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
