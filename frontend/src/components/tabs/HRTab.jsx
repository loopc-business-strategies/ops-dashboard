// FILE: src/components/tabs/HRTab.jsx
// WHAT THIS IS:
//   The HR section of the dashboard.
//   Sub-tabs: Attendance Log, Employee List, Activity Log, Remarks, Labour Law, Current Updates

import { useCallback, useState, useEffect, useMemo } from 'react'
import { useAuth } from '../../context/AuthContext'
import hrAPI from '../../api/hr'
import attendanceAPI from '../../api/attendance'
import { useLanguage } from '../../context/LanguageContext'
import { useDashboardModuleSubTab } from '../../hooks/useDashboardModuleSubTab'
import {
  HrModuleLockProvider,
  useHrModuleLock,
  formatUnlockCountdown,
} from '../../hooks/useHrModuleLock'
import { ErpSubTabButton, ModuleTabColumn } from '../layout/ModuleTabChrome'
import { isStructuredPayrollEnabled } from '../../config/tenantBranding'
import EmployeeProfileDrawer from './hr/EmployeeProfileDrawer'
import AttendanceLogPanel from './hr/AttendanceLogPanel'
import HrActivityLogPanel from './hr/HrActivityLogPanel'
import RemarksPanel from './hr/RemarksPanel'
import { downloadPayrollPdf } from './hr/payrollPdfExport'
import { downloadPayrollExcel } from './hr/payrollExcelExport'
import EmployeePayslipModal from './hr/EmployeePayslipModal'
import { findLocalEmployeeIdentityConflict } from '../../utils/employeeIdentity'
import {
  SingleEmployeeQrModal,
  BulkEmployeeQrModal,
  QrAttendanceScanModal,
} from './hr/EmployeeQrModal'

function getHRSubTabs(t) {
  return [
    { id: 'attendance_log', label: t('attendanceLog') },
    { id: 'employee_list', label: t('employeeList') },
    { id: 'activity_log', label: t('hrActivityLog') },
    { id: 'remarks', label: t('hrRemarks') },
    { id: 'labour_law', label: t('labourLaw') },
    { id: 'current_updates', label: t('currentUpdates') },
  ]
}

const EMPTY_EMPLOYEE = {
  name: '',
  phoneNumber: '',
  idNumber: '',
  employeeCode: '',
  joiningDate: '',
  salaryAgreed: '',
  salaryCardNumber: '',
  lastIncrement: '',
  rebate: '',
}

/** Numeric suffix for EMP-NNN / bare digits; non-numeric / oversized codes sort last. */
function employeeCodeNumericSuffix(code) {
  const match = String(code || '').trim().match(/^EMP-(\d{1,3})$/i)
    || String(code || '').trim().match(/^(\d{1,3})$/)
  if (!match) return Number.POSITIVE_INFINITY
  const n = Number(match[1])
  if (!Number.isInteger(n) || n < 1 || n > 999) return Number.POSITIVE_INFINITY
  return n
}

/** Smallest free EMP-NNN among active list (server /next-code is source of truth). */
function nextEmployeeCode(employees = []) {
  const occupied = new Set()
  for (const emp of employees) {
    const suffix = employeeCodeNumericSuffix(emp?.employeeCode)
    if (Number.isFinite(suffix)) occupied.add(suffix)
  }
  for (let n = 1; n <= 999; n += 1) {
    if (!occupied.has(n)) return `EMP-${String(n).padStart(3, '0')}`
  }
  return 'EMP-999'
}

function interpolate(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => (
    vars[key] === undefined || vars[key] === null ? `{${key}}` : String(vars[key])
  ))
}

function toDateInput(value) {
  if (!value) return ''
  const s = String(value)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatDateDisplay(value) {
  const key = toDateInput(value)
  return key || '—'
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

/** Match payroll: monthlyAmount / calendarDays × workedDays, rounded to 2dp (used for salary & rebate). */
function prorateMonthlyAmount(monthlyAmount, calendarDays, workedDays) {
  if (monthlyAmount === null || monthlyAmount === undefined || monthlyAmount === '') return null
  const monthly = Number(monthlyAmount)
  const cal = Number(calendarDays)
  const days = Number(workedDays)
  if (!Number.isFinite(monthly) || monthly < 0) return null
  if (!Number.isFinite(cal) || cal <= 0) return null
  if (!Number.isFinite(days) || days < 0) return 0
  if (days >= cal) return Math.round(monthly * 100) / 100
  return Math.round((monthly / cal) * days * 100) / 100
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100
}

/** Personal/social tax at 12% of MTD accumulated; net = accumulated − personal tax only. */
function computeTaxBreakdown(accumulated) {
  if (accumulated === null || accumulated === undefined) {
    return { personalTax: null, socialTax: null, netPayable: null }
  }
  const base = Number(accumulated)
  if (!Number.isFinite(base) || base < 0) {
    return { personalTax: null, socialTax: null, netPayable: null }
  }
  const personalTax = round2(base * 0.12)
  const socialTax = round2(base * 0.12)
  const netPayable = round2(base - personalTax)
  return { personalTax, socialTax, netPayable }
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase()
}

function looksLikeSameId(phone, id) {
  const p = String(phone || '').trim().toLowerCase()
  const i = String(id || '').trim().toLowerCase()
  return Boolean(p && i && p === i)
}

/** Hide passport/ID mistakenly stored in phoneNumber (legacy form). */
function displayPhone(emp) {
  const phone = String(emp?.phoneNumber || '').trim()
  if (!phone || looksLikeSameId(phone, emp?.idNumber)) return '—'
  return phone
}

function employeeToForm(emp, { nextCode = '' } = {}) {
  if (!emp) {
    return {
      ...EMPTY_EMPLOYEE,
      employeeCode: nextCode || '',
    }
  }
  const rawPhone = emp.phoneNumber || ''
  const idNumber = emp.idNumber || ''
  return {
    name: emp.name || '',
    phoneNumber: looksLikeSameId(rawPhone, idNumber) ? '' : rawPhone,
    idNumber,
    employeeCode: emp.employeeCode || '',
    joiningDate: toDateInput(emp.joiningDate),
    salaryAgreed: emp.salaryAgreed === null || emp.salaryAgreed === undefined ? '' : String(emp.salaryAgreed),
    salaryCardNumber: emp.salaryCardNumber || '',
    lastIncrement: toDateInput(emp.lastIncrement),
    rebate: emp.rebate === null || emp.rebate === undefined ? '' : String(emp.rebate),
  }
}

function buildEmployeePayload(form) {
  return {
    name: form.name.trim(),
    idNumber: form.idNumber.trim(),
    phoneNumber: form.phoneNumber.trim(),
    employeeCode: form.employeeCode.trim(),
    // HR list creates/edits HR-scoped employees so dept heads can see them after save.
    department: 'hr',
    joiningDate: form.joiningDate || null,
    salaryAgreed: form.salaryAgreed === '' ? null : Number(form.salaryAgreed),
    salaryCardNumber: form.salaryCardNumber.trim(),
    lastIncrement: form.lastIncrement || null,
    rebate: form.rebate === '' ? null : Number(form.rebate),
  }
}

/* ── Inline icons (no extra deps) ───────────────── */
function IconSearch({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  )
}

function IconRefresh({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M23 4v6h-6M1 20v-6h6" />
      <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
    </svg>
  )
}

function IconDownload({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
  )
}

function IconPlus({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconCalendar({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  )
}

function IconQrCode({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z" />
    </svg>
  )
}

function IconSlip({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h6M8 9h2" />
    </svg>
  )
}

function IconPencil({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  )
}

function IconTrash({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
      <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  )
}

function IconUser({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

function IconUsers({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />
    </svg>
  )
}

function IconCash({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function IconPercent({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M19 5L5 19M9 7a2 2 0 11-4 0 2 2 0 014 0zM19 17a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  )
}

function IconWallet({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 12V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2h14a2 2 0 002-2v-5z" />
      <path d="M16 12h5v4h-5a2 2 0 010-4z" />
    </svg>
  )
}

function IconTag({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z" />
      <circle cx="7" cy="7" r="1.5" fill="currentColor" />
    </svg>
  )
}

function IconTrend({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M23 6l-9.5 9.5-5-5L1 18" />
      <path d="M17 6h6v6" />
    </svg>
  )
}

function FieldLabel({ children, required = false }) {
  return (
    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
      {children}
      {required ? <span className="ml-0.5 text-orange-600">*</span> : null}
    </label>
  )
}

const DRAWER_INPUT =
  'h-11 w-full rounded-lg border border-slate-200 bg-white px-3.5 text-sm leading-normal text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-[color:var(--brand-primary)] focus:ring-2 focus:ring-[color:var(--brand-primary)]/20'

const FOOTER_CANCEL_BTN =
  'inline-flex min-h-11 min-w-[96px] items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold leading-none tracking-normal text-slate-700 transition-colors hover:bg-slate-50'

const FOOTER_SAVE_BTN =
  'inline-flex min-h-11 min-w-[128px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold leading-none tracking-normal text-white shadow-sm transition-all hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60'

const BTN_SECONDARY =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

const BTN_PRIMARY =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60'

const ACTION_BTN =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors'

function formatDuplicateEmployeeError(t, { employee, field } = {}) {
  const name = String(employee?.name || '').trim()
  const code = String(employee?.employeeCode || '').trim()
  if (!name && !code) return t('hrErrDuplicateEmployee')
  const fieldLabel = field === 'phoneNumber'
    ? t('hrDuplicateFieldPhone')
    : t('hrDuplicateFieldId')
  return t('hrErrDuplicateEmployeeDetail')
    .replace('{{name}}', name || '—')
    .replace('{{code}}', code || '—')
    .replace('{{field}}', fieldLabel)
}

// ── Add / Edit Employee — right-side drawer ──────
function EmployeeForm({
  onSave,
  onCancel,
  onOpenExisting,
  onReactivate,
  token,
  employees = [],
  initialEmployee = null,
  nextEmployeeCode = '',
}) {
  const { t } = useLanguage()
  const isEdit = Boolean(initialEmployee?._id)
  const [form, setForm] = useState(() => employeeToForm(initialEmployee, { nextCode: nextEmployeeCode }))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [duplicateEmployee, setDuplicateEmployee] = useState(null)
  const [archivedConflict, setArchivedConflict] = useState(null)
  const [entered, setEntered] = useState(false)

  const set = (field) => (e) => {
    setDuplicateEmployee(null)
    setArchivedConflict(null)
    setForm((f) => ({ ...f, [field]: e.target.value }))
  }

  useEffect(() => {
    if (isEdit || !token) return
    let mounted = true
    hrAPI.getNextEmployeeCode(token).then((data) => {
      if (!mounted || !data?.employeeCode) return
      setForm((f) => (f.employeeCode ? f : { ...f, employeeCode: data.employeeCode }))
    }).catch(() => {})
    return () => { mounted = false }
  }, [isEdit, token])

  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.name.trim()) return setError(t('hrErrName'))
    if (!form.phoneNumber.trim()) return setError(t('hrErrPhone'))
    if (!form.idNumber.trim()) return setError(t('hrErrId'))
    if (looksLikeSameId(form.phoneNumber, form.idNumber)) return setError(t('hrErrPhoneNotId'))
    if (!form.employeeCode.trim()) return setError(t('hrErrCode'))

    const localConflict = findLocalEmployeeIdentityConflict(employees, {
      idNumber: form.idNumber,
      excludeId: isEdit ? initialEmployee._id : null,
    })
    if (localConflict) {
      setDuplicateEmployee(localConflict.employee)
      setError(formatDuplicateEmployeeError(t, localConflict))
      return
    }

    setLoading(true)
    setError('')
    setDuplicateEmployee(null)
    setArchivedConflict(null)
    try {
      const payload = buildEmployeePayload(form)
      let savedRes = null
      if (isEdit) {
        savedRes = await hrAPI.updateEmployee(token, initialEmployee._id, payload)
      } else {
        savedRes = await hrAPI.createEmployee(token, payload)
      }
      onSave(savedRes)
    } catch (err) {
      const data = err.response?.data
      if (data?.code === 'ARCHIVED_EMPLOYEE') {
        setError(data?.message || t('hrErrArchivedEmployee'))
        setArchivedConflict(data?.existingEmployeeId ? { _id: data.existingEmployeeId } : null)
      } else if (data?.code === 'DUPLICATE_EMPLOYEE' || err.response?.status === 409) {
        const existingId = data?.existingEmployeeId
        const existing = existingId
          ? employees.find((emp) => String(emp._id) === String(existingId)) || { _id: existingId }
          : null
        setDuplicateEmployee(existing || null)
        setError(formatDuplicateEmployeeError(t, {
          employee: existing,
          field: data?.field,
        }))
      } else {
        setError(data?.message || t('hrErrSave'))
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[950] flex justify-end">
      <button
        type="button"
        aria-label={t('closeEmployeeDrawer')}
        className={`absolute inset-0 bg-slate-950/40 backdrop-blur-[1px] transition-opacity duration-300 ${entered ? 'opacity-100' : 'opacity-0'}`}
        onClick={onCancel}
      />
      <aside
        className={`relative flex h-full w-full max-w-[560px] flex-col border-l border-slate-200 bg-white transition-transform duration-300 ease-out ${entered ? 'translate-x-0' : 'translate-x-full'}`}
        style={{ boxShadow: 'inset 3px 0 0 0 var(--brand-primary, #ea580c), -16px 0 40px rgba(15,23,42,0.14)' }}
      >
        <div className="shrink-0 border-b border-slate-200 bg-white px-6 py-4" style={{ padding: '18px 24px' }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold leading-snug text-slate-950">
                {isEdit ? t('editEmployee') : t('addNewEmployee')}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-500">
                {t('fillEmployeeDetails')}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-lg font-semibold leading-none text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600"
              aria-label={t('close')}
            >
              ×
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5" style={{ padding: '20px 24px' }}>
            {error && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium text-red-700">
                <p>{error}</p>
                {archivedConflict && typeof onReactivate === 'function' && (
                  <button
                    type="button"
                    className="mt-2 text-sm font-semibold text-orange-700 underline underline-offset-2 hover:text-orange-800"
                    onClick={() => onReactivate(archivedConflict)}
                  >
                    {t('hrReactivateEmployee')}
                  </button>
                )}
                {duplicateEmployee && (
                  <div className="mt-2 space-y-1">
                    {duplicateEmployee.joiningDate && (
                      <p className="text-xs text-red-700/90">
                        {interpolate(t('hrDuplicateJoiningDateNote'), { date: toDateInput(duplicateEmployee.joiningDate) })}
                      </p>
                    )}
                    {typeof onOpenExisting === 'function' && (
                      <button
                        type="button"
                        className="text-sm font-semibold text-orange-700 underline underline-offset-2 hover:text-orange-800"
                        onClick={() => onOpenExisting(duplicateEmployee)}
                      >
                        {t('hrOpenExistingEmployee')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <section
                className="rounded-xl border border-slate-200 bg-white shadow-sm"
                style={{ padding: '18px 20px' }}
              >
                <p style={{ margin: '0 0 14px 0', fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748b' }}>
                  {t('identitySection')}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div>
                    <FieldLabel required>{t('employeeName')}</FieldLabel>
                    <input type="text" value={form.name} onChange={set('name')} placeholder={t('namePlaceholder')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: '14px' }}>
                    <div>
                      <FieldLabel required>{t('phone')}</FieldLabel>
                      <input type="tel" value={form.phoneNumber} onChange={set('phoneNumber')} placeholder={t('phonePlaceholder')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                    </div>
                    <div>
                      <FieldLabel required>{t('idNumber')}</FieldLabel>
                      <input type="text" value={form.idNumber} onChange={set('idNumber')} placeholder={t('idNumberPlaceholder')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                    </div>
                    <div className="sm:col-span-2">
                      <FieldLabel required>{t('employeeCode')}</FieldLabel>
                      <input
                        type="text"
                        value={form.employeeCode}
                        readOnly
                        placeholder={t('employeeCodePlaceholder')}
                        className={`${DRAWER_INPUT} cursor-default bg-slate-50 text-slate-600`}
                        style={{ padding: '10px 14px' }}
                        aria-readonly="true"
                      />
                    </div>
                  </div>
                </div>
              </section>

              <section
                className="rounded-xl border border-slate-200 bg-white shadow-sm"
                style={{ padding: '18px 20px' }}
              >
                <p style={{ margin: '0 0 14px 0', fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748b' }}>
                  {t('employmentDatesSection')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: '14px' }}>
                  <div>
                    <FieldLabel>{t('joiningDate')}</FieldLabel>
                    <input type="date" value={form.joiningDate} onChange={set('joiningDate')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                  </div>
                  <div>
                    <FieldLabel>{t('lastIncrement')}</FieldLabel>
                    <input type="date" value={form.lastIncrement} onChange={set('lastIncrement')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                  </div>
                </div>
              </section>

              <section
                className="rounded-xl border border-slate-200 bg-white shadow-sm"
                style={{ padding: '18px 20px' }}
              >
                <p style={{ margin: '0 0 14px 0', fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748b' }}>
                  {t('compensationSection')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: '14px' }}>
                  <div>
                    <FieldLabel>{t('salaryAgreed')}</FieldLabel>
                    <input type="number" min="0" step="0.01" value={form.salaryAgreed} onChange={set('salaryAgreed')} placeholder={t('salaryPlaceholder')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                  </div>
                  <div>
                    <FieldLabel>{t('rebate')}</FieldLabel>
                    <input type="number" min="0" step="0.01" value={form.rebate} onChange={set('rebate')} placeholder={t('rebatePlaceholder')} className={DRAWER_INPUT} style={{ padding: '10px 14px' }} />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>{t('salaryCardNumber')}</FieldLabel>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={40}
                      value={form.salaryCardNumber}
                      onChange={set('salaryCardNumber')}
                      placeholder={t('salaryCardNumberPlaceholder')}
                      className={DRAWER_INPUT}
                      style={{ padding: '10px 14px' }}
                    />
                  </div>
                </div>
              </section>
            </div>
          </div>

          <div className="shrink-0 border-t border-slate-200 bg-white" style={{ padding: '16px 24px' }}>
            <div className="flex flex-nowrap items-center justify-end gap-3">
              <button type="button" onClick={onCancel} className={FOOTER_CANCEL_BTN}>
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={loading}
                className={FOOTER_SAVE_BTN}
                style={{ background: 'var(--brand-button-bg, var(--brand-dark))', color: 'var(--brand-on-primary, #ffffff)' }}
              >
                {loading ? t('saving') : isEdit ? t('saveChanges') : t('saveEmployee')}
              </button>
            </div>
          </div>
        </form>
      </aside>
    </div>
  )
}

function useMonthFilterOptions(langCode) {
  return useMemo(() => {
    const locale = langCode === 'ru' ? 'ru-RU' : langCode === 'uz' ? 'uz-UZ' : 'en-US'
    return Array.from({ length: 12 }, (_, i) => {
      const label = new Date(2020, i, 1).toLocaleString(locale, { month: 'long' })
      return { value: i + 1, label: label.charAt(0).toUpperCase() + label.slice(1) }
    })
  }, [langCode])
}

function sumPayrollTotals(rows) {
  let gross = 0
  let rebate = 0
  let rebateAccumulated = 0
  let rebateCollectedTotal = 0
  let personalTax = 0
  let socialTax = 0
  let netPayable = 0
  let pendingRebateCount = 0
  let employeesWithRebate = 0
  let employeesWithoutRebate = 0
  for (const row of rows) {
    const rebateN = Number(row.rebate)
    if (Number.isFinite(rebateN) && rebateN > 0) {
      employeesWithRebate += 1
      rebate += rebateN
      if (!row.rebateCollected) pendingRebateCount += 1
    } else {
      employeesWithoutRebate += 1
    }
    if (row.rebateAccumulated !== null && row.rebateAccumulated !== undefined) {
      rebateAccumulated += Number(row.rebateAccumulated) || 0
    }
    const collectedN = Number(row.rebateCollectedAmount)
    if (row.rebateCollected && Number.isFinite(collectedN)) rebateCollectedTotal += collectedN
    if (row.accumulated === null || row.accumulated === undefined) continue
    gross += Number(row.accumulated) || 0
    personalTax += Number(row.personalTax) || 0
    socialTax += Number(row.socialTax) || 0
    netPayable += Number(row.netPayable) || 0
  }
  const grossR = round2(gross)
  const rebateR = round2(rebate)
  const rebateAccumulatedR = round2(rebateAccumulated)
  const rebateCollectedR = round2(rebateCollectedTotal)
  const personalTaxR = round2(personalTax)
  const socialTaxR = round2(socialTax)
  const netPayableR = round2(netPayable)
  // Net Expenses = Gross + Social Tax − Total Rebates Collected
  return {
    employeeCount: rows.length,
    gross: grossR,
    personalTax: personalTaxR,
    socialTax: socialTaxR,
    netPayable: netPayableR,
    rebate: rebateR,
    rebateAccumulated: rebateAccumulatedR,
    rebateCollected: rebateCollectedR,
    pendingRebateCount,
    employeesWithRebate,
    employeesWithoutRebate,
    netExpense: round2(grossR + socialTaxR - rebateCollectedR),
  }
}

function applyMonthStats(monthData, year, month) {
  const statsById = {}
  const statsByName = {}
  for (const row of monthData?.stats || []) {
    if (row.employeeId) statsById[String(row.employeeId)] = row.workedDays || 0
    if (row.employeeName) statsByName[normalizeName(row.employeeName)] = row.workedDays || 0
  }
  const calendarDays = Number(monthData?.calendarDays) || new Date(year, month, 0).getDate()
  const monthPad = `${month}`.padStart(2, '0')
  const monthEnd = `${year}-${monthPad}-${String(calendarDays).padStart(2, '0')}`
  return {
    calendarDays,
    statsById,
    statsByName,
    from: monthData?.from || `${year}-${monthPad}-01`,
    to: monthData?.to || monthEnd,
  }
}

function payrollMonthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`
}

/**
 * As-of date for a payroll/attendance month filter.
 * Uses clipTo only when it falls inside the selected YYYY-MM (avoids stale prior-month MTD).
 */
function monthAsOfDate(year, month, clipTo = '') {
  const prefix = payrollMonthKey(year, month)
  const lastDay = new Date(year, month, 0).getDate()
  const monthEnd = `${prefix}-${String(lastDay).padStart(2, '0')}`
  const clip = String(clipTo || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(clip) && clip.startsWith(`${prefix}-`) && clip <= monthEnd) {
    return clip
  }
  return monthEnd
}

function _isRebateCollectedForMonth(emp, year, month) {
  const key = payrollMonthKey(year, month)
  const collections = Array.isArray(emp?.rebateCollections) ? emp.rebateCollections : []
  if (collections.some((c) => String(c?.month) === key)) return true
  const list = Array.isArray(emp?.rebateCollectedMonths) ? emp.rebateCollectedMonths : []
  return list.map(String).includes(key)
}

function resolveRebateCollection(emp, year, month) {
  const key = payrollMonthKey(year, month)
  const collections = Array.isArray(emp?.rebateCollections) ? emp.rebateCollections : []
  const hit = collections.find((c) => String(c?.month) === key)
  if (hit) {
    const amount = Number(hit.amount)
    return {
      collected: true,
      amount: Number.isFinite(amount) ? amount : 0,
      collectedAt: hit.collectedAt ? toDateInput(hit.collectedAt) : '',
    }
  }
  const list = Array.isArray(emp?.rebateCollectedMonths) ? emp.rebateCollectedMonths : []
  if (list.map(String).includes(key)) {
    const agreed = Number(emp?.rebate)
    return {
      collected: true,
      amount: Number.isFinite(agreed) && agreed > 0 ? agreed : 0,
      collectedAt: '',
    }
  }
  return { collected: false, amount: null, collectedAt: '' }
}

function hasRebateAmount(emp) {
  const n = Number(emp?.rebate)
  return Number.isFinite(n) && n > 0
}

function resolveSalaryStatus(emp, year, month) {
  const key = payrollMonthKey(year, month)
  const payments = Array.isArray(emp?.salaryPayments) ? emp.salaryPayments : []
  const hit = payments.find((p) => String(p?.month) === key)
  const raw = String(hit?.status || '').toLowerCase()
  if (raw === 'paid') return 'paid'
  // Legacy "processing" treated as unpaid
  if (raw === 'unpaid' || raw === 'processing') return 'unpaid'
  // Legacy: month listed as paid with no status field
  if (hit?.paidAt) return 'paid'
  const list = Array.isArray(emp?.salaryPaidMonths) ? emp.salaryPaidMonths : []
  if (list.map(String).includes(key)) return 'paid'
  return 'unpaid'
}

const SALARY_STATUS_RANK = { unpaid: 0, paid: 1 }

const TH = 'sticky top-0 z-[2] whitespace-nowrap bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600'
const TH_RIGHT = `${TH} text-right`
const TH_CENTER = `${TH} text-center`
const TD = 'whitespace-nowrap align-middle text-sm text-slate-600'
const TD_RIGHT = `${TD} text-right tabular-nums`
const TD_MONEY = 'whitespace-nowrap align-middle text-right text-sm font-medium tabular-nums text-slate-800'
const CELL_PAD = { padding: '0.35rem 0.5rem' }
const DEFAULT_TABLE_SORT = { key: 'employeeCode', dir: 'asc' }

const KPI_ICONS = [
  IconUsers,
  IconUsers,
  IconUsers,
  IconCash,
  IconPercent,
  IconPercent,
  IconWallet,
  IconTag,
  IconTag,
  IconTrend,
]

function KpiCard({ label, value, money, icon: Icon }) {
  return (
    <div
      className="flex min-h-[52px] flex-col justify-between rounded-lg border border-slate-200 bg-white shadow-sm"
      style={{ padding: '0.5rem 0.625rem' }}
    >
      <div className="flex items-start justify-between gap-1.5">
        <p className="min-w-0 text-[9px] font-semibold uppercase leading-snug tracking-[0.05em] text-slate-500">{label}</p>
        <span
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          style={{ background: 'color-mix(in srgb, var(--brand-primary, #F4510B) 12%, white)', color: 'var(--brand-primary, #F4510B)' }}
        >
          <Icon className="h-3 w-3" />
        </span>
      </div>
      <p className="text-base font-semibold tabular-nums leading-none tracking-tight text-slate-900">
        {money ? formatMoney(value) : value}
      </p>
    </div>
  )
}

function SortableTh({ label, sortKey, tableSort, onSort, align = 'left', title, className = '', style = null }) {
  const active = tableSort.key === sortKey
  const marker = active ? (tableSort.dir === 'asc' ? '↑' : '↓') : '↕'
  const alignClass = align === 'right' ? TH_RIGHT : align === 'center' ? TH_CENTER : TH
  const justify = align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'
  return (
    <th className={`${alignClass} ${className}`.trim()} style={{ ...CELL_PAD, ...(style || {}) }}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex w-full items-center gap-1 font-semibold uppercase tracking-[0.06em] text-slate-600 hover:text-slate-900 ${justify}`}
        title={title || label}
      >
        <span className="truncate">{label}</span>
        <span className="text-[10px] tabular-nums">{marker}</span>
      </button>
    </th>
  )
}

function comparePayrollRows(a, b, key, dir) {
  const mult = dir === 'desc' ? -1 : 1
  const num = (v) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
  }
  let cmp = 0
  switch (key) {
    case 'name':
      cmp = String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
      break
    case 'employeeCode': {
      cmp = employeeCodeNumericSuffix(a.employeeCode) - employeeCodeNumericSuffix(b.employeeCode)
      if (cmp === 0) cmp = String(a.employeeCode || '').localeCompare(String(b.employeeCode || ''))
      break
    }
    case 'joiningDate':
      cmp = String(a.joiningDate || '').localeCompare(String(b.joiningDate || ''))
      break
    case 'salaryAgreed':
      cmp = num(a.salaryAgreed) - num(b.salaryAgreed)
      break
    case 'rebate':
      cmp = num(a.rebate) - num(b.rebate)
      break
    case 'rebateCollectedAmount': {
      const av = a.rebateCollected ? num(a.rebateCollectedAmount) : -1
      const bv = b.rebateCollected ? num(b.rebateCollectedAmount) : -1
      cmp = av - bv
      break
    }
    case 'workedDays':
      cmp = num(a.workedDays) - num(b.workedDays)
      break
    case 'accumulated':
      cmp = num(a.accumulated) - num(b.accumulated)
      break
    case 'rebateAccumulated':
      cmp = num(a.rebateAccumulated) - num(b.rebateAccumulated)
      break
    case 'personalTax':
      cmp = num(a.personalTax) - num(b.personalTax)
      break
    case 'socialTax':
      cmp = num(a.socialTax) - num(b.socialTax)
      break
    case 'netPayable':
      cmp = num(a.netPayable) - num(b.netPayable)
      break
    case 'rebateStatus':
      cmp = Number(Boolean(a.rebateCollected)) - Number(Boolean(b.rebateCollected))
      break
    case 'salaryPaid':
      cmp = (SALARY_STATUS_RANK[a.salaryStatus] || 0) - (SALARY_STATUS_RANK[b.salaryStatus] || 0)
      break
    default:
      cmp = employeeCodeNumericSuffix(a.employeeCode) - employeeCodeNumericSuffix(b.employeeCode)
  }
  if (cmp !== 0) return cmp * mult
  return (employeeCodeNumericSuffix(a.employeeCode) - employeeCodeNumericSuffix(b.employeeCode)) * mult
}

// ── Employee List sub-tab ────────────────────────
function EmployeeList({ token, company }) {
  const { t, langCode } = useLanguage()
  const { hrWritable, locked: hrLocked } = useHrModuleLock()
  const monthOptions = useMonthFilterOptions(langCode)
  const now = useMemo(() => new Date(), [])
  const currentYear = now.getFullYear()
  const [employees, setEmployees] = useState([])
  const [payrollEmployees, setPayrollEmployees] = useState([])
  const [monthMeta, setMonthMeta] = useState({ calendarDays: 31, statsById: {}, statsByName: {}, from: '', to: '' })
  const [filterYear, setFilterYear] = useState(currentYear)
  const [filterMonth, setFilterMonth] = useState(now.getMonth() + 1)
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [monthLoading, setMonthLoading] = useState(false)
  const [formMode, setFormMode] = useState(null)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [profileId, setProfileId] = useState(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [excelBusy, setExcelBusy] = useState(false)
  const [rebateBusyId, setRebateBusyId] = useState(null)
  const [salaryPaidBusyId, setSalaryPaidBusyId] = useState(null)
  const [tableSort, setTableSort] = useState(DEFAULT_TABLE_SORT)
  const [showUpcoming, setShowUpcoming] = useState(false)
  const [qrBadgeModal, setQrBadgeModal] = useState(null)
  const [qrBusyId, setQrBusyId] = useState(null)
  const [qrRevoking, setQrRevoking] = useState(false)
  const [bulkQrBadges, setBulkQrBadges] = useState(null)
  const [bulkQrBusy, setBulkQrBusy] = useState(false)
  const [qrScanOpen, setQrScanOpen] = useState(false)
  const [payslipRow, setPayslipRow] = useState(null)
  const [deleteBusyId, setDeleteBusyId] = useState(null)
  const structured = isStructuredPayrollEnabled(company)

  const handleGenerateEmployeeQr = async (emp) => {
    if (!hrWritable) {
      setError('HR module is locked. Unlock HR to generate or view QR badges.')
      return
    }
    if (!emp?._id || qrBusyId) return
    setQrBusyId(emp._id)
    setError('')
    try {
      const res = await hrAPI.generateEmployeeQr(token, emp._id)
      if (!res?.qrToken && !res?.qrDataUrl) {
        setError('QR badge response was empty. Please try again.')
        return
      }
      setQrBadgeModal(res)
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to generate employee QR badge.')
    } finally {
      setQrBusyId(null)
    }
  }

  const handleRevokeEmployeeQr = async () => {
    const empId = qrBadgeModal?.employee?.id
    if (!empId) return
    if (!window.confirm(`Revoke QR badge for ${qrBadgeModal.employee.name}? Their printed QR will stop working.`)) return
    setQrRevoking(true)
    try {
      await hrAPI.revokeEmployeeQr(token, empId)
      setQrBadgeModal(null)
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to revoke employee QR badge.')
    } finally {
      setQrRevoking(false)
    }
  }

  const handleBulkGenerateQr = async () => {
    setBulkQrBusy(true)
    setError('')
    try {
      const res = await hrAPI.bulkGenerateEmployeeQr(token, { onlyMissing: true })
      setBulkQrBadges(res.badges || [])
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to generate QR badges.')
    } finally {
      setBulkQrBusy(false)
    }
  }

  const yearOptions = useMemo(() => {
    const years = []
    for (let y = currentYear; y >= currentYear - 10; y -= 1) years.push(y)
    return years
  }, [currentYear])

  const loadMonthStats = useCallback(async (year, month, isMounted = () => true) => {
    setMonthLoading(true)
    let monthError = ''
    try {
      const monthData = await attendanceAPI.getMonthStats(token, year, month).catch((err) => {
        monthError = err.response?.data?.message || t('failedLoadMonthStats')
        return null
      })
      if (!isMounted()) return
      setMonthMeta(applyMonthStats(monthData, year, month))
      if (monthError) setError(monthError)
    } finally {
      if (isMounted()) setMonthLoading(false)
    }
  }, [token, t])

  const loadEmployees = useCallback(async (isMounted = () => true) => {
    setLoading(true)
    setError('')
    try {
      const data = await hrAPI.getEmployees(token)
      if (!isMounted()) return
      setEmployees(data.employees || [])
    } catch {
      if (isMounted()) setError(t('failedLoadEmployees'))
    } finally {
      if (isMounted()) setLoading(false)
    }
  }, [token, t])

  const payrollAsOf = useMemo(
    () => monthAsOfDate(filterYear, filterMonth, monthMeta.to),
    [filterYear, filterMonth, monthMeta.to],
  )

  const loadPayrollEmployees = useCallback(async (asOf, isMounted = () => true) => {
    if (!asOf) return
    try {
      const data = await hrAPI.getEmployees(token, { asOf })
      if (!isMounted()) return
      setPayrollEmployees(data.employees || [])
    } catch {
      if (isMounted()) setPayrollEmployees([])
    }
  }, [token])

  useEffect(() => {
    let mounted = true
    loadEmployees(() => mounted)
    return () => { mounted = false }
  }, [loadEmployees])

  useEffect(() => {
    let mounted = true
    loadMonthStats(filterYear, filterMonth, () => mounted)
    return () => { mounted = false }
  }, [filterYear, filterMonth, loadMonthStats])

  useEffect(() => {
    let mounted = true
    loadPayrollEmployees(payrollAsOf, () => mounted)
    return () => { mounted = false }
  }, [payrollAsOf, loadPayrollEmployees])

  const handleDelete = async (id) => {
    const emp = employees.find((e) => String(e._id) === String(id))
      || payrollEmployees.find((e) => String(e._id) === String(id))
    const label = emp
      ? `${emp.name || 'Employee'} (${emp.employeeCode || id})`
      : String(id)
    if (!window.confirm(`Archive ${label}? Attendance and payroll history stay linked to this employee. The employee code becomes available for a new hire.`)) {
      return
    }
    setError('')
    setSuccessMsg('')
    setDeleteBusyId(id)
    try {
      await hrAPI.deleteEmployee(token, id)
      const removedId = String(id)
      setEmployees((prev) => prev.filter((e) => String(e._id) !== removedId))
      setPayrollEmployees((prev) => prev.filter((e) => String(e._id) !== removedId))
      setSuccessMsg(t('employeeDeleted') || 'Employee archived.')
      await Promise.all([
        loadEmployees(),
        loadMonthStats(filterYear, filterMonth),
        loadPayrollEmployees(payrollAsOf),
      ])
    } catch (err) {
      setError(err?.response?.data?.message || t('failedDeleteEmployee'))
    } finally {
      setDeleteBusyId(null)
    }
  }

  const persistRebateCollection = async (emp, { collected }) => {
    if (!hasRebateAmount(emp) || rebateBusyId) return
    const id = emp._id
    const prevMonths = Array.isArray(emp.rebateCollectedMonths) ? emp.rebateCollectedMonths.map(String) : []
    const prevCollections = Array.isArray(emp.rebateCollections) ? emp.rebateCollections : []
    const key = payrollMonthKey(filterYear, filterMonth)
    const agreed = Number(emp.rebate)
    const defaultAmount = Number.isFinite(agreed) && agreed > 0 ? agreed : 0

    const optimisticCollections = collected
      ? [
        ...prevCollections.filter((c) => String(c?.month) !== key),
        { month: key, amount: defaultAmount, collectedAt: new Date().toISOString() },
      ]
      : prevCollections.filter((c) => String(c?.month) !== key)
    const optimisticMonths = collected
      ? (prevMonths.includes(key) ? prevMonths : [...prevMonths, key])
      : prevMonths.filter((k) => k !== key)

    const patchLocal = (list, patch) => list.map((e) => (e._id === id ? { ...e, ...patch } : e))
    const optimisticPatch = { rebateCollectedMonths: optimisticMonths, rebateCollections: optimisticCollections }
    const rollbackPatch = { rebateCollectedMonths: prevMonths, rebateCollections: prevCollections }

    setRebateBusyId(id)
    setError('')
    setEmployees((list) => patchLocal(list, optimisticPatch))
    setPayrollEmployees((list) => patchLocal(list, optimisticPatch))
    try {
      // Omit amount/collectedAt so the API defaults to agreed rebate + today.
      const res = await hrAPI.setRebateCollected(token, id, {
        year: filterYear,
        month: filterMonth,
        collected,
      })
      if (res?.employee) {
        setEmployees((list) => patchLocal(list, res.employee))
        setPayrollEmployees((list) => patchLocal(list, res.employee))
      }
    } catch {
      setEmployees((list) => patchLocal(list, rollbackPatch))
      setPayrollEmployees((list) => patchLocal(list, rollbackPatch))
      setError(t('failedUpdateRebateCollected'))
    } finally {
      setRebateBusyId(null)
    }
  }

  const handleToggleRebateCollected = async (emp, collected) => {
    await persistRebateCollection(emp, { collected })
  }

  const persistSalaryStatus = async (emp, status) => {
    if (salaryPaidBusyId) return
    const nextStatus = String(status || 'unpaid').toLowerCase() === 'paid' ? 'paid' : 'unpaid'
    const id = emp._id
    const prevMonths = Array.isArray(emp.salaryPaidMonths) ? emp.salaryPaidMonths.map(String) : []
    const prevPayments = Array.isArray(emp.salaryPayments) ? emp.salaryPayments : []
    const key = payrollMonthKey(filterYear, filterMonth)

    const optimisticPayments = [
      ...prevPayments.filter((p) => String(p?.month) !== key),
      {
        month: key,
        status: nextStatus,
        paidAt: nextStatus === 'paid' ? new Date().toISOString() : null,
      },
    ]
    const optimisticMonths = nextStatus === 'paid'
      ? (prevMonths.includes(key) ? prevMonths : [...prevMonths, key])
      : prevMonths.filter((k) => k !== key)

    const patchLocal = (list, patch) => list.map((e) => (e._id === id ? { ...e, ...patch } : e))
    const optimisticPatch = { salaryPaidMonths: optimisticMonths, salaryPayments: optimisticPayments }
    const rollbackPatch = { salaryPaidMonths: prevMonths, salaryPayments: prevPayments }

    setSalaryPaidBusyId(id)
    setError('')
    setEmployees((list) => patchLocal(list, optimisticPatch))
    setPayrollEmployees((list) => patchLocal(list, optimisticPatch))
    try {
      const res = await hrAPI.setSalaryPaid(token, id, {
        year: filterYear,
        month: filterMonth,
        status: nextStatus,
      })
      if (res?.employee) {
        setEmployees((list) => patchLocal(list, res.employee))
        setPayrollEmployees((list) => patchLocal(list, res.employee))
      }
    } catch {
      setEmployees((list) => patchLocal(list, rollbackPatch))
      setPayrollEmployees((list) => patchLocal(list, rollbackPatch))
      setError(t('failedUpdateSalaryPaid'))
    } finally {
      setSalaryPaidBusyId(null)
    }
  }

  const payrollRows = useMemo(() => payrollEmployees.map((emp) => {
    const byId = monthMeta.statsById[String(emp._id)]
    const byName = monthMeta.statsByName[normalizeName(emp.name)]
    const workedDays = byId !== undefined ? byId : (byName !== undefined ? byName : 0)
    const accumulated = prorateMonthlyAmount(
      emp.salaryAgreed,
      monthMeta.calendarDays,
      workedDays,
    )
    const rebateAccumulated = prorateMonthlyAmount(
      emp.rebate,
      monthMeta.calendarDays,
      workedDays,
    )
    const tax = computeTaxBreakdown(accumulated)
    const collection = resolveRebateCollection(emp, filterYear, filterMonth)
    return {
      id: emp._id,
      emp,
      name: emp.name || '',
      idNumber: emp.idNumber || '',
      employeeCode: emp.employeeCode || '',
      phoneNumber: emp.phoneNumber || '',
      joiningDate: toDateInput(emp.joiningDate),
      workedDays,
      salaryAgreed: emp.salaryAgreed,
      salaryCardNumber: emp.salaryCardNumber || '',
      rebate: emp.rebate,
      rebateAccumulated,
      rebateCollected: collection.collected,
      rebateCollectedAmount: collection.collected ? collection.amount : null,
      rebateCollectedAt: collection.collectedAt,
      salaryStatus: resolveSalaryStatus(emp, filterYear, filterMonth),
      accumulated,
      personalTax: tax.personalTax,
      socialTax: tax.socialTax,
      netPayable: tax.netPayable,
    }
  }), [payrollEmployees, monthMeta, filterYear, filterMonth])

  const upcomingRows = useMemo(() => {
    if (!payrollAsOf) return []
    return employees
      .filter((emp) => {
        const joinKey = toDateInput(emp?.joiningDate)
        return Boolean(joinKey && joinKey > payrollAsOf)
      })
      .map((emp) => {
        const collection = resolveRebateCollection(emp, filterYear, filterMonth)
        return {
          id: emp._id,
          emp,
          upcoming: true,
          name: emp.name || '',
          idNumber: emp.idNumber || '',
          employeeCode: emp.employeeCode || '',
          phoneNumber: emp.phoneNumber || '',
          joiningDate: toDateInput(emp.joiningDate),
          workedDays: 0,
          salaryAgreed: emp.salaryAgreed,
          salaryCardNumber: emp.salaryCardNumber || '',
          rebate: emp.rebate,
          rebateAccumulated: null,
          rebateCollected: collection.collected,
          rebateCollectedAmount: collection.collected ? collection.amount : null,
          rebateCollectedAt: collection.collectedAt,
          salaryStatus: resolveSalaryStatus(emp, filterYear, filterMonth),
          accumulated: null,
          personalTax: null,
          socialTax: null,
          netPayable: null,
        }
      })
  }, [employees, payrollAsOf, filterYear, filterMonth])

  const filteredPayrollRows = useMemo(() => {
    // Align with month-stats MTD clip: only show employees who have joined by the counted-through date,
    // unless the user enables "Show upcoming" or searches directly.
    const asOf = monthAsOfDate(filterYear, filterMonth, monthMeta.to)
    const q = searchQuery.trim().toLowerCase()
    const baseRows = payrollRows.filter((row) => {
      const joinKey = toDateInput(row.emp?.joiningDate)
      return !(joinKey && joinKey > asOf)
    })
    const pool = (showUpcoming || q) ? [...baseRows, ...upcomingRows] : baseRows
    let rows = pool.filter((row) => {
      if (!q) return true
      const name = String(row.name || '').toLowerCase()
      const idNumber = String(row.idNumber || '').toLowerCase()
      const phone = String(row.phoneNumber || '').toLowerCase()
      const code = String(row.employeeCode || '').toLowerCase()
      const card = String(row.salaryCardNumber || '').toLowerCase()
      return name.includes(q) || idNumber.includes(q) || phone.includes(q) || code.includes(q) || card.includes(q)
    })
    rows = [...rows].sort((a, b) => comparePayrollRows(a, b, tableSort.key, tableSort.dir))
    return rows
  }, [payrollRows, upcomingRows, showUpcoming, searchQuery, filterYear, filterMonth, tableSort, monthMeta.to])

  const payrollTotals = useMemo(
    () => sumPayrollTotals(filteredPayrollRows.filter((row) => !row.upcoming)),
    [filteredPayrollRows],
  )

  const allWorkedDaysZero = useMemo(
    () => filteredPayrollRows.length > 0 && filteredPayrollRows.every((row) => Number(row.workedDays) === 0),
    [filteredPayrollRows],
  )

  const summaryCards = [
    { label: t('totalEmployees'), value: payrollTotals.employeeCount, money: false },
    { label: t('employeesWithRebate'), value: payrollTotals.employeesWithRebate, money: false },
    { label: t('employeesWithoutRebate'), value: payrollTotals.employeesWithoutRebate, money: false },
    { label: t('grossTotalSalary'), value: payrollTotals.gross, money: true },
    { label: t('totalPersonalTax'), value: payrollTotals.personalTax, money: true },
    { label: t('totalSocialTax'), value: payrollTotals.socialTax, money: true },
    { label: t('netPayable'), value: payrollTotals.netPayable, money: true },
    { label: t('rebate'), value: payrollTotals.rebate, money: true },
    { label: t('rebateAccumulated'), value: payrollTotals.rebateAccumulated, money: true },
    { label: t('totalRebatesCollected'), value: payrollTotals.rebateCollected, money: true },
    { label: t('netExpense'), value: payrollTotals.netExpense, money: true },
  ]

  const cycleTableSort = (key) => {
    setTableSort((prev) => {
      if (prev.key !== key) return { key, dir: 'asc' }
      if (prev.dir === 'asc') return { key, dir: 'desc' }
      return DEFAULT_TABLE_SORT
    })
  }

  const exportLabels = useMemo(() => ({
    title: t('monthlyPayrollReport'),
    period: t('periodLabel'),
    employees: t('employees'),
    generated: t('generatedLabel'),
    company: t('company') !== 'company' ? t('company') : 'Company',
    name: t('name'),
    code: t('employeeCode'),
    phone: t('phone'),
    joiningDate: t('joiningDate'),
    workedDays: t('workedDays'),
    salaryAgreed: t('salaryAgreed'),
    salaryCardNumber: t('salaryCardNumber'),
    rebate: t('rebate'),
    rebatesCollectedAmount: t('rebatesCollectedAmount'),
    rebateStatus: t('rebateCollected'),
    collected: t('rebateStatusCollected'),
    pending: t('rebateStatusPending'),
    salaryStatus: t('salaryPaid'),
    salaryStatusPaid: t('salaryStatusPaid'),
    salaryStatusUnpaid: t('salaryStatusUnpaid'),
    employeesSalaryPaid: t('employeesSalaryPaid'),
    employeesSalaryUnpaid: t('employeesSalaryUnpaid'),
    employeesRebateCollected: t('employeesRebateCollected'),
    accumulatedMtd: t('accumulatedMtd'),
    rebateAccumulated: t('rebateAccumulated'),
    rebateAccumulatedMtd: t('rebateAccumulatedMtd'),
    personalTax: t('personalTax'),
    socialTax: t('socialTax'),
    netPayable: t('netPayable'),
    grandTotals: t('grandTotals'),
    totalEmployees: t('totalEmployees'),
    grossTotalSalary: t('grossTotalSalary'),
    totalPersonalTax: t('totalPersonalTax'),
    totalSocialTax: t('totalSocialTax'),
    totalRebatesCollected: t('totalRebatesCollected'),
    netExpense: t('netExpense'),
    employeesWithRebate: t('employeesWithRebate'),
    employeesWithoutRebate: t('employeesWithoutRebate'),
    pendingRebates: t('pendingRebatesLabel'),
    payrollSheet: t('payrollExcelSheet'),
    summarySheet: t('summaryExcelSheet'),
    yes: t('yes'),
    no: t('no'),
  }), [t])

  const handleDownloadPdf = async () => {
    if (!filteredPayrollRows.length || pdfBusy || excelBusy) return
    setPdfBusy(true)
    setError('')
    try {
      await downloadPayrollPdf({
        rows: filteredPayrollRows,
        totals: payrollTotals,
        year: filterYear,
        month: filterMonth,
        companyName: company || '',
        langCode,
        labels: exportLabels,
      })
    } catch {
      setError(t('failedGeneratePayrollPdf'))
    } finally {
      setPdfBusy(false)
    }
  }

  const handleDownloadExcel = async () => {
    if (!filteredPayrollRows.length || excelBusy || pdfBusy) return
    setExcelBusy(true)
    setError('')
    try {
      await downloadPayrollExcel({
        rows: filteredPayrollRows,
        totals: payrollTotals,
        year: filterYear,
        month: filterMonth,
        companyName: company || '',
        langCode,
        labels: exportLabels,
      })
    } catch {
      setError(t('failedGeneratePayrollExcel'))
    } finally {
      setExcelBusy(false)
    }
  }

  const handleRefresh = () => {
    let mounted = true
    loadEmployees(() => mounted)
    loadMonthStats(filterYear, filterMonth, () => mounted)
    loadPayrollEmployees(payrollAsOf, () => mounted)
  }

  const countBadge = filteredPayrollRows.length !== employees.length
    ? `${employees.length} · ${interpolate(t('employeesShown'), { count: filteredPayrollRows.length })}`
    : interpolate(t('employeesOnRecord'), { count: employees.length })

  return (
    <div className="flex flex-col gap-3" style={{ paddingTop: '0.5rem' }}>
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-xl font-semibold tracking-tight text-slate-900">
              {t('employeeList')}
            </h3>
            <span
              className="inline-flex items-center rounded-full border text-xs font-semibold tabular-nums"
              style={{
                borderColor: 'color-mix(in srgb, var(--brand-primary, #F4510B) 28%, white)',
                background: 'color-mix(in srgb, var(--brand-primary, #F4510B) 10%, white)',
                color: 'var(--brand-primary, #F4510B)',
                padding: '0.25rem 0.625rem',
              }}
            >
              {countBadge}
            </span>
          </div>
          <p className="text-sm text-slate-500" style={{ marginTop: '0.5rem' }}>
            {t('employeeListManageDesc')}
          </p>
        </div>
        {!formMode && (
          <div className="flex shrink-0 flex-wrap items-center gap-2.5 lg:justify-end">
            <button type="button" onClick={handleRefresh} disabled={loading || monthLoading} className={BTN_SECONDARY} style={{ padding: '0 0.875rem' }}>
              <IconRefresh />
              {t('refresh')}
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={loading || filteredPayrollRows.length === 0 || pdfBusy || excelBusy}
              className={BTN_SECONDARY}
              style={{ padding: '0 0.875rem' }}
            >
              <IconDownload />
              {pdfBusy ? t('preparingPdf') : t('downloadPdf')}
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={loading || filteredPayrollRows.length === 0 || excelBusy || pdfBusy}
              className={BTN_SECONDARY}
              style={{ padding: '0 0.875rem' }}
            >
              <IconDownload />
              {excelBusy ? t('preparingExcel') : t('downloadExcel')}
            </button>
            <button
              type="button"
              onClick={() => setQrScanOpen(true)}
              disabled={!hrWritable}
              title={hrLocked ? 'HR module is locked' : undefined}
              className={BTN_SECONDARY}
              style={{ padding: '0 0.875rem' }}
            >
              QR Attendance Scan
            </button>
            <button
              type="button"
              onClick={handleBulkGenerateQr}
              disabled={!hrWritable || loading || bulkQrBusy}
              title={hrLocked ? 'HR module is locked' : undefined}
              className={BTN_SECONDARY}
              style={{ padding: '0 0.875rem' }}
            >
              {bulkQrBusy ? 'Generating QRs...' : 'Generate Missing QRs'}
            </button>
            <button
              type="button"
              onClick={() => hrWritable && setFormMode('create')}
              disabled={!hrWritable}
              title={hrLocked ? 'HR module is locked' : undefined}
              className={BTN_PRIMARY}
              style={{ background: 'var(--brand-primary, #F4510B)', color: 'var(--brand-on-primary, #ffffff)', padding: '0 1rem', opacity: hrWritable ? 1 : 0.55 }}
            >
              <IconPlus />
              {t('addEmployee')}
            </button>
          </div>
        )}
      </div>

      {/* Filters (above KPIs) */}
      {!formMode && (
        <div className="rounded-lg border border-slate-200 bg-white shadow-sm" style={{ padding: '0.625rem 0.75rem' }}>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative w-full max-w-[280px] shrink-0">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">
                <IconSearch />
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('searchNameIdCode')}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-[color:var(--brand-primary)] focus:ring-2 focus:ring-[color:var(--brand-primary)]/20"
                style={{ paddingLeft: '2.25rem', paddingRight: '0.75rem' }}
                aria-label={t('searchEmployees')}
              />
            </div>
            <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-slate-500">
              <IconCalendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              {t('year')}
              <select
                value={filterYear}
                onChange={(e) => setFilterYear(Number(e.target.value))}
                className="min-w-[100px] rounded-full border bg-white text-sm font-medium text-slate-800 outline-none transition-colors focus:ring-2 focus:ring-[color:var(--brand-primary)]/20"
                style={{
                  boxSizing: 'border-box',
                  height: '36px',
                  minHeight: '36px',
                  paddingTop: '6px',
                  paddingBottom: '6px',
                  paddingLeft: '0.75rem',
                  paddingRight: '1.5rem',
                  lineHeight: '1.25',
                  fontSize: '13px',
                  borderColor: 'color-mix(in srgb, var(--brand-primary, #F4510B) 35%, white)',
                  borderRadius: '9999px',
                }}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>
            <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-slate-500">
              <IconCalendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              {t('month')}
              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(Number(e.target.value))}
                className="min-w-[140px] rounded-full border bg-white text-sm font-medium text-slate-800 outline-none transition-colors focus:ring-2 focus:ring-[color:var(--brand-primary)]/20"
                style={{
                  boxSizing: 'border-box',
                  height: '36px',
                  minHeight: '36px',
                  paddingTop: '6px',
                  paddingBottom: '6px',
                  paddingLeft: '0.75rem',
                  paddingRight: '1.5rem',
                  lineHeight: '1.25',
                  fontSize: '13px',
                  borderColor: 'color-mix(in srgb, var(--brand-primary, #F4510B) 35%, white)',
                  borderRadius: '9999px',
                }}
              >
                {monthOptions.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </label>
            {monthLoading && (
              <span className="text-xs font-medium text-slate-500">{t('updating')}</span>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800">{successMsg}</div>
      )}

      {formMode && (
        <EmployeeForm
          token={token}
          employees={employees}
          initialEmployee={formMode === 'create' ? null : formMode}
          nextEmployeeCode={formMode === 'create' ? nextEmployeeCode(employees) : ''}
          onSave={(savedRes) => {
            setFormMode(null)
            handleRefresh()
            if (savedRes?.qrToken && savedRes?.employee) {
              setQrBadgeModal({
                qrToken: savedRes.qrToken,
                qrDataUrl: savedRes.qrDataUrl,
                qrIssuedAt: savedRes.qrIssuedAt,
                employee: {
                  id: savedRes.employee._id,
                  name: savedRes.employee.name,
                  employeeCode: savedRes.employee.employeeCode || '',
                  department: savedRes.employee.department || '',
                  floorDepartment: savedRes.employee.floorDepartment || '',
                },
              })
            }
          }}
          onCancel={() => setFormMode(null)}
          onReactivate={async (emp) => {
            try {
              const data = await hrAPI.reactivateEmployee(token, emp._id)
              setFormMode(null)
              handleRefresh()
              if (data?.employee) setFormMode(data.employee)
            } catch (err) {
              setError(err.response?.data?.message || t('hrErrSave'))
            }
          }}
          onOpenExisting={async (emp) => {
            const fromList = employees.find((e) => String(e._id) === String(emp?._id))
            if (fromList) {
              setFormMode(fromList)
              return
            }
            try {
              const data = await hrAPI.getEmployee(token, emp._id, { includeArchived: true })
              setFormMode(data?.employee || emp)
            } catch {
              setFormMode(emp)
            }
          }}
        />
      )}

      {profileId && (
        <EmployeeProfileDrawer
          token={token}
          company={company}
          employeeId={profileId}
          onClose={() => setProfileId(null)}
          onSaved={(savedRes) => {
            handleRefresh()
            if (savedRes?.qrToken && savedRes?.employee) {
              setQrBadgeModal({
                qrToken: savedRes.qrToken,
                qrDataUrl: savedRes.qrDataUrl,
                qrIssuedAt: savedRes.qrIssuedAt,
                employee: {
                  id: savedRes.employee._id,
                  name: savedRes.employee.name,
                  employeeCode: savedRes.employee.employeeCode || '',
                  department: savedRes.employee.department || '',
                  floorDepartment: savedRes.employee.floorDepartment || '',
                },
              })
            }
          }}
        />
      )}

      {!loading && !monthLoading && allWorkedDaysZero && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-900"
          style={{ padding: '0.875rem' }}
        >
          {t('payrollNeedsAttendanceHint')}
        </div>
      )}

      {!loading && upcomingRows.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50 text-sm text-sky-900"
          style={{ padding: '0.75rem 0.875rem' }}
        >
          <span>
            {interpolate(t('hrUpcomingEmployeesBanner'), {
              count: upcomingRows.length,
              date: payrollAsOf,
            })}
          </span>
          <button
            type="button"
            onClick={() => setShowUpcoming((v) => !v)}
            className="rounded-lg border border-sky-300 bg-white px-3 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100"
          >
            {showUpcoming ? t('hrHideUpcoming') : interpolate(t('hrShowUpcoming'), { count: upcomingRows.length })}
          </button>
        </div>
      )}

      {!loading && payrollTotals.pendingRebateCount > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-900"
          style={{ padding: '0.875rem' }}
        >
          {interpolate(t('rebatesPendingHint'), { count: payrollTotals.pendingRebateCount })}
        </div>
      )}

      {/* KPI cards */}
      {!loading && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5 xl:grid-cols-5">
          {summaryCards.map((card, i) => (
            <KpiCard
              key={card.label}
              label={card.label}
              value={card.value}
              money={card.money}
              icon={KPI_ICONS[i] || IconCash}
            />
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-24 shadow-sm">
          <div
            className="h-7 w-7 animate-spin rounded-full"
            style={{ border: '3px solid var(--brand-primary)', borderTopColor: 'transparent' }}
          />
        </div>
      ) : employees.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center shadow-sm">
          <p className="font-semibold text-slate-800">{t('noEmployeesYet')}</p>
          <p className="mt-1 text-sm text-slate-500">{t('addFirstEmployeeHint')}</p>
          <button
            type="button"
            onClick={() => setFormMode('create')}
            className={`${BTN_PRIMARY} mt-5`}
            style={{ background: 'var(--brand-primary, #F4510B)', color: 'var(--brand-on-primary, #ffffff)' }}
          >
            <IconPlus />
            {t('addEmployee')}
          </button>
        </div>
      ) : filteredPayrollRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center shadow-sm">
          <p className="font-semibold text-slate-800">{t('noEmployeesMatchSearch')}</p>
          <p className="mt-1 text-sm text-slate-500">{t('tryDifferentSearch')}</p>
        </div>
      ) : (
        <div className="w-full max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div
            className="max-h-[70vh] overflow-auto"
            aria-label="Employee payroll table — scroll manually; Name column stays fixed"
          >
            <table className="w-full min-w-[2480px] table-fixed border-separate border-spacing-0">
              <colgroup>
                <col style={{ width: 260 }} />
                <col style={{ width: 118 }} />
                <col style={{ width: 96 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 104 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 104 }} />
                <col style={{ width: 96 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 72 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 104 }} />
                <col style={{ width: 96 }} />
                <col style={{ width: 112 }} />
                <col style={{ width: 88 }} />
                <col style={{ width: 108 }} />
                <col style={{ width: 132 }} />
                <col style={{ width: 188 }} />
              </colgroup>
              <thead className="sticky top-0 z-20 bg-slate-50">
                <tr className="border-b border-slate-200 bg-slate-50">
                  <SortableTh
                    label={t('name')}
                    sortKey="name"
                    tableSort={tableSort}
                    onSort={cycleTableSort}
                    className="sticky left-0 bg-slate-50 shadow-[6px_0_10px_-6px_rgba(15,23,42,0.18)] border-r border-slate-200"
                    style={{ zIndex: 50, position: 'sticky', left: 0, top: 0, background: '#F8FAFC' }}
                  />
                  <th className={TH} style={CELL_PAD}>{t('idNumber')}</th>
                  <SortableTh label={t('employeeCode')} sortKey="employeeCode" tableSort={tableSort} onSort={cycleTableSort} />
                  <th className={TH} style={CELL_PAD}>{t('phone')}</th>
                  <SortableTh label={t('joiningDate')} sortKey="joiningDate" tableSort={tableSort} onSort={cycleTableSort} />
                  <SortableTh label={t('salaryAgreed')} sortKey="salaryAgreed" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <th className={TH} style={CELL_PAD}>{t('salaryCardNumber')}</th>
                  <th className={TH} style={CELL_PAD}>{t('lastIncrement')}</th>
                  <SortableTh label={t('rebate')} sortKey="rebate" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh
                    label={t('rebatesCollectedAmount')}
                    sortKey="rebateCollectedAmount"
                    tableSort={tableSort}
                    onSort={cycleTableSort}
                    align="right"
                    title={t('sortByRebatesCollected')}
                  />
                  <SortableTh label={t('workingDays')} sortKey="workedDays" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('accumulated')} sortKey="accumulated" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('rebateAccumulated')} sortKey="rebateAccumulated" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('personalTax')} sortKey="personalTax" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('socialTax')} sortKey="socialTax" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('netPayable')} sortKey="netPayable" tableSort={tableSort} onSort={cycleTableSort} align="right" />
                  <SortableTh label={t('rebateStatus')} sortKey="rebateStatus" tableSort={tableSort} onSort={cycleTableSort} align="center" />
                  <th className={TH_CENTER} style={CELL_PAD}>{t('rebateCollected')}</th>
                  <SortableTh label={t('salaryPaid')} sortKey="salaryPaid" tableSort={tableSort} onSort={cycleTableSort} align="center" />
                  <th
                    className={`${TH_CENTER} sticky right-0 border-l border-slate-200 bg-slate-50 shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.18)]`}
                    style={{ ...CELL_PAD, zIndex: 55, position: 'sticky', right: 0, top: 0, background: '#F8FAFC' }}
                  >
                    {t('actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredPayrollRows.map((row) => {
                  const emp = row.emp
                  const rebateEnabled = hasRebateAmount(emp)
                  const collected = row.rebateCollected
                  const salaryStatus = row.salaryStatus || 'unpaid'
                  const salaryBusy = salaryPaidBusyId === emp._id
                  return (
                    <tr
                      key={row.id}
                      className="group border-b border-slate-100 bg-white transition-colors last:border-b-0 hover:bg-orange-50/40"
                    >
                      <td
                        className="sticky left-0 align-middle bg-white text-sm font-semibold text-slate-900 shadow-[6px_0_10px_-6px_rgba(15,23,42,0.14)] border-r border-slate-100 group-hover:bg-orange-50"
                        style={{ ...CELL_PAD, zIndex: 15, position: 'sticky', left: 0 }}
                      >
                        <span className="inline-flex max-w-full items-start gap-1.5">
                          <span className="whitespace-normal break-words leading-snug">{emp.name}</span>
                          {row.upcoming && (
                            <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                              {t('hrUpcomingBadge')}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className={`${TD} truncate`} style={CELL_PAD} title={emp.idNumber || ''}>{emp.idNumber || '—'}</td>
                      <td className={`${TD} truncate`} style={CELL_PAD} title={emp.employeeCode || ''}>{emp.employeeCode || '—'}</td>
                      <td className={`${TD} truncate`} style={CELL_PAD} title={displayPhone(emp)}>{displayPhone(emp)}</td>
                      <td className={TD} style={CELL_PAD}>{formatDateDisplay(emp.joiningDate)}</td>
                      <td className={TD_MONEY} style={CELL_PAD}>{formatMoney(emp.salaryAgreed)}</td>
                      <td className={`${TD} truncate font-mono tabular-nums`} style={CELL_PAD} title={emp.salaryCardNumber || ''}>{emp.salaryCardNumber || '—'}</td>
                      <td className={TD} style={CELL_PAD}>{formatDateDisplay(emp.lastIncrement)}</td>
                      <td className={TD_RIGHT} style={CELL_PAD}>{formatMoney(emp.rebate)}</td>
                      <td className={TD_MONEY} style={CELL_PAD}>
                        {collected ? formatMoney(row.rebateCollectedAmount) : '—'}
                      </td>
                      <td className={TD_RIGHT} style={CELL_PAD}>{row.workedDays}</td>
                      <td className={`${TD_MONEY} font-semibold text-slate-900`} style={CELL_PAD}>{formatMoney(row.accumulated)}</td>
                      <td className={`${TD_MONEY} font-semibold text-slate-900`} style={CELL_PAD}>{formatMoney(row.rebateAccumulated)}</td>
                      <td className={TD_RIGHT} style={CELL_PAD}>{formatMoney(row.personalTax)}</td>
                      <td className={TD_RIGHT} style={CELL_PAD}>{formatMoney(row.socialTax)}</td>
                      <td className={`${TD_MONEY} font-semibold text-slate-900`} style={CELL_PAD}>{formatMoney(row.netPayable)}</td>
                      <td className="align-middle text-center" style={CELL_PAD}>
                        <span
                          className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            background: collected
                              ? 'color-mix(in srgb, #16A34A 14%, white)'
                              : 'color-mix(in srgb, #D97706 14%, white)',
                            color: collected ? '#15803D' : '#B45309',
                          }}
                        >
                          {collected ? t('rebateStatusCollected') : t('rebateStatusPending')}
                        </span>
                      </td>
                      <td className="align-middle text-center" style={CELL_PAD}>
                        <label className="inline-flex items-center justify-center gap-1.5 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={collected}
                            disabled={!hrWritable || !rebateEnabled || rebateBusyId === emp._id}
                            onChange={(e) => handleToggleRebateCollected(emp, e.target.checked)}
                            title={!hrWritable ? 'HR module is locked' : (rebateEnabled ? t('markRebateCollected') : t('noRebateAmount'))}
                            className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-[color:var(--brand-primary,#F4510B)] focus:ring-[color:var(--brand-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                            aria-label={interpolate(t('rebateCollectedFor'), { name: emp.name })}
                          />
                          <span className="sr-only">{t('rebateCollected')}</span>
                        </label>
                      </td>
                      <td className="align-middle text-center" style={CELL_PAD}>
                        <div className="inline-flex items-center justify-center gap-2 whitespace-nowrap">
                          {[
                            { value: 'paid', label: t('salaryStatusPaid') },
                            { value: 'unpaid', label: t('salaryStatusUnpaid') },
                          ].map((opt) => (
                            <label
                              key={opt.value}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-600"
                            >
                              <input
                                type="checkbox"
                                checked={salaryStatus === opt.value}
                                disabled={!hrWritable || Boolean(row.upcoming) || salaryBusy}
                                onChange={() => {
                                  if (!hrWritable || salaryStatus === opt.value) return
                                  persistSalaryStatus(emp, opt.value)
                                }}
                                title={!hrWritable ? 'HR module is locked' : interpolate(t('setSalaryStatusFor'), { status: opt.label, name: emp.name })}
                                className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-[color:var(--brand-primary,#F4510B)] focus:ring-[color:var(--brand-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                                aria-label={interpolate(t('setSalaryStatusFor'), { status: opt.label, name: emp.name })}
                              />
                              {opt.label}
                            </label>
                          ))}
                        </div>
                      </td>
                      <td
                        className={`${TD} sticky right-0 align-middle border-l border-slate-100 bg-white shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.14)] group-hover:bg-orange-50`}
                        style={{ ...CELL_PAD, zIndex: 25, position: 'sticky', right: 0, backgroundClip: 'padding-box' }}
                      >
                        <div className="relative z-10 flex items-center justify-end gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleGenerateEmployeeQr(emp)}
                            disabled={qrBusyId === emp._id}
                            className={`${ACTION_BTN} border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100 disabled:opacity-50 ${!hrWritable ? 'opacity-50' : ''}`}
                            aria-label={`QR badge for ${emp.name}`}
                            title={!hrWritable ? 'HR module is locked — unlock to open QR badge' : 'Generate / view personal QR badge'}
                          >
                            {qrBusyId === emp._id ? (
                              <span className="text-[10px] font-bold">...</span>
                            ) : (
                              <IconQrCode className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayslipRow(row)}
                            className={`${ACTION_BTN} border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100`}
                            aria-label={interpolate(t('viewPayslipAria'), { name: emp.name })}
                            title={t('viewPayslip')}
                          >
                            <IconSlip className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => hrWritable && setFormMode(emp)}
                            disabled={!hrWritable}
                            className={`${ACTION_BTN} border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50`}
                            aria-label={interpolate(t('editEmployeeAria'), { name: emp.name })}
                            title={!hrWritable ? 'HR module is locked' : t('edit')}
                          >
                            <IconPencil className="h-3.5 w-3.5" />
                          </button>
                          {structured && (
                            <button
                              type="button"
                              onClick={() => hrWritable && setProfileId(emp._id)}
                              disabled={!hrWritable}
                              className={`${ACTION_BTN} border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50`}
                              aria-label={interpolate(t('openProfileAria'), { name: emp.name })}
                              title={!hrWritable ? 'HR module is locked' : t('openProfile')}
                            >
                              <IconUser className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => hrWritable && handleDelete(emp._id)}
                            disabled={!hrWritable || deleteBusyId === emp._id}
                            className={`${ACTION_BTN} border-red-100 bg-white text-red-600 hover:border-red-200 hover:bg-red-50 disabled:opacity-50`}
                            aria-label={interpolate(t('deleteEmployeeAria'), { name: emp.name })}
                            title={!hrWritable ? 'HR module is locked' : t('delete')}
                          >
                            <IconTrash className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <SingleEmployeeQrModal
        badge={qrBadgeModal}
        onClose={() => setQrBadgeModal(null)}
        onRevoke={handleRevokeEmployeeQr}
        revoking={qrRevoking}
      />
      <BulkEmployeeQrModal
        badges={bulkQrBadges}
        onClose={() => setBulkQrBadges(null)}
      />
      <QrAttendanceScanModal
        open={qrScanOpen}
        onClose={() => setQrScanOpen(false)}
        token={token}
      />
      {payslipRow ? (
        <EmployeePayslipModal
          row={payslipRow}
          year={filterYear}
          month={filterMonth}
          company={company}
          onClose={() => setPayslipRow(null)}
        />
      ) : null}
    </div>
  )
}

function LabourLaw() {
  const { t } = useLanguage()
  return (
    <div className="space-y-4 pt-2">
      <div>
        <h3 className="text-xl font-semibold tracking-tight text-slate-900">{t('labourLaw')}</h3>
        <p className="mt-1.5 text-sm text-slate-500">{t('labourLawPlaceholder')}</p>
      </div>
      <div className="rounded-xl border border-dashed border-slate-300 bg-white py-20 text-center shadow-sm">
        <p className="font-semibold text-slate-800">{t('labourLaw')}</p>
        <p className="mt-1 text-sm text-slate-500">{t('labourLawPlaceholder')}</p>
      </div>
    </div>
  )
}

function CurrentUpdates() {
  const { t } = useLanguage()
  return (
    <div className="space-y-4 pt-2">
      <div>
        <h3 className="text-xl font-semibold tracking-tight text-slate-900">{t('currentUpdates')}</h3>
        <p className="mt-1.5 text-sm text-slate-500">{t('currentUpdatesPlaceholder')}</p>
      </div>
      <div className="rounded-xl border border-dashed border-slate-300 bg-white py-20 text-center shadow-sm">
        <p className="font-semibold text-slate-800">{t('currentUpdates')}</p>
        <p className="mt-1 text-sm text-slate-500">{t('currentUpdatesPlaceholder')}</p>
      </div>
    </div>
  )
}

function HrUnlockModal({ open, onClose }) {
  const {
    unlock,
    busy,
    error,
    setError,
  } = useHrModuleLock()
  const [hrAdminUsername, setHrAdminUsername] = useState('')
  const [hrAdminPassword, setHrAdminPassword] = useState('')

  useEffect(() => {
    if (!open) {
      setHrAdminUsername('')
      setHrAdminPassword('')
      setError('')
    }
  }, [open, setError])

  if (!open) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    try {
      await unlock({
        hrAdminUsername: hrAdminUsername.trim(),
        hrAdminPassword,
      })
      onClose()
    } catch {
      // error shown via hook
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hr-unlock-title"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl"
      >
        <h3 id="hr-unlock-title" className="text-lg font-semibold text-slate-900">
          Unlock HR module
        </h3>
        <p className="mt-1.5 text-sm text-slate-500">
          Enter the separate HR Admin username and password. Unlock lasts 5 minutes for your session.
        </p>
        <label className="mt-4 flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
          HR Admin Username
          <input
            type="text"
            autoComplete="off"
            value={hrAdminUsername}
            onChange={(e) => setHrAdminUsername(e.target.value)}
            required
            className="h-10 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800 outline-none focus:border-[color:var(--brand-primary)] focus:ring-2 focus:ring-[color:var(--brand-primary)]/20"
          />
        </label>
        <label className="mt-3 flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
          HR Admin Password
          <input
            type="password"
            autoComplete="off"
            value={hrAdminPassword}
            onChange={(e) => setHrAdminPassword(e.target.value)}
            required
            className="h-10 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800 outline-none focus:border-[color:var(--brand-primary)] focus:ring-2 focus:ring-[color:var(--brand-primary)]/20"
          />
        </label>
        {error && (
          <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !hrAdminUsername.trim() || !hrAdminPassword}
            className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
            style={{ background: 'var(--brand-primary, #F4510B)', color: 'var(--brand-on-primary, #ffffff)' }}
          >
            {busy ? 'Unlocking…' : 'Unlock HR'}
          </button>
        </div>
      </form>
    </div>
  )
}

function HrModuleLockChrome() {
  const {
    locked,
    remainingMs,
    approvedByName,
    busy,
    lockNow,
    expiredNotice,
    clearExpiredNotice,
  } = useHrModuleLock()
  const [modalOpen, setModalOpen] = useState(false)

  useEffect(() => {
    if (expiredNotice) {
      // brief auto-clear after toast-like banner is seen
      const id = setTimeout(() => clearExpiredNotice(), 6000)
      return () => clearTimeout(id)
    }
    return undefined
  }, [expiredNotice, clearExpiredNotice])

  return (
    <>
      <div
        className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white shadow-sm sm:flex-row sm:items-center sm:justify-between"
        style={{ padding: '0.625rem 0.875rem' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${
              locked
                ? 'bg-slate-100 text-slate-700'
                : 'bg-emerald-50 text-emerald-800'
            }`}
          >
            {locked ? 'HR Locked' : `Unlocked ${formatUnlockCountdown(remainingMs)}`}
          </span>
          {!locked && approvedByName ? (
            <span className="text-xs text-slate-500">Approved by {approvedByName}</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {locked ? (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold text-white"
              style={{ background: 'var(--brand-primary, #F4510B)', color: 'var(--brand-on-primary, #ffffff)' }}
            >
              Unlock HR
            </button>
          ) : (
            <button
              type="button"
              onClick={() => lockNow()}
              disabled={busy}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-60"
            >
              {busy ? 'Locking…' : 'Lock Now'}
            </button>
          )}
        </div>
      </div>
      {locked && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-900"
          style={{ padding: '0.75rem 0.875rem' }}
        >
          HR module is locked. Admin authorization is required to make changes.
        </div>
      )}
      {expiredNotice && (
        <div
          role="status"
          className="rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-700"
          style={{ padding: '0.75rem 0.875rem' }}
        >
          HR unlock expired. The module is locked again.
        </div>
      )}
      <HrUnlockModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </>
  )
}

function HRTabInner({ embedded = false } = {}) {
  const { token, company } = useAuth()
  const { t } = useLanguage()
  const HR_SUB_TABS = getHRSubTabs(t)
  const allowedSubIds = useMemo(() => HR_SUB_TABS.map((tab) => tab.id), [HR_SUB_TABS])
  const { subTab, buildSubHref, handleSubTabClick } = useDashboardModuleSubTab(
    'hr',
    allowedSubIds,
    'employee_list',
    company,
    { embedded },
  )

  const renderSubTab = () => {
    switch (subTab) {
      case 'attendance_log': return <AttendanceLogPanel token={token} />
      case 'employee_list': return <EmployeeList token={token} company={company} />
      case 'activity_log': return <HrActivityLogPanel token={token} />
      case 'remarks': return <RemarksPanel token={token} />
      case 'labour_law': return <LabourLaw />
      case 'current_updates': return <CurrentUpdates />
      default: return null
    }
  }

  return (
    <ModuleTabColumn>
      <HrModuleLockChrome />
      <div className="flex flex-wrap gap-2">
        {HR_SUB_TABS.map((tab) => {
          const active = subTab === tab.id
          return (
            <ErpSubTabButton
              key={tab.id}
              active={active}
              href={buildSubHref(tab.id)}
              onClick={(event) => handleSubTabClick(tab.id, event)}
              style={active ? {
                background: 'color-mix(in srgb, var(--brand-primary, #F4510B) 12%, white)',
                color: 'var(--brand-primary, #F4510B)',
                border: '1px solid color-mix(in srgb, var(--brand-primary, #F4510B) 35%, white)',
                fontWeight: 700,
              } : undefined}
            >
              {tab.label}
            </ErpSubTabButton>
          )
        })}
      </div>

      {renderSubTab()}
    </ModuleTabColumn>
  )
}

export default function HRTab(props) {
  return (
    <HrModuleLockProvider>
      <HRTabInner {...props} />
    </HrModuleLockProvider>
  )
}
