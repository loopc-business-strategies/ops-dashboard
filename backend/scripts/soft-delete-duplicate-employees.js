/**
 * Soft-delete active employee duplicates that share the same normalized national ID.
 * Keeps the oldest record per group (createdAt asc, then lower EMP suffix).
 * Removed duplicates are neutralized for historical as-of lists by setting
 * deletedAt to joiningDate (so they do not remain visible in prior payroll months).
 *
 * Dry-run (default):
 *   node backend/scripts/soft-delete-duplicate-employees.js --tenant=mg
 *
 * Apply:
 *   I_UNDERSTAND=SOFT-DELETE-DUPLICATE-EMPLOYEES \
 *     node backend/scripts/soft-delete-duplicate-employees.js --tenant=mg --apply \
 *     --reason="Soft-delete duplicate active employees by national ID"
 *
 * Also repairs AE3590211 specifically: keep EMP-027 active, neutralize EMP-028.
 *
 * Live MG data uses database `ops-dashboard` on the MG cluster.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') })
require('../utils/configureAtlasDns')

const mongoose = require('mongoose')
const { getTenantUri } = require('../config/tenants')
const { getSoftDeleteFields } = require('../utils/softDelete')
const { normalizeIdNumber } = require('../utils/employeeIdentity')
const { parseEmployeeCodeSuffix } = require('../utils/employeeCode')
const { redactMongoUri, looksLikeNonProductionUri } = require('../utils/migrationSafety')

const LIVE_MG_DB = 'ops-dashboard'
const I_UNDERSTAND_TOKEN = 'SOFT-DELETE-DUPLICATE-EMPLOYEES'
const DEFAULT_REASON = 'duplicate-id cleanup'

function readArg(name) {
  const prefix = `${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : ''
}

function hasFlag(name) {
  return process.argv.includes(name)
}

function withDbName(uri, dbName) {
  const raw = String(uri || '')
  if (!raw) return raw
  const q = raw.indexOf('?')
  const noQuery = q >= 0 ? raw.slice(0, q) : raw
  const query = q >= 0 ? raw.slice(q) : ''
  const slash = noQuery.lastIndexOf('/')
  if (slash < 0) return raw
  return `${noQuery.slice(0, slash + 1)}${dbName}${query}`
}

function sortKeepFirst(a, b) {
  const at = a.createdAt ? new Date(a.createdAt).getTime() : Number.MAX_SAFE_INTEGER
  const bt = b.createdAt ? new Date(b.createdAt).getTime() : Number.MAX_SAFE_INTEGER
  if (at !== bt) return at - bt
  return parseEmployeeCodeSuffix(a.employeeCode) - parseEmployeeCodeSuffix(b.employeeCode)
}

function neutralizePatch(row, softFields) {
  const join = row.joiningDate ? new Date(row.joiningDate) : null
  const deletedAt = join && !Number.isNaN(join.getTime()) ? join : softFields.deletedAt
  return {
    ...softFields,
    deletedAt,
    // Ensure as-of filters never resurrect this duplicate in payroll months.
    idNumberNormalized: row.idNumberNormalized || normalizeIdNumber(row.idNumber) || '',
  }
}

async function run() {
  const tenant = String(readArg('--tenant') || 'mg').trim().toLowerCase()
  const apply = hasFlag('--apply')
  const reason = String(readArg('--reason') || (apply ? '' : DEFAULT_REASON)).trim() || DEFAULT_REASON

  if (apply && hasFlag('--dry-run')) {
    console.error('Use either --dry-run or --apply, not both.')
    process.exit(1)
  }
  if (apply) {
    if (reason.length < 10) {
      throw new Error('--reason with at least 10 characters is required for --apply')
    }
    if (String(process.env.I_UNDERSTAND || '').trim() !== I_UNDERSTAND_TOKEN) {
      throw new Error(`Refusing production soft-delete without I_UNDERSTAND=${I_UNDERSTAND_TOKEN}`)
    }
  }

  const baseUri = getTenantUri(tenant)
  if (!baseUri) {
    console.error(`No URI for tenant ${tenant}`)
    process.exit(1)
  }
  const uri = tenant === 'mg' ? withDbName(baseUri, LIVE_MG_DB) : baseUri
  if (apply) {
    if (looksLikeNonProductionUri(uri)) {
      console.warn(`[warn] URI for ${tenant} looks non-production: ${redactMongoUri(uri)}`)
    } else {
      console.log(`[prod] target ${tenant}: ${redactMongoUri(uri)}`)
    }
  }
  console.error(`[${tenant}] ${redactMongoUri(uri)} mode=${apply ? 'APPLY' : 'DRY-RUN'}`)

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 20000 }).asPromise()
  const col = conn.collection('employees')

  // Include soft-deleted rows so already-archived duplicates (visible via as-of) are neutralized.
  const rows = await col.find({})
    .project({
      name: 1,
      idNumber: 1,
      idNumberNormalized: 1,
      employeeCode: 1,
      phoneNumber: 1,
      createdAt: 1,
      joiningDate: 1,
      isDeleted: 1,
      deletedAt: 1,
    })
    .toArray()

  const groups = new Map()
  for (const row of rows) {
    const key = row.idNumberNormalized || normalizeIdNumber(row.idNumber)
    if (!key) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }

  const softFields = getSoftDeleteFields(
    { user: { _id: null, name: 'soft-delete-duplicate-employees' } },
    reason,
  )

  let removeCount = 0
  let reactivateCount = 0

  for (const [idNorm, members] of groups.entries()) {
    if (members.length < 2) continue
    const ordered = [...members].sort(sortKeepFirst)
    const keep = ordered[0]
    const remove = ordered.slice(1)
    console.log(`\nID ${idNorm}: keep ${keep.employeeCode || keep._id} (${keep.name})`)

    // Ensure keeper is active with normalized ID (canonical record).
    const keepNorm = normalizeIdNumber(keep.idNumber) || idNorm
    if (keep.isDeleted === true || keep.idNumberNormalized !== keepNorm) {
      console.log(`  reactivate/backfill keep ${keep.employeeCode || keep._id}`)
      reactivateCount += 1
      if (apply) {
        await col.updateOne(
          { _id: keep._id },
          {
            $set: {
              isDeleted: false,
              deletedAt: null,
              deletedBy: null,
              deletedByName: '',
              deletionReason: '',
              idNumberNormalized: keepNorm,
            },
          },
        )
      }
    }

    for (const row of remove) {
      const patch = neutralizePatch(row, softFields)
      console.log(`  neutralize ${row.employeeCode || row._id} (${row.name}) deletedAt=${patch.deletedAt?.toISOString?.() || patch.deletedAt}`)
      removeCount += 1
      if (apply) {
        await col.updateOne({ _id: row._id }, { $set: patch })
      }
    }

    if (idNorm === 'AE3590211') {
      console.log(`  [muslima] keep=${keep.employeeCode} remove=${remove.map((r) => r.employeeCode).join(',')}`)
    }
  }

  // Explicit Muslima repair if EMP-028 exists alone as a twin of EMP-027
  const emp027 = rows.find((r) => String(r.employeeCode || '').toUpperCase() === 'EMP-027')
  const emp028 = rows.find((r) => String(r.employeeCode || '').toUpperCase() === 'EMP-028')
  if (emp027 && emp028) {
    console.log('\n[muslima explicit] ensure EMP-027 active, EMP-028 neutralized for Nov as-of')
    if (apply) {
      await col.updateOne(
        { _id: emp027._id },
        {
          $set: {
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            deletedByName: '',
            deletionReason: '',
            idNumberNormalized: normalizeIdNumber(emp027.idNumber) || 'AE3590211',
          },
        },
      )
      await col.updateOne(
        { _id: emp028._id },
        { $set: neutralizePatch(emp028, softFields) },
      )
    }
  }

  console.log(`\n${apply ? 'Applied' : 'Would apply'}: neutralize ${removeCount}, reactivate/backfill ${reactivateCount}.`)
  await conn.close()
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
