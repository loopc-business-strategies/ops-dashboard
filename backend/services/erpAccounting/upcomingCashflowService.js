/**
 * Forward-looking cash obligations for ERP dashboard "Upcoming Cashflow".
 * Categories: payment (vendor dues), expense (pending expense vouchers),
 * salary (unpaid payroll months), other (other pending outflows).
 *
 * Amounts are normalized to baseCurrency. HR salaryAgreed on MG is stored in UZS
 * when an active UZS currency exists; otherwise salaryAgreed is treated as base.
 */

const { createVendorComplianceService } = require('./vendorComplianceService')

function monthKey(year, monthIndex0) {
  return `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`
}

function monthLabel(year, monthIndex0) {
  const d = new Date(Date.UTC(year, monthIndex0, 1))
  return d.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
}

function endOfMonthUtc(year, monthIndex0) {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0, 12, 0, 0))
}

function daysBetween(asOf, due) {
  return Math.floor((due.getTime() - asOf.getTime()) / 86400000)
}

function classifyAlert(daysToDue) {
  if (daysToDue < 0) return 'overdue'
  if (daysToDue <= 7) return 'due_soon'
  if (daysToDue <= 30) return 'upcoming'
  return 'later'
}

function toMoney(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return 0
  return Math.round(x * 100) / 100
}

/**
 * Currency master stores exchangeRate as base-currency units per 1 foreign unit
 * (e.g. USD per 1 UZS). Base currency itself is 1.
 */
function buildRateMap(currencies = [], baseCurrency = 'USD') {
  const base = String(baseCurrency || 'USD').toUpperCase()
  const map = new Map([[base, 1]])
  ;(currencies || []).forEach((row) => {
    const code = String(row?.code || '').trim().toUpperCase()
    if (!code) return
    const rate = Number(row?.exchangeRate)
    if (code === base) {
      map.set(code, 1)
      return
    }
    if (Number.isFinite(rate) && rate > 0) map.set(code, rate)
  })
  return map
}

function toBaseAmount(amount, currency, rateMap, baseCurrency) {
  const code = String(currency || baseCurrency || 'USD').trim().toUpperCase() || 'USD'
  const base = String(baseCurrency || 'USD').toUpperCase()
  const raw = Number(amount)
  if (!Number.isFinite(raw)) return 0
  if (code === base) return toMoney(raw)
  const rate = rateMap.get(code)
  if (!Number.isFinite(rate) || rate <= 0) return toMoney(raw)
  return toMoney(raw * rate)
}

function resolveSalaryCurrency(rateMap, baseCurrency) {
  const base = String(baseCurrency || 'USD').toUpperCase()
  // MG HR stores agreed salaries in UZS when UZS is on the currency master.
  if (rateMap.has('UZS') && base !== 'UZS') return 'UZS'
  return base
}

/**
 * @param {object} opts
 * @param {import('mongoose').Model} opts.Vendor
 * @param {import('mongoose').Model} opts.Transaction
 * @param {import('mongoose').Model} opts.Employee
 * @param {import('mongoose').Model} [opts.Currency]
 * @param {number} [opts.horizonDays=90]
 * @param {string} [opts.baseCurrency='USD']
 */
async function buildUpcomingCashflow({
  Vendor,
  Transaction,
  Employee,
  Currency,
  horizonDays = 90,
  baseCurrency = 'USD',
  asOf = new Date(),
} = {}) {
  const asOfDate = new Date(asOf)
  asOfDate.setHours(12, 0, 0, 0)
  const horizon = Math.min(Math.max(Number(horizonDays) || 90, 7), 180)
  const endHorizon = new Date(asOfDate)
  endHorizon.setDate(endHorizon.getDate() + horizon)
  const base = String(baseCurrency || 'USD').toUpperCase()

  let currencies = []
  if (Currency) {
    currencies = await Currency.find({ isActive: { $ne: false } })
      .select('code exchangeRate baseCurrency')
      .lean()
  }
  const rateMap = buildRateMap(currencies, base)
  const salaryCurrency = resolveSalaryCurrency(rateMap, base)

  const items = []

  // ── Vendor purchase dues (payments) ─────────────────────────────────────
  if (Vendor && Transaction) {
    const { batchVendorPaymentCalendars } = createVendorComplianceService({
      Transaction,
      Ledger: null,
      toMoney,
      getOutstandingForAccount: async () => 0,
      getAgingForAccount: async () => ({}),
      BASE_CURRENCY_CODE: base,
    })

    const vendors = await Vendor.find({ isActive: true, deletedAt: null })
      .select('name vendorCode paymentTermsDays currency status')
      .lean()
    const map = await batchVendorPaymentCalendars(vendors, {
      horizonDays: horizon,
      asOfDate,
    })

    vendors.forEach((vendor) => {
      const schedule = map.get(String(vendor._id || '')) || { calendar: [] }
      ;(schedule.calendar || []).forEach((row) => {
        const dueDate = new Date(row.dueDate)
        const sourceCurrency = String(row.currency || vendor.currency || base).toUpperCase()
        const sourceAmount = toMoney(row.remaining ?? row.amount)
        items.push({
          id: `pay-${vendor._id}-${row.purchaseTransactionId || dueDate.toISOString()}`,
          category: 'payment',
          title: vendor.name || vendor.vendorCode || 'Vendor payment',
          detail: row.description || `Vendor ${vendor.vendorCode || ''}`.trim(),
          amount: toBaseAmount(sourceAmount, sourceCurrency, rateMap, base),
          currency: base,
          sourceAmount,
          sourceCurrency,
          dueDate: dueDate.toISOString(),
          daysToDue: Number(row.daysToDue),
          alertLevel: row.alertLevel || classifyAlert(Number(row.daysToDue)),
          monthKey: monthKey(dueDate.getUTCFullYear(), dueDate.getUTCMonth()),
          monthLabel: monthLabel(dueDate.getUTCFullYear(), dueDate.getUTCMonth()),
        })
      })
    })
  }

  // ── Pending expense / payment / payroll vouchers ────────────────────────
  if (Transaction) {
    const pending = await Transaction.find({
      type: { $in: ['expense', 'payment', 'payroll'] },
      status: { $in: ['draft', 'submitted', 'approved'] },
      isDeleted: { $ne: true },
      date: { $lte: endHorizon },
    })
      .select('type status amount currency date description vocNo partyLabel')
      .sort({ date: 1 })
      .limit(200)
      .lean()

    pending.forEach((tx) => {
      const dueDate = new Date(tx.date || asOfDate)
      const daysToDue = daysBetween(asOfDate, dueDate)
      if (daysToDue > horizon) return
      const category = tx.type === 'expense' ? 'expense' : tx.type === 'payroll' ? 'salary' : 'payment'
      const sourceCurrency = String(tx.currency || base).toUpperCase()
      const sourceAmount = toMoney(tx.amount)
      items.push({
        id: `tx-${tx._id}`,
        category,
        title: tx.partyLabel || tx.vocNo || String(tx.type || 'voucher'),
        detail: [tx.status, tx.description || ''].filter(Boolean).join(' · '),
        amount: toBaseAmount(sourceAmount, sourceCurrency, rateMap, base),
        currency: base,
        sourceAmount,
        sourceCurrency,
        dueDate: dueDate.toISOString(),
        daysToDue,
        alertLevel: classifyAlert(daysToDue),
        monthKey: monthKey(dueDate.getUTCFullYear(), dueDate.getUTCMonth()),
        monthLabel: monthLabel(dueDate.getUTCFullYear(), dueDate.getUTCMonth()),
      })
    })
  }

  // ── Unpaid salaries (current + next months within horizon) ──────────────
  if (Employee) {
    const employees = await Employee.find({
      status: { $in: ['ACTIVE', 'ON_LEAVE'] },
      salaryAgreed: { $gt: 0 },
      deletedAt: null,
    })
      .select('name salaryAgreed salaryPaidMonths')
      .lean()

    const y = asOfDate.getUTCFullYear()
    const m = asOfDate.getUTCMonth()
    for (let offset = 0; offset <= 2; offset += 1) {
      const dt = new Date(Date.UTC(y, m + offset, 1))
      const yy = dt.getUTCFullYear()
      const mm = dt.getUTCMonth()
      const key = monthKey(yy, mm)
      const dueDate = endOfMonthUtc(yy, mm)
      if (dueDate > endHorizon && offset > 0) continue
      const daysToDue = daysBetween(asOfDate, dueDate)

      employees.forEach((emp) => {
        const paid = Array.isArray(emp.salaryPaidMonths) ? emp.salaryPaidMonths.map(String) : []
        if (paid.includes(key)) return
        const sourceAmount = toMoney(emp.salaryAgreed)
        items.push({
          id: `sal-${emp._id}-${key}`,
          category: 'salary',
          title: emp.name || 'Employee salary',
          detail: `Salary ${monthLabel(yy, mm)}`,
          amount: toBaseAmount(sourceAmount, salaryCurrency, rateMap, base),
          currency: base,
          sourceAmount,
          sourceCurrency: salaryCurrency,
          dueDate: dueDate.toISOString(),
          daysToDue,
          alertLevel: classifyAlert(daysToDue),
          monthKey: key,
          monthLabel: monthLabel(yy, mm),
        })
      })
    }
  }

  items.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))

  const byCategory = items.reduce((acc, row) => {
    const cat = row.category || 'other'
    if (!acc[cat]) acc[cat] = { count: 0, total: 0 }
    acc[cat].count += 1
    acc[cat].total = toMoney(acc[cat].total + Number(row.amount || 0))
    return acc
  }, {})

  const monthsMap = new Map()
  items.forEach((row) => {
    const k = row.monthKey
    if (!monthsMap.has(k)) {
      monthsMap.set(k, {
        monthKey: k,
        monthLabel: row.monthLabel,
        count: 0,
        total: 0,
        items: [],
      })
    }
    const bucket = monthsMap.get(k)
    bucket.count += 1
    bucket.total = toMoney(bucket.total + Number(row.amount || 0))
    bucket.items.push(row)
  })

  const months = Array.from(monthsMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey))

  const alerts = items.reduce((acc, row) => {
    acc[row.alertLevel] = (acc[row.alertLevel] || 0) + 1
    return acc
  }, { overdue: 0, due_soon: 0, upcoming: 0, later: 0 })

  return {
    asOf: asOfDate.toISOString(),
    horizonDays: horizon,
    baseCurrency: base,
    salaryCurrency,
    totalDue: toMoney(items.reduce((s, r) => s + Number(r.amount || 0), 0)),
    alerts,
    byCategory,
    months,
    items,
  }
}

module.exports = {
  buildUpcomingCashflow,
  monthKey,
  classifyAlert,
  buildRateMap,
  toBaseAmount,
  resolveSalaryCurrency,
}
