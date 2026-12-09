const request = require('supertest')
const { grantUnlock } = require('../../services/hr/hrUnlockService')
const {
  upsertCredential,
} = require('../../services/hr/hrUnlockCredentialService')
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
 * Create/update tenant HR auth credentials in tenant DB context.
 */
async function seedHrAuthCredentials(tenant, {
  username = 'hr-auth-test',
  password = 'HrAuthPass!234',
  managedBy,
  isActive = true,
} = {}) {
  const connection = await connectTenant(tenant)
  return runWithTenantConnection(connection, tenant, () =>
    upsertCredential({
      username,
      password,
      managedBy: managedBy || { _id: null, name: 'Test Manager' },
      isActive,
      requirePassword: true,
      tenant,
    }),
  )
}

/**
 * Unlock via HTTP API (exercises POST /api/hr/unlock).
 */
async function unlockHrViaApi(app, {
  token,
  hrAdminUsername,
  hrAdminPassword = 'HrAuthPass!234',
}) {
  return request(app)
    .post('/api/hr/unlock')
    .set('Authorization', `Bearer ${token}`)
    .send({ hrAdminUsername, hrAdminPassword })
}

module.exports = {
  grantTestHrUnlock,
  seedHrAuthCredentials,
  unlockHrViaApi,
}
