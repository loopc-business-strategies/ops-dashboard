/**
 * Per-employee payslip PDF for HR Employee List (client-side from payroll row data).
 */

async function loadPdfTools() {
  const [{ default: jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ])
  return { jsPDF, autoTable: autoTableMod.default || autoTableMod }
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function formatDate(value) {
  if (!value) return '—'
  const s = String(value)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toISOString().slice(0, 10)
}

function monthYearLabel(year, month, langCode = 'en') {
  const d = new Date(year, month - 1, 1)
  if (Number.isNaN(d.getTime())) return `${year}-${month}`
  const locale = langCode === 'ru' ? 'ru-RU' : langCode === 'uz' ? 'uz-UZ' : 'en-US'
  return d.toLocaleString(locale, { month: 'long', year: 'numeric' })
}

function displayPhone(emp, row) {
  return row?.phoneNumber || emp?.phoneNumber || '—'
}

async function loadLogoDataUrl(logoUrl) {
  if (!logoUrl) return ''
  try {
    const res = await fetch(logoUrl)
    if (!res.ok) return ''
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => resolve('')
      reader.readAsDataURL(blob)
    })
  } catch {
    return ''
  }
}

function payslipFileName(row, year, month) {
  const code = String(row?.employeeCode || row?.emp?.employeeCode || 'employee').replace(/[^\w.-]+/g, '_')
  const monthPad = String(month).padStart(2, '0')
  return `payslip-${code}-${year}-${monthPad}.pdf`
}

function resolvePayslipData(row = {}) {
  const emp = row.emp || {}
  return {
    name: row.name || emp.name || '—',
    idNumber: row.idNumber || emp.idNumber || '—',
    employeeCode: row.employeeCode || emp.employeeCode || '—',
    phone: displayPhone(emp, row),
    joiningDate: formatDate(row.joiningDate || emp.joiningDate),
    lastIncrement: formatDate(emp.lastIncrement),
    salaryCardNumber: row.salaryCardNumber || emp.salaryCardNumber || '—',
    salaryAgreed: formatMoney(row.salaryAgreed ?? emp.salaryAgreed),
    rebate: formatMoney(row.rebate ?? emp.rebate),
    rebatesCollected: row.rebateCollected ? formatMoney(row.rebateCollectedAmount) : '—',
    workedDays: row.workedDays == null ? '—' : String(row.workedDays),
    accumulated: formatMoney(row.accumulated),
    rebateAccumulated: formatMoney(row.rebateAccumulated),
    personalTax: formatMoney(row.personalTax),
    socialTax: formatMoney(row.socialTax),
    netPayable: formatMoney(row.netPayable),
    earningsTotal: formatMoney(row.accumulated),
    deductionsTotal: formatMoney(row.personalTax),
  }
}

/**
 * Build a portrait A4 payslip PDF blob from one Employee List payroll row.
 */
export async function buildEmployeePayslipPdfBlob({
  row,
  year,
  month,
  langCode = 'en',
  branding = {},
  labels = {},
} = {}) {
  const { jsPDF, autoTable } = await loadPdfTools()
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  const margin = 40
  const pageWidth = pdf.internal.pageSize.getWidth()
  const contentWidth = pageWidth - margin * 2
  const period = monthYearLabel(year, month, langCode)
  const data = resolvePayslipData(row)
  const companyName = branding.companyName || branding.displayName || ''
  const L = {
    title: labels.employeePayslipHeading || labels.payslipTitle || 'EMPLOYEE PAYSLIP',
    payrollMonth: labels.payrollMonthLabel || 'Payroll Month',
    employeeDetails: labels.payslipEmployeeInformation || labels.payslipEmployeeDetails || 'Employee Information',
    salaryDetails: labels.payslipSalaryDetails || 'Salary Details',
    name: labels.name || 'Name',
    idNumber: labels.idNumber || 'ID number',
    employeeCode: labels.employeeCode || 'Employee code',
    phone: labels.phone || 'Phone',
    joiningDate: labels.joiningDate || 'Joining date',
    lastIncrement: labels.lastIncrement || 'Last increment',
    salaryCardNumber: labels.salaryCardNumber || 'Salary card number',
    salaryAgreed: labels.salaryAgreed || 'Salary agreed',
    workedDays: labels.workedDays || 'Working days',
    accumulatedMtd: labels.accumulatedMtd || 'Accumulated',
    rebateAccumulated: labels.rebateAccumulated || 'Rebate accumulated',
    rebate: labels.rebate || 'Rebate',
    rebatesCollectedAmount: labels.rebatesCollectedAmount || 'Rebates collected',
    personalTax: labels.personalTax || 'Personal tax',
    netSalaryPayable: labels.netSalaryPayable || 'Net salary payable',
    field: labels.field || 'Field',
    value: labels.value || 'Details',
    description: labels.description || 'Description',
    amount: labels.amount || 'Amount',
  }

  let y = margin
  const centerX = pageWidth / 2

  // Optional small logo centered above company name
  const logoUrl = branding.logoUrl || branding.logoImage || ''
  const logoData = await loadLogoDataUrl(logoUrl)
  if (logoData && logoData.startsWith('data:image/')) {
    try {
      const format = logoData.includes('image/png') ? 'PNG' : 'JPEG'
      const logoW = 90
      const logoH = 30
      pdf.addImage(logoData, format, centerX - logoW / 2, y, logoW, logoH)
      y += logoH + 10
    } catch {
      // ignore logo embed failures
    }
  }

  if (companyName) {
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(13)
    pdf.text(String(companyName), centerX, y, { align: 'center' })
    y += 18
  }

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(15)
  pdf.text(String(L.title).toUpperCase(), centerX, y, { align: 'center' })
  y += 16

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(10)
  pdf.setTextColor(100)
  pdf.text(`${L.payrollMonth}: ${period}`, centerX, y, { align: 'center' })
  pdf.setTextColor(0)
  y += 12

  pdf.setDrawColor(200)
  pdf.setLineWidth(0.6)
  pdf.line(margin, y, pageWidth - margin, y)
  y += 16

  const headStyles = {
    fillColor: [241, 245, 249],
    textColor: [51, 65, 85],
    fontStyle: 'bold',
    fontSize: 9,
  }
  const styles = { fontSize: 9, cellPadding: 5, lineColor: [203, 213, 225], lineWidth: 0.4 }
  const amountCol = {
    0: { cellWidth: contentWidth * 0.55 },
    1: { cellWidth: contentWidth * 0.45, halign: 'right' },
  }
  const fieldCol = {
    0: { cellWidth: contentWidth * 0.45 },
    1: { cellWidth: contentWidth * 0.55, halign: 'right' },
  }

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.text(L.employeeDetails, margin, y)
  y += 6
  autoTable(pdf, {
    startY: y,
    head: [[L.field, L.value]],
    body: [
      [L.name, data.name],
      [L.employeeCode, data.employeeCode],
      [L.idNumber, data.idNumber],
      [L.phone, data.phone],
      [L.joiningDate, data.joiningDate],
      [L.salaryCardNumber, data.salaryCardNumber],
    ],
    margin: { left: margin, right: margin },
    styles,
    headStyles,
    columnStyles: fieldCol,
    tableWidth: contentWidth,
  })
  y = pdf.lastAutoTable.finalY + 16

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.text(L.salaryDetails, margin, y)
  y += 6
  autoTable(pdf, {
    startY: y,
    head: [[L.description, L.amount]],
    body: [
      [L.salaryAgreed, data.salaryAgreed],
      [L.workedDays, data.workedDays],
      [L.accumulatedMtd, data.accumulated],
      [L.lastIncrement, data.lastIncrement],
      [L.rebate, data.rebate],
      [L.rebatesCollectedAmount, data.rebatesCollected],
      [L.rebateAccumulated, data.rebateAccumulated],
      [L.personalTax, data.personalTax],
    ],
    margin: { left: margin, right: margin },
    styles,
    headStyles,
    columnStyles: amountCol,
    tableWidth: contentWidth,
  })
  y = pdf.lastAutoTable.finalY + 14

  pdf.setDrawColor(200)
  pdf.line(margin, y, pageWidth - margin, y)
  y += 18

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.setTextColor(30)
  pdf.text(L.netSalaryPayable, margin, y)
  pdf.setTextColor(21, 128, 61) // emerald-700
  pdf.text(String(data.netPayable), pageWidth - margin, y, { align: 'right' })
  pdf.setTextColor(0)

  return {
    blob: pdf.output('blob'),
    fileName: payslipFileName(row, year, month),
    period,
    data,
  }
}

export async function downloadEmployeePayslip(opts) {
  const { blob, fileName } = await buildEmployeePayslipPdfBlob(opts)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return { blob, fileName }
}

export async function printEmployeePayslip(opts) {
  const { blob } = await buildEmployeePayslipPdfBlob(opts)
  const url = URL.createObjectURL(blob)
  const win = window.open(url, '_blank')
  if (win) {
    const triggerPrint = () => {
      try { win.focus(); win.print() } catch { /* ignore */ }
    }
    win.addEventListener('load', triggerPrint)
    setTimeout(triggerPrint, 800)
  } else {
    // Popup blocked — fall back to download
    await downloadEmployeePayslip(opts)
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return { blob }
}

export function buildPayslipShareText({ row, period, labels = {} }) {
  const data = resolvePayslipData(row)
  const title = labels.payslipTitle || 'Payslip'
  const hint = labels.payslipShareHint || 'Please attach the downloaded payslip PDF.'
  return [
    `${title}: ${data.name}`,
    `${labels.period || 'Period'}: ${period}`,
    `${labels.employeeCode || 'Code'}: ${data.employeeCode}`,
    `${labels.netSalaryPayable || 'Net salary payable'}: ${data.netPayable}`,
    hint,
  ].join('\n')
}

export { resolvePayslipData, monthYearLabel, formatMoney, formatDate }
