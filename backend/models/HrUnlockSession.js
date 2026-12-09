const mongoose = require('mongoose')
const { createTenantModel } = require('../db/tenantModelProxy')

/**
 * Per-user temporary HR module unlock (Admin password approved).
 * Writes require active session with expiresAt > now.
 */
const hrUnlockSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    approvedById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    approvedByName: {
      type: String,
      trim: true,
      default: '',
    },
    unlockedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true },
)

hrUnlockSessionSchema.index({ userId: 1, active: 1, expiresAt: -1 })
// Auto-remove expired docs eventually (queries still check expiresAt + active).
hrUnlockSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 })

module.exports = createTenantModel('HrUnlockSession', hrUnlockSessionSchema)
