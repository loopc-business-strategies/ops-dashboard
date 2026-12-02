import { useMemo, useState } from 'react'
import { useLanguage } from '../../../context/LanguageContext'
import { getTenantBranding } from '../../../config/tenantBranding'
import {
  buildEmployeePayslipPdfBlob,
  buildPayslipShareText,
  downloadEmployeePayslip,
  monthYearLabel,
  printEmployeePayslip,
  resolvePayslipData,
} from './employeePayslipPdf'

function Row({ label, value, emphasize = false }) {
  return (
    <div className={`flex items-start justify-between gap-3 border-b border-slate-100 py-1.5 text-sm ${emphasize ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
      <span className="text-slate-500">{label}</span>
      <span className="max-w-[60%] text-right break-all">{value}</span>
    </div>
  )
}

/**
 * View / download / share a single-employee payslip for the selected payroll month.
 */
export default function EmployeePayslipModal({
  row,
  year,
  month,
  company,
  onClose,
}) {
  const { t, langCode } = useLanguage()
  const [busy, setBusy] = useState('')
  const branding = useMemo(() => getTenantBranding(company), [company])
  const period = useMemo(() => monthYearLabel(year, month, langCode), [year, month, langCode])
  const data = useMemo(() => resolvePayslipData(row), [row])

  const labels = useMemo(() => ({
    payslipTitle: t('payslipTitle'),
    period: t('period'),
    payslipEmployeeDetails: t('payslipEmployeeDetails'),
    payslipEarnings: t('payslipEarnings'),
    payslipDeductions: t('payslipDeductions'),
    payslipTotals: t('payslipTotals'),
    name: t('name'),
    idNumber: t('idNumber'),
    employeeCode: t('employeeCode'),
    phone: t('phone'),
    joiningDate: t('joiningDate'),
    lastIncrement: t('lastIncrement'),
    salaryCardNumber: t('salaryCardNumber'),
    salaryAgreed: t('salaryAgreed'),
    workedDays: t('workingDays'),
    accumulatedMtd: t('accumulatedMtd'),
    rebateAccumulated: t('rebateAccumulated'),
    rebate: t('rebate'),
    rebatesCollectedAmount: t('rebatesCollectedAmount'),
    personalTax: t('personalTax'),
    socialTax: t('socialTax'),
    payslipTotalEarnings: t('payslipTotalEarnings'),
    payslipTotalDeductions: t('payslipTotalDeductions'),
    netSalaryPayable: t('netSalaryPayable'),
    field: t('field'),
    value: t('value'),
    description: t('description'),
    amount: t('amount'),
    generated: t('generated'),
    payslipShareHint: t('payslipShareHint'),
  }), [t])

  const pdfOpts = {
    row,
    year,
    month,
    langCode,
    branding,
    labels,
  }

  const run = async (key, fn) => {
    if (busy) return
    setBusy(key)
    try {
      await fn()
    } catch {
      // Keep UI quiet; PDF libs can fail on rare devices
    } finally {
      setBusy('')
    }
  }

  const shareMessage = () => buildPayslipShareText({ row, period, labels })

  const shareViaWebOrLink = async (channel) => {
    const text = shareMessage()
    const { blob, fileName } = await buildEmployeePayslipPdfBlob(pdfOpts)
    const file = new File([blob], fileName, { type: 'application/pdf' })
    if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ title: labels.payslipTitle, text, files: [file] })
      return
    }
    // Fallback: download PDF, then open chat share URL with text prompt to attach file.
    await downloadEmployeePayslip(pdfOpts)
    const encoded = encodeURIComponent(text)
    const href = channel === 'telegram'
      ? `https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encoded}`
      : `https://wa.me/?text=${encoded}`
    window.open(href, '_blank', 'noopener,noreferrer')
  }

  if (!row) return null

  return (
    <div className="fixed inset-0 z-[980] flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0 cursor-default" aria-label={t('close')} onClick={onClose} />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{branding.companyName || branding.displayName}</p>
            <h2 className="text-lg font-bold text-slate-900">{t('payslipTitle')}</h2>
            <p className="text-sm text-slate-600">{period}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-sm font-semibold text-slate-600 hover:bg-slate-50"
          >
            {t('close')}
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-3">
          {branding.logoImage || branding.logoUrl ? (
            <img
              src={branding.logoImage || branding.logoUrl}
              alt=""
              className="mb-3 h-10 w-auto object-contain"
            />
          ) : null}

          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payslipEmployeeDetails')}</p>
          <Row label={t('name')} value={data.name} />
          <Row label={t('idNumber')} value={data.idNumber} />
          <Row label={t('employeeCode')} value={data.employeeCode} />
          <Row label={t('phone')} value={data.phone} />
          <Row label={t('joiningDate')} value={data.joiningDate} />
          <Row label={t('salaryCardNumber')} value={data.salaryCardNumber} />
          <Row label={t('lastIncrement')} value={data.lastIncrement} />

          <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payslipEarnings')}</p>
          <Row label={t('salaryAgreed')} value={data.salaryAgreed} />
          <Row label={t('workingDays')} value={data.workedDays} />
          <Row label={t('accumulatedMtd')} value={data.accumulated} />
          <Row label={t('rebateAccumulated')} value={data.rebateAccumulated} />

          <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payslipDeductions')}</p>
          <Row label={t('personalTax')} value={data.personalTax} />
          <Row label={t('socialTax')} value={data.socialTax} />
          <Row label={t('rebate')} value={data.rebate} />
          <Row label={t('rebatesCollectedAmount')} value={data.rebatesCollected} />

          <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payslipTotals')}</p>
          <Row label={t('payslipTotalEarnings')} value={data.earningsTotal} />
          <Row label={t('payslipTotalDeductions')} value={data.deductionsTotal} />
          <Row label={t('netSalaryPayable')} value={data.netPayable} emphasize />

          <p className="mt-3 text-[11px] text-slate-500">{t('payslipShareHint')}</p>
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('download', () => downloadEmployeePayslip(pdfOpts))}
            className="rounded-lg bg-[color:var(--brand-primary,#F4510B)] px-2 py-2 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy === 'download' ? '…' : t('downloadPayslip')}
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('print', () => printEmployeePayslip(pdfOpts))}
            className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60"
          >
            {busy === 'print' ? '…' : t('printPayslip')}
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('whatsapp', () => shareViaWebOrLink('whatsapp'))}
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-60"
          >
            {busy === 'whatsapp' ? '…' : t('shareWhatsApp')}
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('telegram', () => shareViaWebOrLink('telegram'))}
            className="rounded-lg border border-sky-200 bg-sky-50 px-2 py-2 text-xs font-semibold text-sky-800 disabled:opacity-60"
          >
            {busy === 'telegram' ? '…' : t('shareTelegram')}
          </button>
        </div>
      </div>
    </div>
  )
}
