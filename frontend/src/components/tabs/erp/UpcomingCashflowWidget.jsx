import React, { useEffect, useMemo, useState } from 'react'
import { useLanguage } from '../../../context/LanguageContext'
import { formatMoney } from '../../../utils/money'
import { reportsApi } from '../../../api/erp-accounting/reports'

const CATEGORY_META = {
  expense: { labelKey: 'upcomingCatExpense', color: '#B45309', bg: '#FEF3C7' },
  payment: { labelKey: 'upcomingCatPayment', color: '#BE123C', bg: '#FFE4E6' },
  salary: { labelKey: 'upcomingCatSalary', color: '#1D4ED8', bg: '#DBEAFE' },
  other: { labelKey: 'upcomingCatOther', color: '#6B7280', bg: '#F3F4F6' },
}

function formatDue(iso) {
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return '—'
  }
}

function UpcomingCashflowWidget({ token, baseCurrencyCode = 'USD', onNavigate }) {
  const { t } = useLanguage()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState(null)
  const [monthKey, setMonthKey] = useState('')
  const [category, setCategory] = useState('all')

  useEffect(() => {
    if (!token) return undefined
    let cancelled = false
    setLoading(true)
    setError('')
    reportsApi.getUpcomingCashflow(token, { horizonDays: 90 })
      .then((res) => {
        if (cancelled) return
        setData(res)
        const months = Array.isArray(res?.months) ? res.months : []
        setMonthKey((prev) => prev || months[0]?.monthKey || '')
      })
      .catch((err) => {
        if (cancelled) return
        setError(err?.message || t('failedToLoad'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [token, t])

  const months = Array.isArray(data?.months) ? data.months : []
  const activeMonth = months.find((m) => m.monthKey === monthKey) || months[0] || null

  const rows = useMemo(() => {
    const list = Array.isArray(activeMonth?.items) ? activeMonth.items : []
    if (category === 'all') return list
    return list.filter((row) => row.category === category)
  }, [activeMonth, category])

  const monthTotal = useMemo(
    () => rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0),
    [rows],
  )

  const muted = '#6B7280'
  const ink = '#111827'
  // Card always labels/sums in tenant base currency (MG = USD). API amounts are already converted.
  const currency = String(data?.baseCurrency || baseCurrencyCode || 'USD').trim().toUpperCase() || 'USD'
  const money = (amount) => formatMoney(Number(amount) || 0, currency)

  if (!token) {
    return <p style={{ fontSize: '0.82rem', color: '#9CA3AF', textAlign: 'center', padding: '1.5rem 0' }}>{t('signInToLoadExpenses')}</p>
  }

  if (loading && !data) {
    return <p style={{ fontSize: '0.82rem', color: '#9CA3AF', textAlign: 'center', padding: '1.5rem 0' }}>{t('loading')}</p>
  }

  if (error && !data) {
    return <p style={{ fontSize: '0.82rem', color: '#DC2626', textAlign: 'center', padding: '1.5rem 0' }}>{error}</p>
  }

  const byCategory = data?.byCategory || {}
  const categoryChips = [
    { key: 'all', label: t('all'), total: data?.totalDue },
    { key: 'expense', label: t('upcomingCatExpense'), total: byCategory.expense?.total },
    { key: 'payment', label: t('upcomingCatPayment'), total: byCategory.payment?.total },
    { key: 'salary', label: t('upcomingCatSalary'), total: byCategory.salary?.total },
  ]

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <p style={{ margin: 0, fontSize: '0.72rem', color: muted }}>
            {t('upcomingCashflowHint')}
          </p>
          <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 700, color: ink, whiteSpace: 'nowrap' }}>
            {money(data?.totalDue)}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {categoryChips.map((chip) => {
            const active = category === chip.key
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setCategory(chip.key)}
                style={{
                  border: active ? '1px solid #059669' : '1px solid #E5E7EB',
                  background: active ? '#ECFDF5' : '#fff',
                  color: active ? '#047857' : muted,
                  borderRadius: 999,
                  padding: '3px 8px',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {chip.label}
                {chip.total != null ? ` · ${money(chip.total)}` : ''}
              </button>
            )
          })}
        </div>

        {months.length > 0 && (
          <div style={{ display: 'flex', gap: 4, overflowX: 'auto', marginBottom: 8, paddingBottom: 2 }}>
            {months.map((m) => {
              const active = (activeMonth?.monthKey || '') === m.monthKey
              return (
                <button
                  key={m.monthKey}
                  type="button"
                  onClick={() => setMonthKey(m.monthKey)}
                  style={{
                    flex: '0 0 auto',
                    border: active ? '1px solid #059669' : '1px solid #E5E7EB',
                    background: active ? '#059669' : '#fff',
                    color: active ? '#fff' : ink,
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: '0.68rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {m.monthLabel}
                  <span style={{ opacity: 0.85, marginLeft: 4 }}>({m.count})</span>
                </button>
              )
            })}
          </div>
        )}

        {activeMonth && (
          <p style={{ margin: '0 0 6px', fontSize: '0.7rem', color: muted, textAlign: 'right' }}>
            {activeMonth.monthLabel}: {money(monthTotal)}
          </p>
        )}

        {rows.length === 0 ? (
          <p style={{ fontSize: '0.8rem', color: '#9CA3AF', textAlign: 'center', padding: '1.25rem 0' }}>
            {t('noUpcomingCashflow')}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {rows.map((row) => {
              const meta = CATEGORY_META[row.category] || CATEGORY_META.other
              return (
                <div
                  key={row.id}
                  style={{
                    border: '1px solid #E5E7EB',
                    borderRadius: 8,
                    padding: '6px 8px',
                    background: '#fff',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
                        <span
                          style={{
                            fontSize: '0.62rem',
                            fontWeight: 700,
                            color: meta.color,
                            background: meta.bg,
                            borderRadius: 4,
                            padding: '1px 5px',
                            textTransform: 'uppercase',
                          }}
                        >
                          {t(meta.labelKey)}
                        </span>
                        <span style={{ fontSize: '0.68rem', color: muted }}>{formatDue(row.dueDate)}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 600, color: ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.title}
                      </p>
                      {row.detail ? (
                        <p style={{ margin: '2px 0 0', fontSize: '0.68rem', color: muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {row.detail}
                        </p>
                      ) : null}
                    </div>
                    <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 700, color: '#BE123C', whiteSpace: 'nowrap' }}>
                      {money(row.amount)}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {onNavigate && (
        <div style={{ padding: '0 0.75rem 0.6rem', textAlign: 'right', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => onNavigate('enquiry')}
            style={{ background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600, padding: 0, textDecoration: 'underline' }}
          >
            {t('viewDetails')}
          </button>
        </div>
      )}
    </div>
  )
}

export default UpcomingCashflowWidget
