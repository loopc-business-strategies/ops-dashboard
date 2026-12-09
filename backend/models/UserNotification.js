const mongoose = require('mongoose')
const { createTenantModel } = require('../db/tenantModelProxy')

const NINETY_DAYS_SEC = 90 * 24 * 60 * 60

const userNotificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: { type: String, required: true, trim: true, maxlength: 80 },
    title: { type: String, default: '', trim: true, maxlength: 120 },
    message: { type: String, default: '', trim: true, maxlength: 2000 },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
)

userNotificationSchema.index({ userId: 1, createdAt: -1 })
userNotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS_SEC })

module.exports = createTenantModel('UserNotification', userNotificationSchema)
