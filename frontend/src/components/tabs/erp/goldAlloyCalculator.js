/** Live batch / mix codes: BMG-0001, BMG-0002, … */
export const ALLOY_MIX_CODE_PREFIX = 'BMG-'

/** Parse BMG-#### (also BMG-####__REV__…) → sequence number, or null. */
export function parseAlloyMixBatchSequence(mixCode = '') {
  const m = String(mixCode || '').trim().toUpperCase()
    .match(new RegExp(`^${ALLOY_MIX_CODE_PREFIX}(\\d+)`, 'i'))
  if (!m) return null
  const n = parseInt(m[1], 10)
  return Number.isFinite(n) ? n : null
}

/** Normalize user/API input to BMG-0001 (accepts 1, 0001, BMG-1, BMG-0001). */
export function normalizeAlloyMixBatchNo(raw = '') {
  const text = String(raw || '').trim().toUpperCase()
  if (!text) return ''
  const withPrefix = text.startsWith(ALLOY_MIX_CODE_PREFIX)
    ? text
    : /^\d+$/.test(text)
      ? `${ALLOY_MIX_CODE_PREFIX}${text}`
      : text
  const n = parseAlloyMixBatchSequence(withPrefix)
  if (n == null || n < 1) return ''
  return `${ALLOY_MIX_CODE_PREFIX}${String(n).padStart(4, '0')}`
}

/** UI Batch column: BMG-0002__REV__… → BMG-0002. */
export function displayAlloyMixBatchNo(raw = '') {
  const text = String(raw || '').trim()
  if (!text) return ''
  const stripped = text.replace(/__REV__.*$/i, '')
  return normalizeAlloyMixBatchNo(stripped) || stripped.toUpperCase()
}

/** Canonical batch key for floor-job maps (BMG-0002__REV__… → BMG-0002). */
export function alloyMixBatchKey(raw = '') {
  return String(displayAlloyMixBatchNo(raw) || '').trim().toUpperCase()
}

/**
 * Index AlloyMixJobs by ERP reasonBase and by BMG batch code.
 * Reason can drift after later Updated Mix ledger rows (e.g. BMG-0002 538.63 vs 538.49);
 * mix-code fallback still finds the closed job for Closed status / finish notes.
 */
export function indexAlloyMixJobsByReasonAndMixCode(jobs = []) {
  const byReason = {}
  const byMixCode = {}
  const isClosedJob = (job) => (
    String(job?.status || '').toLowerCase() === 'closed' || Boolean(job?.isDeleted)
  )
  const isRevCode = (job) => /__REV__/i.test(String(job?.mixCode || ''))

  const preferJob = (existing, job) => {
    if (!existing) return job
    if (isClosedJob(existing) && !isClosedJob(job)) return job
    if (isClosedJob(existing) === isClosedJob(job) && isRevCode(existing) && !isRevCode(job)) return job
    return existing
  }

  for (const job of jobs || []) {
    const reasonKey = String(job?.reasonBase || '').trim()
    if (reasonKey) byReason[reasonKey] = preferJob(byReason[reasonKey], job)

    const mixKey = alloyMixBatchKey(job?.rootMixCode || job?.mixCode || job?.batchNumber || '')
    if (mixKey) byMixCode[mixKey] = preferJob(byMixCode[mixKey], job)
  }
  return { byReason, byMixCode }
}

/** Resolve floor/ops job for a Posted mixes row (reason first, then BMG code). */
export function resolveAlloyMixJobForPostedRow(
  row = {},
  byReason = {},
  byMixCode = {},
  batchCodeFallback = '',
) {
  const reason = String(row?.reason || '').trim()
  if (reason && byReason[reason]) return byReason[reason]
  const mixKey = alloyMixBatchKey(
    row?.mixCode || row?.batchNumber || batchCodeFallback || '',
  )
  if (mixKey && byMixCode[mixKey]) return byMixCode[mixKey]
  return null
}

export function isValidAlloyMixBatchNo(raw = '') {
  return Boolean(normalizeAlloyMixBatchNo(raw))
}

/** Next free BMG-#### from existing job codes (counts archived __REV__ too). */
export function suggestNextAlloyMixBatchNo(mixCodes = []) {
  let seq = 1
  for (const code of mixCodes || []) {
    const n = parseAlloyMixBatchSequence(code)
    if (n != null) seq = Math.max(seq, n + 1)
  }
  return `${ALLOY_MIX_CODE_PREFIX}${String(seq).padStart(4, '0')}`
}

/** Karat → gold / alloy ratio percentages (sum 100). */
export const GOLD_ALLOY_KARAT_RECIPES = [
  { karat: 24, goldRatio: 100, alloyRatio: 0, label: '24K' },
  { karat: 22, goldRatio: 91.6, alloyRatio: 8.4, label: '22K' },
  { karat: 21, goldRatio: 87.5, alloyRatio: 12.5, label: '21K' },
  { karat: 18, goldRatio: 75, alloyRatio: 25, label: '18K' },
  { karat: 14, goldRatio: 58.333, alloyRatio: 41.667, label: '14K' },
]

export const GOLD_ALLOY_LINE_TEMPLATES = [
  { key: 'gold', label: 'gold', role: 'gold' },
  { key: 'silver', label: 'silver', role: 'alloy' },
  { key: 'copper', label: 'copper', role: 'extra' },
  { key: 'cadmium', label: 'cadmium', role: 'extra' },
  { key: 'platinum', label: 'platinum', role: 'extra' },
]

const GROSS_EPS = 0.00005

/**
 * Round alloy weights for calc/post.
 * Default 4 dp so mix target (e.g. 505.91 ÷ 0.916 = 552.3035) and copper
 * (46.3935) stay aligned — 3 dp was cutting totals to 552.304 / 46.394.
 * Pass more digits when a value must stay exact beyond 4 places.
 */
export function roundAlloyGrams(value, digits = 4) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const d = Math.max(0, Math.min(8, Number(digits) || 0))
  const f = 10 ** d
  return Math.round(n * f) / f
}

/** Display grams: keep at least 3 decimals, up to 4 (no silent cut-off of calc). */
export function formatAlloyGramsDisplay(value, { maxDigits = 4, minDigits = 0 } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString(undefined, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: Math.max(3, maxDigits),
  })
}

/** Normalize purity: 916 → 0.916, 91.6 → 0.916, 0.916 stays. */
export function normalizeAlloyPurity(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  if (n > 1.2 && n <= 100) return n / 100
  if (n > 100) return n / 1000
  return n
}

export function resolveKaratRecipe(karat) {
  const k = Number(karat)
  return GOLD_ALLOY_KARAT_RECIPES.find((row) => row.karat === k) || null
}

export function computeAlloyComponentGross(targetGross, ratioPercent) {
  const target = Number(targetGross)
  const ratio = Number(ratioPercent)
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(ratio)) return 0
  return roundAlloyGrams((target * ratio) / 100)
}

/**
 * Spreadsheet-style calculated mix gross from fine-gold input weight.
 * e.g. gold 200 g @ 18K (75%) → 200 / 0.75 = 266.6667 g finished.
 * goldRatioPercent is 75 for 18K (not 0.75).
 */
export function computeCalculatedGrossFromGoldWeight(goldGross, goldRatioPercent) {
  const g = Number(goldGross)
  const ratio = Number(goldRatioPercent)
  if (!(g > 0) || !(ratio > 0)) return ''
  return String(roundAlloyGrams(g / (ratio / 100), 4))
}

export function computeAlloyPure(gross, purity) {
  const g = Number(gross)
  const p = normalizeAlloyPurity(purity)
  if (!Number.isFinite(g) || g <= 0 || p <= 0) return 0
  return roundAlloyGrams(g * p)
}

function buildAlloyLineFromTemplate(row) {
  return {
    key: row.key,
    label: row.label,
    role: row.role,
    stockId: '',
    stockLabel: '',
    gross: '',
    purity: row.role === 'extra' ? '' : '1',
    pure: 0,
  }
}

/** Full template set (includes hidden extras). Prefer createBlankAlloyMixLines for new mixes. */
export function createEmptyAlloyLines() {
  return GOLD_ALLOY_LINE_TEMPLATES.map(buildAlloyLineFromTemplate)
}

/** New mix starts with no rows — user adds them one-by-one with + Add. */
export function createBlankAlloyMixLines() {
  return []
}

/**
 * Metal row types not yet on the mix (user picks one when clicking + Add).
 * When stockOptions is provided, only metals that have a matching catalog product
 * (not stock types / finished alloy) are offered — e.g. hide cadmium/platinum until created.
 */
export function listAvailableAlloyLineTemplates(lines = [], { stockOptions } = {}) {
  const used = new Set((Array.isArray(lines) ? lines : []).map((line) => String(line.key)))
  const unused = GOLD_ALLOY_LINE_TEMPLATES.filter((row) => !used.has(row.key))
  if (stockOptions === undefined) return unused
  return unused.filter((row) => buildAlloyInputStockOptionsForLine(stockOptions, row.key).length > 0)
}

/** Append a chosen metal row by template key (e.g. gold, silver, copper). */
export function addAlloyLineByKey(lines = [], key) {
  const list = Array.isArray(lines) ? [...lines] : []
  const templateKey = String(key || '').trim()
  if (!templateKey) return list
  if (list.some((line) => line.key === templateKey)) return list
  const template = GOLD_ALLOY_LINE_TEMPLATES.find((row) => row.key === templateKey)
  if (!template) return list
  list.push(buildAlloyLineFromTemplate(template))
  return list
}

/** @deprecated Prefer addAlloyLineByKey after user selects a metal. */
export function addNextAlloyExtraLine(lines = []) {
  const next = listAvailableAlloyLineTemplates(lines)[0]
  return next ? addAlloyLineByKey(lines, next.key) : (Array.isArray(lines) ? [...lines] : [])
}

/** Remove any mix row (including gold / silver) so user can rebuild from empty. */
export function removeAlloyExtraLine(lines = [], key) {
  const list = Array.isArray(lines) ? lines : []
  return list.filter((line) => line.key !== key)
}

/**
 * Split alloy gross across primary alloy (silver) + any extra metal rows
 * already on the mix (copper, cadmium, platinum). Equal shares; last row
 * absorbs rounding so the mix still balances.
 */
function allocateAlloyGrossShares(alloyGross, shareCount) {
  const n = Number(shareCount) || 0
  const total = Number(alloyGross) || 0
  if (n <= 0 || !(total > 0)) return []
  if (n === 1) return [roundAlloyGrams(total)]
  const each = roundAlloyGrams(total / n)
  const shares = Array.from({ length: n }, () => each)
  const allocated = roundAlloyGrams(each * (n - 1))
  shares[n - 1] = roundAlloyGrams(total - allocated)
  return shares
}

/** Apply karat ratios + target gross onto gold and alloy-metal lines. */
export function applyAlloyRecipeToLines(lines, {
  targetGross,
  goldRatio,
  alloyRatio,
} = {}) {
  const list = Array.isArray(lines) ? lines : createEmptyAlloyLines()
  const goldGross = computeAlloyComponentGross(targetGross, goldRatio)
  const alloyGross = computeAlloyComponentGross(targetGross, alloyRatio)
  const alloyMetalIndexes = list
    .map((line, index) => ((line.role === 'alloy' || line.role === 'extra') ? index : -1))
    .filter((index) => index >= 0)
  const shares = allocateAlloyGrossShares(alloyGross, alloyMetalIndexes.length)
  const shareByIndex = new Map(alloyMetalIndexes.map((index, i) => [index, shares[i]]))

  return list.map((line, index) => {
    if (line.role === 'gold') {
      const gross = goldGross > 0 ? goldGross : ''
      const purity = line.purity === '' || line.purity == null ? '1' : line.purity
      return {
        ...line,
        gross,
        purity,
        pure: computeAlloyPure(gross, purity),
      }
    }
    if (shareByIndex.has(index)) {
      const share = shareByIndex.get(index)
      const gross = share > 0 ? share : ''
      const purity = line.purity === '' || line.purity == null ? '1' : line.purity
      return {
        ...line,
        gross,
        purity,
        pure: computeAlloyPure(gross, purity),
      }
    }
    return {
      ...line,
      pure: computeAlloyPure(line.gross, line.purity),
    }
  })
}

export function summarizeAlloyLines(lines = [], targetGross = 0) {
  const list = Array.isArray(lines) ? lines : []
  const totalGross = roundAlloyGrams(list.reduce((sum, line) => sum + Number(line.gross || 0), 0))
  const totalPure = roundAlloyGrams(list.reduce((sum, line) => sum + Number(line.pure || 0), 0))
  const target = Number(targetGross) || 0
  const diff = roundAlloyGrams(totalGross - target)
  const percent = target > 0 ? roundAlloyGrams((totalGross / target) * 100, 2) : 0
  const balanced = target > 0 && Math.abs(diff) <= GROSS_EPS
  return {
    totalGross,
    totalPure,
    target,
    diff,
    percent,
    balanced,
    checkLabel: !target
      ? 'Enter target gross weight'
      : balanced
        ? '100%'
        : `${percent}% (${diff > 0 ? '+' : ''}${diff} g)`,
  }
}

function formatAlloyStockLabel({ name, mainStock, purity, quantity, includeQty = false } = {}) {
  const qty = Number(quantity || 0)
  const qtyPart = includeQty
    ? ` · ${qty.toLocaleString(undefined, { maximumFractionDigits: 3 })} g`
    : ''
  return `${name || ''}${mainStock ? ` (${mainStock})` : ''}${purity ? ` · p ${purity}` : ''}${qtyPart}`
}

function isSoftDeletedInventoryProduct(item = {}) {
  if (item?.isDeleted === true || item?.deleted === true) return true
  const name = String(item?.name || '')
  // Staging soft-deleted duplicates are renamed e.g. "14K Alloyed Gold (duplicate — …)".
  if (/\(duplicate\b/i.test(name)) return true
  return false
}

function normalizeAlloyProductKey(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/\(duplicate[^)]*\)/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function buildAlloyStockOptions(inventoryProducts = []) {
  const list = Array.isArray(inventoryProducts) ? inventoryProducts : []
  return list
    .map((item) => {
      const id = String(item?._id || item?.id || '')
      if (!id) return null
      if (isSoftDeletedInventoryProduct(item)) return null
      const category = String(item?.category || '')
      const pairs = Object.fromEntries(
        category.split(';').map((part) => {
          const i = part.indexOf('=')
          if (i < 0) return [part.trim(), '']
          return [part.slice(0, i).trim(), part.slice(i + 1).trim()]
        }).filter(([k]) => k),
      )
      const mainStock = pairs.mainStock || pairs.metalType || ''
      const isProduct = pairs.recordType === 'product'
      const purity = pairs.productPurity || pairs.purity || ''
      const name = String(item?.name || '').trim() || id
      const kind = isProduct ? 'product' : 'stock-type'
      const quantity = Number(item?.quantity || 0)
      return {
        id,
        name,
        label: formatAlloyStockLabel({ name, mainStock, purity, quantity, includeQty: false }),
        inputLabel: formatAlloyStockLabel({ name, mainStock, purity, quantity, includeQty: true }),
        mainStock,
        purity,
        kind,
        quantity,
      }
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'product' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
}

/** Catalog products only for mix input Select inventory (excludes stock types). */
export function buildAlloyInputStockOptions(stockOptions = [], { excludeIds = [] } = {}) {
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(String).filter(Boolean))
  return (Array.isArray(stockOptions) ? stockOptions : []).filter((row) => (
    row.kind === 'product'
    && !excluded.has(String(row.id))
  ))
}

/** True when catalog product matches the mix line metal (gold → gold / Balance alloy, etc.). */
export function matchesAlloyLineMetal(option = {}, lineKey = '') {
  const key = String(lineKey || '').toLowerCase().trim()
  const text = `${option?.mainStock || ''} ${option?.name || ''}`.toLowerCase()
  if (!key || !text.trim()) return false
  if (key === 'gold') {
    // Include Balance 22K Alloy / alloyed gold under gold category; still exclude other metals.
    if (/silver|copper|cadmium|platinum/.test(text) && !/gold/.test(text)) return false
    return /gold/.test(text)
      || (/alloy|alloyed/.test(text) && (option?.mainStock || '').toLowerCase() === 'gold')
  }
  if (key === 'silver') return /silver/.test(text)
  if (key === 'copper') return /copper/.test(text)
  if (key === 'cadmium') return /cadmium/.test(text)
  if (key === 'platinum') return /platinum/.test(text)
  // Unknown line key: fall back to name/mainStock containing the key.
  return text.includes(key)
}

/**
 * Input products for one stock row only (gold line → gold products, silver → silver, …).
 * Keeps the currently selected id even if it no longer matches, so the select stays valid.
 */
export function buildAlloyInputStockOptionsForLine(
  stockOptions = [],
  lineKey = '',
  { excludeIds = [], selectedId = '' } = {},
) {
  const base = buildAlloyInputStockOptions(stockOptions, { excludeIds })
  const matched = base.filter((row) => matchesAlloyLineMetal(row, lineKey))
  const selected = String(selectedId || '').trim()
  if (!selected) return matched
  if (matched.some((row) => String(row.id) === selected)) return matched
  const orphan = (Array.isArray(stockOptions) ? stockOptions : [])
    .find((row) => String(row.id) === selected)
  return orphan ? [orphan, ...matched] : matched
}

function optionPurityScore(option) {
  return normalizeAlloyPurity(option?.purity)
}

function catalogProductOptions(stockOptions = []) {
  const list = Array.isArray(stockOptions) ? stockOptions : []
  const products = list.filter((row) => row.kind === 'product')
  return products.length ? products : list
}

/** Prefer fine / near-1 purity gold for the mix gold line. */
export function pickPreferredFineGoldStock(stockOptions = []) {
  const list = catalogProductOptions(stockOptions)
  const goldish = list.filter((row) => (
    /gold/i.test(`${row.mainStock} ${row.name}`)
    && !/alloy|alloyed/i.test(`${row.mainStock} ${row.name}`)
  ))
  const pool = goldish.length ? goldish : list.filter((row) => !/alloy|alloyed/i.test(`${row.mainStock} ${row.name}`))
  const fineNamed = pool.find((row) => /fine|pure|9999|999\b|24\s*k|bar/i.test(row.name) && optionPurityScore(row) >= 0.99)
  if (fineNamed) return fineNamed
  const byPurity = [...pool].sort((a, b) => optionPurityScore(b) - optionPurityScore(a))
  const best = byPurity.find((row) => optionPurityScore(row) >= 0.99)
  return best || byPurity[0] || null
}

/** Prefer silver (or other non-gold) catalog product for the alloy metal line. */
export function pickPreferredAlloyMetalStock(stockOptions = []) {
  const list = catalogProductOptions(stockOptions)
  const silver = list.find((row) => /silver/i.test(`${row.mainStock} ${row.name}`))
  if (silver) return silver
  return list.find((row) => (
    !/gold/i.test(`${row.mainStock} ${row.name}`)
    || (/alloy|alloyed/i.test(`${row.mainStock} ${row.name}`) && optionPurityScore(row) < 0.2)
  )) || null
}

function formatAlloyPurityLabel(raw) {
  const p = normalizeAlloyPurity(raw)
  if (!(p > 0)) return ''
  return String(roundAlloyGrams(p, 4))
}

function scoreFinishedAlloyOption(row, karatNum) {
  const key = normalizeAlloyProductKey(row?.name)
  const canonical = normalizeAlloyProductKey(`${karatNum}k alloyed gold`)
  let score = 0
  if (key === canonical) score += 100
  if (key === normalizeAlloyProductKey(`${karatNum}k alloy`)) score += 80
  if (new RegExp(`^${karatNum}\\s*k\\b`, 'i').test(String(row?.name || ''))) score += 20
  if (/alloyed/i.test(String(row?.name || ''))) score += 10
  // Prefer lowercase catalog names used as the live MG finished product.
  if (String(row?.name || '') === String(row?.name || '').toLowerCase()) score += 5
  score += Math.min(10, Number(row?.quantity || 0) > 0 ? 5 : 0)
  return score
}

/** Collapse same-karat duplicates (e.g. "14K Alloyed Gold" vs "14k alloyed gold"). */
export function dedupeFinishedAlloyOptions(options = [], karat = '') {
  const karatNum = Number(karat)
  const list = Array.isArray(options) ? options : []
  const byKey = new Map()
  for (const row of list) {
    const key = normalizeAlloyProductKey(row?.name) || String(row?.id || '')
    if (!key) continue
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, row)
      continue
    }
    const prevScore = scoreFinishedAlloyOption(prev, karatNum)
    const nextScore = scoreFinishedAlloyOption(row, karatNum)
    if (nextScore > prevScore) byKey.set(key, row)
  }
  return [...byKey.values()].sort((a, b) => (
    scoreFinishedAlloyOption(b, karatNum) - scoreFinishedAlloyOption(a, karatNum)
    || String(a.name || '').localeCompare(String(b.name || ''))
  ))
}

/** Finished alloyed-gold catalog hint for the selected karat (e.g. 22k Alloyed Gold). */
export function findFinishedAlloyProductHint(karat, stockOptions = []) {
  const recipe = resolveKaratRecipe(karat)
  const karatNum = Number(karat)
  const targetPurity = recipe ? normalizeAlloyPurity(recipe.goldRatio) : 0
  const targetPurityLabel = formatAlloyPurityLabel(targetPurity)
  const preferred = listFinishedAlloyOptionsForKarat(karat, stockOptions)[0] || null
  if (preferred) {
    const purityLabel = preferred.purity || targetPurityLabel
    return {
      id: preferred.id,
      name: preferred.name,
      purity: purityLabel,
      message: `Finished product available: ${preferred.name}${purityLabel ? ` (purity ${purityLabel})` : ''}. Ready to post mix when confirmed.`,
    }
  }
  const label = recipe?.label || `${karatNum}K`
  return {
    id: '',
    name: '',
    purity: targetPurityLabel,
    message: `No ${label} alloyed-gold product in inventory yet. Create one under Alloy (e.g. ${label} Alloyed Gold, purity ${targetPurityLabel || '—'}) when ready — optional.`,
  }
}

/** Alloy finished-product dropdown options, optionally locked to the selected karat. */
export function listFinishedAlloyOptionsForKarat(karat, stockOptions = []) {
  const list = catalogProductOptions(stockOptions).filter((row) => (
    /alloy|alloyed/i.test(`${row.name} ${row.mainStock}`)
    && !/\(duplicate\b/i.test(String(row.name || ''))
  ))
  const karatNum = Number(karat)
  if (!(karatNum > 0)) return dedupeFinishedAlloyOptions(list, karat)
  const recipe = resolveKaratRecipe(karatNum)
  const targetPurity = recipe ? normalizeAlloyPurity(recipe.goldRatio) : 0
  const karatRe = new RegExp(`${karatNum}\\s*k`, 'i')
  const matched = list.filter((row) => {
    const text = `${row.name} ${row.mainStock}`
    if (karatRe.test(text)) return true
    if (!(targetPurity > 0)) return false
    return Math.abs(optionPurityScore(row) - targetPurity) <= 0.01
  })
  // Prefer karat-matched products so Post/Update always hit the right inventory SKU.
  return dedupeFinishedAlloyOptions(matched.length ? matched : list, karatNum)
}

/** Infer karat number from finished alloy name / purity (e.g. "22K Alloyed Gold" → 22). */
export function inferKaratFromFinishedAlloyOption(option = {}) {
  const text = `${option?.name || ''} ${option?.mainStock || ''}`
  const named = text.match(/(\d{1,2})\s*k/i)
  if (named) {
    const n = Number(named[1])
    if (n > 0 && resolveKaratRecipe(n)) return n
  }
  const purity = optionPurityScore(option)
  if (!(purity > 0)) return null
  const hit = GOLD_ALLOY_KARAT_RECIPES.find((row) => (
    Math.abs(normalizeAlloyPurity(row.goldRatio) - purity) <= 0.01
  ))
  return hit?.karat || null
}

/**
 * Available stock wash list: Balance * Alloy and * alloyed gold only.
 * Bare catalog rows like "14K alloy" stay out of this tab.
 */
export function isAvailableFinishedAlloyStockProduct(option = {}) {
  const name = String(option?.name || '').trim()
  if (!name) return false
  if (/balance/i.test(name) && /alloy/i.test(name)) return true
  if (/alloyed/i.test(name)) return true
  return false
}

/**
 * Finished alloy products with on-hand balance for the New mix → Available stock tab
 * (e.g. Balance 22K Alloy / 22K Alloyed Gold remaining grams).
 */
export function listAvailableFinishedAlloyStock(stockOptions = [], { karat } = {}) {
  return listFinishedAlloyOptionsForKarat(karat || '', stockOptions)
    .filter((row) => isAvailableFinishedAlloyStockProduct(row))
    .filter((row) => Number(row.quantity) > GROSS_EPS)
    .map((row) => ({
      ...row,
      onHand: roundAlloyGrams(Number(row.quantity) || 0),
      karat: inferKaratFromFinishedAlloyOption(row),
    }))
}

/**
 * Add (or replace) a finished-alloy available-stock row on the mix.
 * Used to balance New mix with known gross/purity from inventory.
 */
export function addAvailableFinishedStockToMixLines(lines = [], option = {}, { gross } = {}) {
  const id = String(option?.id || '')
  const list = Array.isArray(lines) ? [...lines] : []
  if (!id) return list
  const qty = roundAlloyGrams(gross != null && gross !== '' ? Number(gross) : Number(option.quantity || option.onHand || 0))
  if (!(qty > 0)) return list
  const purity = option.purity || ''
  const key = `available-${id}`
  const nextLine = {
    key,
    label: option.name || 'available stock',
    role: 'extra',
    stockId: id,
    stockLabel: option.name || '',
    gross: qty,
    purity: purity || '1',
    pure: computeAlloyPure(qty, purity || '1'),
    fromAvailableStock: true,
  }
  const idx = list.findIndex((line) => line.key === key || String(line.stockId) === id)
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...nextLine }
    return list
  }
  list.push(nextLine)
  return list
}

/** Blank optional metal row for Available stock → Post as mix batch (e.g. cadmium). */
export function createAvailableWashExtraRow() {
  return {
    key: `wash-extra-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    stockId: '',
    gross: '',
    purity: '',
  }
}

/**
 * Append optional metals (cadmium, etc.) onto a Balance / available-stock wash mix.
 * Balance purity stays on the available-stock line; extras keep their own gross / purity.
 */
export function appendAvailableWashExtrasToMixLines(lines = [], extras = [], stockOptions = []) {
  let list = Array.isArray(lines) ? [...lines] : []
  const options = Array.isArray(stockOptions) ? stockOptions : []
  for (const extra of (Array.isArray(extras) ? extras : [])) {
    const stockId = String(extra?.stockId || '').trim()
    const gross = roundAlloyGrams(Number(extra?.gross) || 0)
    if (!stockId || !(gross > 0)) continue
    const option = options.find((row) => String(row.id) === stockId)
    const purityRaw = extra?.purity !== undefined && extra?.purity !== ''
      ? extra.purity
      : (option?.purity || '1')
    const purity = purityRaw || '1'
    const key = String(extra?.key || `wash-extra-${stockId}`)
    const nextLine = {
      key,
      label: option?.name || 'metal',
      role: 'extra',
      stockId,
      stockLabel: option?.name || '',
      gross,
      purity,
      pure: computeAlloyPure(gross, purity),
      fromAvailableWashExtra: true,
    }
    const idx = list.findIndex((line) => line.key === key || (
      line.fromAvailableWashExtra && String(line.stockId) === stockId
    ))
    if (idx >= 0) list[idx] = { ...list[idx], ...nextLine }
    else list.push(nextLine)
  }
  return list
}

/**
 * Build Balance (known purity) + optional metals for Available stock wash / Add to mix.
 * Target gross = Balance use + metal grosses (balanced by construction).
 */
export function buildAvailableStockWashMix({
  option = {},
  balanceGross,
  extras = [],
  stockOptions = [],
} = {}) {
  const qty = roundAlloyGrams(
    balanceGross != null && balanceGross !== ''
      ? Number(balanceGross)
      : Number(option.onHand || option.quantity || 0),
  )
  let lines = addAvailableFinishedStockToMixLines([], option, { gross: qty })
  lines = appendAvailableWashExtrasToMixLines(lines, extras, stockOptions)
  const targetGross = roundAlloyGrams(
    lines.reduce((sum, line) => sum + (Number(line.gross) || 0), 0),
  )
  return { lines, targetGross, balanceGross: qty }
}

/**
 * Suggest how many grams of available finished stock to add:
 * remaining shortfall to target when short, otherwise full on-hand.
 */
export function suggestAvailableStockAddGross({ onHand, lines = [], targetGross } = {}) {
  const hand = roundAlloyGrams(Number(onHand) || 0)
  if (!(hand > 0)) return 0
  const summary = summarizeAlloyLines(lines, targetGross)
  const target = Number(targetGross)
  if (Number.isFinite(target) && target > 0) {
    const shortfall = roundAlloyGrams(target - Number(summary.totalGross || 0))
    if (shortfall > GROSS_EPS) return roundAlloyGrams(Math.min(hand, shortfall))
  }
  return hand
}

export function isAlloyExtraLineActive(line = {}) {
  return Boolean(String(line.stockId || '').trim())
    || Math.abs(Number(line.gross || 0)) > GROSS_EPS
    || Math.abs(Number(line.pure || 0)) > GROSS_EPS
}

/** Visible rows: always gold + alloy; extras only when active or showExtras. */
export function visibleAlloyLines(lines = [], { showExtras = false } = {}) {
  const list = Array.isArray(lines) ? lines : []
  return list.filter((line) => (
    line.role !== 'extra' || showExtras || isAlloyExtraLineActive(line)
  ))
}

/** Active consume lines for posting (stock + gross). */
export function activeAlloyMixLines(lines = []) {
  return (Array.isArray(lines) ? lines : []).filter((line) => (
    String(line.stockId || '').trim()
    && Math.abs(Number(line.gross || 0)) > GROSS_EPS
  ))
}

export function validateAlloyMixPost({
  karat,
  targetGross,
  lines = [],
  finishedProductId = '',
  stockOptions = [],
} = {}) {
  if (!Number(karat)) {
    return { ok: false, message: 'Select karat' }
  }
  const summary = summarizeAlloyLines(lines, targetGross)
  if (!summary.balanced) {
    return { ok: false, message: `Mix not balanced (${summary.checkLabel})` }
  }
  const finishedId = String(finishedProductId || '').trim()
  if (!finishedId) {
    return { ok: false, message: 'Select finished alloy product to receive' }
  }
  const finished = (Array.isArray(stockOptions) ? stockOptions : []).find((row) => row.id === finishedId)
  if (!finished) {
    return { ok: false, message: 'Finished product not found in inventory' }
  }
  const active = activeAlloyMixLines(lines)
  if (!active.length) {
    return { ok: false, message: 'Select input stocks with gross weight' }
  }
  // Available-stock add-on / wash may consume the same finished SKU (net receive later).
  const finishedAsInput = active.filter((line) => String(line.stockId) === finishedId)
  if (finishedAsInput.length) {
    const allFromAvailable = finishedAsInput.every((line) => line.fromAvailableStock)
    if (!allFromAvailable) {
      return { ok: false, message: 'Finished product cannot also be an input stock' }
    }
  }
  for (const line of active) {
    const option = (Array.isArray(stockOptions) ? stockOptions : []).find((row) => row.id === line.stockId)
    if (option && option.kind && option.kind !== 'product') {
      return {
        ok: false,
        message: `Use a catalog product for ${line.label || 'input'} (not a stock type)`,
      }
    }
    const onHand = Number(option?.quantity || 0)
    const need = Number(line.gross || 0)
    if (onHand + GROSS_EPS < need) {
      return {
        ok: false,
        message: `Insufficient stock for ${option?.name || line.label}. Available ${onHand} g, need ${need} g`,
      }
    }
  }
  return {
    ok: true,
    message: '',
    karat: Number(karat),
    targetGross: Number(targetGross),
    finishedProductId: finishedId,
    finishedName: finished.name,
    lines: active,
  }
}

/**
 * Build alloy-mix API body.
 * When a line has originalGross > gross (Update oxidation), consume originalGross
 * so vault still loses the burned metal; finished target stays at the new gross sum.
 * Metal Loss AML uses lossGross = this Update only (prior remain − new remain).
 * Update Mix keeps prior AML vouchers (preserveMetalLoss) so 2 Updates → 2 Metal
 * Loss account entries that sum to the cumulative total.
 */
export function buildAlloyMixPayload({
  karat,
  targetGross,
  finishedProductId,
  lines = [],
  description = '',
  reuseMixCode = '',
  lossDepartment = '',
} = {}) {
  const reuse = normalizeAlloyMixBatchNo(reuseMixCode)
    || String(reuseMixCode || '').trim().toUpperCase()
  const dept = String(lossDepartment || '').trim()
  const active = activeAlloyMixLines(lines)
  const finishedId = String(finishedProductId || '')
  const allowFinishedAsInput = Boolean(
    finishedId
    && active.some((line) => (
      line.fromAvailableStock && String(line.stockId) === finishedId
    )),
  )
  return {
    karat: Number(karat),
    targetGross: Number(targetGross),
    finishedProductId: finishedId,
    allowFinishedAsInput,
    lines: active.map((line) => {
      const remain = Number(line.gross) || 0
      const original = Number(line.originalGross)
      const consume = Number.isFinite(original) && original > remain + 0.0005
        ? original
        : remain
      const priorRemain = Number(line.priorRemainGross)
      const payload = {
        itemId: String(line.stockId),
        gross: consume,
        role: line.role || '',
        label: line.label || '',
        ...(line.fromAvailableStock ? { fromAvailableStock: true } : {}),
      }
      // Remain in finished after oxidation (inventory / Inputs OUT).
      if (consume > remain + 0.0005) {
        payload.remainGross = remain
      }
      // This-Update AML only — prior Melting AML stays on account 5500.
      if (Number.isFinite(priorRemain) && priorRemain >= 0) {
        payload.lossGross = roundAlloyGrams(Math.max(0, priorRemain - remain))
      } else if (consume > remain + 0.0005) {
        payload.lossGross = roundAlloyGrams(Math.max(0, consume - remain))
      }
      return payload
    }),
    ...(description ? { description: String(description) } : {}),
    ...(reuse ? { reuseMixCode: reuse } : {}),
    ...(dept ? { lossDepartment: dept } : {}),
  }
}

/** Mapping type for Gold Alloy Update metal-loss GL (debit expense / credit inventory). */
export const ALLOY_METAL_LOSS_MAPPING_TYPE = 'alloy_metal_loss'

/** Legacy vault Add metal reason (pre consume/receive vault-add wording). */
function isLegacyVaultAddMetalReason(reason = '') {
  return /—\s*vault\s+add\s+metal\b/i.test(String(reason || ''))
}

function isVaultAddReceiveReason(reason = '') {
  return /—\s*receive\b/i.test(String(reason || ''))
    && /\(\s*vault\s+add\s*\)/i.test(String(reason || ''))
}

function alloyMixReasonBase(reason = '') {
  const text = String(reason || '')
  const matched = text.match(/^(.*) — (?:consume|receive|vault\s+add\s+metal)\b/i)
  return (matched ? matched[1] : text).trim()
}

/** Posted vs Updated — encoded in mix reason base when re-posted from Update/Edit. */
export function alloyMixStatusFromReason(reason = '') {
  return /\bupdated\b/i.test(String(reason || '')) ? 'updated' : 'posted'
}

/** Reason base for a new/Edit post (`posted`) or metal-loss Update (`updated`). */
export function buildAlloyMixReasonBase({
  karat,
  targetGross,
  status = 'posted',
} = {}) {
  const k = Number(karat)
  const target = roundAlloyGrams(Number(targetGross) || 0)
  const karatPart = Number.isFinite(k) && k > 0 ? `${k}K ` : ''
  const statusPart = String(status).toLowerCase() === 'updated' ? ' · updated' : ''
  return `Gold alloy mix (${karatPart}${target} g${statusPart})`
}

function isAlloyMixMovementReason(reason = '') {
  const text = String(reason || '')
  if (!/ — (?:consume|receive)\b/i.test(text) && !isLegacyVaultAddMetalReason(text)) {
    return false
  }
  return /alloy|alloyed|alloy\s*mix|gold alloy mix|\d+\s*k/i.test(text)
}

function inferAlloyLineMeta(nameOrLabel = '') {
  const text = String(nameOrLabel || '').toLowerCase()
  const template = GOLD_ALLOY_LINE_TEMPLATES.find((row) => (
    text === row.key || text === row.label || text.includes(row.key) || text.includes(row.label)
  ))
  if (template) return { key: template.key, label: template.label, role: template.role }
  if (/gold/i.test(text) && !/alloy/i.test(text)) return { key: 'gold', label: 'gold', role: 'gold' }
  if (/silver/i.test(text)) return { key: 'silver', label: 'silver', role: 'alloy' }
  if (/copper/i.test(text)) return { key: 'copper', label: 'copper', role: 'extra' }
  if (/cadmium/i.test(text)) return { key: 'cadmium', label: 'cadmium', role: 'extra' }
  if (/platinum/i.test(text)) return { key: 'platinum', label: 'platinum', role: 'extra' }
  return { key: '', label: String(nameOrLabel || '').trim(), role: 'extra' }
}

/**
 * Vault consume for Update originalGross. Prefer consumeGross — after oxidation,
 * display `gross` is remain-in-bar; using it would reset loss to the last delta only.
 */
export function resolveAlloyUpdateOriginalGross(postedConsumedRow = {}) {
  const consume = Number(postedConsumedRow?.consumeGross)
  if (Number.isFinite(consume) && consume > 0) return roundAlloyGrams(consume)
  const gross = Number(postedConsumedRow?.gross)
  return Number.isFinite(gross) && gross > 0 ? roundAlloyGrams(gross) : 0
}

/** Build one posted-mix row from a successful postAlloyMix API result. */
export function buildPostedAlloyMixEntryFromResult(result = {}, { at = new Date().toISOString() } = {}) {
  const karat = Number(result?.karat) || null
  const targetGross = Number(result?.targetGross) || 0
  const finishedName = result?.finishedProduct?.name || ''
  const finishedProductId = String(result?.finishedProduct?.id || '')
  const reason = String(result?.reason || '').trim()
  const consumed = (Array.isArray(result?.consumed) ? result.consumed : []).map((row) => {
    const meta = inferAlloyLineMeta(row.label || row.name || '')
    const consumeGross = Number(row.gross) || 0
    const remainRaw = row.remainGross != null ? Number(row.remainGross) : null
    const remainGross = Number.isFinite(remainRaw) ? remainRaw : null
    const displayGross = (
      remainGross != null && remainGross >= 0 && remainGross <= consumeGross + 0.0005
    )
      ? roundAlloyGrams(remainGross)
      : consumeGross
    return {
      itemId: String(row.itemId || ''),
      name: row.name || row.label || '',
      // Display remain-in-bar when oxidation encoded remain; keep vault take separately.
      gross: displayGross,
      consumeGross,
      remainGross,
      lossGross: row.lossGross != null ? Number(row.lossGross) : null,
      key: meta.key,
      label: meta.label || row.label || '',
      role: meta.role,
    }
  })
  return {
    id: `post-${at}-${finishedName}-${targetGross}`,
    at,
    karat,
    targetGross,
    finishedName,
    finishedProductId,
    finishedQtyAfter: Number(result?.finishedProduct?.quantity) || null,
    consumed,
    reason,
    status: alloyMixStatusFromReason(reason),
    actorName: '',
  }
}

/**
 * Oxidation Update vaults the full consume, but Inputs (OUT) should show metals
 * remaining in the finished bar. When remain was not encoded on the movement,
 * scale consume → remain so sum(inputs) = finished target.
 */
export function applyOxidationRemainToConsumedDisplay(consumed = [], targetGross) {
  const list = (Array.isArray(consumed) ? consumed : []).map((row) => ({ ...row }))
  const target = Number(targetGross)
  if (!(target > 0) || !list.length) return list

  const hasEncodedRemain = list.every((row) => (
    row.remainGross != null && Number.isFinite(Number(row.remainGross))
  ))
  if (hasEncodedRemain) {
    return list.map((row) => ({
      ...row,
      consumeGross: Number(row.consumeGross != null ? row.consumeGross : row.gross) || 0,
      gross: roundAlloyGrams(Number(row.remainGross)),
    })).filter((row) => Number(row.gross) > 0 || Number(row.consumeGross) > 0)
  }

  const consumeSum = roundAlloyGrams(list.reduce((sum, row) => (
    sum + Number(row.consumeGross != null ? row.consumeGross : row.gross || 0)
  ), 0))
  if (!(consumeSum > target + 0.0005)) {
    return list.map((row) => ({
      ...row,
      consumeGross: Number(row.consumeGross != null ? row.consumeGross : row.gross) || 0,
    }))
  }

  let allocated = 0
  return list.map((row, index) => {
    const consumeGross = Number(row.consumeGross != null ? row.consumeGross : row.gross) || 0
    const isLast = index === list.length - 1
    const remain = isLast
      ? roundAlloyGrams(target - allocated)
      : roundAlloyGrams(consumeGross * (target / consumeSum))
    if (!isLast) allocated = roundAlloyGrams(allocated + remain)
    return {
      ...row,
      consumeGross,
      remainGross: remain,
      gross: remain,
    }
  }).filter((row) => Number(row.gross) > 0 || Number(row.consumeGross) > 0)
}

/**
 * Group stock-ledger movements into posted alloy mixes (newest first).
 * Matches consume/receive pairs that share the same reason base.
 * Soft-deleted mixes (after Update/Delete reverse) stay as history rows so
 * both the prior Posted entry and the current Updated entry can show.
 */
export function buildPostedAlloyMixListFromMovements(movements = []) {
  const list = Array.isArray(movements) ? movements : []
  const groups = new Map()

  for (const move of list) {
    const reason = String(move?.reason || '')
    if (!isAlloyMixMovementReason(reason)) continue
    const base = alloyMixReasonBase(reason)
    if (!base) continue
    // Keep each reverse batch separate so prior Posted + current Updated both show.
    const deleted = Boolean(move.isDeleted)
    const delAt = deleted
      ? String(move.deletedAt || move.updatedAt || move.createdAt || '')
      : ''
    const groupKey = deleted ? `${base}::del::${delAt || 'hist'}` : `${base}::active`
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        id: `mix-${groupKey}`,
        reason: base,
        at: move.createdAt || move.updatedAt || '',
        karat: null,
        receiveGross: 0,
        vaultAddReceiveGross: 0,
        legacyVaultAddGross: 0,
        finishedName: '',
        finishedProductId: '',
        finishedQtyAfter: null,
        consumed: [],
        status: alloyMixStatusFromReason(base),
        actorName: move.actorName || '',
        mixCode: '',
        batchNumber: '',
        activeMoveCount: 0,
        deletedMoveCount: 0,
        deletedAt: deleted ? (delAt || null) : null,
      })
    }
    const entry = groups.get(groupKey)
    const when = move.createdAt || move.updatedAt || ''
    if (when && (!entry.at || String(when) > String(entry.at))) entry.at = when
    if (move.actorName) entry.actorName = move.actorName
    // Carry BMG code from ledger when present so Closed jobs still resolve if reasonBase drifted.
    if (!entry.mixCode) {
      const fromMove = displayAlloyMixBatchNo(move.mixCode || move.batchNumber || '')
      if (fromMove) {
        entry.mixCode = fromMove
        entry.batchNumber = fromMove
      }
    }
    if (deleted) entry.deletedMoveCount += 1
    else entry.activeMoveCount += 1

    const change = Number(move.change || 0)
    if (change > 0 || /—\s*receive/i.test(reason)) {
      entry.finishedName = move.itemName || entry.finishedName
      entry.finishedProductId = String(move.itemId || entry.finishedProductId || '')
      const abs = Math.abs(change) || 0
      // Primary Post/Update receive sets the base; vault-add receive bumps on top.
      if (isVaultAddReceiveReason(reason)) {
        entry.vaultAddReceiveGross = roundAlloyGrams(Number(entry.vaultAddReceiveGross || 0) + abs)
      } else {
        entry.receiveGross = abs || entry.receiveGross
      }
      entry.finishedQtyAfter = move.quantityAfter != null
        ? Number(move.quantityAfter)
        : entry.finishedQtyAfter
    } else if (
      change < 0
      || /—\s*consume/i.test(reason)
      || isLegacyVaultAddMetalReason(reason)
    ) {
      const remainMatch = reason.match(/\(\s*remain\s+([\d.]+)\s*g\s*\)/i)
      const remainGross = remainMatch ? Number(remainMatch[1]) : null
      const labelMatch = reason.match(/—\s*(?:consume|vault\s+add\s+metal)\s+(.+)$/i)
      const rawLabel = labelMatch ? labelMatch[1].trim() : (move.itemName || '')
      const labelHint = rawLabel
        .replace(/\(\s*remain\s+[\d.]+\s*g\s*\)/i, '')
        .replace(/\(\s*vault\s+add\s*\)/i, '')
        .trim()
      const meta = inferAlloyLineMeta(labelHint || move.itemName || '')
      const itemId = String(move.itemId || '')
      const consumeGross = Math.abs(change)
      // Inputs (OUT) prefer remaining metal in the bar when oxidation Update encoded remain.
      const displayGross = (
        Number.isFinite(remainGross) && remainGross >= 0 && remainGross <= consumeGross + 0.0005
      )
        ? roundAlloyGrams(remainGross)
        : consumeGross
      // One consume line per input item within a batch (avoid dupes if ledger noise).
      const existing = entry.consumed.find((row) => String(row.itemId) === itemId)
      if (existing) {
        existing.consumeGross = roundAlloyGrams(Number(existing.consumeGross || existing.gross || 0) + consumeGross)
        existing.gross = roundAlloyGrams(Number(existing.gross || 0) + displayGross)
        if (Number.isFinite(remainGross)) {
          existing.remainGross = roundAlloyGrams(
            Number(existing.remainGross || 0) + roundAlloyGrams(remainGross),
          )
        }
      } else {
        entry.consumed.push({
          itemId,
          name: move.itemName || '',
          gross: displayGross,
          consumeGross,
          remainGross: Number.isFinite(remainGross) ? roundAlloyGrams(remainGross) : null,
          key: meta.key,
          label: meta.label || labelHint,
          role: meta.role,
        })
      }
      // Legacy vault-add only stocked out metal (no finished receive) — bump target.
      if (isLegacyVaultAddMetalReason(reason)) {
        entry.legacyVaultAddGross = roundAlloyGrams(
          Number(entry.legacyVaultAddGross || 0) + consumeGross,
        )
      }
    }
  }

  const karatFromReason = (reason) => {
    const m = String(reason || '').match(/(\d+)\s*K/i)
    return m ? Number(m[1]) : null
  }

  const rows = [...groups.values()]
    .map((entry) => {
      const isHistory = entry.activeMoveCount === 0 && entry.deletedMoveCount > 0
      const status = entry.status || alloyMixStatusFromReason(entry.reason)
      const targetGross = roundAlloyGrams(
        Number(entry.receiveGross || 0)
        + Number(entry.vaultAddReceiveGross || 0)
        + Number(entry.legacyVaultAddGross || 0),
      )
      const consumed = applyOxidationRemainToConsumedDisplay(
        entry.consumed.filter((row) => Number(row.gross || row.consumeGross || 0) > 0),
        targetGross,
      )
      return {
        id: entry.id,
        reason: entry.reason,
        at: entry.at,
        karat: entry.karat || karatFromReason(entry.reason),
        targetGross,
        finishedName: entry.finishedName,
        finishedProductId: entry.finishedProductId,
        finishedQtyAfter: isHistory ? null : entry.finishedQtyAfter,
        consumed,
        status,
        isHistory,
        deletedAt: entry.deletedAt,
        actorName: entry.actorName,
        mixCode: entry.mixCode || '',
        batchNumber: entry.batchNumber || entry.mixCode || '',
      }
    })
    .filter((entry) => entry.finishedName || entry.consumed.length)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))

  // Keep every posted / updated / prior history row (newest first).
  return rows
}

/**
 * When ledger soft-delete history was purged, reinject Posted → Updated Mix
 * versions from floor Ops Metal Out chain (job.linkedMixVersions).
 */
export function injectLinkedMixVersionsFromFloor(postedRows = [], jobsByReason = {}) {
  const rows = Array.isArray(postedRows) ? [...postedRows] : []
  const jobs = Object.values(jobsByReason || {}).filter(Boolean)
  if (!jobs.length) return rows

  const extras = []
  const existingKeys = new Set(
    rows.map((row) => {
      const mix = displayAlloyMixBatchNo(row.mixCode || row.batchNumber || '')
      const tg = roundAlloyGrams(row.targetGross)
      return `${mix || String(row.reason || '').trim()}::${tg}`
    }),
  )

  for (const job of jobs) {
    const versions = Array.isArray(job.linkedMixVersions) ? job.linkedMixVersions : []
    if (versions.length < 2) continue
    const mix = displayAlloyMixBatchNo(job.rootMixCode || job.mixCode || job.batchNumber || '')
    if (!mix) continue
    const reason = String(job.reasonBase || '').trim()
    const anchors = rows.filter((row) => {
      const rowMix = displayAlloyMixBatchNo(row.mixCode || row.batchNumber || '')
      if (rowMix && rowMix === mix) return true
      return reason && String(row.reason || '').trim() === reason
    })
    const anchor = anchors.find((row) => !row.isHistory) || anchors[0]
    if (!anchor) continue

    versions.forEach((version, index) => {
      const tg = roundAlloyGrams(version?.targetGross)
      if (!(tg > 0)) return
      const key = `${mix}::${tg}`
      if (existingKeys.has(key)) return
      existingKeys.add(key)
      const stepLoss = Number(version.metalLossGross)
      const cumulative = Number(version.cumulativeLoss)
      const lossForRow = Number.isFinite(cumulative) && cumulative > 0
        ? cumulative
        : (Number.isFinite(stepLoss) && stepLoss > 0 ? stepLoss : null)
      extras.push({
        id: `floor-link-${mix}-${index}-${tg}`,
        reason: reason || anchor.reason,
        at: version.at || anchor.at,
        karat: job.karat != null ? job.karat : anchor.karat,
        targetGross: tg,
        metalLossGross: lossForRow,
        finishedName: anchor.finishedName || job.finishedProductName || '',
        finishedProductId: anchor.finishedProductId || job.finishedProductId || '',
        finishedQtyAfter: null,
        consumed: Array.isArray(anchor.consumed) ? anchor.consumed.map((line) => ({ ...line })) : [],
        status: version.status || (index === 0 ? 'posted' : 'updated'),
        isHistory: true,
        deletedAt: version.at || null,
        actorName: anchor.actorName || '',
        mixCode: mix,
        batchNumber: mix,
        linkedFromFloor: true,
        floorDepartment: version.department || '',
      })
    })
  }

  if (!extras.length) return rows
  return [...rows, ...extras].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
}

/**
 * Group posted/updated/prior mixes that share the same finished product (+ karat)
 * so Posted → Updated lineage shows as one linked block (newest first within group).
 */
export function groupPostedAlloyMixes(mixes = []) {
  const list = Array.isArray(mixes) ? mixes : []
  const groups = new Map()

  for (const row of list) {
    const rawCode = String(row?.mixCode || row?.batchNumber || '').trim().toUpperCase()
    const batchKey = rawCode.replace(/__REV__.*$/i, '')
    const finishedKey = String(row?.finishedProductId || row?.finishedName || 'unknown')
    const karatKey = row?.karat != null && row?.karat !== '' ? String(row.karat) : 'any'
    const key = batchKey ? `batch:${batchKey}` : `${finishedKey}::${karatKey}`
    if (!groups.has(key)) {
      groups.set(key, {
        id: `group-${key}`,
        key,
        batchCode: batchKey || '',
        finishedProductId: String(row?.finishedProductId || ''),
        finishedName: row?.finishedName || '',
        karat: row?.karat ?? null,
        rows: [],
      })
    }
    const group = groups.get(key)
    group.rows.push(row)
    if (!group.finishedName && row?.finishedName) group.finishedName = row.finishedName
    if (group.karat == null && row?.karat != null) group.karat = row.karat
  }

  const result = [...groups.values()].map((group) => {
    const rows = [...group.rows].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    const head = rows[0] || null
    const hasActive = rows.some((row) => !row.isHistory)
    return {
      ...group,
      rows: rows.map((row, index) => ({
        ...row,
        groupId: group.id,
        groupIndex: index,
        groupSize: rows.length,
        isGroupHead: index === 0,
        linkedPrior: index > 0,
      })),
      head,
      hasActive,
      at: head?.at || '',
    }
  })

  return result.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
}

/**
 * Prefer Floor/Ops mix job weight + inputComponents when vault Add metal bumped
 * the bar above the ERP posted ledger snapshot (or before ledger vault-add sync).
 */
export function mergePostedMixWithFloorJob(posted = {}, job = null) {
  if (!posted || !job) return posted
  const jobTarget = Number(job.targetGross)
  const postedTarget = Number(posted.targetGross) || 0
  const components = Array.isArray(job.inputComponents) ? job.inputComponents : []
  if (!(jobTarget > 0) && !components.length) return posted

  const consumed = (Array.isArray(posted.consumed) ? posted.consumed : []).map((row) => ({ ...row }))
  for (const c of components) {
    const itemId = String(c.itemId || '')
    const gross = Number(c.gross) || 0
    if (!(gross > 0)) continue
    const name = String(c.name || '').trim()
    const existing = consumed.find((row) => (
      (itemId && String(row.itemId) === itemId)
      || (name && String(row.name || '').toLowerCase() === name.toLowerCase())
    ))
    if (existing) {
      if (gross > Number(existing.gross || 0) + 0.0005) {
        existing.gross = roundAlloyGrams(gross)
        existing.consumeGross = roundAlloyGrams(
          Math.max(Number(existing.consumeGross || 0), gross),
        )
      }
      continue
    }
    const meta = inferAlloyLineMeta(c.label || c.name || '')
    consumed.push({
      itemId,
      name,
      gross: roundAlloyGrams(gross),
      consumeGross: roundAlloyGrams(gross),
      remainGross: roundAlloyGrams(gross),
      key: meta.key,
      label: meta.label || c.label || name,
      role: c.role || meta.role || 'extra',
    })
  }

  const nextTarget = jobTarget > postedTarget + 0.0005
    ? roundAlloyGrams(jobTarget)
    : postedTarget
  if (nextTarget === postedTarget && consumed.length === (posted.consumed || []).length) {
    const same = consumed.every((row, i) => (
      Number(row.gross) === Number(posted.consumed[i]?.gross)
      && String(row.itemId) === String(posted.consumed[i]?.itemId)
    ))
    if (same) return posted
  }
  return {
    ...posted,
    targetGross: nextTarget,
    consumed,
  }
}

/** Prefill blank mix lines from a posted mix row (for Edit). */
export function buildAlloyLinesFromPostedMix(posted = {}) {
  const consumed = Array.isArray(posted?.consumed) ? posted.consumed : []
  return consumed.map((row) => {
    const meta = inferAlloyLineMeta(row.label || row.key || row.name || '')
    const key = row.key || meta.key || String(row.itemId || row.name || Math.random())
    const label = row.label || meta.label || key
    const role = row.role || meta.role || 'extra'
    const gross = Number(row.gross) || 0
    const purity = role === 'extra' && !row.itemId ? '' : '1'
    return {
      key,
      label,
      role,
      stockId: String(row.itemId || ''),
      stockLabel: row.name || '',
      gross: gross > 0 ? gross : '',
      purity,
      pure: computeAlloyPure(gross, purity || '1'),
    }
  })
}

/** Convert catalog purity fraction (0.75) to percent display (75). */
export function alloyPurityToPercent(raw) {
  const frac = normalizeAlloyPurity(raw)
  if (!(frac > 0)) return ''
  return String(roundAlloyGrams(frac * 100, 4))
}

/** Convert percent input (75) to catalog purity fraction string (0.75). */
export function alloyPercentToPurityFraction(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return ''
  const frac = n > 1.2 ? n / 100 : n
  return String(roundAlloyGrams(frac, 6))
}

/** Patch productPurity= in an inventory category string. */
export function patchInventoryCategoryPurity(category = '', purityFraction) {
  const frac = normalizeAlloyPurity(purityFraction)
  if (!(frac > 0)) return String(category || '')
  const value = String(roundAlloyGrams(frac, 6))
  const parts = String(category || '').split(';').map((p) => p.trim()).filter(Boolean)
  let found = false
  const next = parts.map((part) => {
    if (/^productPurity=/i.test(part)) {
      found = true
      return `productPurity=${value}`
    }
    if (/^purity=/i.test(part) && !/^productPurity=/i.test(part)) {
      return part
    }
    return part
  })
  if (!found) next.push(`productPurity=${value}`)
  return next.join(';')
}

/**
 * Finished-product update form values from a posted mix + catalog stock options.
 * Purity is shown as percent (e.g. 75 for 18K).
 */
export function buildFinishedUpdateFormFromPosted(posted = {}, stockOptions = []) {
  const finishedId = String(posted?.finishedProductId || '')
  const finished = (Array.isArray(stockOptions) ? stockOptions : [])
    .find((row) => String(row.id) === finishedId)
  const recipe = resolveKaratRecipe(posted?.karat)
  const purityRaw = finished?.purity || (recipe ? recipe.goldRatio / 100 : '')
  return {
    finishedProductId: finishedId,
    finishedName: posted?.finishedName || finished?.name || '',
    gross: posted?.targetGross != null && posted?.targetGross !== ''
      ? String(posted.targetGross)
      : '',
    purityPercent: alloyPurityToPercent(purityRaw),
  }
}

/**
 * Scale posted input metals to a new finished gross.
 * Preserves each metal's original share of the posted mix (so custom silver/copper
 * splits stay), e.g. gold 200 @ 266.6667 → 199.5 @ 266 (metal loss -0.5).
 * Falls back to karat recipe only when the posted mix has no usable original target.
 */
export function buildAlloyLinesForFinishedGrossUpdate(posted = {}, {
  targetGross,
  goldRatio,
  alloyRatio,
} = {}) {
  const base = buildAlloyLinesFromPostedMix(posted)
  const oldTarget = Number(posted?.targetGross)
  const nextTarget = Number(targetGross)
  const originalSum = roundAlloyGrams(
    base.reduce((sum, line) => sum + Number(line.gross || 0), 0),
  )
  const scaleFrom = oldTarget > 0 ? oldTarget : originalSum

  if (nextTarget > 0 && scaleFrom > 0) {
    const factor = nextTarget / scaleFrom
    const scaled = base.map((line) => {
      const originalGross = Number(line.gross) || 0
      const gross = originalGross > 0 ? roundAlloyGrams(originalGross * factor) : ''
      const purity = line.purity === '' || line.purity == null ? '1' : line.purity
      return {
        ...line,
        gross,
        purity,
        pure: computeAlloyPure(gross, purity),
      }
    })
    // Last positive row absorbs rounding so metals always equal finished target.
    const positiveIdx = scaled
      .map((line, idx) => (Number(line.gross) > 0 ? idx : -1))
      .filter((idx) => idx >= 0)
    if (positiveIdx.length > 1) {
      const lastIdx = positiveIdx[positiveIdx.length - 1]
      const others = roundAlloyGrams(
        scaled.reduce((sum, line, idx) => (
          idx === lastIdx ? sum : sum + (Number(line.gross) || 0)
        ), 0),
      )
      const lastGross = roundAlloyGrams(nextTarget - others)
      const last = scaled[lastIdx]
      const purity = last.purity === '' || last.purity == null ? '1' : last.purity
      scaled[lastIdx] = {
        ...last,
        gross: lastGross,
        pure: computeAlloyPure(lastGross, purity),
      }
    }
    return scaled
  }

  const recipe = resolveKaratRecipe(posted?.karat)
  const nextGold = goldRatio !== '' && goldRatio != null
    ? goldRatio
    : (recipe?.goldRatio ?? '')
  const nextAlloy = alloyRatio !== '' && alloyRatio != null
    ? alloyRatio
    : (recipe?.alloyRatio ?? '')
  return applyAlloyRecipeToLines(base, {
    targetGross,
    goldRatio: nextGold,
    alloyRatio: nextAlloy,
  })
}

/** Metal loss = new gross − original posted gross (e.g. 199.5 − 200 = −0.5). */
export function computeAlloyMetalLoss(newGross, originalGross) {
  return roundAlloyGrams(Number(newGross || 0) - Number(originalGross || 0))
}

/** Share of mix = line gross ÷ finished/allowed gross (e.g. 199.5 / 266 ≈ 0.75). */
export function computeAlloyMixShare(lineGross, finishedGross) {
  const g = Number(lineGross)
  const t = Number(finishedGross)
  if (!(g > 0) || !(t > 0)) return ''
  return String(roundAlloyGrams(g / t, 6))
}

/**
 * After one metal's mix-share (Update "purity") changes, redistribute the remaining
 * share across the other metals so totals stay 1.0 and metal gross = finished wt.
 * Without this, changing gold/silver alone leaves the form unbalanced and Update disabled —
 * so Inputs (OUT) never change.
 */
export function rebalanceAlloyUpdateLinesAfterShareChange(lines = [], {
  changedKey,
  nextShare,
  finishedGross,
} = {}) {
  const finished = Number(finishedGross)
  const list = Array.isArray(lines) ? lines.map((row) => ({ ...row })) : []
  if (!(finished > 0) || !changedKey || !list.length) return list

  const editedRaw = Number(nextShare)
  const editedShare = Number.isFinite(editedRaw)
    ? Math.max(0, Math.min(1, editedRaw))
    : 0
  const others = list.filter((row) => row.key !== changedKey)
  const otherSum = others.reduce((sum, row) => sum + (Number(row.purityPercent) || 0), 0)
  const remain = Math.max(0, 1 - editedShare)

  const next = list.map((line) => {
    let share
    if (line.key === changedKey) {
      share = editedShare
    } else if (!others.length) {
      share = Number(line.purityPercent) || 0
    } else if (otherSum > 0.0000001) {
      share = remain * ((Number(line.purityPercent) || 0) / otherSum)
    } else {
      share = remain / others.length
    }
    share = roundAlloyGrams(share, 6)
    const gross = share > 0 ? roundAlloyGrams(share * finished) : 0
    const metalPurity = line.metalPurity || line.purity || '1'
    return {
      ...line,
      purityPercent: share > 0 || line.key === changedKey
        ? String(share || (line.key === changedKey ? editedShare : 0))
        : '',
      gross: gross > 0 ? gross : '',
      pure: computeAlloyPure(gross, metalPurity),
    }
  })

  const metalSum = roundAlloyGrams(next.reduce((sum, row) => sum + (Number(row.gross) || 0), 0))
  const diff = roundAlloyGrams(finished - metalSum)
  if (Math.abs(diff) <= 0.0005) return next

  let adjustIdx = -1
  for (let i = next.length - 1; i >= 0; i -= 1) {
    if (next[i].key !== changedKey && Number(next[i].gross) > 0) {
      adjustIdx = i
      break
    }
  }
  if (adjustIdx < 0) {
    adjustIdx = next.findIndex((row) => row.key === changedKey)
  }
  if (adjustIdx < 0) return next

  const line = next[adjustIdx]
  const newGross = roundAlloyGrams(Number(line.gross || 0) + diff)
  const newShare = finished > 0 ? roundAlloyGrams(newGross / finished, 6) : 0
  next[adjustIdx] = {
    ...line,
    gross: newGross > 0 ? newGross : '',
    purityPercent: newShare > 0 ? String(newShare) : '',
    pure: computeAlloyPure(newGross, line.metalPurity || line.purity || '1'),
  }
  return next
}
