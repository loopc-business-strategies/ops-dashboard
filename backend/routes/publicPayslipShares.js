// Public (unauthenticated) payslip PDF download by share token.
const express = require('express')
const { Joi, validateParams, validateQuery } = require('../middleware/validate')
const { resolveTenantFromRequest } = require('../utils/requestTenant')
const { normalizeTenant } = require('../config/tenants')
const { connectTenant } = require('../db/tenantConnections')
const { registerAllOnConnection } = require('../db/tenantModelRegistry')
const { runWithTenantConnection } = require('../db/tenantModelProxy')
const { sendUploadedFile } = require('../services/uploadFileStore')
const PayslipShare = require('../models/PayslipShare')

const router = express.Router()

const tokenParam = Joi.object({
  token: Joi.string().trim().hex().length(48).required(),
})

const companyQuery = Joi.object({
  company: Joi.string().trim().max(40).optional(),
  tenant: Joi.string().trim().max(40).optional(),
})

router.get(
  '/:token',
  validateParams(tokenParam),
  validateQuery(companyQuery),
  async (req, res) => {
    try {
      const tenant = normalizeTenant(
        resolveTenantFromRequest(req, req.query.company || req.query.tenant),
      )
      if (!tenant) {
        return res.status(400).json({ success: false, message: 'Company could not be resolved.' })
      }

      const connection = await connectTenant(tenant)
      registerAllOnConnection(connection)

      return runWithTenantConnection(connection, tenant, async () => {
        const TenantShare = await PayslipShare.getTenantModel(tenant)
        const share = await TenantShare.findOne({ token: req.params.token }).lean()
        if (!share) {
          return res.status(404).json({ success: false, message: 'Payslip link not found.' })
        }
        if (share.expiresAt && new Date(share.expiresAt).getTime() <= Date.now()) {
          return res.status(404).json({ success: false, message: 'Payslip link has expired.' })
        }

        const downloadName = share.originalName || share.fileName || 'payslip.pdf'
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${String(downloadName).replace(/"/g, '')}"`,
        )
        return sendUploadedFile({
          res,
          folder: share.folder || 'payslip-shares',
          fileName: share.fileName,
          connection,
          notFoundMessage: 'Payslip file not found.',
        })
      })
    } catch (err) {
      console.error('Public payslip share error:', err)
      return res.status(500).json({ success: false, message: 'Server error.' })
    }
  },
)

module.exports = router
