/**
 * Forward-looking cash obligations for ERP dashboard "Upcoming Cashflow".
 * Categories: payment (vendor dues), expense (pending expense vouchers),
 * salary (unpaid payroll months), other (other pending outflows).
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
 * @param {object} opts
 * @param {import('mongoose').Model} opts.Vendor
 * @param {import('mongoose').Model} opts.Transaction
 * @param {import('mongoose').Model} opts.Employee
 * @param {number} [opts.horizonDays=90]
 * @param {string} [opts.baseCurrency='USD']
 */
async function buildUpcomingCashflow({
  Vendor,
  Transaction,
  Employee,
  horizonDays = 90,
  baseCurrency = 'USD',
  asOf = new Date(),
} = {}) {
  const asOfDate = new Date(asOf)
  asOfDate.setHours(12, 0, 0, 0)
  const horizon = Math.min(Math.max(Number(horizonDays) || 90, 7), 180)
  const endHorizon = new Date(asOfDate)
  endHorizon.setDate(endHorizon.getDate() + horizon)

  const items = []

  // ── Vendor purchase dues (payments) ─────────────────────────────────────
  if (Vendor && Transaction) {
    const { batchVendorPaymentCalendars } = createVendorComplianceService({
      Transaction,
      Ledger: null,
      toMoney,
      getOutstandingForAccount: async () => 0,
      getAgingForAccount: async () => ({}),
      BASE_CURRENCY_CODE: baseCurrency,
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
        items.push({
          id: `pay-${vendor._id}-${row.purchaseTransactionId || dueDate.toISOString()}`,
          category: 'payment',
          title: vendor.name || vendor.vendorCode || 'Vendor payment',
          detail: row.description || `Vendor ${vendor.vendorCode || ''}`.trim(),
          amount: toMoney(row.remaining ?? row.amount),
          currency: row.currency || vendor.currency || baseCurrency,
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
      items.push({
        id: `tx-${tx._id}`,
        category,
        title: tx.partyLabel || tx.vocNo || String(tx.type || 'voucher'),
        detail: [tx.status, tx.description || ''].filter(Boolean).join(' · '),
        amount: toMoney(tx.amount),
        currency: tx.currency || baseCurrency,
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
        items.push({
          id: `sal-${emp._id}-${key}`,
          category: 'salary',
          title: emp.name || 'Employee salary',
          detail: `Salary ${monthLabel(yy, mm)}`,
          amount: toMoney(emp.salaryAgreed),
          currency: baseCurrency,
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
    baseCurrency,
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
}
