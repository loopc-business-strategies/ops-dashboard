// ==========================================
// FILE: backend/models/User.js
// WHAT THIS DOES:
//   Defines the shape of every user stored in MongoDB.
//   Think of this as a form template — every user
//   must have these fields with these rules.
// ==========================================

const mongoose = require('mongoose')
const bcrypt   = require('bcryptjs')
const { createTenantModel } = require('../db/tenantModelProxy')

const userSchema = new mongoose.Schema(
  {
    // Full name — required, at least 2 characters
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
    },

    fullName: {
      type: String,
      trim: true,
      maxlength: [120, 'Full name must be at most 120 characters'],
      default: '',
    },

    // Email — must be unique, stored lowercase
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email'],
    },

    // Password — stored as a hash (never plain text)
    // select: false means password is NOT returned in queries by default
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },

    // Role — controls what the user can see and do
    // super_admin  → full access + create/manage users
    // management   → read-only view of everything
    // department_head → full edit of own dept, read others
    // department_user → edit only assigned tasks
    // external     → restricted to selected modules only
    role: {
      type: String,
      enum: ['super_admin', 'management', 'department_head', 'department_user', 'external'],
      default: 'department_user',
    },

    // Which department this user belongs to
    department: {
      type: String,
      enum: ['', 'production', 'hr', 'finance', 'government', 'sales', 'operations', 'training', 'management'],
      default: '',
    },

    // MG Floor stage the operator submits batches for (admin-assigned; '' = none).
    floorDepartment: {
      type: String,
      trim: true,
      default: '',
    },

    // Optional additive production-floor role (does not replace User.role).
    // unset → inferred from role + department in productionControl/permissions.js
    productionRole: {
      type: String,
      enum: [
        'production_manager',
        'floor_manager',
        'department_head',
        'operator',
        'qc_inspector',
        'vault_officer',
      ],
      default: undefined,
    },

    // For external users only — which dept modules they can see
    // Example: ['production', 'finance']
    allowedModules: {
      type: [String],
      default: [],
    },

    // Granular per-module permissions set by admin
    // Example: { hr: { on: true, view: true, edit: false }, erp: { on: true, subs: { dashboard: { view: true, edit: true } } } }
    modulePermissions: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // For department_user only — which task IDs they can edit
    assignedTasks: {
      type: [String],
      default: [],
    },

    title: {
      type: String,
      trim: true,
      maxlength: [80, 'Title must be at most 80 characters'],
      default: '',
    },

    phone: {
      type: String,
      trim: true,
      maxlength: [40, 'Phone must be at most 40 characters'],
      default: '',
    },

    location: {
      type: String,
      trim: true,
      maxlength: [120, 'Location must be at most 120 characters'],
      default: '',
    },

    timezone: {
      type: String,
      trim: true,
      maxlength: [80, 'Timezone must be at most 80 characters'],
      default: 'Africa/Johannesburg',
    },

    employeeCode: {
      type: String,
      trim: true,
      maxlength: [40, 'Employee code must be at most 40 characters'],
      default: '',
    },

    floorQrTokenHash: {
      type: String,
      default: undefined,
      select: false,
    },

    floorQrIssuedAt: {
      type: Date,
      default: null,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: [600, 'Notes must be at most 600 characters'],
      default: '',
    },

    // Whether the account is active or deactivated
    isActive: {
      type: Boolean,
      default: true,
    },

    /**
     * Shadow account created only so an HR employee can sign into MG Floor via personal QR.
     * Hidden from Admin → Users; not a real dashboard login account.
     */
    floorOnly: {
      type: Boolean,
      default: false,
      index: true,
    },

    isDeleted: {
      type: Boolean,
      default: false,
    },

    deletedAt: {
      type: Date,
      default: null,
    },

    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },

    deletedByName: {
      type: String,
      trim: true,
      default: '',
    },

    deletionReason: {
      type: String,
      trim: true,
      maxlength: [600, 'Deletion reason must be at most 600 characters'],
      default: '',
    },

    lastLogin: Date,

    /**
     * Retired MG Floor PIN login. Kept in the schema (no defaults) so values already stored on
     * users stay select:false and never appear in user responses.
     */
    floorPinHash: { type: String, select: false },
    floorPinSetAt: { type: Date, select: false },
    floorPinFailedCount: { type: Number, select: false },
    floorPinLockedUntil: { type: Date, select: false },

    /** Tokens issued before this timestamp are rejected (password change / logout-all-devices). */
    sessionInvalidatedAt: {
      type: Date,
      default: null,
    },

    /** Expo push tokens for this user (mobile). Max length enforced in routes. */
    expoPushTokens: {
      type: [
        {
          token: { type: String, trim: true, maxlength: 512 },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },

    /** Web Push subscriptions (browser). Capped in auth routes. */
    webPushSubscriptions: {
      type: [
        {
          endpoint: { type: String, trim: true, maxlength: 2048 },
          keys: {
            p256dh: { type: String, trim: true, maxlength: 200 },
            auth: { type: String, trim: true, maxlength: 200 },
          },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },

    notificationPreferences: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Sidebar arrangement (MG/VB): { sections: [...], items: { main, departments, erp, admin } } — ids only
    navLayout: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true, // auto-adds createdAt and updatedAt
  }
)

userSchema.index({ name: 1 })
userSchema.index({ role: 1 })
userSchema.index({ isActive: 1 })
userSchema.index({ isDeleted: 1 })
userSchema.index(
  { floorQrTokenHash: 1 },
  { unique: true, partialFilterExpression: { floorQrTokenHash: { $type: 'string' } } },
)

// -----------------------------------------------
// BEFORE SAVING: Hash the password automatically
// This runs every time a user is saved with a new password
// bcrypt turns "mypassword" into "$2a$12$xKj..." (unreadable)
// -----------------------------------------------
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return
  if (!this.isNew) {
    this.sessionInvalidatedAt = new Date()
  }
  this.password = await bcrypt.hash(this.password, 12)
})

// -----------------------------------------------
// METHOD: Check if entered password is correct
// Usage: const ok = await user.comparePassword('enteredPassword')
// -----------------------------------------------
userSchema.methods.comparePassword = async function (candidate) {
  return bcrypt.compare(candidate, this.password)
}

const UserModel = createTenantModel('User', userSchema)

module.exports = UserModel
module.exports.userSchema = userSchema
module.exports.getTenantUserModel = UserModel.getTenantModel
