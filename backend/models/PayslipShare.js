const mongoose = require('mongoose')
const { createTenantModel } = require('../db/tenantModelProxy')

/**
 * Time-limited public payslip PDF share (Telegram / WhatsApp download link).
 */
const payslipShareSchema = new mongoose.Schema(
  {
    token: {
      type: String,
      required: true,
      trim: true,
      unique: true,
      index: true,
    },
    folder: {
      type: String,
      required: true,
      trim: true,
      default: 'payslip-shares',
    },
    fileName: {
      type: String,
      required: true,
      trim: true,
    },
    originalName: {
      type: String,
      trim: true,
      default: '',
    },
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      default: null,
    },
    employeeName: {
      type: String,
      trim: true,
      default: '',
    },
    employeeCode: {
      type: String,
      trim: true,
      default: '',
    },
    year: {
      type: Number,
      required: true,
    },
    month: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true },
)

payslipShareSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

module.exports = createTenantModel('PayslipShare', payslipShareSchema)
