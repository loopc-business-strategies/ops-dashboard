import { useMemo, useState } from 'react'
import { useLanguage } from '../../../context/LanguageContext'
import { getTenantBranding } from '../../../config/tenantBranding'
import hrAPI from '../../../api/hr'
import {
  buildEmployeePayslipPdfBlob,
  buildPayslipShareText,
  downloadEmployeePayslip,
  monthYearLabel,
  printEmployeePayslip,
  resolvePayslipData,
} from './employeePayslipPdf'

function InfoTable({ headers, rows }) {
  return (
    <div className="w-full max-w-full rounded-lg border border-slate-200">
      <table className="w-full table-fixed border-collapse text-sm">
        <colgroup>
          <col style={{ width: '42%' }} />
          <col style={{ width: '58%' }} />
        </colgroup>
        <thead>
          <tr className="bg-slate-100 text-left text-slate-700">
            <th className="px-3 py-2.5 font-semibold align-middle">{headers[0]}</th>
            <th className="px-3 py-2.5 font-semibold text-right align-middle">{headers[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-t border-slate-200">
              <td className="px-3 py-2.5 align-top text-slate-600 break-words">
                {label}
              </td>
              <td
                className="px-3 py-2.5 align-top text-right font-medium text-slate-900"
                style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}
              >
                {value ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function IconPdf() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-6Z" stroke="currentColor" strokeWidth="1.6" />
      <path d="M14 2v6h6" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.5 15.5h2.2c.9 0 1.5-.5 1.5-1.2s-.6-1.2-1.5-1.2H9.2V11h3.2M14.5 11v4.5h1.1c1.3 0 2.2-.8 2.2-2.2v0c0-1.4-.9-2.3-2.2-2.3H14.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconPrint() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M7 8V4h10v4M7 16H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <rect x="7" y="14" width="10" height="6" rx="1" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

function IconWhatsApp() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.15 6.4 2.15 11.82c0 1.96.52 3.82 1.5 5.48L2 22l4.86-1.57a9.9 9.9 0 0 0 5.18 1.44h.01c5.46 0 9.89-4.4 9.89-9.82C21.94 6.4 17.5 2 12.04 2Zm5.76 13.95c-.24.68-1.4 1.25-1.93 1.33-.5.07-1.13.1-1.82-.11-.42-.13-.96-.31-1.66-.61-2.92-1.26-4.82-4.2-4.96-4.39-.14-.19-1.16-1.54-1.16-2.94 0-1.4.73-2.09.99-2.38.26-.29.57-.36.76-.36h.55c.17 0 .41-.07.64.49.24.58.81 2 .88 2.14.07.14.12.31.02.5-.1.19-.14.31-.29.48-.14.17-.31.38-.44.51-.14.14-.29.29-.12.56.17.28.74 1.22 1.59 1.98 1.1.97 2.02 1.27 2.3 1.41.29.14.45.12.62-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.64-.14.26.1 1.63.77 1.91.91.28.14.47.21.54.33.07.12.07.68-.17 1.36Z" />
    </svg>
  )
}

function IconTelegram() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.8 4.3 2.9 11.5c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.7.1.9.8.9.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8L22.9 5.5c.3-1.2-.5-1.7-1.1-1.2ZM9.6 14.7l-.3 3.4 1.5-2.7 7.6-6.9-8.8 6.2Z" />
    </svg>
  )
}

/**
 * View / download / share a single-employee payslip for the selected payroll month.
 * Layout matches the suggested payslip card (presentation only).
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
  const [shareError, setShareError] = useState('')
  const branding = useMemo(() => getTenantBranding(company), [company])
  const period = useMemo(() => monthYearLabel(year, month, langCode), [year, month, langCode])
  const data = useMemo(() => resolvePayslipData(row), [row])
  const logoSrc = branding.logoUrl || branding.logoImage || ''
  const logoAlt = branding.displayName || branding.companyName || 'Company logo'

  const labels = useMemo(() => ({
    payslipTitle: t('payslipTitle'),
    employeePayslipHeading: t('employeePayslipHeading'),
    period: t('period'),
    payrollMonthLabel: t('payrollMonthLabel'),
    payslipEmployeeInformation: t('payslipEmployeeInformation'),
    payslipEmployeeDetails: t('payslipEmployeeInformation'),
    payslipSalaryDetails: t('payslipSalaryDetails'),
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
    accumulatedMtd: t('accumulated'),
    rebateAccumulated: t('rebateAccumulated'),
    rebate: t('rebate'),
    rebatesCollectedAmount: t('rebatesCollectedAmount'),
    personalTax: t('personalTax'),
    socialTax: t('socialTax'),
    payslipTotalEarnings: t('payslipTotalEarnings'),
    payslipTotalDeductions: t('payslipTotalDeductions'),
    netSalaryPayable: t('netSalaryPayable'),
    field: t('field'),
    value: t('details'),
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
    setShareError('')
    try {
      await fn()
    } catch {
      // Keep UI quiet; PDF libs can fail on rare devices
    } finally {
      setBusy('')
    }
  }

  const shareViaWebOrLink = async (channel) => {
    // Open immediately in the click turn so the later redirect is not blocked.
    const win = window.open('about:blank', '_blank')
    if (win) {
      try { win.opener = null } catch { /* ignore */ }
    }

    try {
      const { blob, fileName } = await buildEmployeePayslipPdfBlob(pdfOpts)
      const shareRes = await hrAPI.createPayslipShare({
        blob,
        fileName,
        year,
        month,
        employeeId: row?.emp?._id || row?.id || row?._id || row?.employeeId || '',
        employeeName: data.name,
        employeeCode: data.employeeCode,
      })
      const shareUrl = String(shareRes?.data?.shareUrl || '').trim()
      if (!shareUrl) throw new Error('Share link missing')

      const text = buildPayslipShareText({ row, period, labels, shareUrl })
      const href = channel === 'telegram'
        ? `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`

      if (win) {
        win.location = href
      } else {
        const opened = window.open(href, '_blank', 'noopener,noreferrer')
        if (!opened) {
          setShareError('Pop-up blocked — allow pop-ups to share')
          return
        }
      }
    } catch (err) {
      if (win && !win.closed) {
        try { win.close() } catch { /* ignore */ }
      }
      try {
        await downloadEmployeePayslip(pdfOpts)
      } catch { /* ignore */ }
      setShareError(err?.response?.data?.message || 'Could not create payslip link. PDF downloaded instead.')
    }
  }

  if (!row) return null

  const employeeRows = [
    [t('name'), data.name],
    [t('employeeCode'), data.employeeCode],
    [t('idNumber'), data.idNumber],
    [t('phone'), data.phone],
    [t('joiningDate'), data.joiningDate],
    [t('salaryCardNumber'), data.salaryCardNumber],
  ]

  const salaryRows = [
    [t('salaryAgreed'), data.salaryAgreed],
    [t('workingDays'), data.workedDays],
    [t('accumulated'), data.accumulated],
    [t('lastIncrement'), data.lastIncrement],
    [t('rebate'), data.rebate],
    [t('rebatesCollectedAmount'), data.rebatesCollected],
    [t('rebateAccumulated'), data.rebateAccumulated],
    [t('personalTax'), data.personalTax],
  ]

  return (
    <div className="fixed inset-0 z-[980] flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0 cursor-default" aria-label={t('close')} onClick={onClose} />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-lg min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl sm:max-w-xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 z-20 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1 text-sm font-semibold text-slate-600 hover:bg-slate-50"
        >
          {t('close')}
        </button>

        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pb-4 pt-6 sm:px-6">
          <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="text-center">
              {logoSrc ? (
                <img
                  src={logoSrc}
                  alt={logoAlt}
                  className="mx-auto mb-3 max-h-14 max-w-full w-auto object-contain"
                />
              ) : null}
              <h2 className="text-lg font-extrabold uppercase tracking-wide text-slate-900">
                {t('employeePayslipHeading')}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {t('payrollMonthLabel')}: {period}
              </p>
            </div>

            <div className="my-4 border-t border-slate-200" />

            <p className="mb-2 text-sm font-bold text-slate-900">{t('payslipEmployeeInformation')}</p>
            <InfoTable headers={[t('field'), t('details')]} rows={employeeRows} />

            <p className="mb-2 mt-5 text-sm font-bold text-slate-900">{t('payslipSalaryDetails')}</p>
            <InfoTable headers={[t('description'), t('amount')]} rows={salaryRows} />

            <div className="mt-4 flex min-w-0 items-start justify-between gap-3 border-t border-slate-200 pt-3">
              <span className="min-w-0 flex-1 break-words text-sm font-semibold text-slate-800">
                {t('netSalaryPayable')}
              </span>
              <span
                className="shrink-0 text-right text-lg font-extrabold text-emerald-700 tabular-nums"
                style={{ overflowWrap: 'anywhere' }}
              >
                {data.netPayable}
              </span>
            </div>
          </div>
        </div>

        <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-3">
          {shareError ? (
            <p className="mb-2 text-center text-xs font-medium text-amber-700" role="alert">
              {shareError}
            </p>
          ) : null}
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run('download', () => downloadEmployeePayslip(pdfOpts))}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-60"
              title={t('downloadPayslip')}
              aria-label={t('downloadPayslip')}
            >
              {busy === 'download' ? '…' : <IconPdf />}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run('print', () => printEmployeePayslip(pdfOpts))}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
              title={t('printPayslip')}
              aria-label={t('printPayslip')}
            >
              {busy === 'print' ? '…' : <IconPrint />}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run('whatsapp', () => shareViaWebOrLink('whatsapp'))}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 disabled:opacity-60"
              title={t('shareWhatsApp')}
              aria-label={t('shareWhatsApp')}
            >
              {busy === 'whatsapp' ? '…' : <IconWhatsApp />}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run('telegram', () => shareViaWebOrLink('telegram'))}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sky-200 bg-sky-50 text-[#2AABEE] hover:bg-sky-100 disabled:opacity-60"
              title={t('shareTelegram')}
              aria-label={t('shareTelegram')}
            >
              {busy === 'telegram' ? '…' : <IconTelegram />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
