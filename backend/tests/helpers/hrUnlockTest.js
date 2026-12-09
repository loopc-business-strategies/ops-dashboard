const request = require('supertest')
const { grantUnlock } = require('../../services/hr/hrUnlockService')
const { connectTenant } = require('../../db/tenantConnections')
const { runWithTenantConnection } = require('../../db/tenantModelProxy')

/**
 * Grant an active HR unlock session for actorUser (tenant DB context).
 */
async function grantTestHrUnlock(tenant, actorUser, approvedBy) {
  const connection = await connectTenant(tenant)
  return runWithTenantConnection(connection, tenant, () =>
    grantUnlock({
      actorUserId: actorUser._id,
      approvedBy: approvedBy || actorUser,
    }),
  )
}

/**
 * Unlock via HTTP API (exercises POST /api/hr/unlock).
 */
async function unlockHrViaApi(app, { token, adminNameOrEmail, password = 'password123' }) {
  return request(app)
    .post('/api/hr/unlock')
    .set('Authorization', `Bearer ${token}`)
    .send({ adminNameOrEmail, password })
}

module.exports = {
  grantTestHrUnlock,
  unlockHrViaApi,
}
