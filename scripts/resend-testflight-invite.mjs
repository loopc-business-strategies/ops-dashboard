/**
 * Resend App Store Connect TestFlight invite(s).
 *
 * Usage:
 *   node scripts/resend-testflight-invite.mjs --app=mg-floor --list
 *   node scripts/resend-testflight-invite.mjs --app=mg-floor --email=user@example.com
 *   node scripts/resend-testflight-invite.mjs --app=nexa --email=user@example.com
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const ascEnvPath = path.join(root, 'credentials', 'apple', 'asc.env')
const keyPath = path.join(root, 'credentials', 'apple', 'AuthKey_744D6GFXZ9.p8')

function readAscEnv() {
  const raw = fs.readFileSync(ascEnvPath, 'utf8')
  const out = {}
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([^=]+)=(.*)$/)
    if (m) out[m[1].trim()] = m[2].trim()
  }
  return out
}

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : ''
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`)
}

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

function makeJwt({ issuerId, keyId, privateKeyPem }) {
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' }
  const payload = {
    iss: issuerId,
    iat: now,
    exp: now + 15 * 60,
    aud: 'appstoreconnect-v1',
  }
  const encHeader = b64url(JSON.stringify(header))
  const encPayload = b64url(JSON.stringify(payload))
  const data = `${encHeader}.${encPayload}`
  const signer = crypto.createSign('SHA256')
  signer.update(data)
  signer.end()
  // ASC expects IEEE-P1363 (r||s) signature, not DER
  const der = signer.sign(privateKeyPem)
  const ieee = derToJose(der)
  return `${data}.${ieee.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')}`
}

function derToJose(der) {
  // Minimal DER ECDSA decode → r||s (32+32 for P-256)
  let offset = 0
  if (der[offset++] !== 0x30) throw new Error('Bad DER')
  const seqLen = der[offset++]
  void seqLen
  if (der[offset++] !== 0x02) throw new Error('Bad DER r')
  let rLen = der[offset++]
  let r = der.subarray(offset, offset + rLen)
  offset += rLen
  if (der[offset++] !== 0x02) throw new Error('Bad DER s')
  let sLen = der[offset++]
  let s = der.subarray(offset, offset + sLen)
  // strip leading zeros / pad to 32
  while (r.length > 32 && r[0] === 0) r = r.subarray(1)
  while (s.length > 32 && s[0] === 0) s = s.subarray(1)
  const out = Buffer.alloc(64)
  r.copy(out, 32 - r.length)
  s.copy(out, 64 - s.length)
  return out
}

async function asc(token, method, urlPath, body) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* */ }
  if (!res.ok) {
    const err = new Error(`ASC ${method} ${urlPath} → ${res.status}`)
    err.status = res.status
    err.body = json || text
    throw err
  }
  return json
}

async function main() {
  const appKey = (arg('app') || 'mg-floor').toLowerCase()
  const email = String(arg('email') || '').trim().toLowerCase()
  const listOnly = hasFlag('list')
  const env = readAscEnv()
  const appId = appKey === 'nexa' ? env.nexaAscAppId : env.mgFloorAscAppId
  const appLabel = appKey === 'nexa' ? 'Nexa' : 'MG Floor'
  if (!appId) throw new Error(`Unknown app ${appKey}`)

  const privateKeyPem = fs.readFileSync(keyPath, 'utf8')
  const token = makeJwt({
    issuerId: env.issuerId,
    keyId: env.keyId,
    privateKeyPem,
  })

  console.log(`App: ${appLabel} (${appId})`)

  // Beta groups for app (then testers per group — app→betaTesters GET is often forbidden)
  const groups = await asc(token, 'GET', `/v1/apps/${appId}/betaGroups?limit=50`)
  const groupList = (groups?.data || []).map((g) => ({
    id: g.id,
    name: g.attributes?.name,
    isInternal: g.attributes?.isInternalGroup,
  }))
  console.log(`Beta groups: ${groupList.length}`)
  for (const g of groupList) console.log(` - ${g.name} (${g.isInternal ? 'internal' : 'external'}) ${g.id}`)

  const peopleById = new Map()
  for (const g of groupList) {
    try {
      const testers = await asc(
        token,
        'GET',
        `/v1/betaGroups/${g.id}/betaTesters?limit=200&fields[betaTesters]=email,firstName,lastName,inviteType,state`,
      )
      for (const t of testers?.data || []) {
        peopleById.set(t.id, {
          id: t.id,
          email: String(t.attributes?.email || '').toLowerCase(),
          name: `${t.attributes?.firstName || ''} ${t.attributes?.lastName || ''}`.trim(),
          state: t.attributes?.state,
          inviteType: t.attributes?.inviteType,
          group: g.name,
        })
      }
    } catch (e) {
      console.warn(`Could not list testers for group ${g.name}:`, e.body?.errors?.[0]?.detail || e.message)
    }
  }

  // Also try global betaTesters filter by email when resending
  const people = [...peopleById.values()]
  console.log(`Beta testers found: ${people.length}`)
  for (const p of people) {
    console.log(` - ${p.email || '(no email)'} | ${p.state || '-'} | ${p.group || '-'} | ${p.id}`)
  }

  if (listOnly) return
  if (!email) {
    console.error('\nPass --email=someone@domain.com to resend, or --list')
    process.exit(1)
  }

  let tester = people.find((p) => p.email === email)
  if (!tester) {
    // Search all beta testers by email
    try {
      const filtered = await asc(
        token,
        'GET',
        `/v1/betaTesters?filter[email]=${encodeURIComponent(email)}&limit=10`,
      )
      const hit = filtered?.data?.[0]
      if (hit) {
        tester = {
          id: hit.id,
          email,
          state: hit.attributes?.state,
          inviteType: hit.attributes?.inviteType,
        }
        console.log(`Found existing tester via email filter: ${tester.id}`)
      }
    } catch (e) {
      console.warn('Email filter lookup failed:', e.body?.errors?.[0]?.detail || e.message)
    }
  }

  // Prefer first external group, else first internal
  const targetGroup = groupList.find((g) => !g.isInternal) || groupList[0]
  if (!targetGroup) throw new Error('No beta groups on this app — create Internal Testing group in App Store Connect first')

  if (!tester) {
    console.log(`\nTester ${email} not found — creating beta tester…`)
    // ASC no longer allows apps on CREATE; attach via betaGroups instead
    const created = await asc(token, 'POST', '/v1/betaTesters', {
      data: {
        type: 'betaTesters',
        attributes: { email },
        relationships: {
          betaGroups: { data: [{ type: 'betaGroups', id: targetGroup.id }] },
        },
      },
    })
    tester = {
      id: created.data.id,
      email,
      state: created.data.attributes?.state,
      inviteType: created.data.attributes?.inviteType,
    }
    console.log(`Created tester ${tester.id} in "${targetGroup.name}"`)
  } else {
    // Ensure membership (triggers invite for many setups)
    try {
      await asc(token, 'POST', `/v1/betaGroups/${targetGroup.id}/relationships/betaTesters`, {
        data: [{ type: 'betaTesters', id: tester.id }],
      })
      console.log(`Added ${email} to group "${targetGroup.name}"`)
    } catch (e) {
      if (e.status === 409) console.log(`Already in group "${targetGroup.name}"`)
      else console.warn('Add to group:', e.body || e.message)
    }
  }

  // Explicit invitation resend
  try {
    await asc(token, 'POST', '/v1/betaTesterInvitations', {
      data: {
        type: 'betaTesterInvitations',
        relationships: {
          app: { data: { type: 'apps', id: appId } },
          betaTester: { data: { type: 'betaTesters', id: tester.id } },
        },
      },
    })
    console.log(`\nResent TestFlight invitation to ${email} for ${appLabel}.`)
    console.log('Ask them to open the new email (old link stays invalid).')
  } catch (e) {
    console.error('\nInvitation API failed:', JSON.stringify(e.body || e.message, null, 2))
    console.error('If they were already invited, remove+re-add in App Store Connect → TestFlight → Testers, or use a fresh email.')
    process.exit(1)
  }
}

main().catch((e) => {
  console.error(e.body || e)
  process.exit(1)
})
