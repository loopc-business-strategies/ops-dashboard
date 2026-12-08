const PREFERRED_METAL_ORDER = ['Gold', 'Silver', 'Alloy', 'Copper', 'Cadmium', 'Platinum', 'Palladium']
const ZERO_QTY_EPS = 0.0005

function decodePairs(category) {
  const meta = {}
  String(category || '')
    .split(';')
    .forEach((pair) => {
      const [key, ...rest] = pair.split('=')
      if (!key || rest.length === 0) return
      meta[key.trim()] = rest.join('=').trim()
    })
  return meta
}

function titleCaseWords(value) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim()
}

function isInventoryReportProduct(category) {
  const raw = String(category || '')
  if (raw.includes('recordType=product')) return true
  return !raw.includes('mainStock=')
}

function resolveMetalLabel(category) {
  const pairs = decodePairs(category)
  const metalRaw =
    pairs.mainStock || pairs.metalType || String(category || '').split(/[;|]/)[0] || 'Unmapped'
  return titleCaseWords(String(metalRaw).replace(/^mainStock=/i, '').trim() || 'Unmapped')
}

function fmtQty(n) {
  const v = Number(n) || 0
  return v.toLocaleString('en-US', { maximumFractionDigits: 3 })
}

function metalRank(metal) {
  const idx = PREFERRED_METAL_ORDER.findIndex((name) => name.toLowerCase() === String(metal || '').toLowerCase())
  return idx === -1 ? PREFERRED_METAL_ORDER.length : idx
}

/**
 * Same product set / metal grouping idea as Nexa Home Inventory Report.
 * Returns non-zero metal totals sorted by preferred metal order.
 */
function summarizeInventoryByMetal(products = []) {
  const totals = new Map()

  for (const item of products || []) {
    if (!item || !isInventoryReportProduct(item.category)) continue
    const qty = Math.max(0, Number(item.quantity || 0))
    if (!(qty > ZERO_QTY_EPS)) continue
    const metal = resolveMetalLabel(item.category)
    totals.set(metal, (totals.get(metal) || 0) + qty)
  }

  return [...totals.entries()]
    .filter(([, qty]) => qty > ZERO_QTY_EPS)
    .sort((a, b) => {
      const byOrder = metalRank(a[0]) - metalRank(b[0])
      if (byOrder !== 0) return byOrder
      return String(a[0]).localeCompare(String(b[0]))
    })
    .map(([metal, qty]) => ({ metal, qty, qtyLabel: fmtQty(qty) }))
}

function formatInventoryMetalParts(rows, unitLabel = 'g') {
  return rows
    .map((row) => `${row.metal} ${row.qtyLabel} ${unitLabel}`)
    .join(' · ')
}

module.exports = {
  PREFERRED_METAL_ORDER,
  isInventoryReportProduct,
  resolveMetalLabel,
  summarizeInventoryByMetal,
  formatInventoryMetalParts,
  fmtQty,
}
