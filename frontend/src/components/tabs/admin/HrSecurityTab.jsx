import { useEffect, useMemo, useState } from 'react'
import authAPI from '../../../api/auth'
import {
  HR_SALARY_FIELD_KEYS,
  HR_SALARY_FIELD_LABELS,
  HR_SUB_TAB_IDS,
  HR_SUB_TAB_LABELS,
  mergeHrSecurityFromUser,
} from '../../../utils/hrSecurityPermissions'

const ADMIN = {
  border: '#E2E8F0',
  ink: '#0F172A',
  inkSoft: '#64748B',
  primary: 'var(--brand-primary)',
  greenSoft: '#ECFDF5',
}

function userIdKey(value) {
  return String(value ?? '')
}

function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <label style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 8,
      fontSize: '0.82rem',
      color: disabled ? '#94A3B8' : ADMIN.ink,
      cursor: disabled ? 'not-allowed' : 'pointer',
      userSelect: 'none',
    }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: 15, height: 15, accentColor: 'var(--brand-primary, #F4510B)' }}
      />
      {label}
    </label>
  )
}

function Section({ title, children }) {
  return (
    <section style={{
      border: `1px solid ${ADMIN.border}`,
      borderRadius: 12,
      background: '#fff',
      padding: '0.9rem 1rem',
      marginBottom: '0.85rem',
    }}
    >
      <h3 style={{ margin: '0 0 0.75rem', fontSize: '0.88rem', fontWeight: 700, color: ADMIN.ink }}>{title}</h3>
      {children}
    </section>
  )
}

/**
 * Admin → HR Security & Permissions
 * Edits User.modulePermissions.hr (subs, salary fields, employee verbs).
 */
export default function HrSecurityTab({ users, token, usersLoading, onRefresh }) {
  const selectableUsers = useMemo(
    () => users.filter((u) => u.role !== 'super_admin' && (
      String(u.department || '').toLowerCase() === 'hr'
      || u.modulePermissions?.hr?.on === true
      || (u.allowedModules || []).includes('hr')
    )),
    [users],
  )
  const [selectedUserId, setSelectedUserId] = useState(null)
  const [userQuery, setUserQuery] = useState('')
  const [hrPerms, setHrPerms] = useState(mergeHrSecurityFromUser(null))
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState('')

  useEffect(() => {
    if (!selectedUserId && selectableUsers[0]) {
      setSelectedUserId(userIdKey(selectableUsers[0]._id))
    }
  }, [selectableUsers, selectedUserId])

  const selectedUser = selectableUsers.find((u) => userIdKey(u._id) === selectedUserId)

  useEffect(() => {
    setHrPerms(mergeHrSecurityFromUser(selectedUser || null))
  }, [selectedUser])

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    if (!q) return selectableUsers
    return selectableUsers.filter((u) => [u.name, u.fullName, u.email]
      .some((v) => String(v || '').toLowerCase().includes(q)))
  }, [selectableUsers, userQuery])

  const notify = (msg) => {
    setToast(msg)
    window.clearTimeout(notify.t)
    notify.t = window.setTimeout(() => setToast(''), 3000)
  }

  const setVerb = (key, value) => {
    setHrPerms((prev) => ({ ...prev, [key]: value }))
  }

  const setSalaryField = (key, value) => {
    setHrPerms((prev) => ({
      ...prev,
      salaryFields: { ...prev.salaryFields, [key]: value },
    }))
  }

  const setSubVerb = (tabId, verb, value) => {
    setHrPerms((prev) => ({
      ...prev,
      subs: {
        ...prev.subs,
        [tabId]: { ...prev.subs[tabId], [verb]: value },
      },
    }))
  }

  const handleSave = async () => {
    if (!selectedUser) return
    setSaving(true)
    try {
      const existing = { ...(selectedUser.modulePermissions || {}) }
      const nextHr = {
        on: true,
        add: hrPerms.add !== false,
        edit: hrPerms.edit !== false,
        delete: hrPerms.delete !== false,
        export: hrPerms.export !== false,
        viewSalary: hrPerms.viewSalary !== false,
        salaryFields: { ...hrPerms.salaryFields },
        subs: Object.fromEntries(
          HR_SUB_TAB_IDS.map((id) => [
            id,
            {
              view: hrPerms.subs?.[id]?.view !== false,
              add: hrPerms.subs?.[id]?.add !== false,
              edit: hrPerms.subs?.[id]?.edit !== false,
              delete: hrPerms.subs?.[id]?.delete !== false,
            },
          ]),
        ),
      }
      await authAPI.updatePermissions(token, selectedUser._id, {
        ...existing,
        hr: nextHr,
      })
      onRefresh?.()
      notify('HR security permissions saved.')
    } catch (err) {
      notify(err?.response?.data?.message || 'Failed to save HR permissions.')
    } finally {
      setSaving(false)
    }
  }

  const handleResetLegacy = async () => {
    if (!selectedUser) return
    if (!window.confirm('Reset this user to legacy HR access (no granular locks)?')) return
    setSaving(true)
    try {
      const existing = { ...(selectedUser.modulePermissions || {}) }
      existing.hr = { on: true }
      await authAPI.updatePermissions(token, selectedUser._id, existing)
      onRefresh?.()
      notify('Reset to legacy HR access.')
    } catch (err) {
      notify(err?.response?.data?.message || 'Failed to reset permissions.')
    } finally {
      setSaving(false)
    }
  }

  if (usersLoading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', padding: '4rem 0' }}>
        <div style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid #E2E8F0', borderTopColor: ADMIN.primary, animation: 'spin 0.8s linear infinite' }} />
        <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
      </div>
    )
  }

  return (
    <div>
      {toast && (
        <div style={{
          position: 'fixed', top: 16, right: 16, zIndex: 9999, background: '#fff',
          border: `1px solid ${ADMIN.border}`, borderRadius: 12, padding: '12px 16px',
          boxShadow: '0 10px 30px rgba(15,23,42,0.12)', fontSize: '0.875rem', color: ADMIN.ink,
        }}
        >
          {toast}
        </div>
      )}

      <div style={{ marginBottom: '0.85rem' }}>
        <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: ADMIN.ink }}>HR Security & Permissions</h2>
        <p style={{ margin: '0.35rem 0 0', fontSize: '0.82rem', color: ADMIN.inkSoft }}>
          Configure per-user HR tab access, employee list actions, and salary field visibility. Employee List stays available unless you lock the tab.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) 1fr', gap: '1rem', alignItems: 'start' }}>
        <aside style={{ border: `1px solid ${ADMIN.border}`, borderRadius: 12, background: '#fff', padding: '0.75rem', maxHeight: 'min(640px, calc(100vh - 210px))', overflow: 'auto' }}>
          <input
            type="search"
            value={userQuery}
            onChange={(e) => setUserQuery(e.target.value)}
            placeholder="Search HR users…"
            style={{
              width: '100%', boxSizing: 'border-box', marginBottom: '0.65rem',
              border: `1px solid ${ADMIN.border}`, borderRadius: 8, padding: '0.45rem 0.65rem', fontSize: '0.82rem',
            }}
          />
          {filteredUsers.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.8rem', color: ADMIN.inkSoft }}>No HR users found.</p>
          ) : filteredUsers.map((u) => {
            const active = userIdKey(u._id) === selectedUserId
            return (
              <button
                key={String(u._id)}
                type="button"
                onClick={() => setSelectedUserId(userIdKey(u._id))}
                style={{
                  display: 'block', width: '100%', textAlign: 'left', marginBottom: 6,
                  border: active ? 'none' : `1px solid ${ADMIN.border}`,
                  background: active ? ADMIN.greenSoft : '#fff',
                  color: ADMIN.ink, borderRadius: 8, padding: '0.55rem 0.65rem', cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{u.name || u.fullName || u.email}</div>
                <div style={{ fontSize: '0.72rem', color: ADMIN.inkSoft }}>{u.role} · {u.department || '—'}</div>
              </button>
            )
          })}
        </aside>

        <div>
          {!selectedUser ? (
            <p style={{ color: ADMIN.inkSoft, fontSize: '0.88rem' }}>Select a user to configure HR security.</p>
          ) : (
            <>
              <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem',
                flexWrap: 'wrap', marginBottom: '0.85rem',
              }}
              >
                <div>
                  <div style={{ fontWeight: 700, color: ADMIN.ink }}>{selectedUser.name || selectedUser.email}</div>
                  <div style={{ fontSize: '0.78rem', color: ADMIN.inkSoft }}>Granular locks apply once saved. Reset restores legacy full HR access.</div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleResetLegacy}
                    disabled={saving}
                    style={{
                      border: `1px solid ${ADMIN.border}`, background: '#fff', borderRadius: 8,
                      padding: '0.45rem 0.85rem', fontSize: '0.8rem', cursor: 'pointer', color: ADMIN.inkSoft,
                    }}
                  >
                    Reset to legacy
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    style={{
                      border: 'none', background: 'var(--brand-primary, #F4510B)', color: '#fff',
                      borderRadius: 8, padding: '0.45rem 1rem', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
                    }}
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>

              <Section title="Employee List actions">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem 1.5rem' }}>
                  <Toggle checked={hrPerms.add !== false} onChange={(v) => setVerb('add', v)} label="Add employee" />
                  <Toggle checked={hrPerms.edit !== false} onChange={(v) => setVerb('edit', v)} label="Edit employee" />
                  <Toggle checked={hrPerms.delete !== false} onChange={(v) => setVerb('delete', v)} label="Delete employee" />
                  <Toggle checked={hrPerms.export !== false} onChange={(v) => setVerb('export', v)} label="Export / payslip PDF" />
                </div>
              </Section>

              <Section title="Salary visibility">
                <div style={{ marginBottom: '0.75rem' }}>
                  <Toggle
                    checked={hrPerms.viewSalary !== false}
                    onChange={(v) => setVerb('viewSalary', v)}
                    label="View salary (master)"
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.55rem 1rem', opacity: hrPerms.viewSalary === false ? 0.45 : 1 }}>
                  {HR_SALARY_FIELD_KEYS.map((key) => (
                    <Toggle
                      key={key}
                      checked={hrPerms.salaryFields?.[key] !== false}
                      disabled={hrPerms.viewSalary === false}
                      onChange={(v) => setSalaryField(key, v)}
                      label={HR_SALARY_FIELD_LABELS[key] || key}
                    />
                  ))}
                </div>
              </Section>

              <Section title="HR sub-tabs (view / add / edit / delete)">
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ color: ADMIN.inkSoft, textAlign: 'left' }}>
                        <th style={{ padding: '0.4rem 0.5rem', fontWeight: 600 }}>Tab</th>
                        {['view', 'add', 'edit', 'delete'].map((v) => (
                          <th key={v} style={{ padding: '0.4rem 0.5rem', fontWeight: 600, textTransform: 'capitalize' }}>{v}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {HR_SUB_TAB_IDS.map((tabId) => (
                        <tr key={tabId} style={{ borderTop: `1px solid ${ADMIN.border}` }}>
                          <td style={{ padding: '0.5rem', fontWeight: 600, color: ADMIN.ink }}>{HR_SUB_TAB_LABELS[tabId]}</td>
                          {['view', 'add', 'edit', 'delete'].map((verb) => (
                            <td key={verb} style={{ padding: '0.5rem' }}>
                              <input
                                type="checkbox"
                                checked={hrPerms.subs?.[tabId]?.[verb] !== false}
                                onChange={(e) => setSubVerb(tabId, verb, e.target.checked)}
                                style={{ width: 15, height: 15, accentColor: 'var(--brand-primary, #F4510B)' }}
                                aria-label={`${HR_SUB_TAB_LABELS[tabId]} ${verb}`}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p style={{ margin: '0.65rem 0 0', fontSize: '0.75rem', color: ADMIN.inkSoft }}>
                  Attendance marking requires Attendance Log add or edit when granular locks are set.
                </p>
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
