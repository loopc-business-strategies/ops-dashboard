const { respondRouteError } = require('../../utils/routeErrorHelpers')
const { auditLog } = require('../../middleware/audit')

const mongoose = require('mongoose')
const { requireDestructiveAdminGuard } = require('../../middleware/destructiveAction')
const {
  shouldSuppressSpotMetalMtmForAccountEnquiry,
  computeBookedUnfixedRevaluationFromStatementRows,
} = require('../../services/erpAccounting/metalMarginPolicy')
const {
  _isUnfixedFixingType,
  accumulateUnfixedMetalFromTransactions,
  accumulateDirectDealMetalForCustomer,
  resolveDirectDealLineDisplayWeight,
  resolveDirectDealLineMetalCode,
  resolveUnfixedVoucherWeightSign,
} = require('../../services/erpAccounting/metalPositionPolicy')
const {
  summarizeVoucherFixingState,
  calculateUnfixedPremiumAmount,
  resolveUnfixedIndicativeAmountInBase,
  resolveOpenUnfixedVoucherAmount,
} = require('../../services/erpAccounting/voucherFixingService')
const { resolveTransferSignedPureWeight } = require('../../utils/metalStockVoucherTypes')
const { resolveRequestTenantKey } = require('../../config/tenants')
const { enquiryCache, summaryAccountsCache } = require('../../utils/erpReadCaches')
const { createServerTiming } = require('../../utils/serverTiming')
const { _getOutstandingMapForAccounts } = require('../../utils/ledgerBalanceBatch')
const { resolveStatementRowOriginalAmount } = require('../../services/erpAccounting/statementOriginalAmount')
const METAL_TRANSFER_LEDGER_TYPES = ['metal_receipt', 'metal_payment']

function accountsTenantKey(req) {
  return resolveRequestTenantKey(req)
}

/** Never share enquiry/summary cache under unresolved tenant key. */
function canCacheAccountsRead(tenantKey) {
  const key = String(tenantKey || '').trim()
  return Boolean(key) && key !== 'default'
}

function hydrateLedgerAccountRefs(entries = [], accountById = new Map()) {
  return entries.map((entry) => {
    const debitRaw = entry?.debitAccountId
    const creditRaw = entry?.creditAccountId
    const debitId = String(debitRaw?._id || debitRaw || '')
    const creditId = String(creditRaw?._id || creditRaw || '')
    const debitAcc = debitId ? accountById.get(debitId) : null
    const creditAcc = creditId ? accountById.get(creditId) : null
    return {
      ...entry,
      debitAccountId: debitAcc
        ? { _id: debitAcc._id, accountCode: debitAcc.accountCode, accountName: debitAcc.accountName }
        : debitRaw,
      creditAccountId: creditAcc
        ? { _id: creditAcc._id, accountCode: creditAcc.accountCode, accountName: creditAcc.accountName }
        : creditRaw,
    }
  })
}

function parseEnquiryStartDate(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00.000Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseEnquiryEndDate(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T23:59:59.999Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  parsed.setUTCHours(23, 59, 59, 999)
  return parsed
}

function statementEntryDate(value) {
  const parsed = value ? new Date(value) : null
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null
}

function registerAccountsRoutes(deps) {
  const {
    router,
    protect,
    validateBody,
    validateParams,
    accountCreateSchema,
    accountPatchSchema,
    idParam,
    Ledger,
    ChartOfAccount,
    AccountMapping,
    Currency,
    InventoryItem,
    Vendor,
    Transaction,
    DirectDeal,
    Customer,
    BASE_CURRENCY_CODE,
    DEFAULT_METAL_RATES,
    toMoney,
    parsePagination,
    getValuationMetalRate,
    getAccountSummaryScope,
    validateAccountParentAssignment,
    _canViewAccounts,
    canViewAccountSummary,
    canReadErpReferenceData,
    canManageAccounts,
    isSuperAdmin,
  } = deps

router.get('/accounts', protect, async (req, res) => {
  try {
    const isSummaryScope = String(req.query.scope || '').trim().toLowerCase() === 'summary'
    if (!canReadErpReferenceData(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden' })
    }
    const summaryMaxLimit = 500
    const searchMaxLimit = 50
    const searchQ = String(req.query.q || req.query.search || '').trim()
    const defaultLimit = searchQ ? 30 : 50
    const maxLimit = searchQ ? searchMaxLimit : (isSummaryScope ? summaryMaxLimit : 5000)
    const { page, limit, skip } = parsePagination(req.query, defaultLimit, maxLimit)
    const query = { isActive: true }
    if (searchQ) {
      const escaped = searchQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const rx = new RegExp(escaped, 'i')
      query.$or = [
        { accountCode: rx },
        { accountName: rx },
      ]
    }
    let summaryCacheKey = null
    if (isSummaryScope) {
      const scopedIds = await getAccountSummaryScope(req.user)
      if (Array.isArray(scopedIds)) {
        query._id = { $in: scopedIds }
      }
      if (!searchQ) {
        const tenantKey = accountsTenantKey(req)
        if (canCacheAccountsRead(tenantKey)) {
          summaryCacheKey = summaryAccountsCache.buildKey([
            tenantKey,
            req.user?._id || req.user?.id || 'user',
            'summary-accounts',
            page,
            limit,
          ])
          const cached = await summaryAccountsCache.getShared(summaryCacheKey)
          if (cached) return res.json(cached)
        }
      }
    }
    const accountQuery = ChartOfAccount.find(query)
      .select('accountCode accountName accountType openingBalance currency isActive description address trn authorizedPerson department marginPercent')
      .sort({ accountCode: 1 })
      .skip(skip)
      .limit(limit)
      .lean()
    if (!isSummaryScope) {
      accountQuery.populate('parentAccountId', 'accountName accountCode')
    }
    const [accounts, total] = await Promise.all([
      accountQuery,
      ChartOfAccount.countDocuments(query),
    ])
    const payload = { success: true, accounts, total, page, limit }
    if (summaryCacheKey) {
      await summaryAccountsCache.setShared(summaryCacheKey, payload)
    }
    res.json(payload)
  } catch (err) {
    respondRouteError(res, err, { tag: 'erp-accounting/accountsRoutes' })
  }
})

router.get('/accounts/enquiry', protect, async (req, res) => {
  try {
    if (!canViewAccountSummary(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })

    const timing = createServerTiming()
    timing.start('db')

    const accountCode = String(req.query.accountCode || '').trim()
    if (!accountCode) {
      return res.status(400).json({ success: false, message: 'Account number is required' })
    }
    const includeStatement = String(req.query.includeStatement ?? '1').trim() !== '0'
    const includeCount = String(req.query.includeCount || '').trim() === '1'
    const defaultPageLimit = includeStatement ? 40 : 0
    const rawStatementLimit = Number(req.query.statementLimit ?? defaultPageLimit)
    const statementLimit = includeStatement
      ? Math.min(Math.max(Number.isFinite(rawStatementLimit) ? rawStatementLimit : 40, 1), 500)
      : 0
    const statementStartDate = parseEnquiryStartDate(req.query.startDate)
    const statementEndDate = parseEnquiryEndDate(req.query.endDate)
    const beforeDateRaw = String(req.query.beforeDate || '').trim()
    const beforeDate = beforeDateRaw ? parseEnquiryStartDate(beforeDateRaw) : null
    const beforeId = String(req.query.beforeId || '').trim()
    const runningBalanceSeedRaw = req.query.runningBalanceSeed
    const runningBalanceSeed = runningBalanceSeedRaw === undefined || runningBalanceSeedRaw === ''
      ? null
      : Number(runningBalanceSeedRaw)

    const tenantKey = accountsTenantKey(req)
    const cacheKey = canCacheAccountsRead(tenantKey)
      ? enquiryCache.buildKey([
        tenantKey,
        req.user?._id || req.user?.id || 'user',
        'account-enquiry',
        'v3-partyFields',
        accountCode,
        includeStatement ? 'stmt' : 'summary',
        statementLimit,
        includeCount ? 'count' : 'nocount',
        beforeDate ? beforeDate.toISOString() : '',
        beforeId,
        Number.isFinite(runningBalanceSeed) ? String(runningBalanceSeed) : '',
        statementStartDate ? statementStartDate.toISOString() : '',
        statementEndDate ? statementEndDate.toISOString() : '',
      ])
      : null
    const skipEnquiryCache = String(req.query.refresh || req.query.nocache || '').trim() === '1'
    const cached = (!cacheKey || skipEnquiryCache) ? null : await enquiryCache.getShared(cacheKey)
    if (cached) {
      timing.end('db')
      timing.apply(res)
      try {
        res.setHeader('X-Enquiry-Cache', 'HIT')
        res.setHeader('X-Enquiry-Row-Count', String(cached?.statement?.entries?.length || 0))
      } catch { /* ignore */ }
      return res.json(cached)
    }

    const scopedIds = await getAccountSummaryScope(req.user)
    const accountQuery = { accountCode }
    if (Array.isArray(scopedIds)) {
      accountQuery._id = { $in: scopedIds }
    }

    const accountMatches = await ChartOfAccount.find(accountQuery)
      .select('accountCode accountName accountType openingBalance currency isActive createdAt description address department trn authorizedPerson marginPercent')
      .sort({ isActive: -1, createdAt: 1, _id: 1 })
      .lean()

    if (!accountMatches.length) {
      return res.status(404).json({ success: false, message: 'Account not found' })
    }

    const account = accountMatches.find((row) => row.isActive) || accountMatches[0]

    const relatedAccountIds = accountMatches.map((row) => row._id)
    if (account.accountCode === '1100') {
      const customerLedgerIds = await Customer.find({ isActive: true, ledgerAccountId: { $ne: null } }).distinct('ledgerAccountId')
      customerLedgerIds.forEach((id) => {
        if (id && String(id) !== String(account._id)) relatedAccountIds.push(id)
      })
    }
    // Accounts Payable (2000) rolls up vendor sub-ledgers — not Payroll Payable (2100).
    if (account.accountCode === '2000') {
      const vendorLedgerIds = await Vendor.find({ isActive: true, deletedAt: null, ledgerAccountId: { $ne: null } }).distinct('ledgerAccountId')
      vendorLedgerIds.forEach((id) => {
        if (id && String(id) !== String(account._id)) relatedAccountIds.push(id)
      })
    }

    const scopedRelatedAccountIds = Array.isArray(scopedIds)
      ? relatedAccountIds.filter((id) => scopedIds.some((scopedId) => String(scopedId) === String(id)))
      : relatedAccountIds

    const targetAccountIds = scopedRelatedAccountIds.length ? scopedRelatedAccountIds : [account._id]

    const [linkedCustomer, linkedVendor] = await Promise.all([
      Customer.findOne({ ledgerAccountId: account._id, isActive: true }).select('_id').lean(),
      Vendor.findOne({ ledgerAccountId: account._id, deletedAt: null }).select('_id').lean(),
    ])

    const transferPartyOr = [
      { 'voucherMeta.partyAccountId': account._id },
      { 'voucherMeta.partyAccountId': String(account._id) },
    ]
    const partyCode = String(account.accountCode || '').trim()
    if (partyCode) transferPartyOr.push({ 'voucherMeta.partyCode': partyCode })
    if (linkedCustomer?._id) transferPartyOr.push({ customerId: linkedCustomer._id })
    if (linkedVendor?._id) transferPartyOr.push({ vendorId: linkedVendor._id })

    const transferMetalTxs = await Transaction.find({
      isDeleted: { $ne: true },
      status: 'posted',
      type: { $in: METAL_TRANSFER_LEDGER_TYPES },
      $or: transferPartyOr,
    })
      .select('_id type date voucherMeta.vocNo voucherMeta.refNo voucherMeta.valueDate voucherMeta.lineItems voucherMeta.partyAccountId')
      .lean()

    const transferTxIds = transferMetalTxs.map((tx) => tx._id).filter(Boolean)

    const ledgerExclusionMatch = {
      isDeleted: { $ne: true },
      ...(transferTxIds.length ? { referenceId: { $nin: transferTxIds } } : {}),
      referenceType: { $nin: METAL_TRANSFER_LEDGER_TYPES },
    }

    const [debitAgg, creditAgg, latestRate, baseCurrency] = await Promise.all([
      Ledger.aggregate([
        { $match: { debitAccountId: { $in: targetAccountIds }, ...ledgerExclusionMatch } },
        { $group: { _id: null, total: { $sum: { $multiply: ['$amount', { $ifNull: ['$exchangeRate', 1] }] } } } },
      ]),
      Ledger.aggregate([
        { $match: { creditAccountId: { $in: targetAccountIds }, ...ledgerExclusionMatch } },
        { $group: { _id: null, total: { $sum: { $multiply: ['$amount', { $ifNull: ['$exchangeRate', 1] }] } } } },
      ]),
      getValuationMetalRate(),
      Currency.findOne({ baseCurrency: true, isActive: true }).select('code').lean(),
    ])

    const debitTotal = Number(debitAgg[0]?.total || 0)
    const creditTotal = Number(creditAgg[0]?.total || 0)
    const openingBalance = Number(account.openingBalance || 0)
    const netBalance = openingBalance + debitTotal - creditTotal
    const netDirection = netBalance > 0 ? 'Debit' : netBalance < 0 ? 'Credit' : 'Flat'
    const rates = latestRate
      ? {
          goldPrice: Number(latestRate.goldPrice || 0),
          silverPrice: Number(latestRate.silverPrice || 0),
          priceCurrency: latestRate.priceCurrency || 'USD',
          updatedAt: latestRate.updatedAt,
          priceSource: latestRate.priceSource || '',
          feedUpdatedAt: latestRate.feedUpdatedAt || null,
        }
      : {
          ...DEFAULT_METAL_RATES,
          updatedAt: null,
        }

    const baseCurrencyCode = String(baseCurrency?.code || BASE_CURRENCY_CODE || 'USD').toUpperCase()
    const accountCurrencyCode = String(account.currency || baseCurrencyCode).toUpperCase()
    const suppressMetalSpotMtm = shouldSuppressSpotMetalMtmForAccountEnquiry(account)
    // netBalance is already aggregated in base currency (amount * exchangeRate).
    const convertedToRateCurrency = Number(netBalance)

    // Metal position: unfixed sale/purchase + metal transfers + confirmed direct deals.
    // Fixed deals must affect value only, while unfixed deals affect metal balance.
    // Do NOT derive metal position from cash balance — that produces fabricated metal positions.
    let goldBalance = 0
    let silverBalance = 0
    let copperBalance = 0
    let cadmiumBalance = 0
    let otherBalance = 0

    const [customerMetalTxs, vendorMetalTxs] = await Promise.all([
      linkedCustomer
        ? Transaction.find({
            customerId: linkedCustomer._id,
            type: { $in: ['sale', 'purchase'] },
            status: 'posted',
            isDeleted: { $ne: true },
          }).select('type metalFixStatus voucherMeta.fixingType voucherMeta.lineItems voucherMeta.fixings').lean()
        : Promise.resolve([]),
      linkedVendor
        ? Transaction.find({
            vendorId: linkedVendor._id,
            type: { $in: ['sale', 'purchase'] },
            status: 'posted',
            isDeleted: { $ne: true },
          }).select('type metalFixStatus voucherMeta.fixingType voucherMeta.lineItems voucherMeta.fixings').lean()
        : Promise.resolve([]),
    ])
    const unfixedCustomerMetal = accumulateUnfixedMetalFromTransactions(customerMetalTxs)
    const unfixedVendorMetal = accumulateUnfixedMetalFromTransactions(vendorMetalTxs)
    goldBalance += unfixedCustomerMetal.gold + unfixedVendorMetal.gold
    silverBalance += unfixedCustomerMetal.silver + unfixedVendorMetal.silver
    copperBalance += Number(unfixedCustomerMetal.copper || 0) + Number(unfixedVendorMetal.copper || 0)
    otherBalance += Number(unfixedCustomerMetal.other || 0) + Number(unfixedVendorMetal.other || 0)
    const unfixedMetalValuation = accumulateUnfixedMetalFromTransactions(
      [...customerMetalTxs, ...vendorMetalTxs],
      { valuation: true },
    )
    // Valuation grams differ from the shown balance only for open unfixed vouchers.
    let goldValuationBalance = unfixedMetalValuation.gold
    let silverValuationBalance = unfixedMetalValuation.silver
    let copperValuationBalance = Number(unfixedMetalValuation.copper || 0)
    let otherValuationBalance = Number(unfixedMetalValuation.other || 0)

    const ledgerStatementMatch = {
      isDeleted: { $ne: true },
      $or: [{ debitAccountId: { $in: targetAccountIds } }, { creditAccountId: { $in: targetAccountIds } }],
      referenceType: { $nin: METAL_TRANSFER_LEDGER_TYPES },
      ...(transferTxIds.length ? { referenceId: { $nin: transferTxIds } } : {}),
    }
    if (statementStartDate || statementEndDate) {
      ledgerStatementMatch.date = {}
      if (statementStartDate) ledgerStatementMatch.date.$gte = statementStartDate
      if (statementEndDate) ledgerStatementMatch.date.$lte = statementEndDate
    }
    if (includeStatement && beforeDate && beforeId && mongoose.Types.ObjectId.isValid(beforeId)) {
      const beforeOid = new mongoose.Types.ObjectId(beforeId)
      ledgerStatementMatch.$and = [
        ...(ledgerStatementMatch.$and || []),
        {
          $or: [
            { date: { $lt: beforeDate } },
            { date: beforeDate, _id: { $lt: beforeOid } },
          ],
        },
      ]
    }

    let matchingLedgerCount = null
    let ledgerEntries = []
    if (includeStatement) {
      const countPromise = includeCount
        ? Ledger.countDocuments(ledgerStatementMatch)
        : Promise.resolve(null)
      const [countResult, rawLedgerEntries] = await Promise.all([
        countPromise,
        Ledger.find(ledgerStatementMatch)
          .select('date referenceType referenceId description amount exchangeRate currency debitAccountId creditAccountId createdAt notes department')
          .sort({ date: -1, createdAt: -1, _id: -1 })
          .limit(statementLimit)
          .lean(),
      ])
      matchingLedgerCount = countResult
      const coaIds = Array.from(new Set(rawLedgerEntries.flatMap((entry) => ([
        String(entry?.debitAccountId || ''),
        String(entry?.creditAccountId || ''),
      ]).filter(Boolean))))
      const coaRows = coaIds.length
        ? await ChartOfAccount.find({ _id: { $in: coaIds } }).select('accountCode accountName').lean()
        : []
      const accountById = new Map(coaRows.map((row) => [String(row._id), row]))
      ledgerEntries = hydrateLedgerAccountRefs(rawLedgerEntries, accountById)
    }

    const transferMetalTxsForStatement = includeStatement
      ? transferMetalTxs.filter((tx) => {
        const entryDate = statementEntryDate(tx.voucherMeta?.valueDate || tx.date)
        if (!entryDate) return !(statementStartDate || statementEndDate)
        if (statementStartDate && entryDate < statementStartDate) return false
        if (statementEndDate && entryDate > statementEndDate) return false
        if (beforeDate && beforeId) {
          const txId = String(tx._id || '')
          if (entryDate > beforeDate) return false
          if (entryDate.getTime() === beforeDate.getTime() && txId >= beforeId) return false
        }
        return true
      })
      : []

    const ledgerIds = ledgerEntries.map((entry) => entry._id)
    const referenceIds = ledgerEntries.map((entry) => entry.referenceId).filter(Boolean)
    const normalizeFixingStatus = (value) => {
      const normalized = String(value || '').trim().toLowerCase()
      if (['fixing', 'fixed'].includes(normalized)) return 'fixed'
      if (['non-fixing', 'non_fixing', 'nonfixing', 'unfixed', 'unfix'].includes(normalized)) return 'unfixed'
      return ''
    }
    const resolveMetalCodeFromLines = (lines = []) => {
      const arr = Array.isArray(lines) ? lines : []
      for (const line of arr) {
        const stockText = String(line?.stockCode || '').trim().toUpperCase()
        if (stockText === 'XAU' || stockText.includes('GOLD')) return 'XAU'
        if (stockText === 'XAG' || stockText.includes('SILV')) return 'XAG'
        if (stockText === 'XCU' || stockText.includes('COPP') || stockText === 'CU') return 'COPPER'
        if (stockText === 'CADMIUM' || stockText === 'XCD' || stockText === 'CD' || stockText.includes('CADM')) return 'CADMIUM'
        if (stockText === 'XPT' || stockText.includes('PLAT')) return 'XPT'
        if (stockText === 'XPD' || stockText.includes('PALL')) return 'XPD'
        const productText = `${String(line?.productType || '')} ${String(line?.narration || '')}`.toLowerCase()
        if (productText.includes('cadmium') || productText.includes('xcd')) return 'CADMIUM'
        if (productText.includes('gold') || productText.includes('xau')) return 'XAU'
        if (productText.includes('silver') || productText.includes('xag')) return 'XAG'
        if (productText.includes('copper') || productText.includes('xcu')) return 'COPPER'
        if (productText.includes('platinum') || productText.includes('xpt')) return 'XPT'
        if (productText.includes('palladium') || productText.includes('xpd')) return 'XPD'
        if (productText.includes('other') || productText.includes('misc')) return 'OTHER'
      }
      return ''
    }
    const resolveLineMetalCode = (line = {}) => {
      const stockText = String(line?.stockCode || '').trim().toUpperCase()
      const productText = `${String(line?.productType || '')} ${String(line?.narration || '')}`.toLowerCase()
      // Product/narration first for copper/cadmium: AML historically tagged those losses as stockCode XAU.
      if (productText.includes('copper') || productText.includes('xcu')) return 'COPPER'
      if (productText.includes('cadmium') || productText.includes('xcd')) return 'CADMIUM'
      if (stockText === 'XAU' || stockText.includes('GOLD')) return 'XAU'
      if (stockText === 'XAG' || stockText.includes('SILV')) return 'XAG'
      if (stockText === 'XCU' || stockText.includes('COPP') || stockText === 'CU') return 'COPPER'
      if (stockText === 'CADMIUM' || stockText === 'XCD' || stockText === 'CD' || stockText.includes('CADM')) return 'CADMIUM'
      if (stockText === 'XPT' || stockText.includes('PLAT')) return 'XPT'
      if (stockText === 'XPD' || stockText.includes('PALL')) return 'XPD'
      if (productText.includes('gold') || productText.includes('xau')) return 'XAU'
      if (productText.includes('silver') || productText.includes('xag')) return 'XAG'
      if (productText.includes('platinum') || productText.includes('xpt')) return 'XPT'
      if (productText.includes('palladium') || productText.includes('xpd')) return 'XPD'
      if (productText.includes('other') || productText.includes('misc')) return 'OTHER'
      return ''
    }
    const resolveSignedPureWeight = (txType, lines = [], txMetalCode = '') => {
      const arr = Array.isArray(lines) ? lines : []
      const gross = arr.reduce((sum, line) => {
        const explicitPureWeight = Number(line?.pureWeight || 0)
        const grossWeight = Number(line?.grossWeight || 0)
        const purityValue = Number(line?.purity || 0)
        const purityRatio = purityValue > 1.2 ? (purityValue / 1000) : purityValue
        const derivedPureWeight = grossWeight > 0 && purityRatio > 0 ? (grossWeight * purityRatio) : 0
        const pw = explicitPureWeight > 0 ? explicitPureWeight : derivedPureWeight
        if (!Number.isFinite(pw) || pw <= 0) return sum
        const lineMetalCode = resolveLineMetalCode(line)
        if (txMetalCode && lineMetalCode && lineMetalCode !== txMetalCode) return sum
        return sum + pw
      }, 0)
      return resolveUnfixedVoucherWeightSign(txType) * Number(gross || 0)
    }
    const accumulateTransferMetalFromTransactions = (metalTxs) => {
      for (const tx of metalTxs) {
        const txType = String(tx.type || '').toLowerCase()
        const lines = Array.isArray(tx.voucherMeta?.lineItems) ? tx.voucherMeta.lineItems : []
        // Per-line so mixed gold+silver metal payments (e.g. alloy oxidation) split correctly.
        for (const line of lines) {
          const signedWeight = resolveTransferSignedPureWeight(txType, [line])
          if (!signedWeight) continue
          const metalCode = resolveLineMetalCode(line)
          const sc = String(line?.stockCode || '').toUpperCase()
          const isSilver = metalCode === 'XAG'
            || sc.includes('XAG')
            || sc.includes('SILV')
          const isCopper = metalCode === 'COPPER'
            || metalCode === 'XCU'
            || sc.includes('XCU')
            || sc.includes('COPP')
            || sc === 'CU'
          const isCadmium = metalCode === 'CADMIUM'
            || sc === 'CADMIUM'
            || sc === 'XCD'
            || sc === 'CD'
            || sc.includes('CADM')
          // Like unfixed vouchers: a receipt (Cr) is metal the party is owed, a payment (Dr) settles it.
          if (isSilver) {
            silverBalance += signedWeight
            silverValuationBalance -= signedWeight
          } else if (isCopper) {
            copperBalance += signedWeight
            copperValuationBalance -= signedWeight
          } else if (isCadmium) {
            // Cadmium is its own Position row — do not dump into Other/Gold.
            cadmiumBalance += signedWeight
            otherValuationBalance -= signedWeight
          } else if (metalCode === 'OTHER' || metalCode === 'XPT' || metalCode === 'XPD') {
            otherBalance += signedWeight
            otherValuationBalance -= signedWeight
          } else {
            goldBalance += signedWeight
            goldValuationBalance -= signedWeight
          }
        }
      }
    }
    accumulateTransferMetalFromTransactions(transferMetalTxs)

    if (linkedCustomer?._id) {
      const customerDirectDeals = await DirectDeal.find({
        status: 'confirmed',
        isDeleted: { $ne: true },
        'lineItems.customerId': linkedCustomer._id,
      })
        .select('lineItems.customerId lineItems.direction lineItems.metal lineItems.qty lineItems.stockCode')
        .lean()
      const directDealMetal = accumulateDirectDealMetalForCustomer(customerDirectDeals, linkedCustomer._id)
      goldBalance -= directDealMetal.gold
      silverBalance -= directDealMetal.silver
      copperBalance -= Number(directDealMetal.copper || 0)
      otherBalance -= Number(directDealMetal.other || 0)
      goldValuationBalance += directDealMetal.gold
      silverValuationBalance += directDealMetal.silver
      copperValuationBalance += Number(directDealMetal.copper || 0)
      otherValuationBalance += Number(directDealMetal.other || 0)
    }

    const resolveDirectDealLineType = (line = {}) => {
      const direction = String(line?.direction || '').trim().toLowerCase()
      return direction === 'buy' ? 'sale' : 'purchase'
    }
    const resolveDirectDealLineIndexFromNotes = (notes = '') => {
      const match = String(notes || '').match(/line\s+(\d+)/i)
      if (!match) return -1
      const idx = Number(match[1]) - 1
      return Number.isInteger(idx) && idx >= 0 ? idx : -1
    }
    const linkedTransactions = await Transaction.find({
      isDeleted: { $ne: true },
      $or: [
        { journalEntryId: { $in: ledgerIds } },
        { _id: { $in: referenceIds } },
      ],
    })
      .select('_id journalEntryId type amount currency exchangeRate voucherMeta.grandTotal voucherMeta.vocNo voucherMeta.refNo voucherMeta.fixingType voucherMeta.fixings voucherMeta.lineItems.vatNumber voucherMeta.lineItems.stockCode voucherMeta.lineItems.productType voucherMeta.lineItems.narration voucherMeta.lineItems.pureWeight voucherMeta.lineItems.grossWeight voucherMeta.lineItems.purity voucherMeta.lineItems.premiumValue voucherMeta.lineItems.rateType voucherMeta.lineItems.weightInOz voucherMeta.lineItems.amountLC voucherMeta.lineItems.amountWithVAT voucherMeta.lineItems.totalAmount voucherMeta.lineItems.currCode voucherMeta.lineItems.currRate')
      .lean()

    const voucherFixingRefIds = ledgerEntries
      .filter((entry) => String(entry.referenceType || '').toLowerCase() === 'voucher_fixing' && entry.referenceId)
      .map((entry) => entry.referenceId)
    const fixedVoucherTxs = voucherFixingRefIds.length
      ? await Transaction.find({
        isDeleted: { $ne: true },
        'voucherMeta.fixings._id': { $in: voucherFixingRefIds },
      })
        .select('_id type voucherMeta.vocNo voucherMeta.refNo voucherMeta.fixings voucherMeta.lineItems.stockCode voucherMeta.lineItems.productType voucherMeta.lineItems.narration')
        .lean()
      : []

    const transactionByLedgerId = new Map()
    const transactionById = new Map()
    const linkedTxDocByLedgerId = new Map()
    const linkedTxDocById = new Map()
    const directDealById = new Map()
    const transactionDisplayOffsetById = new Map()
    const referenceDisplayOffsetById = new Map()
    const documentDisplayOffsetByRef = new Map()
    linkedTransactions.forEach((tx) => {
      const lineTxNo = Array.isArray(tx.voucherMeta?.lineItems)
        ? String(tx.voucherMeta.lineItems.find((line) => String(line?.vatNumber || '').trim())?.vatNumber || '').trim()
        : ''
      const txNumber = String(tx.voucherMeta?.vocNo || tx.voucherMeta?.refNo || lineTxNo || '').trim()
      const txType = String(tx.type || '').trim().toLowerCase()
      const fixingStatus = normalizeFixingStatus(tx.voucherMeta?.fixingType)
      const metalCode = resolveMetalCodeFromLines(tx.voucherMeta?.lineItems)
      const hasVoucherLines = Array.isArray(tx.voucherMeta?.lineItems) && tx.voucherMeta.lineItems.length > 0
      const isMetalTransfer = METAL_TRANSFER_LEDGER_TYPES.includes(txType)
      const isMetalTrade = (['sale', 'purchase'].includes(txType) && Boolean(metalCode || hasVoucherLines)) || isMetalTransfer
      const voucherAmount = resolveUnfixedIndicativeAmountInBase(tx, baseCurrencyCode)
      const metalSignedWeight = isMetalTransfer
        ? resolveTransferSignedPureWeight(txType, tx.voucherMeta?.lineItems)
        : (isMetalTrade && fixingStatus === 'unfixed')
          ? resolveSignedPureWeight(txType, tx.voucherMeta?.lineItems, metalCode)
          : 0
      const lineNarration = hasVoucherLines
        ? String(tx.voucherMeta.lineItems.find((line) => String(line?.narration || '').trim())?.narration || '').trim()
        : ''
      const isOpenUnfixedTrade = isMetalTrade && !isMetalTransfer && fixingStatus === 'unfixed'
      const fixingState = isOpenUnfixedTrade ? summarizeVoucherFixingState(tx) : null
      const openUnfixedVoucherAmount = fixingState
        ? resolveOpenUnfixedVoucherAmount({
          voucherAmount,
          premiumAmount: calculateUnfixedPremiumAmount(tx.voucherMeta?.lineItems) * Number(tx.exchangeRate || 1),
          totalWeight: fixingState.totalWeight,
          openWeight: fixingState.openWeight,
        })
        : 0
      const txRef = {
        id: String(tx._id),
        number: txNumber,
        transactionType: txType,
        metalFixStatus: isMetalTrade && !isMetalTransfer ? fixingStatus : '',
        metalCode,
        isMetalTrade,
        isMetalTransfer,
        metalSignedWeight,
        unfixedVoucherAmount: isOpenUnfixedTrade ? toMoney(openUnfixedVoucherAmount) : 0,
        unfixedOpenWeight: fixingState ? fixingState.openWeight : 0,
        lineNarration,
      }
      if (tx.journalEntryId) {
        transactionByLedgerId.set(String(tx.journalEntryId), txRef)
        linkedTxDocByLedgerId.set(String(tx.journalEntryId), tx)
      }
      transactionById.set(String(tx._id), txRef)
      linkedTxDocById.set(String(tx._id), tx)
    })

    const voucherFixingRefById = new Map()
    fixedVoucherTxs.forEach((tx) => {
      const txType = String(tx.type || '').trim().toLowerCase()
      const txNumber = String(tx.voucherMeta?.vocNo || tx.voucherMeta?.refNo || '').trim()
      const sign = resolveUnfixedVoucherWeightSign(txType)
      const fixings = Array.isArray(tx.voucherMeta?.fixings) ? tx.voucherMeta.fixings : []
      fixings.forEach((fixing) => {
        if (!fixing?._id || fixing.isDeleted) return
        voucherFixingRefById.set(String(fixing._id), {
          id: String(fixing._id),
          parentTransactionId: String(tx._id),
          number: txNumber ? `${txNumber} FIX` : '',
          transactionType: txType,
          metalFixStatus: 'fixed',
          metalCode: String(fixing.metalCode || resolveMetalCodeFromLines(tx.voucherMeta?.lineItems) || 'XAU').toUpperCase(),
          isMetalTrade: true,
          isMetalTransfer: false,
          isVoucherFixing: true,
          // Closes the voucher's unfixed grams: opposite side to the voucher row.
          metalSignedWeight: -sign * Number(fixing.pureWeight || 0),
          unfixedVoucherAmount: 0,
          lineNarration: '',
        })
      })
    })

    transferMetalTxs.forEach((tx) => {
      if (transactionById.has(String(tx._id))) return
      const txNumber = String(tx.voucherMeta?.vocNo || tx.voucherMeta?.refNo || '').trim()
      const txType = String(tx.type || '').trim().toLowerCase()
      const metalCode = resolveMetalCodeFromLines(tx.voucherMeta?.lineItems)
      transactionById.set(String(tx._id), {
        id: String(tx._id),
        number: txNumber,
        transactionType: txType,
        metalFixStatus: '',
        metalCode,
        isMetalTrade: true,
        isMetalTransfer: true,
        metalSignedWeight: resolveTransferSignedPureWeight(txType, tx.voucherMeta?.lineItems),
        unfixedVoucherAmount: 0,
      })
    })

    const scoreCounterpartyAccount = (candidate = {}) => {
      const code = String(candidate.accountCode || '').trim()
      const name = String(candidate.accountName || '').toLowerCase().trim()
      let score = 0
      if (/receivable|payable|creditor|debtor|customer|vendor/.test(name)) score += 8
      if (code === '1100' || code === '2000' || code === '2100') score += 8
      if (/exchange\s*gain|exchange\s*loss|forex|fx\s*gain|fx\s*loss/.test(name)) score -= 10
      if (code === '1000' || code === '1010' || /cash|bank/.test(name)) score -= 4
      return score
    }
    const isTargetAccount = (accountLike) => {
      const accountId = String(accountLike?._id || accountLike || '')
      return targetAccountIds.some((id) => String(id) === accountId)
    }
    const normalizeDocRef = (value) => String(value || '').trim().toLowerCase()
    const extractLedgerDocumentRef = (entry = {}) => {
      const text = `${String(entry.description || '')} ${String(entry.notes || '')}`
      const match = text.match(/\b((?:Pay|Receipt|Rec|BnkJV|JV|Jv)[/-]\d{4}[/-]\d{1,6})\b/i)
      return String(match?.[1] || '').trim()
    }

    if (linkedTransactions.length > 0) {
      const txIds = linkedTransactions.map((tx) => tx._id).filter(Boolean)
      const txLedgerEntries = await Ledger.find({
        isDeleted: { $ne: true },
        referenceId: { $in: txIds },
      })
        .populate('debitAccountId', 'accountCode accountName')
        .populate('creditAccountId', 'accountCode accountName')
        .select('referenceId debitAccountId creditAccountId amount exchangeRate')
        .lean()

      const txCounterpartyCandidates = new Map()
      txLedgerEntries.forEach((entry) => {
        const txId = String(entry.referenceId || '')
        if (!txId) return
        const debitAccount = entry.debitAccountId || null
        const creditAccount = entry.creditAccountId || null
        const debitId = String(debitAccount?._id || debitAccount || '')
        const creditId = String(creditAccount?._id || creditAccount || '')
        const involvesTargetOnDebit = targetAccountIds.some((id) => String(id) === debitId)
        const involvesTargetOnCredit = targetAccountIds.some((id) => String(id) === creditId)
        if (!involvesTargetOnDebit && !involvesTargetOnCredit) return

        const counterparty = involvesTargetOnDebit ? creditAccount : debitAccount
        if (!counterparty) return
        const counterpartyCode = String(counterparty.accountCode || '').trim()
        const counterpartyName = String(counterparty.accountName || '').trim()
        const amount = Number(entry.amount || 0) * Number(entry.exchangeRate || 1)
        const key = `${txId}:${counterpartyCode}:${counterpartyName}`

        const existing = txCounterpartyCandidates.get(key) || {
          txId,
          accountCode: counterpartyCode,
          accountName: counterpartyName,
          score: scoreCounterpartyAccount({ accountCode: counterpartyCode, accountName: counterpartyName }),
          amountWeight: 0,
        }
        existing.amountWeight += Math.abs(amount)
        txCounterpartyCandidates.set(key, existing)
      })

      const groupedByTx = new Map()
      for (const candidate of txCounterpartyCandidates.values()) {
        const arr = groupedByTx.get(candidate.txId) || []
        arr.push(candidate)
        groupedByTx.set(candidate.txId, arr)
      }

      for (const [txId, candidates] of groupedByTx.entries()) {
        candidates.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score
          return b.amountWeight - a.amountWeight
        })
        const best = candidates[0]
        if (best?.accountCode || best?.accountName) {
          transactionDisplayOffsetById.set(txId, {
            accountCode: best.accountCode,
            accountName: best.accountName,
          })
        }
      }
    }

    if (referenceIds.length > 0) {
      const referencedLedgerEntries = await Ledger.find({
        isDeleted: { $ne: true },
        referenceId: { $in: referenceIds },
      })
        .populate('debitAccountId', 'accountCode accountName')
        .populate('creditAccountId', 'accountCode accountName')
        .select('referenceId debitAccountId creditAccountId amount exchangeRate')
        .lean()

      const refCounterpartyCandidates = new Map()
      referencedLedgerEntries.forEach((entry) => {
        const refId = String(entry.referenceId || '')
        if (!refId) return
        const debitAccount = entry.debitAccountId || null
        const creditAccount = entry.creditAccountId || null
        const amount = Number(entry.amount || 0) * Number(entry.exchangeRate || 1)

        ;[debitAccount, creditAccount].forEach((candidateAccount) => {
          if (!candidateAccount || isTargetAccount(candidateAccount)) return
          const counterpartyCode = String(candidateAccount.accountCode || '').trim()
          const counterpartyName = String(candidateAccount.accountName || '').trim()
          if (!counterpartyCode && !counterpartyName) return

          const key = `${refId}:${counterpartyCode}:${counterpartyName}`
          const existing = refCounterpartyCandidates.get(key) || {
            refId,
            accountCode: counterpartyCode,
            accountName: counterpartyName,
            score: scoreCounterpartyAccount({ accountCode: counterpartyCode, accountName: counterpartyName }),
            amountWeight: 0,
          }
          existing.amountWeight += Math.abs(amount)
          refCounterpartyCandidates.set(key, existing)
        })
      })

      const groupedByReference = new Map()
      for (const candidate of refCounterpartyCandidates.values()) {
        const arr = groupedByReference.get(candidate.refId) || []
        arr.push(candidate)
        groupedByReference.set(candidate.refId, arr)
      }

      for (const [refId, candidates] of groupedByReference.entries()) {
        candidates.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score
          return b.amountWeight - a.amountWeight
        })
        const best = candidates[0]
        if (best?.accountCode || best?.accountName) {
          referenceDisplayOffsetById.set(refId, {
            accountCode: best.accountCode,
            accountName: best.accountName,
          })
        }
      }
    }

    const statementDocRefs = Array.from(new Set(
      ledgerEntries
        .map((entry) => extractLedgerDocumentRef(entry))
        .filter(Boolean)
    ))

    const paymentReceiptDocRefs = statementDocRefs
      .map((ref) => String(ref || '').trim())
      .filter((ref) => /^(pay|receipt|rec)[/-]/i.test(ref))

    // Resolve payment/receipt offset accounts via posted transactions (indexed vocNo lookup).
    // Skip legacy regex scans over the full ledger — they were the main enquiry latency bottleneck.
    if (paymentReceiptDocRefs.length > 0) {
        const linkedDocTransactions = await Transaction.find({
          isDeleted: { $ne: true },
          $or: [
            { 'voucherMeta.vocNo': { $in: paymentReceiptDocRefs } },
            { 'voucherMeta.refNo': { $in: paymentReceiptDocRefs } },
          ],
        })
          .select('_id customerId vendorId voucherMeta.vocNo voucherMeta.refNo voucherMeta.partyAccountId voucherMeta.partyCode')
          .lean()

        const customerIds = Array.from(new Set(
          linkedDocTransactions
            .map((tx) => String(tx.customerId || '').trim())
            .filter(Boolean)
        ))
        const vendorIds = Array.from(new Set(
          linkedDocTransactions
            .map((tx) => String(tx.vendorId || '').trim())
            .filter(Boolean)
        ))

        const [docCustomers, docVendors] = await Promise.all([
          customerIds.length > 0
            ? Customer.find({ _id: { $in: customerIds } }).select('_id ledgerAccountId').lean()
            : Promise.resolve([]),
          vendorIds.length > 0
            ? Vendor.find({ _id: { $in: vendorIds } }).select('_id ledgerAccountId').lean()
            : Promise.resolve([]),
        ])

        const customerLedgerById = new Map(docCustomers.map((row) => [String(row._id), row.ledgerAccountId ? String(row.ledgerAccountId) : '']))
        const vendorLedgerById = new Map(docVendors.map((row) => [String(row._id), row.ledgerAccountId ? String(row.ledgerAccountId) : '']))

        const partyLedgerIds = Array.from(new Set(
          [...customerLedgerById.values(), ...vendorLedgerById.values()].filter(Boolean)
        ))
        const partyLedgerAccounts = partyLedgerIds.length > 0
          ? await ChartOfAccount.find({ _id: { $in: partyLedgerIds } }).select('_id accountCode accountName').lean()
          : []
        const partyAccountById = new Map(partyLedgerAccounts.map((row) => [String(row._id), row]))

        const directPartyLookups = Array.from(new Set(
          linkedDocTransactions
            .map((tx) => String(tx?.voucherMeta?.partyAccountId || tx?.voucherMeta?.partyCode || '').trim())
            .filter(Boolean)
        ))
        const directPartyObjectIds = directPartyLookups
          .filter((value) => mongoose.Types.ObjectId.isValid(value))
          .map((value) => new mongoose.Types.ObjectId(value))
        const directPartyCodes = directPartyLookups.filter((value) => !mongoose.Types.ObjectId.isValid(value))
        const directPartyAccounts = directPartyLookups.length > 0
          ? await ChartOfAccount.find({
            $or: [
              ...(directPartyObjectIds.length > 0 ? [{ _id: { $in: directPartyObjectIds } }] : []),
              ...(directPartyCodes.length > 0 ? [{ accountCode: { $in: directPartyCodes } }] : []),
            ],
          }).sort({ isActive: -1, createdAt: 1 }).select('_id accountCode accountName isActive').lean()
          : []
        const directPartyAccountByLookup = new Map()
        directPartyAccounts.forEach((account) => {
          const id = String(account._id || '').trim()
          const code = String(account.accountCode || '').trim()
          if (id && !directPartyAccountByLookup.has(id)) directPartyAccountByLookup.set(id, account)
          if (code && !directPartyAccountByLookup.has(code)) directPartyAccountByLookup.set(code, account)
        })

        linkedDocTransactions.forEach((tx) => {
          const docRefs = [
            normalizeDocRef(String(tx?.voucherMeta?.vocNo || '').trim()),
            normalizeDocRef(String(tx?.voucherMeta?.refNo || '').trim()),
          ].filter(Boolean)
          if (docRefs.length === 0) return

          const customerLedgerId = tx.customerId ? customerLedgerById.get(String(tx.customerId)) : ''
          const vendorLedgerId = tx.vendorId ? vendorLedgerById.get(String(tx.vendorId)) : ''
          const preferredLedgerId = customerLedgerId || vendorLedgerId
          const directPartyLookup = String(tx?.voucherMeta?.partyAccountId || tx?.voucherMeta?.partyCode || '').trim()
          const preferredAccount = (preferredLedgerId ? partyAccountById.get(String(preferredLedgerId)) : null)
            || (directPartyLookup ? directPartyAccountByLookup.get(directPartyLookup) : null)
          if (!preferredAccount || isTargetAccount(preferredAccount)) return

          const resolved = {
            accountCode: String(preferredAccount.accountCode || ''),
            accountName: String(preferredAccount.accountName || ''),
          }
          docRefs.forEach((ref) => {
            documentDisplayOffsetByRef.set(ref, resolved)
          })
        })
    }

    const directDealIds = ledgerEntries
      .filter((entry) => String(entry.referenceType || '').toLowerCase() === 'direct_deal' && entry.referenceId)
      .map((entry) => String(entry.referenceId))

    if (directDealIds.length > 0) {
      const directDeals = await DirectDeal.find({ _id: { $in: directDealIds }, isDeleted: { $ne: true } })
        .select('_id docNo entryType lineItems.customerId lineItems.customerCode lineItems.customerName lineItems.direction lineItems.metal lineItems.qty lineItems.stockCode')
        .lean()

      directDeals.forEach((deal) => {
        directDealById.set(String(deal._id), deal)
      })
    }

    const transferTxIdSet = new Set(transferTxIds.map((id) => String(id)))
    const isMetalTransferLedger = (entry) => (
      METAL_TRANSFER_LEDGER_TYPES.includes(String(entry.referenceType || '').toLowerCase())
      || transferTxIdSet.has(String(entry.referenceId || ''))
    )
    const statementLedgerEntries = ledgerEntries.filter((entry) => !isMetalTransferLedger(entry))

    const buildLedgerStatementRow = (entry) => {
      const debitId = String(entry.debitAccountId?._id || entry.debitAccountId || '')
      const isDebitEntry = targetAccountIds.some((id) => String(id) === debitId)
      const entryRate = Number(entry.exchangeRate || 1)
      const convertedAmount = Number(entry.amount || 0) * entryRate
      const signedAmount = isDebitEntry ? convertedAmount : -convertedAmount
      let linkedTx = transactionByLedgerId.get(String(entry._id)) || transactionById.get(String(entry.referenceId || '')) || null
      if (!linkedTx && String(entry.referenceType || '').toLowerCase() === 'voucher_fixing') {
        linkedTx = voucherFixingRefById.get(String(entry.referenceId || '')) || null
      }
      if (!linkedTx && String(entry.referenceType || '').toLowerCase() === 'direct_deal') {
        const deal = directDealById.get(String(entry.referenceId || ''))
        if (deal) {
          const lines = Array.isArray(deal.lineItems) ? deal.lineItems : []
          const lineIndex = resolveDirectDealLineIndexFromNotes(entry.notes)
          const line = lineIndex >= 0 && lineIndex < lines.length ? lines[lineIndex] : lines[0]
          if (line) {
            const txType = resolveDirectDealLineType(line)
            linkedTx = {
              id: String(deal._id),
              number: String(deal.docNo || '').trim(),
              transactionType: txType,
              metalFixStatus: String(deal.entryType || 'fixing') === 'fixing' ? 'fixed' : '',
              metalCode: resolveDirectDealLineMetalCode(line),
              isMetalTrade: true,
              metalSignedWeight: resolveDirectDealLineDisplayWeight(line),
            }
          }
        }
      }
      const defaultOffsetCode = isDebitEntry ? (entry.creditAccountId?.accountCode || '') : (entry.debitAccountId?.accountCode || '')
      const defaultOffsetName = isDebitEntry ? (entry.creditAccountId?.accountName || '') : (entry.debitAccountId?.accountName || '')
      const linkedTxType = String(linkedTx?.transactionType || '').toLowerCase().trim()
      const referenceType = String(entry.referenceType || '').toLowerCase().trim()
      const effectiveRowType = linkedTxType || referenceType
      const txDisplayOffset = linkedTx?.id ? transactionDisplayOffsetById.get(String(linkedTx.id)) : null
      const refDisplayOffset = entry.referenceId ? referenceDisplayOffsetById.get(String(entry.referenceId)) : null
      const docDisplayOffset = documentDisplayOffsetByRef.get(normalizeDocRef(extractLedgerDocumentRef(entry))) || null
      const preferredDisplayOffset = txDisplayOffset || refDisplayOffset || docDisplayOffset || null
      const effectiveOffsetCode = (effectiveRowType === 'payment' || effectiveRowType === 'receipt') && preferredDisplayOffset
        ? String(preferredDisplayOffset.accountCode || defaultOffsetCode)
        : defaultOffsetCode
      const effectiveOffsetName = (effectiveRowType === 'payment' || effectiveRowType === 'receipt') && preferredDisplayOffset
        ? String(preferredDisplayOffset.accountName || defaultOffsetName)
        : defaultOffsetName
      const dealType = String(linkedTx?.transactionType || '')
      const { originalCurrency, originalAmount } = resolveStatementRowOriginalAmount({
        entry,
        transaction: linkedTxDocByLedgerId.get(String(entry._id)) || linkedTxDocById.get(String(entry.referenceId || '')) || null,
        baseCurrencyCode,
      })
      return {
        _id: entry._id,
        date: entry.date,
        description: entry.description || entry.notes || linkedTx?.lineNarration || '',
        notes: String(entry.notes || '').trim(),
        lineNarration: String(linkedTx?.lineNarration || '').trim(),
        referenceType: entry.referenceType || 'journal',
        department: entry.department || '',
        currency: entry.currency || accountCurrencyCode,
        exchangeRate: Number(entry.exchangeRate || 1),
        debitAmount: isDebitEntry ? convertedAmount : 0,
        creditAmount: isDebitEntry ? 0 : convertedAmount,
        signedAmount,
        originalCurrency,
        originalAmount,
        currentValue: 0,
        limitValue: Number(account.openingBalance || 0),
        offsetAccountCode: effectiveOffsetCode,
        offsetAccountName: effectiveOffsetName,
        createdBy: entry.createdBy?.name || '',
        sourceTransactionId: linkedTx?.id || '',
        sourceTransactionNumber: linkedTx?.number || '',
        sourceTransactionType: linkedTx?.transactionType || '',
        metalDealType: ['sale', 'purchase', 'metal_receipt', 'metal_payment'].includes(dealType) ? dealType : '',
        metalFixStatus: linkedTx?.metalFixStatus || '',
        metalCode: linkedTx?.metalCode || '',
        isMetalTrade: Boolean(linkedTx?.isMetalTrade),
        isMetalTransfer: Boolean(linkedTx?.isMetalTransfer),
        metalSignedWeight: Number(linkedTx?.metalSignedWeight || 0),
        unfixedVoucherAmount: Number(linkedTx?.unfixedVoucherAmount || 0),
        unfixedOpenWeight: Number(linkedTx?.unfixedOpenWeight || 0),
        ...(linkedTx?.isVoucherFixing
          ? { isVoucherFixing: true, parentTransactionId: linkedTx.parentTransactionId }
          : {}),
      }
    }

    // One statement row per metal line so mixed gold+silver payments (e.g. alloy loss)
    // filter correctly — never sum all metals onto a single Silver/Gold row.
    const transferStatementEntries = transferMetalTxsForStatement.flatMap((tx) => {
      const txType = String(tx.type || '').toLowerCase()
      const lines = Array.isArray(tx.voucherMeta?.lineItems) ? tx.voucherMeta.lineItems : []
      const txNumber = String(tx.voucherMeta?.vocNo || tx.voucherMeta?.refNo || '').trim()
      const weightedLines = lines
        .map((line, lineIndex) => ({ line, lineIndex }))
        .filter(({ line }) => resolveTransferSignedPureWeight(txType, [line]))

      const rowsSource = weightedLines.length
        ? weightedLines
        : [{ line: null, lineIndex: 0 }]

      return rowsSource.map(({ line, lineIndex }) => {
        const lineNarration = String(line?.narration || '').trim()
        const metalCode = line
          ? (resolveLineMetalCode(line) || resolveMetalCodeFromLines([line]) || '')
          : resolveMetalCodeFromLines(lines)
        const metalSignedWeight = line
          ? resolveTransferSignedPureWeight(txType, [line])
          : resolveTransferSignedPureWeight(txType, lines)
        return {
          _id: `transfer:${tx._id}:${lineIndex}`,
          date: tx.voucherMeta?.valueDate || tx.date || new Date(),
          description: lineNarration || `${txType.replace('_', ' ')} transfer`,
          notes: '',
          lineNarration,
          referenceType: txType,
          department: '',
          currency: accountCurrencyCode,
          exchangeRate: 1,
          debitAmount: 0,
          creditAmount: 0,
          signedAmount: 0,
          originalCurrency: baseCurrencyCode,
          originalAmount: 0,
          currentValue: 0,
          limitValue: Number(account.openingBalance || 0),
          offsetAccountCode: '',
          offsetAccountName: '',
          createdBy: '',
          sourceTransactionId: String(tx._id),
          sourceTransactionNumber: txNumber,
          sourceTransactionType: txType,
          metalDealType: txType,
          metalFixStatus: '',
          metalCode,
          isMetalTrade: true,
          isMetalTransfer: true,
          metalSignedWeight,
          unfixedVoucherAmount: 0,
        }
      })
    })

    const combinedStatementRows = [
      ...statementLedgerEntries.map(buildLedgerStatementRow),
      ...transferStatementEntries,
    ].sort((left, right) => {
      const leftDate = new Date(left.date).getTime()
      const rightDate = new Date(right.date).getTime()
      if (rightDate !== leftDate) return rightDate - leftDate
      return String(right._id).localeCompare(String(left._id))
    })

    const matchingStatementCount = includeCount && matchingLedgerCount != null
      ? matchingLedgerCount + transferStatementEntries.length
      : null
    const truncated = includeStatement
      ? (matchingStatementCount != null
        ? matchingStatementCount > statementLimit
        : combinedStatementRows.length >= statementLimit)
      : false
    const limitedStatementRows = includeStatement
      ? combinedStatementRows.slice(0, statementLimit)
      : []

    let runningBalance = netBalance
    if (includeStatement && Number.isFinite(runningBalanceSeed)) {
      runningBalance = runningBalanceSeed
    } else if (includeStatement && statementEndDate) {
      const asOfMatch = {
        ...ledgerExclusionMatch,
        date: { ...(ledgerExclusionMatch.date || {}), $lte: statementEndDate },
      }
      const [debitAsOfAgg, creditAsOfAgg] = await Promise.all([
        Ledger.aggregate([
          { $match: { debitAccountId: { $in: targetAccountIds }, ...asOfMatch } },
          { $group: { _id: null, total: { $sum: { $multiply: ['$amount', { $ifNull: ['$exchangeRate', 1] }] } } } },
        ]),
        Ledger.aggregate([
          { $match: { creditAccountId: { $in: targetAccountIds }, ...asOfMatch } },
          { $group: { _id: null, total: { $sum: { $multiply: ['$amount', { $ifNull: ['$exchangeRate', 1] }] } } } },
        ]),
      ])
      runningBalance = openingBalance + Number(debitAsOfAgg[0]?.total || 0) - Number(creditAsOfAgg[0]?.total || 0)
    }

    const statementEntries = limitedStatementRows.map((row) => {
      const signedAmount = Number(row.signedAmount || 0)
      const nextRow = {
        ...row,
        runningBalance,
        currentValue: Number(runningBalance || 0),
      }
      runningBalance -= signedAmount
      return nextRow
    })
    const oldestEntry = statementEntries.length ? statementEntries[statementEntries.length - 1] : null
    const nextCursor = oldestEntry
      ? {
          beforeDate: oldestEntry.date || null,
          beforeId: String(oldestEntry._id || ''),
          runningBalanceSeed: Number(oldestEntry.runningBalance || 0) - Number(oldestEntry.signedAmount || 0),
        }
      : null
    const hasMore = Boolean(includeStatement && truncated)

    const bookedUnfixedRevaluation = suppressMetalSpotMtm
      ? computeBookedUnfixedRevaluationFromStatementRows(limitedStatementRows)
      : { gold: 0, silver: 0, total: 0 }

    const positions = [
      {
        key: 'base-currency',
        type: 'Base Currency',
        limitValue: Number(account.openingBalance || 0),
        balance: Number(Math.abs(netBalance) || 0),
        price: 1,
        currentValue: Number(convertedToRateCurrency || 0),
        valueCurrency: rates.priceCurrency,
        unit: accountCurrencyCode,
      },
      {
        key: 'gold',
        type: 'Gold Equivalent',
        limitValue: 0,
        balance: Number(goldBalance || 0),
        price: Number(rates.goldPrice || 0),
        currentValue: Number(goldValuationBalance || 0) * Number(rates.goldPrice || 0),
        valueCurrency: rates.priceCurrency,
        unit: 'gram',
      },
      {
        key: 'silver',
        type: 'Silver Equivalent',
        limitValue: 0,
        balance: Number(silverBalance || 0),
        price: Number(rates.silverPrice || 0),
        currentValue: Number(silverValuationBalance || 0) * Number(rates.silverPrice || 0),
        valueCurrency: rates.priceCurrency,
        unit: 'gram',
      },
      {
        key: 'copper',
        type: 'Copper Equivalent',
        limitValue: 0,
        balance: Number(copperBalance || 0),
        price: 0,
        currentValue: 0,
        valueCurrency: rates.priceCurrency,
        unit: 'gram',
      },
      {
        key: 'cadmium',
        type: 'Cadmium Equivalent',
        limitValue: 0,
        balance: Number(cadmiumBalance || 0),
        price: 0,
        currentValue: 0,
        valueCurrency: rates.priceCurrency,
        unit: 'gram',
      },
      {
        key: 'other',
        type: 'Other Equivalent',
        limitValue: 0,
        balance: Number(otherBalance || 0),
        price: 0,
        currentValue: 0,
        valueCurrency: rates.priceCurrency,
        unit: 'gram',
      },
    ]

    const enquiryPayload = {
      success: true,
      account: {
        _id: account._id,
        accountCode: account.accountCode,
        accountName: account.accountName,
        accountType: account.accountType,
        currency: accountCurrencyCode,
        department: account.department || '',
        isActive: account.isActive,
        description: account.description || '',
        address: account.address || '',
        trn: account.trn || '',
        authorizedPerson: account.authorizedPerson || '',
        openingBalance: Number(account.openingBalance || 0),
        marginPercent: Number.isFinite(Number(account.marginPercent))
          ? Number(account.marginPercent)
          : 0,
      },
      balances: {
        debitTotal,
        creditTotal,
        netBalance,
        netDirection,
        absoluteNetBalance: Math.abs(netBalance),
        rateCurrencyBalance: convertedToRateCurrency,
        rateCurrency: baseCurrencyCode,
      },
      metals: {
        goldPrice: rates.goldPrice,
        silverPrice: rates.silverPrice,
        priceCurrency: rates.priceCurrency,
        updatedAt: rates.updatedAt,
        goldBalance,
        silverBalance,
        copperBalance,
        cadmiumBalance,
        otherBalance,
        goldValuationBalance,
        silverValuationBalance,
        copperValuationBalance,
        otherValuationBalance,
        suppressMetalSpotMtm,
        bookedUnfixedRevaluation,
      },
      statement: {
        limitValue: Number(account.openingBalance || 0),
        entryCount: statementEntries.length,
        entries: statementEntries,
        meta: {
          returned: statementEntries.length,
          limit: statementLimit,
          truncated: hasMore,
          hasMore,
          matchingCount: matchingStatementCount,
          countStatus: includeCount ? 'ready' : (includeStatement ? 'pending' : 'skipped'),
          includeStatement,
          nextCursor,
          oldestDate: statementEntries.length
            ? statementEntries[statementEntries.length - 1]?.date || null
            : null,
          startDate: String(req.query.startDate || '').trim().slice(0, 10),
          endDate: String(req.query.endDate || '').trim().slice(0, 10),
        },
      },
      positions,
    }
    timing.end('db')
    timing.start('transform')
    timing.end('transform')
    if (cacheKey && !skipEnquiryCache) await enquiryCache.setShared(cacheKey, enquiryPayload)
    timing.apply(res)
    try {
      res.setHeader('X-Enquiry-Cache', 'MISS')
      res.setHeader('X-Enquiry-Row-Count', String(statementEntries.length))
    } catch { /* ignore */ }
    res.json(enquiryPayload)
  } catch (e) {
    console.error('Account enquiry error:', e)
    res.status(500).json({ success: false, message: e?.message || 'Server error' })
  }
})

router.get('/accounts/:id', protect, async (req, res) => {
  try {
    if (!canReadErpReferenceData(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })
    const account = await ChartOfAccount.findById(req.params.id).populate('parentAccountId')
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' })
    res.json({ success: true, account })
  } catch (err) {
    respondRouteError(res, err, { tag: 'erp-accounting/accountsRoutes' })
  }
})

router.post('/accounts', protect, validateBody(accountCreateSchema), async (req, res) => {
  try {
    if (!canManageAccounts(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })
    const {
      accountName,
      accountCode,
      accountType,
      parentAccountId,
      currency,
      description,
      address,
      trn,
      authorizedPerson,
      openingBalance,
      department,
      marginPercent,
    } = req.body
    if (!accountName || !accountCode || !accountType) return res.status(400).json({ success: false, message: 'Required fields missing' })
    if (parentAccountId) {
      await validateAccountParentAssignment({ parentAccountId, accountType })
    }
    const account = await ChartOfAccount.create({
      accountName,
      accountCode,
      accountType,
      parentAccountId,
      currency,
      description,
      address,
      trn: trn || '',
      authorizedPerson: authorizedPerson || '',
      openingBalance: openingBalance != null ? Number(openingBalance) : 0,
      department: department || '',
      marginPercent: marginPercent != null && Number.isFinite(Number(marginPercent))
        ? Number(marginPercent)
        : 0,
      createdBy: req.user._id,
    })
    const { buildAccountActivityDetail } = require('../../utils/activityLogDetail')
    await auditLog(req, {
      resource: 'ChartOfAccount',
      resourceId: account._id,
      action: 'create',
      detail: buildAccountActivityDetail(account),
      module: 'account',
      documentNo: account.accountCode,
      changes: {
        accountCode: account.accountCode,
        accountName: account.accountName,
        accountType: account.accountType,
      },
    })
    res.status(201).json({ success: true, account })
  } catch (e) {
    if (/Circular account hierarchy|Parent account not found|Account hierarchy depth/i.test(e?.message || '')) {
      return res.status(400).json({ success: false, message: e.message })
    }
    if (e?.code === 11000) {
      const existing = await ChartOfAccount.findOne({ accountCode: req.body?.accountCode })
      if (existing && existing.isActive === false) {
        return res.status(409).json({ success: false, message: 'Account code already exists and is inactive' })
      }
      return res.status(409).json({ success: false, message: 'Account code already exists' })
    }
    console.error('Create account error:', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

// Bulk upsert — super_admin only, used for seeding/copying accounts across tenants
router.post('/accounts/bulk-seed', protect, async (req, res) => {
  try {
    if (!isSuperAdmin(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })
    const { accounts } = req.body
    if (!Array.isArray(accounts) || accounts.length === 0) {
      return res.status(400).json({ success: false, message: 'accounts array required' })
    }
    let created = 0, updated = 0
    const baseCurrency = await Currency.findOne({ baseCurrency: true, isActive: true }).select('code').lean()
    const baseCurrencyCode = String(baseCurrency?.code || BASE_CURRENCY_CODE || 'USD').toUpperCase()
    for (const acc of accounts) {
      if (!acc.accountName || !acc.accountCode || !acc.accountType) continue
      const result = await ChartOfAccount.updateOne(
        { accountCode: acc.accountCode },
        { $set: { accountName: acc.accountName, accountType: acc.accountType, currency: acc.currency || baseCurrencyCode, isActive: acc.isActive !== false, description: acc.description || '', address: acc.address || '', openingBalance: acc.openingBalance || 0, department: acc.department || '', createdBy: req.user._id } },
        { upsert: true }
      )
      if (result.upsertedCount > 0) created++
      else updated++
    }
    res.json({ success: true, created, updated })
  } catch (e) {
    console.error('Bulk seed accounts error:', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.put('/accounts/:id', protect, validateParams(idParam), validateBody(accountPatchSchema), async (req, res) => {
  try {
    if (!canManageAccounts(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })
    const existingAccount = await ChartOfAccount.findById(req.params.id).select('accountType parentAccountId')
    if (!existingAccount) return res.status(404).json({ success: false, message: 'Account not found' })

    const updates = {}
    const allowedFields = ['accountName', 'accountType', 'description', 'address', 'trn', 'authorizedPerson', 'isActive', 'currency', 'department', 'parentAccountId', 'marginPercent']
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) updates[field] = req.body[field]
    })
    if (req.body.accountCode !== undefined) {
      const nextCode = String(req.body.accountCode || '').trim()
      if (!nextCode) {
        return res.status(400).json({ success: false, message: 'accountCode cannot be empty' })
      }
      const codeClash = await ChartOfAccount.findOne({
        accountCode: nextCode,
        _id: { $ne: req.params.id },
      }).select('_id accountCode').lean()
      if (codeClash) {
        return res.status(409).json({ success: false, message: 'Account code already exists' })
      }
      updates.accountCode = nextCode
    }
    // Allow explicitly clearing the parent (move to root)
    if (Object.prototype.hasOwnProperty.call(req.body, 'parentAccountId') && req.body.parentAccountId === null) {
      updates.parentAccountId = null
    }
    const nextAccountType = updates.accountType || existingAccount.accountType
    if (Object.prototype.hasOwnProperty.call(req.body, 'parentAccountId') && req.body.parentAccountId) {
      await validateAccountParentAssignment({ accountId: req.params.id, parentAccountId: req.body.parentAccountId, accountType: nextAccountType })
    } else if (updates.accountType && existingAccount.parentAccountId) {
      await validateAccountParentAssignment({
        accountId: req.params.id,
        parentAccountId: existingAccount.parentAccountId,
        accountType: nextAccountType,
      })
    }
    const account = await ChartOfAccount.findByIdAndUpdate(req.params.id, updates, { returnDocument: 'after' })
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' })
    res.json({ success: true, account })
  } catch (e) {
    if (/Circular account hierarchy|Parent account not found|Account hierarchy depth/i.test(e?.message || '')) {
      return res.status(400).json({ success: false, message: e.message })
    }
    if (e?.code === 11000) {
      return res.status(409).json({ success: false, message: 'Account code already exists' })
    }
    console.error('Update account error:', e)
    res.status(500).json({ success: false, message: 'Server error' })
  }
})

router.delete('/accounts/:id', protect, validateParams(idParam), async (req, res) => {
  try {
    if (!canManageAccounts(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' })
    const account = await ChartOfAccount.findByIdAndUpdate(req.params.id, { isActive: false }, { returnDocument: 'after' })
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' })
    res.json({ success: true, message: 'Account deactivated', account })
  } catch (err) {
    respondRouteError(res, err, { tag: 'erp-accounting/accountsRoutes' })
  }
})

router.post('/accounts/hard-delete-by-code', protect, requireDestructiveAdminGuard('accounts/hard-delete-by-code'), async (req, res) => {
  const session = await mongoose.startSession()
  session.startTransaction()

  try {
    if (!isSuperAdmin(req.user)) {
      await session.abortTransaction()
      return res.status(403).json({ success: false, message: 'Forbidden' })
    }

    const codes = Array.isArray(req.body?.accountCodes)
      ? Array.from(new Set(req.body.accountCodes.map((value) => String(value || '').trim()).filter(Boolean)))
      : []

    if (!codes.length) {
      await session.abortTransaction()
      return res.status(400).json({ success: false, message: 'accountCodes array is required' })
    }

    const accounts = await ChartOfAccount.find({ accountCode: { $in: codes } }).select('_id accountCode accountName accountType').session(session)
    if (!accounts.length) {
      await session.abortTransaction()
      return res.status(404).json({ success: false, message: 'No matching accounts found' })
    }

    const accountIds = accounts.map((account) => account._id)
    const ledgerIds = await Ledger.find({
      $or: [{ debitAccountId: { $in: accountIds } }, { creditAccountId: { $in: accountIds } }],
    }).distinct('_id').session(session)

    const [
      detachedChildren,
      unlinkedCustomers,
      unlinkedVendors,
      unlinkedInventoryItems,
      deactivatedMappings,
      softDeletedTransactions,
      softDeletedLedger,
      deactivatedAccounts,
    ] = await Promise.all([
      ChartOfAccount.updateMany({ parentAccountId: { $in: accountIds } }, { $set: { parentAccountId: null } }, { session }),
      Customer.updateMany({ ledgerAccountId: { $in: accountIds } }, { $set: { ledgerAccountId: null } }, { session }),
      Vendor.updateMany({ ledgerAccountId: { $in: accountIds } }, { $set: { ledgerAccountId: null } }, { session }),
      InventoryItem.updateMany({ ledgerAccountId: { $in: accountIds } }, { $set: { ledgerAccountId: null } }, { session }),
      AccountMapping.updateMany({
        $or: [{ debitAccountId: { $in: accountIds } }, { creditAccountId: { $in: accountIds } }],
      }, { $set: { isActive: false, updatedAt: new Date() } }, { session }),
      Transaction.updateMany({
        $or: [
          { debitAccountId: { $in: accountIds } },
          { creditAccountId: { $in: accountIds } },
          ...(ledgerIds.length ? [{ journalEntryId: { $in: ledgerIds } }] : []),
        ],
        isDeleted: { $ne: true },
      }, {
        $set: {
          isDeleted: true,
          deletedAt: new Date(),
          updatedBy: req.user._id,
        },
      }, { session }),
      Ledger.updateMany({ _id: { $in: ledgerIds }, isDeleted: { $ne: true } }, {
        $set: {
          isDeleted: true,
          deletedAt: new Date(),
          updatedBy: req.user._id,
          notes: `Soft-deleted by guarded account removal: ${req.destructiveAction.reason}`,
        },
      }, { session }),
      ChartOfAccount.updateMany({ _id: { $in: accountIds } }, {
        $set: {
          isActive: false,
          description: `Deactivated by guarded account removal: ${req.destructiveAction.reason}`,
        },
      }, { session }),
    ])

    const deletedCodes = accounts.map((account) => account.accountCode)
    const missingCodes = codes.filter((code) => !deletedCodes.includes(code))

    await session.commitTransaction()
    res.json({
      success: true,
      message: 'Accounts deactivated and related rows soft-deleted',
      deleted: accounts.map((account) => ({
        id: account._id,
        accountCode: account.accountCode,
        accountName: account.accountName,
        accountType: account.accountType,
      })),
      counts: {
        detachedChildren: detachedChildren.modifiedCount || 0,
        unlinkedCustomers: unlinkedCustomers.modifiedCount || 0,
        unlinkedVendors: unlinkedVendors.modifiedCount || 0,
        unlinkedInventoryItems: unlinkedInventoryItems.modifiedCount || 0,
        deactivatedMappings: deactivatedMappings.modifiedCount || 0,
        softDeletedTransactions: softDeletedTransactions.modifiedCount || 0,
        softDeletedLedger: softDeletedLedger.modifiedCount || 0,
        deactivatedAccounts: deactivatedAccounts.modifiedCount || 0,
      },
      destructiveReason: req.destructiveAction.reason,
      missingCodes,
    })
  } catch (e) {
    await session.abortTransaction()
    console.error('Hard delete accounts error:', e)
    res.status(500).json({ success: false, message: 'Server error' })
  } finally {
    await session.endSession()
  }
})

}

module.exports = {
  registerAccountsRoutes,
}
