/* eslint-disable no-console */
const fs = require('fs')
const path = require('path')
const {
  getTenantSmokeCredentials,
  listTenantSmokeCredentialCandidates,
} = require('./smoke-credentials')
const {
  isProductionAlloyMixApiBase,
  isStagingAlloyMixMutateContext,
  pickVaultMixForRoundTrip,
} = require('./lib/alloyMixSmokeMutate.cjs')
const TENANTS = Object.keys(
  JSON.parse(fs.readFileSync(path.join(__dirname, '../shared/tenant-catalog.json'), 'utf8')).tenants || {},
).sort()

const BASE_DOMAIN = process.env.SMOKE_BASE_DOMAIN || 'loopcstrategies.com'
const API_BASE = (process.env.SMOKE_API_BASE || `https://api.${BASE_DOMAIN}`).replace(/\/$/, '')
const VERCEL_HOSTS = (process.env.SMOKE_VERCEL_HOSTS || TENANTS.map((tenant) => `${tenant}.${BASE_DOMAIN}`).join(','))
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean)
const SMOKE_SKIP_FRONTEND = String(process.env.SMOKE_SKIP_FRONTEND || '').trim().toLowerCase() === 'true'
const SMOKE_ENV_LABEL = process.env.SMOKE_ENV_LABEL || 'Production'
const RAILWAY_READINESS_URL = process.env.SMOKE_RAILWAY_READINESS_URL || process.env.SMOKE_RAILWAY_HEALTH_URL || `${API_BASE}/api/ready`
const SMOKE_AUTH_TOKEN = String(process.env.SMOKE_AUTH_TOKEN || '').trim()
const SMOKE_SESSION_COOKIE = String(process.env.SMOKE_SESSION_COOKIE || '').trim()
const SMOKE_AUTH_NAME = String(process.env.SMOKE_AUTH_NAME || '').trim()
const SMOKE_AUTH_PASSWORD = String(process.env.SMOKE_AUTH_PASSWORD || '').trim()
const SMOKE_VERCEL_PROTECTION_BYPASS = String(
  process.env.SMOKE_VERCEL_PROTECTION_BYPASS || process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '',
).trim()
const smokeAuthExplicit = String(process.env.SMOKE_REQUIRE_AUTH || '').trim().toLowerCase()
const SMOKE_REQUIRE_AUTH = smokeAuthExplicit !== 'false'
const SMOKE_REQUIRE_REPORTS = String(process.env.SMOKE_REQUIRE_REPORTS || '').trim().toLowerCase() === 'true'
const SMOKE_REQUIRE_REDIS = String(process.env.SMOKE_REQUIRE_REDIS || 'true').trim().toLowerCase() !== 'false'
/** Opt-in mutate: vault → melting → vault round-trip (staging only; never production API). */
const SMOKE_ALLOY_MIX_MUTATE = String(process.env.SMOKE_ALLOY_MIX_MUTATE || '').trim().toLowerCase() === 'true'

function vercelProtectionHeaders() {
  if (!SMOKE_VERCEL_PROTECTION_BYPASS) return {}
  return { 'x-vercel-protection-bypass': SMOKE_VERCEL_PROTECTION_BYPASS }
}

function isVercelPreviewHost(host) {
  return /\.vercel\.app$/i.test(String(host || '').trim())
}

function assertSmokeAuthConfigured() {
  if (!SMOKE_REQUIRE_AUTH) return

  if (SMOKE_AUTH_TOKEN || SMOKE_SESSION_COOKIE) return

  const missingTenants = TENANTS.filter((tenant) => !getTenantSmokeCredentials(tenant))
  const blocking = missingTenants.filter((tenant) => tenant !== 'vb')
  if (blocking.length) {
    const tenantVars = blocking
      .map((tenant) => `SMOKE_AUTH_NAME_${tenant.toUpperCase()} / SMOKE_AUTH_PASSWORD_${tenant.toUpperCase()}`)
      .join(', ')
    throw new Error(
      `SMOKE_REQUIRE_AUTH=true but ERP smoke credentials are missing for: ${blocking.join(', ')}. `
      + `Set shared SMOKE_AUTH_NAME/SMOKE_AUTH_PASSWORD or per-tenant vars (${tenantVars}).`
    )
  }
}
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || 20000)
const SMOKE_429_RETRIES = Number(process.env.SMOKE_429_RETRIES || 3)
const SMOKE_429_RETRY_CAP_MS = Number(process.env.SMOKE_429_RETRY_CAP_MS || 60000)

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function retryAfterMs(response) {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
    return Math.min(Number(retryAfter.trim()) * 1000, SMOKE_429_RETRY_CAP_MS)
  }
  const reset = response.headers.get('ratelimit-reset')
  if (reset && /^\d+$/.test(reset.trim())) {
    return Math.min(Number(reset.trim()) * 1000, SMOKE_429_RETRY_CAP_MS)
  }
  return Math.min(5000, SMOKE_429_RETRY_CAP_MS)
}

async function fetchOnceWithTimeout(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function fetchWithTimeout(url, options = {}) {
  let attempt = 0
  while (true) {
    const response = await fetchOnceWithTimeout(url, options)
    if (response.status !== 429 || attempt >= SMOKE_429_RETRIES) {
      return response
    }
    attempt += 1
    const waitMs = retryAfterMs(response)
    console.warn(`smoke 429 on ${url} — retry ${attempt}/${SMOKE_429_RETRIES} in ${waitMs}ms`)
    await sleep(waitMs)
  }
}

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    return { name, ok: true, ms: Date.now() - started, detail }
  } catch (error) {
    return { name, ok: false, ms: Date.now() - started, error: error.message || String(error) }
  }
}

async function verifyPortalHost(host) {
  const url = `https://${host}/login`
  const response = await fetchWithTimeout(url, { headers: vercelProtectionHeaders() })
  const body = await response.text()
  const hasAppShell = /id="root"/i.test(body) || /<title>\s*Ops Dashboard\s*<\/title>/i.test(body)
  if (!response.ok || !hasAppShell) {
    if (response.status === 401 && isVercelPreviewHost(host) && !SMOKE_VERCEL_PROTECTION_BYPASS) {
      throw new Error(
        `${url} returned 401 — Vercel Deployment Protection is enabled for preview deployments. `
        + 'Create a Protection Bypass for Automation secret in Vercel (Project → Settings → Deployment Protection) '
        + 'and set SMOKE_VERCEL_PROTECTION_BYPASS, or disable preview protection for this project.',
      )
    }
    throw new Error(`${url} returned ${response.status} without app shell`)
  }
  return `${response.status} ${url}`
}

async function verifyRailwayReadiness(tenant) {
  const response = await fetchWithTimeout(RAILWAY_READINESS_URL, {
    headers: {
      'x-tenant': tenant,
      'x-company': tenant,
    },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.ready !== true) {
    throw new Error(`${RAILWAY_READINESS_URL} returned ${response.status}`)
  }

  const checks = body.checks || {}
  if (SMOKE_REQUIRE_REDIS) {
    if (checks.redisRequired !== true) {
      throw new Error(
        `${RAILWAY_READINESS_URL} redisRequired=${checks.redisRequired} `
        + '(expected true — set REQUIRE_REDIS=true or EXPECTED_REPLICAS>1 on the API)',
      )
    }
    if (checks.redisReady !== true) {
      throw new Error(
        `${RAILWAY_READINESS_URL} redisReady=${checks.redisReady} `
        + '(expected true when Redis is required)',
      )
    }
    if (checks.socketIoRedisAdapter !== true) {
      throw new Error(
        `${RAILWAY_READINESS_URL} socketIoRedisAdapter=${checks.socketIoRedisAdapter} `
        + '(expected true for multi-replica Socket.IO fan-out)',
      )
    }
  }

  const sha = String(body?.build?.sha || body?.backend?.sha || body?.commit || 'unknown').slice(0, 7)
  const redisDetail = SMOKE_REQUIRE_REDIS
    ? ` redis=required+ready+adapter`
    : ''
  return `${response.status} build=${sha}${redisDetail}`
}

async function verifyTenantAuthPath(tenant) {
  const response = await fetchWithTimeout(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tenant': tenant,
      'x-company': tenant,
    },
    body: JSON.stringify({
      company: tenant,
      name: '__smoke_invalid__',
      password: '__smoke_invalid__',
    }),
  })
  const body = await response.json().catch(() => ({}))
  if (response.status !== 401 || !/invalid credentials/i.test(String(body.message || ''))) {
    throw new Error(`auth route returned ${response.status}: ${body.message || 'unexpected response'}`)
  }
  return `${response.status} invalid-login probe`
}

function isInvalidCredentialsLogin(status, body) {
  if (Number(status) !== 401) return false
  const message = String(body?.message || '')
  return /invalid credentials/i.test(message)
}

function isSmokeLoginCredentialsRejected(err) {
  return /invalid credentials/i.test(String(err?.message || ''))
}

function cookieHeaderFromResponse(response) {
  const rawSetCookie = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean)

  return rawSetCookie
    .flatMap((value) => String(value || '').split(/,(?=\s*[^;,=\s]+=[^;,]+)/))
    .map((value) => value.split(';')[0].trim())
    .filter(Boolean)
    .join('; ')
}

async function attemptSmokeLogin(tenant, credentials) {
  const response = await fetchWithTimeout(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tenant': tenant,
      'x-company': tenant,
    },
    body: JSON.stringify({
      company: tenant,
      name: credentials.name,
      password: credentials.password,
    }),
  })
  const body = await response.json().catch(() => ({}))
  return { response, body }
}

async function loginForSmoke(tenant) {
  const candidates = listTenantSmokeCredentialCandidates(tenant)
  if (!candidates.length) return null

  const tried = []
  let lastError = null

  for (const credentials of candidates) {
    tried.push(credentials.source)
    const { response, body } = await attemptSmokeLogin(tenant, credentials)
    if (response.ok && body.success === true) {
      const cookie = cookieHeaderFromResponse(response)
      const csrfToken = String(body.csrfToken || response.headers.get('x-csrf-token') || '').trim()
      if (!cookie) throw new Error('smoke login did not return a session cookie')
      return { cookie, csrfToken, source: credentials.source }
    }

    lastError = `smoke login returned ${response.status}: ${body.message || 'unexpected response'}`
    if (isInvalidCredentialsLogin(response.status, body) && tried.length < candidates.length) {
      continue
    }
    break
  }

  const sources = tried.join(' then ')
  throw new Error(
    `${lastError || 'smoke login failed'} `
    + `(tried ${sources} for ${String(tenant).toLowerCase()})`,
  )
}

async function verifyTenantReadOnlyErpPath(tenant) {
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !getTenantSmokeCredentials(tenant)) {
    return `skipped: no smoke login for ${tenant} (set SMOKE_AUTH_NAME_${String(tenant).toUpperCase()})`
  }
  let smokeSession = null
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE) {
    try {
      smokeSession = await loginForSmoke(tenant)
    } catch (err) {
      if (isSmokeLoginCredentialsRejected(err)) {
        return `skipped: smoke login credentials rejected for ${tenant}`
      }
      throw err
    }
  }

  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !smokeSession) {
    throw new Error(
      `authenticated ERP probe requires credentials for ${tenant}. `
      + 'Set SMOKE_AUTH_TOKEN, SMOKE_SESSION_COOKIE, or SMOKE_AUTH_NAME/SMOKE_AUTH_PASSWORD '
      + `(or SMOKE_AUTH_NAME_${tenant.toUpperCase()}/SMOKE_AUTH_PASSWORD_${tenant.toUpperCase()}).`
    )
  }

  const headers = {
    'x-tenant': tenant,
    'x-company': tenant,
  }
  if (SMOKE_AUTH_TOKEN) headers.authorization = `Bearer ${SMOKE_AUTH_TOKEN}`
  if (SMOKE_SESSION_COOKIE || smokeSession?.cookie) headers.cookie = SMOKE_SESSION_COOKIE || smokeSession.cookie
  if (smokeSession?.csrfToken) headers['x-csrf-token'] = smokeSession.csrfToken

  const response = await fetchWithTimeout(`${API_BASE}/api/erp-accounting/transactions?limit=1`, { headers })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success !== true) {
    throw new Error(`ERP read-only route returned ${response.status}: ${body.message || 'unexpected response'}`)
  }
  return `${response.status} transactions read-only probe`
}

async function verifyCsrfAuthShape(tenant) {
  const response = await fetchWithTimeout(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tenant': tenant,
      'x-company': tenant,
    },
    body: JSON.stringify({
      company: tenant,
      name: '__smoke_invalid__',
      password: '__smoke_invalid__',
    }),
  })
  const body = await response.json().catch(() => ({}))
  const message = String(body.message || '')
  if (/csrf validation failed/i.test(message)) {
    throw new Error('login path was unexpectedly blocked by CSRF validation')
  }
  if (response.status !== 401) {
    throw new Error(`login shape returned ${response.status}: ${message || 'unexpected response'}`)
  }
  return `${response.status} csrf/auth bypass shape`
}

async function buildTenantSmokeHeaders(tenant) {
  let smokeSession = null
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE) {
    try {
      smokeSession = await loginForSmoke(tenant)
    } catch (err) {
      if (isSmokeLoginCredentialsRejected(err)) return null
      throw err
    }
  }
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !smokeSession) {
    return null
  }

  const headers = {
    'x-tenant': tenant,
    'x-company': tenant,
  }
  if (SMOKE_AUTH_TOKEN) headers.authorization = `Bearer ${SMOKE_AUTH_TOKEN}`
  if (SMOKE_SESSION_COOKIE || smokeSession?.cookie) headers.cookie = SMOKE_SESSION_COOKIE || smokeSession.cookie
  if (smokeSession?.csrfToken) headers['x-csrf-token'] = smokeSession.csrfToken
  return headers
}

async function verifyTenantMetalRatesLive(tenant) {
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !getTenantSmokeCredentials(tenant)) {
    return `skipped: no smoke login for ${tenant} (set SMOKE_AUTH_NAME_${String(tenant).toUpperCase()})`
  }
  const headers = await buildTenantSmokeHeaders(tenant)
  if (!headers) {
    return `skipped: smoke login credentials rejected for ${tenant}`
  }

  const response = await fetchWithTimeout(`${API_BASE}/api/erp-accounting/metal-rates/live`, { headers })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success !== true) {
    throw new Error(`metal-rates/live returned ${response.status}: ${body.message || 'unexpected response'}`)
  }
  const rates = body.rates || {}
  const gold = Number(rates.goldPrice || rates.sourceGoldPrice || 0)
  const silver = Number(rates.silverPrice || rates.sourceSilverPrice || 0)
  if (gold <= 0 || silver <= 0) {
    throw new Error(`metal-rates/live returned non-positive prices (gold=${gold}, silver=${silver})`)
  }
  return `${response.status} live=${Boolean(body.live)} gold=${gold.toFixed(2)}`
}

async function verifyTenantExpenseRegister(tenant) {
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !getTenantSmokeCredentials(tenant)) {
    return `skipped: no smoke login for ${tenant} (set SMOKE_AUTH_NAME_${String(tenant).toUpperCase()})`
  }
  const headers = await buildTenantSmokeHeaders(tenant)
  if (!headers) {
    return `skipped: smoke login credentials rejected for ${tenant}`
  }

  const response = await fetchWithTimeout(`${API_BASE}/api/erp-accounting/reports/expense-register?limit=5`, { headers })
  const body = await response.json().catch(() => ({}))

  // Operational smoke users often lack finance/super_admin reports access.
  // Soft-skip 403 unless SMOKE_REQUIRE_REPORTS=true (finance/super_admin accounts).
  if (response.status === 403 && !SMOKE_REQUIRE_REPORTS) {
    return 'skipped: smoke user lacks reports/accounts (set SMOKE_REQUIRE_REPORTS=true to hard-fail)'
  }

  if (!response.ok || body.success !== true) {
    throw new Error(`expense-register returned ${response.status}: ${body.message || 'unexpected response'}`)
  }
  if (!Array.isArray(body.items)) {
    throw new Error('expense-register response missing items array')
  }
  return `${response.status} items=${body.items.length} total=${body.total ?? body.items.length}`
}

function alloyMixMutateEnabled() {
  return isStagingAlloyMixMutateContext({
    apiBase: API_BASE,
    envLabel: SMOKE_ENV_LABEL,
    mutate: SMOKE_ALLOY_MIX_MUTATE,
  })
}

/** Read-only MG Gold Alloy ↔ Floor bridge probe (list open mix jobs). */
async function verifyTenantAlloyMixJobs(tenant) {
  if (String(tenant).toLowerCase() !== 'mg') {
    return 'skipped: alloy-mix jobs probe is MG-only'
  }
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !getTenantSmokeCredentials(tenant)) {
    return `skipped: no smoke login for ${tenant} (set SMOKE_AUTH_NAME_${String(tenant).toUpperCase()})`
  }
  const headers = await buildTenantSmokeHeaders(tenant)
  if (!headers) {
    return `skipped: smoke login credentials rejected for ${tenant}`
  }

  const response = await fetchWithTimeout(
    `${API_BASE}/api/erp-accounting/inventory/alloy-mix/jobs?department=vault_room`,
    { headers },
  )
  const body = await response.json().catch(() => ({}))
  if (response.status === 403) {
    return 'skipped: smoke user lacks inventory read for alloy-mix jobs'
  }
  if (!response.ok || body.success !== true) {
    throw new Error(`alloy-mix/jobs returned ${response.status}: ${body.message || 'unexpected response'}`)
  }
  if (!Array.isArray(body.jobs)) {
    throw new Error('alloy-mix/jobs response missing jobs array')
  }
  return `${response.status} jobs=${body.jobs.length}`
}

/**
 * Staging-only mutate: full allocate vault → melting → vault on an existing open vault job.
 * Soft-skips when mutate is off, no suitable job, or missing write permission.
 * Always returns the job to vault_room when the outbound allocate succeeded.
 */
async function verifyTenantAlloyMixAllocateRoundTrip(tenant) {
  if (String(tenant).toLowerCase() !== 'mg') {
    return 'skipped: alloy-mix allocate mutate is MG-only'
  }
  if (isProductionAlloyMixApiBase(API_BASE)) {
    return 'skipped: alloy-mix allocate mutate blocked on production API'
  }
  if (!alloyMixMutateEnabled()) {
    return 'skipped: set SMOKE_ALLOY_MIX_MUTATE=true on staging (non-prod API)'
  }
  if (!SMOKE_AUTH_TOKEN && !SMOKE_SESSION_COOKIE && !getTenantSmokeCredentials(tenant)) {
    return `skipped: no smoke login for ${tenant}`
  }

  const headers = await buildTenantSmokeHeaders(tenant)
  if (!headers) {
    return `skipped: smoke login credentials rejected for ${tenant}`
  }
  const jsonHeaders = {
    ...headers,
    'content-type': 'application/json',
  }

  const listRes = await fetchWithTimeout(
    `${API_BASE}/api/erp-accounting/inventory/alloy-mix/jobs?department=vault_room`,
    { headers },
  )
  const listBody = await listRes.json().catch(() => ({}))
  if (listRes.status === 403) {
    return 'skipped: smoke user lacks inventory read for alloy-mix jobs'
  }
  if (!listRes.ok || listBody.success !== true || !Array.isArray(listBody.jobs)) {
    throw new Error(`alloy-mix/jobs returned ${listRes.status}: ${listBody.message || 'unexpected response'}`)
  }

  const job = pickVaultMixForRoundTrip(listBody.jobs)
  if (!job) {
    return 'skipped: no open vault mix safe to allocate (post mix in ERP Gold Alloy first)'
  }

  const allocateUrl = `${API_BASE}/api/erp-accounting/inventory/alloy-mix/jobs/${encodeURIComponent(job.id)}/allocate`
  let movedOffVault = false
  try {
    const outRes = await fetchWithTimeout(allocateUrl, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ toDepartment: 'melting', note: 'staging-smoke allocate round-trip' }),
    })
    const outBody = await outRes.json().catch(() => ({}))
    if (outRes.status === 403) {
      return 'skipped: smoke user lacks inventory write for alloy-mix allocate'
    }
    if (!outRes.ok || outBody.success !== true) {
      throw new Error(`allocate→melting returned ${outRes.status}: ${outBody.message || 'unexpected response'}`)
    }
    movedOffVault = true
    if (String(outBody.job?.currentDepartment || '').toLowerCase() !== 'melting') {
      throw new Error(`allocate→melting left department=${outBody.job?.currentDepartment || '?'}`)
    }

    const backRes = await fetchWithTimeout(allocateUrl, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ toDepartment: 'vault_room', note: 'staging-smoke allocate teardown' }),
    })
    const backBody = await backRes.json().catch(() => ({}))
    if (!backRes.ok || backBody.success !== true) {
      throw new Error(`allocate→vault returned ${backRes.status}: ${backBody.message || 'unexpected response'}`)
    }
    if (String(backBody.job?.currentDepartment || '').toLowerCase() !== 'vault_room') {
      throw new Error(`allocate→vault left department=${backBody.job?.currentDepartment || '?'}`)
    }
    movedOffVault = false
    return `ok round-trip ${job.mixCode || job.id} vault→melting→vault`
  } finally {
    if (movedOffVault) {
      try {
        await fetchWithTimeout(allocateUrl, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ toDepartment: 'vault_room', note: 'staging-smoke allocate emergency teardown' }),
        })
      } catch {
        // Best-effort restore; original error already thrown above.
      }
    }
  }
}

async function run() {
  console.log(`${SMOKE_ENV_LABEL} smoke report`)
  console.log(`API: ${API_BASE}`)
  console.log(`Railway readiness: ${RAILWAY_READINESS_URL}`)
  console.log(`Vercel hosts: ${SMOKE_SKIP_FRONTEND ? 'skipped' : VERCEL_HOSTS.join(', ')}`)
  if (!SMOKE_SKIP_FRONTEND && VERCEL_HOSTS.some(isVercelPreviewHost)) {
    console.log(`Vercel preview bypass: ${SMOKE_VERCEL_PROTECTION_BYPASS ? 'configured' : 'missing'}`)
  }
  console.log(`ERP auth required: ${SMOKE_REQUIRE_AUTH ? 'yes' : 'no'}`)
  console.log(`Redis required on /api/ready: ${SMOKE_REQUIRE_REDIS ? 'yes' : 'no'}`)
  console.log(`Reports probe hard-fail: ${SMOKE_REQUIRE_REPORTS ? 'yes' : 'no (403 soft-skip)'}`)
  console.log(
    `Alloy-mix allocate mutate: ${
      SMOKE_ALLOY_MIX_MUTATE
        ? (alloyMixMutateEnabled() ? 'enabled (staging)' : 'flag set but not staging context')
        : 'off'
    }`,
  )

  assertSmokeAuthConfigured()

  const checks = []
  if (!SMOKE_SKIP_FRONTEND) {
    for (const host of VERCEL_HOSTS) {
      checks.push(check(`vercel:${host}`, () => verifyPortalHost(host)))
    }
  }
  for (const tenant of TENANTS) {
    checks.push(check(`railway:${tenant}:ready`, () => verifyRailwayReadiness(tenant)))
    checks.push(check(`railway:${tenant}:auth-routing`, () => verifyTenantAuthPath(tenant)))
    checks.push(check(`railway:${tenant}:csrf-auth-shape`, () => verifyCsrfAuthShape(tenant)))
    if (SMOKE_REQUIRE_AUTH) {
      checks.push(check(`railway:${tenant}:erp-readonly`, () => verifyTenantReadOnlyErpPath(tenant)))
      checks.push(check(`railway:${tenant}:metal-rates-live`, () => verifyTenantMetalRatesLive(tenant)))
      checks.push(check(`railway:${tenant}:expense-register`, () => verifyTenantExpenseRegister(tenant)))
      checks.push(check(`railway:${tenant}:alloy-mix-jobs`, () => verifyTenantAlloyMixJobs(tenant)))
    }
    // Mutate is independently gated (flag + non-prod); soft-skips without creds / open vault mix.
    if (SMOKE_ALLOY_MIX_MUTATE || SMOKE_REQUIRE_AUTH) {
      checks.push(check(
        `railway:${tenant}:alloy-mix-allocate-roundtrip`,
        () => verifyTenantAlloyMixAllocateRoundTrip(tenant),
      ))
    }
  }

  const results = await Promise.all(checks)
  for (const result of results) {
    const marker = result.ok ? 'OK ' : 'FAIL'
    const detail = result.ok ? result.detail : result.error
    console.log(`${marker} ${result.name} (${result.ms}ms) ${detail}`)
  }

  const failures = results.filter((result) => !result.ok)
  if (failures.length) {
    console.error(`${SMOKE_ENV_LABEL} smoke failed: ${failures.length}/${results.length} checks failed.`)
    process.exit(1)
  }

  console.log(`${SMOKE_ENV_LABEL} smoke passed: ${results.length}/${results.length} checks OK.`)
}

run().catch((error) => {
  console.error(error.message || error)
  process.exit(1)
})
