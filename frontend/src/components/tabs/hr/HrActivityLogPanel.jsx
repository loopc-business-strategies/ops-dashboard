import { useCallback, useEffect, useState } from 'react'
import { useLanguage } from '../../../context/LanguageContext'
import hrAPI from '../../../api/hr'

const ACTIONS = [
  { value: '', labelKey: 'hrActivityAllActions' },
  { value: 'create', labelKey: 'hrActivityActionCreate' },
  { value: 'update', labelKey: 'hrActivityActionUpdate' },
  { value: 'delete', labelKey: 'hrActivityActionDelete' },
  { value: 'reactivate', labelKey: 'hrActivityActionReactivate' },
  { value: 'remark_added', labelKey: 'hrActivityActionRemark' },
  { value: 'rebate_updated', labelKey: 'hrActivityActionRebate' },
  { value: 'salary_paid_updated', labelKey: 'hrActivityActionSalaryPaid' },
  { value: 'employee_qr_generated', labelKey: 'hrActivityActionQr' },
  { value: 'employee_qr_revoked', labelKey: 'hrActivityActionQrRevoke' },
  { value: 'employee_qr_bulk_generated', labelKey: 'hrActivityActionQrBulk' },
  { value: 'salary_assignment_created', labelKey: 'hrActivityActionSalaryCreate' },
  { value: 'salary_assignment_updated', labelKey: 'hrActivityActionSalaryUpdate' },
]

function formatWhen(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

const selectStyle = {
  padding: '0.4rem 0.55rem',
  borderRadius: 6,
  border: '1px solid #D1D5DB',
  background: '#fff',
  fontSize: '0.85rem',
  minWidth: 140,
}

const inputStyle = {
  ...selectStyle,
  minWidth: 160,
}

export default function HrActivityLogPanel({ token }) {
  const { t } = useLanguage()
  const [items, setItems] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, pages: 1 })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState({
    action: '',
    q: '',
    page: 1,
  })

  const load = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setError('')
    try {
      const data = await hrAPI.getEmployeeActivity(token, {
        page: filters.page,
        limit: 50,
        action: filters.action || undefined,
        q: filters.q || undefined,
      })
      setItems(Array.isArray(data.items) ? data.items : [])
      setPagination(data.pagination || { page: 1, limit: 50, total: 0, pages: 1 })
    } catch (err) {
      setError(err?.response?.data?.message || err.message || t('hrActivityLoadFailed'))
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [token, filters, t])

  useEffect(() => { load() }, [load])

  const setFilter = (key, value) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: key === 'page' ? value : 1,
    }))
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">{t('hrActivityLog')}</h3>
          <p className="mt-1 text-sm text-slate-500">{t('hrActivityLogHint')}</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:cursor-wait"
        >
          {loading ? t('hrActivityRefreshing') : t('hrActivityRefresh')}
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <label className="flex flex-col gap-1 text-xs text-slate-500">
          {t('hrActivityAction')}
          <select
            value={filters.action}
            onChange={(e) => setFilter('action', e.target.value)}
            style={selectStyle}
          >
            {ACTIONS.map((a) => (
              <option key={a.value || 'all'} value={a.value}>{t(a.labelKey)}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs text-slate-500">
          {t('hrActivitySearch')}
          <input
            type="search"
            value={filters.q}
            onChange={(e) => setFilter('q', e.target.value)}
            placeholder={t('hrActivitySearchPlaceholder')}
            style={{ ...inputStyle, width: '100%' }}
          />
        </label>
      </div>

      {error ? <div className="text-sm text-red-700">{error}</div> : null}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left text-slate-500">
              <th className="px-3 py-2.5 font-semibold">{t('hrActivityWhen')}</th>
              <th className="px-3 py-2.5 font-semibold">{t('hrActivityUser')}</th>
              <th className="px-3 py-2.5 font-semibold">{t('hrActivityAction')}</th>
              <th className="px-3 py-2.5 font-semibold">{t('hrActivityEmployee')}</th>
              <th className="px-3 py-2.5 font-semibold">{t('hrActivityDetail')}</th>
            </tr>
          </thead>
          <tbody>
            {!loading && items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                  {t('hrActivityEmpty')}
                </td>
              </tr>
            ) : null}
            {items.map((row) => (
              <tr key={row._id} className="border-t border-slate-200">
                <td className="whitespace-nowrap px-3 py-2.5 text-slate-800">{formatWhen(row.createdAt)}</td>
                <td className="px-3 py-2.5 text-slate-800">
                  <div className="font-semibold">{row.actorName || 'system'}</div>
                  {row.actorRole ? <div className="text-xs text-slate-500">{row.actorRole}</div> : null}
                </td>
                <td className="px-3 py-2.5 font-semibold text-slate-800">{row.action}</td>
                <td className="px-3 py-2.5 font-mono text-slate-500">{row.documentNo || '—'}</td>
                <td className="px-3 py-2.5 text-slate-800">{row.detail || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">
          {pagination.total || 0} {t('hrActivityEvents')}
          {loading ? ` · ${t('hrActivityLoading')}` : ''}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={filters.page <= 1 || loading}
            onClick={() => setFilter('page', filters.page - 1)}
            style={{ ...selectStyle, cursor: filters.page <= 1 ? 'not-allowed' : 'pointer', opacity: filters.page <= 1 ? 0.5 : 1 }}
          >
            {t('hrActivityPrev')}
          </button>
          <span className="self-center text-xs text-slate-500">
            {t('hrActivityPage')} {pagination.page || filters.page} / {pagination.pages || 1}
          </span>
          <button
            type="button"
            disabled={filters.page >= (pagination.pages || 1) || loading}
            onClick={() => setFilter('page', filters.page + 1)}
            style={{
              ...selectStyle,
              cursor: filters.page >= (pagination.pages || 1) ? 'not-allowed' : 'pointer',
              opacity: filters.page >= (pagination.pages || 1) ? 0.5 : 1,
            }}
          >
            {t('hrActivityNext')}
          </button>
        </div>
      </div>
    </div>
  )
}
