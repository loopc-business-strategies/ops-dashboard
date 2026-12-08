import type { InventoryProduct } from '@/src/api/inventoryReport'

export type InventoryReportRow = {
  id: string
  name: string
  metal: string
  grossQty: number
  pureQty: number
  purity: string
  pcs: number | null
  unit: string
}

export type InventoryReportGroup = {
  metal: string
  metalKey: string
  products: InventoryReportRow[]
  totalGross: number
  totalPure: number
  totalPurity: number | null
  totalPcs: number | null
}

const PREFERRED_METAL_ORDER = ['Gold', 'Silver', 'Alloy', 'Copper', 'Cadmium', 'Platinum', 'Palladium']

function decodePairs(category?: string): Record<string, string> {
  const meta: Record<string, string> = {}
  String(category || '')
    .split(';')
    .forEach((pair) => {
      const [key, ...rest] = pair.split('=')
      if (!key || rest.length === 0) return
      meta[key.trim()] = rest.join('=').trim()
    })
  return meta
}

function titleCaseWords(value: string) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim()
}

function resolvePurityFactor(purity: string | number) {
  const n = Number(purity || 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return n > 1.2 ? n / 1000 : n
}

function computePureQty(quantity: number, purity: string | number) {
  const qty = Math.max(0, Number(quantity || 0))
  const factor = resolvePurityFactor(purity)
  if (!(factor > 0)) return 0
  return qty * factor
}

function resolvePcs(item: InventoryProduct, pairs: Record<string, string>): number | null {
  const candidates = [item.pcs, item.pieces, pairs.pcs, pairs.pieces]
  for (const raw of candidates) {
    if (raw === '' || raw == null) continue
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return null
}

/** Same product set as web Inventory Report: catalog products + legacy rows (not stock masters). */
export function isInventoryReportProduct(category?: string) {
  const raw = String(category || '')
  if (raw.includes('recordType=product')) return true
  return !raw.includes('mainStock=')
}

export function buildInventoryReportGroups(
  products: InventoryProduct[] | undefined | null,
  opts?: { includeZeroQty?: boolean; metalFilter?: string; search?: string },
): InventoryReportGroup[] {
  const includeZeroQty = Boolean(opts?.includeZeroQty)
  const metalFilter = String(opts?.metalFilter || 'all').toLowerCase()
  const search = String(opts?.search || '').trim().toLowerCase()
  const groups = new Map<string, InventoryReportRow[]>()

  for (const item of products || []) {
    if (!item || !isInventoryReportProduct(item.category)) continue
    const pairs = decodePairs(item.category)
    const metalRaw =
      pairs.mainStock || pairs.metalType || String(item.category || '').split(/[;|]/)[0] || 'Unmapped'
    const metal = titleCaseWords(metalRaw.replace(/^mainStock=/i, '').trim() || 'Unmapped')
    const metalKey = metal.toLowerCase()
    if (metalFilter !== 'all' && metalKey !== metalFilter) continue

    const grossQty = Math.max(0, Number(item.quantity || 0))
    if (!includeZeroQty && !(grossQty > 0)) continue

    if (search) {
      const hay = `${item.name || ''} ${item.sku || ''} ${metal}`.toLowerCase()
      if (!hay.includes(search)) continue
    }

    const purity = pairs.productPurity || pairs.purity || ''
    const row: InventoryReportRow = {
      id: String(item._id || item.id || `${metal}-${item.name}-${item.sku || ''}`),
      name: item.name || '—',
      metal,
      grossQty,
      pureQty: computePureQty(grossQty, purity),
      purity: purity === '' || purity == null ? '' : String(purity),
      pcs: resolvePcs(item, pairs),
      unit: item.unit || 'g',
    }

    if (!groups.has(metal)) groups.set(metal, [])
    groups.get(metal)!.push(row)
  }

  const metalRank = (metal: string) => {
    const idx = PREFERRED_METAL_ORDER.findIndex((name) => name.toLowerCase() === metal.toLowerCase())
    return idx === -1 ? PREFERRED_METAL_ORDER.length : idx
  }

  return [...groups.entries()]
    .sort((a, b) => {
      const byOrder = metalRank(a[0]) - metalRank(b[0])
      if (byOrder !== 0) return byOrder
      return a[0].localeCompare(b[0])
    })
    .map(([metal, rows]) => {
      const productsSorted = [...rows].sort(
        (a, b) =>
          b.grossQty - a.grossQty || String(a.name).localeCompare(String(b.name)),
      )
      const totalGross = productsSorted.reduce((s, p) => s + p.grossQty, 0)
      const totalPure = productsSorted.reduce((s, p) => s + p.pureQty, 0)
      const pcsValues = productsSorted.map((p) => p.pcs).filter((n): n is number => n != null)
      const totalPcs = pcsValues.length ? pcsValues.reduce((s, n) => s + n, 0) : null
      const totalPurity = totalGross > 0 ? totalPure / totalGross : null
      return {
        metal,
        metalKey: metal.toLowerCase(),
        products: productsSorted,
        totalGross,
        totalPure,
        totalPurity,
        totalPcs,
      }
    })
}

export function listInventoryMetalFilters(groups: InventoryReportGroup[]) {
  return groups.map((g) => ({ key: g.metalKey, label: g.metal }))
}

export function formatInventoryQty(value: number, digits = 3) {
  return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: digits })
}
