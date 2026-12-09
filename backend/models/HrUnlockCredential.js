const mongoose = require('mongoose')
const bcrypt = require('bcryptjs')
const { createTenantModel } = require('../db/tenantModelProxy')

/**
 * Tenant singleton: separate HR module unlock credentials (not ERP login).
 * Managed only by super_admin. Password never returned after create/reset.
 */
const hrUnlockCredentialSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      default: 'default',
      trim: true,
    },
    username: {
      type: String,
      required: [true, 'HR auth username is required'],
      trim: true,
      maxlength: [80, 'Username must be at most 80 characters'],
    },
    passwordHash: {
      type: String,
      required: [true, 'HR auth password hash is required'],
      select: false,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    managedById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    managedByName: {
      type: String,
      trim: true,
      default: '',
    },
    lastRotatedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
)

hrUnlockCredentialSchema.index({ key: 1 }, { unique: true })
hrUnlockCredentialSchema.index({ username: 1 }, { unique: true })

hrUnlockCredentialSchema.pre('validate', function normalizeUsername() {
  if (this.username) this.username = String(this.username).trim().toLowerCase()
})

hrUnlockCredentialSchema.methods.setPassword = async function setPassword(plain) {
  const raw = String(plain || '')
  if (raw.length < 8) {
    throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 })
  }
  this.passwordHash = await bcrypt.hash(raw, 12)
  this.lastRotatedAt = new Date()
}

hrUnlockCredentialSchema.methods.comparePassword = async function comparePassword(candidate) {
  if (!this.passwordHash) return false
  return bcrypt.compare(String(candidate || ''), this.passwordHash)
}

module.exports = createTenantModel('HrUnlockCredential', hrUnlockCredentialSchema)
