/** Domain helpers shared by VoucherTab, VoucherListPanel, and print model (no UI tokens). */

import {
  formatAmount,
  formatMoney,
  amountToWords as sharedAmountToWords,
  parseAmount,
  toMoney,
} from '../../../utils/money'

export const fmt = (n, currencyCode) => formatAmount(n, { currencyCode })
export const today = () => new Date().toISOString().slice(0, 10)

export const emptyLine = () => ({
  branch: '',
  acCode: '',
  inventoryItemId: '',
  stockCode: '',
  productType: '',
  stockGroup: '',
  metalSymbol: '',
  metalName: 'Gold',
  location: '',
  pcs: '',
  grossWeight: '',
  purity: '',
  pureWeight: '',
  weightInOz: '',
  availStock: '',
  rateType: 'OZ',
  metalRate: '',
  metalAmount: '',
  totalAmount: '',
  purityDiff: '',
  premiumValue: '',
  premiumAmount: '',
  makingCharges: '',
  vatType: 'VAT',
  remarks: '',
  type: 'Cash',
  typeCode: '',
  currCode: 'USD',
  currRate: '',
  currRateSource: 'manual',
  exp: '',
  vatNumber: '',
  vatInv: '',
  vatInvDate: '',
  hsnAc: '',
  vatRef: '',
  chqNo: '',
  chqDate: today(),
  chqBank: '',
  amountFC: '',
  amountLC: '',
  headerAmt: '',
  vatPer: '',
  vatAmountFC: '',
  vatAmountLC: '',
  amountWithVAT: '',
  headerAmountWithVAT: '',
  narration: '',
  referenceRate: '',
})

/** Valid Mongo ObjectId string for API / Mongoose line fields; otherwise null (omit bad casts). */
export const normalizeMongoIdField = (value) => {
  const s = String(value ?? '').trim()
  return /^[a-f\d]{24}$/i.test(s) ? s : null
}

export const emptyHeader = () => ({
  branch: '',
  partyCode: '',
  partyName: '',
  currCode: 'USD',
  currRate: '1.000000',
  currRateSource: 'currency_table',
  vocDate: today(),
  vocNo: '',
  salesman: '',
  docDate: today(),
  valueDate: today(),
  fixingType: 'fixing',
  hedge: false,
  metalRate: '',
  uzsRate: '',
  narration: '',
})

export const DOC_PREFIX_BY_TYPE = {
  payment: 'Pay',
  receipt: 'Rec',
  purchase: 'Pur',
  sale: 'Sal',
  metal_receipt: 'MRec',
  metal_payment: 'MPay',
  metal_transfer: 'MTr',
}

export const METAL_STOCK_VOUCHER_TYPES = ['purchase', 'sale', 'metal_receipt', 'metal_payment', 'metal_transfer']
export const METAL_STOCK_IN_VOUCHER_TYPES = ['purchase', 'metal_receipt']
export const METAL_STOCK_OUT_VOUCHER_TYPES = ['sale', 'metal_payment']
export const METAL_TRANSFER_VOUCHER_TYPES = ['metal_receipt', 'metal_payment']
export const METAL_PRODUCT_TRANSFER_VOUCHER_TYPES = ['metal_transfer']

export const isMetalStockVoucherType = (type) => (
  METAL_STOCK_VOUCHER_TYPES.includes(String(type || '').toLowerCase())
)
export const isMetalTransferVoucherType = (type) => (
  METAL_TRANSFER_VOUCHER_TYPES.includes(String(type || '').toLowerCase())
)
export const isMetalProductTransferVoucherType = (type) => (
  METAL_PRODUCT_TRANSFER_VOUCHER_TYPES.includes(String(type || '').toLowerCase())
)
export const hasMetalTransferLineQuantity = (line = {}) => (
  (parseFloat(line.grossWeight) || 0) > 0
  || (parseFloat(line.pureWeight) || 0) > 0
  || (parseFloat(line.pcs) || 0) > 0
)

/** Open metal line with no stock and no entered quantity or money. Zeros do not count. */
export const isOpenMetalLineBlank = (line = {}) => {
  const text = (value) => String(value ?? '').trim()
  const nonzero = (value) => {
    const n = parseFloat(text(value).replace(/,/g, ''))
    return Number.isFinite(n) && n !== 0
  }
  if (text(line.stockCode) || text(line.inventoryItemId) || text(line.productType)) return false
  return !(
    nonzero(line.grossWeight)
    || nonzero(line.pureWeight)
    || nonzero(line.pcs)
    || nonzero(line.metalAmount)
    || nonzero(line.amountLC)
    || nonzero(line.totalAmount)
    || nonzero(line.makingCharges)
    || nonzero(line.premiumAmount)
    || nonzero(line.vatAmountLC)
  )
}
export const isMetalStockInVoucherType = (type) => (
  METAL_STOCK_IN_VOUCHER_TYPES.includes(String(type || '').toLowerCase())
)
export const isMetalStockOutVoucherType = (type) => (
  METAL_STOCK_OUT_VOUCHER_TYPES.includes(String(type || '').toLowerCase())
)

/** Metal stock vouchers are Save → Submit only (no separate Approve/Post UI). */
export const isSaveSubmitOnlyVoucherType = (type) => isMetalStockVoucherType(type)

/**
 * User-facing workflow label for metal vouchers without migrating DB statuses.
 * Keep Save→Submit UX, but show actual `posted` so inventory recon is clear
 * (posted metal vouchers already moved stock). Mid-flight `approved` still shows as submitted.
 */
export function formatVoucherWorkflowStatusLabel(status, type) {
  const st = String(status || '').toLowerCase()
  if (!isSaveSubmitOnlyVoucherType(type)) return st || '—'
  if (st === 'approved') return 'submitted'
  return st || '—'
}

export const getDocYear = (dateValue) => {
  const dt = new Date(dateValue || Date.now())
  const year = Number.isFinite(dt.getTime()) ? dt.getFullYear() : new Date().getFullYear()
  return String(year)
}

export const parseAnyVoucherDocMeta = (docNo) => {
  const raw = String(docNo || '').trim()
  if (!raw) return null

  const numericOnly = raw.match(/^(\d+)$/)
  if (numericOnly) {
    const seq = Number(numericOnly[1])
    if (Number.isFinite(seq) && seq > 0) {
      return { prefix: '', year: 0, seq, sortKey: seq }
    }
  }

  const formatted = raw.match(/^([A-Za-z]+)\/(\d{4})\/(\d+)$/i)
  if (!formatted) return null

  const year = Number(formatted[2])
  const seq = Number(formatted[3])
  if (!Number.isFinite(year) || !Number.isFinite(seq) || seq <= 0) return null
  return {
    prefix: formatted[1],
    year,
    seq,
    sortKey: year * 100000 + seq,
  }
}

export const parseVoucherDocMeta = (docNo, voucherType) => {
  const raw = String(docNo || '').trim()
  if (!raw) return null

  const numericOnly = raw.match(/^(\d+)$/)
  if (numericOnly) {
    const seq = Number(numericOnly[1])
    if (Number.isFinite(seq) && seq > 0) {
      return { year: 0, seq, sortKey: seq }
    }
  }

  const prefix = DOC_PREFIX_BY_TYPE[String(voucherType || '').toLowerCase()] || ''
  if (!prefix) return null

  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const formatted = raw.match(new RegExp(`^${escapedPrefix}/(\\d{4})/(\\d+)$`, 'i'))
  if (!formatted) return null

  const year = Number(formatted[1])
  const seq = Number(formatted[2])
  if (!Number.isFinite(year) || !Number.isFinite(seq) || seq <= 0) return null
  return { year, seq, sortKey: year * 100000 + seq }
}

export const buildVoucherDocNo = (voucherType, docDate, sequence) => {
  const prefix = DOC_PREFIX_BY_TYPE[String(voucherType || '').toLowerCase()] || 'Doc'
  const year = getDocYear(docDate)
  return `${prefix}/${year}/${String(sequence).padStart(4, '0')}`
}

export const coerceVoucherDocNo = (voucherType, docNo, docDate) => {
  const type = String(voucherType || '').toLowerCase()
  const expectedPrefix = DOC_PREFIX_BY_TYPE[type]
  if (!expectedPrefix) return String(docNo || '').trim()

  const raw = String(docNo || '').trim()
  if (!raw) return buildVoucherDocNo(type, docDate, 1)

  const meta = parseAnyVoucherDocMeta(raw)
  if (!meta) return raw

  if (String(meta.prefix || '').toLowerCase() === expectedPrefix.toLowerCase()) {
    return raw
  }

  const year = meta.year === 0 ? getDocYear(docDate) : meta.year
  return buildVoucherDocNo(type, `${year}-01-01`, meta.seq)
}

export const normalizeLookupValue = (value) => String(value || '').trim().toLowerCase()
export const normalizeLineType = (value) => (value === 'Transfer' ? 'TT' : (value || 'Cash'))
/**
 * Last-resort AED display quote (1 USD = 3.674 AED) only when Currency Master has no AED row.
 * Receipt/payment settle rates must come from Currency Master, not this constant.
 */
export const FIXED_AED_RATE = 3.674
export const toFinitePositive = (value, fallback = 1) => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export const backendRateToDisplayRate = (backendRate, currCode, usePerUsdDisplay = false) => {
  const normalized = String(currCode || '').trim().toUpperCase()
  const r = toFinitePositive(backendRate, 1)
  if (normalized === 'USD') return 1
  if (usePerUsdDisplay) return 1 / r
  if (normalized === 'AED' && r < 2) return 1 / r
  return r
}

// Payment/receipt UI shows rates as "1 USD = FC" while backend stores "USD per FC".
export const displayRateToBackendRate = (displayRate, currCode, usePerUsdDisplay = false) => {
  const normalized = String(currCode || '').trim().toUpperCase()
  const r = parseFloat(displayRate) || 1
  if (normalized === 'USD') return 1
  if (usePerUsdDisplay && r > 0) return 1 / r
  if (normalized === 'AED' && r > 1) return 1 / r
  return r
}
export const normalizeRateType = (value) => {
  const normalized = String(value || '').trim().toUpperCase()
  if (!normalized || normalized === 'GOZ') return 'OZ'
  return normalized
}
export const normalizeVoucherFixingType = (value) => {
  const normalized = String(value || '').trim().toLowerCase()
  if (['fixing', 'fixed'].includes(normalized)) return 'fixing'
  if (['non-fixing', 'non_fixing', 'nonfixing', 'unfixed', 'unfix'].includes(normalized)) return 'non-fixing'
  return 'fixing'
}
export const formatPartyAddress = (...parts) => parts.map((part) => String(part || '').trim()).filter(Boolean).join(', ')

export const decodeInventoryCategoryMeta = (category) => {
  const raw = String(category || '')
  const meta = {}
  raw.split(';').forEach((pair) => {
    const [key, ...rest] = pair.split('=')
    if (!key || rest.length === 0) return
    meta[key.trim()] = rest.join('=').trim()
  })
  return {
    mainStock: String(meta.mainStock || '').toLowerCase(),
    itemType: String(meta.itemType || '').toLowerCase(),
    metalType: String(meta.metalType || '').toLowerCase(),
    purity: String(meta.purity || ''),
  }
}

export const normalizeMetalSymbol = (mainStock, metalType) => {
  const val = String(mainStock || metalType || '').trim().toLowerCase()
  if (val === 'gold') return 'XAU'
  if (val === 'silver') return 'XAG'
  if (val === 'platinum') return 'XPT'
  return 'XAU'
}

export const normalizeStockGroup = (mainStock, metalType) => {
  const val = String(mainStock || metalType || '').trim().toLowerCase()
  if (val === 'gold') return 'G'
  if (val === 'silver') return 'S'
  if (val === 'platinum') return 'P'
  return 'M'
}

export const toTitle = (value) => String(value || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()).trim()

const isInventoryCatalogProduct = (item) => String(item?.category || '').includes('recordType=product')

const isInventoryStockMapping = (item) => {
  const category = String(item?.category || '')
  return category.includes('mainStock=') && !category.includes('recordType=product')
}

const inventoryItemRecency = (item) => {
  const updated = Date.parse(item?.updatedAt || '')
  if (Number.isFinite(updated)) return updated
  const created = Date.parse(item?.createdAt || '')
  if (Number.isFinite(created)) return created
  return String(item?._id || '')
}

const preferNewerInventoryItem = (a, b) => {
  const aKey = inventoryItemRecency(a)
  const bKey = inventoryItemRecency(b)
  if (typeof aKey === 'number' && typeof bKey === 'number') return aKey >= bKey ? a : b
  return String(aKey) >= String(bKey) ? a : b
}

/** Stock dropdown options: mapping rows only (SKU + mainStock, not catalog products). */
export const getInventoryStockMappingOptions = (inventoryProducts = []) => (
  (Array.isArray(inventoryProducts) ? inventoryProducts : [])
    .filter((item) => String(item?.sku || '').trim())
    .filter(isInventoryStockMapping)
    .map((item) => {
      const meta = decodeInventoryCategoryMeta(item.category)
      const mainStock = toTitle(meta.mainStock || meta.metalType || 'Metal')
      return {
        code: String(item.sku || '').trim().toUpperCase(),
        metal: String(meta.mainStock || meta.metalType || 'zzzz').toLowerCase(),
        label: mainStock,
      }
    })
    .sort((a, b) => {
      const byMetal = a.metal.localeCompare(b.metal)
      if (byMetal !== 0) return byMetal
      return a.code.localeCompare(b.code)
    })
)

/**
 * Catalog Product Type options for the selected stock code.
 * Matches inventory create: products belong to a stock type (mainStock/metalType).
 * Dedupes by normalized name (keeps newest).
 */
export const getInventoryCatalogProductsForStock = (inventoryProducts = [], stockCode = '') => {
  const normalizedStockCode = String(stockCode || '').trim().toLowerCase()
  if (!normalizedStockCode) return []

  const list = Array.isArray(inventoryProducts) ? inventoryProducts : []
  const stockItem = list.find((item) => (
    isInventoryStockMapping(item)
    && String(item?.sku || '').trim().toLowerCase() === normalizedStockCode
  )) || list.find((item) => String(item?.sku || '').trim().toLowerCase() === normalizedStockCode)

  if (!stockItem) return []

  const stockMeta = decodeInventoryCategoryMeta(stockItem.category)
  const stockMetal = String(stockMeta.mainStock || stockMeta.metalType || '').trim().toLowerCase()
  if (!stockMetal) return []

  const matched = list.filter((item) => {
    if (!isInventoryCatalogProduct(item)) return false
    const meta = decodeInventoryCategoryMeta(item.category)
    const productMetal = String(meta.mainStock || meta.metalType || '').trim().toLowerCase()
    return productMetal === stockMetal
  })

  const byName = new Map()
  matched.forEach((item) => {
    const nameKey = String(item?.name || '').trim().toLowerCase()
    if (!nameKey) return
    const existing = byName.get(nameKey)
    byName.set(nameKey, existing ? preferNewerInventoryItem(existing, item) : item)
  })

  return [...byName.values()].sort((a, b) => (
    String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { sensitivity: 'base' })
  ))
}

export const decodeFullMeta = (category) => {
  const raw = String(category || '')
  const meta = {}
  raw.split(';').forEach((pair) => {
    const [key, ...rest] = pair.split('=')
    if (!key || rest.length === 0) return
    meta[key.trim()] = rest.join('=').trim()
  })
  return meta
}

export const getAccountCodeValue = (account) => String(account?.code || account?.accountCode || '').trim()
export const getAccountNameValue = (account) => String(account?.name || account?.accountName || '').trim().toLowerCase()

export const isBankLikeAccount = (account) => {
  const name = getAccountNameValue(account)
  const type = String(account?.accountType || '').trim().toLowerCase()
  const category = String(account?.category || '').trim().toLowerCase()
  const code = getAccountCodeValue(account).toLowerCase()
  return name.includes('bank')
    || type.includes('bank')
    || category.includes('bank')
    || code.includes('bank')
}

export const pickDefaultAccountCodeByType = (accounts, lineType) => {
  const normalizedType = normalizeLineType(lineType)
  const accountList = Array.isArray(accounts) ? accounts : []

  if (normalizedType === 'TT') {
    const bank = accountList.find((a) => {
      const name = getAccountNameValue(a)
      return name.includes('bank')
    })
    return getAccountCodeValue(bank)
  }

  if (normalizedType === 'Cash') {
    const cashOnHand = accountList.find((a) => {
      const name = getAccountNameValue(a)
      return name.includes('cash on hand')
    })
    if (cashOnHand) return getAccountCodeValue(cashOnHand)

    const petty = accountList.find((a) => {
      const name = getAccountNameValue(a)
      return name.includes('petty cash')
    })
    if (petty) return getAccountCodeValue(petty)

    const cash = accountList.find((a) => {
      const name = getAccountNameValue(a)
      return name.includes('cash')
    })
    return getAccountCodeValue(cash)
  }

  return ''
}

export function sortVouchersByDocNo(items, type) {
  const src = Array.isArray(items) ? [...items] : []
  return src.sort((a, b) => {
    const am = parseAnyVoucherDocMeta(a?.voucherMeta?.vocNo) || parseVoucherDocMeta(a?.voucherMeta?.vocNo, type)
    const bm = parseAnyVoucherDocMeta(b?.voucherMeta?.vocNo) || parseVoucherDocMeta(b?.voucherMeta?.vocNo, type)
    const ak = am?.sortKey ?? 0
    const bk = bm?.sortKey ?? 0
    if (ak !== bk) return ak - bk
    return new Date(a?.date || 0).getTime() - new Date(b?.date || 0).getTime()
  })
}

export function nextVocNo(list, voucherType, docDateOverride, fallbackList = []) {
  const src = Array.isArray(list) ? list : fallbackList
  const normalizedType = String(voucherType || '').toLowerCase()
  const currentYear = Number(getDocYear(docDateOverride))
  const nos = src
    .map((v) => parseAnyVoucherDocMeta(v?.voucherMeta?.vocNo) || parseVoucherDocMeta(v?.voucherMeta?.vocNo, normalizedType))
    .filter(Boolean)
    .filter((meta) => meta.year === 0 || meta.year === currentYear)
    .map((meta) => meta.seq)
    .filter((n) => Number.isFinite(n) && n > 0)
  const next = nos.length ? Math.max(...nos) + 1 : 1
  return buildVoucherDocNo(normalizedType, docDateOverride, next)
}

export function displayVoucherDocNo(voucher, voucherType, docDateFallback = '') {
  const meta = voucher?.voucherMeta || {}
  const docDate = meta.docDate || voucher?.date || docDateFallback
  const voucherKind = String(voucher?.type || voucherType || '').toLowerCase()
  return coerceVoucherDocNo(voucherKind, meta.vocNo, docDate)
}

export function computeVoucherGrandTotal(voucher, voucherType) {
  const m = voucher?.voucherMeta || {}
  const isRpList = ['receipt', 'payment'].includes(String(voucherType || '').toLowerCase())
  return (m.lineItems || []).reduce((sum, line) => {
    if (isRpList) {
      const fc = parseAmount(line.amountFC)
      if (fc != null && fc !== 0) return sum + fc
    }
    return sum + (
      parseAmount(line.amountWithVAT)
      ?? parseAmount(line.amountLC)
      ?? parseAmount(line.amountFC)
      ?? 0
    )
  }, 0)
}

/** Alloy Metal Loss AML-* metal_payment rows book grams only (USD amount stays 0). */
export function isAlloyMetalLossVoucher(voucher) {
  return /^AML-/i.test(String(voucher?.voucherMeta?.vocNo || ''))
}

/** Sum grossWeight on voucher line items (Metal Loss list / Open detail). */
export function sumVoucherMetalGrossGrams(voucher) {
  const lines = Array.isArray(voucher?.voucherMeta?.lineItems) ? voucher.voucherMeta.lineItems : []
  const total = lines.reduce((sum, line) => sum + (Number(line?.grossWeight || line?.pureWeight || 0) || 0), 0)
  return Math.round(total * 10000) / 10000
}

export function numberToWords(amount, options = {}) {
  return sharedAmountToWords(amount, options)
}

export { parseAmount, toMoney, formatAmount, formatMoney }

