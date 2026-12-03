import { useCallback, useEffect, useState } from 'react'
import { mgFloorBatchEntriesApi } from '../../../api/mgFloorBatchEntries'
import { mgFloorAttendanceApi } from '../../../api/mgFloorAttendance'
import { OPS_C as C } from './operationsTabTokens'
import { B, TableWrap, TableHead, TH, TD } from './operationsTabUI'

const FLOOR_DEPARTMENTS = [
  { key: 'vault_room', label: 'Vault Room' },
  { key: 'melting', label: 'Melting' },
  { key: 'rolling', label: 'Rolling' },
  { key: 'stamping', label: 'Stamping' },
  { key: 'pendent_section', label: 'Pendant Section' },
  { key: 'bangle_area', label: 'Bangle Area' },
  { key: 'welding_area', label: 'Welding Area' },
  { key: 'assembly', label: 'Assembly' },
  { key: 'qc', label: 'QC' },
  { key: 'finished_goods', label: 'Finished Goods' },
]

function normDept(v) {
  return String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function fmtTime(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** Fallback filter when options API is empty — exclude dedicated managers / PM from the dropdown. */
function isEmployeeLogin(row) {
  const role = String(row.productionRole || '').toLowerCase()
  if (role === 'production_manager') return false
  if (role === 'floor_manager' && String(row.role || '').toLowerCase() !== 'department_user') return false
  return Boolean(row.userId)
}

function optionLabel(row) {
  const code = row.employeeCode ? ` (${row.employeeCode})` : ''
  return `${row.name || '—'}${code}`
}

export default function FloorDepartmentManagersPanel({ toast }) {
  const [assigned, setAssigned] = useState({})
  const [optionsByDept, setOptionsByDept] = useState({})
  const [canAssign, setCanAssign] = useState(false)
  const [openLogins, setOpenLogins] = useState([])
  const [loading, setLoading] = useState(true)
  const [savingDept, setSavingDept] = useState('')
  const [error, setError] = useState('')
  const [onlyActive, setOnlyActive] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [mgrRes, optRes, attRes] = await Promise.all([
        mgFloorBatchEntriesApi.departmentManagers(),
        mgFloorBatchEntriesApi.departmentManagerOptions().catch((err) => {
          if (err?.response?.status === 403) return { byDepartment: {} }
          throw err
        }),
        mgFloorAttendanceApi.list({ status: 'OPEN', limit: 200 }),
      ])
      setAssigned(mgrRes?.managers || {})
      setCanAssign(Boolean(mgrRes?.canAssign))
      setOptionsByDept(optRes?.byDepartment && typeof optRes.byDepartment === 'object' ? optRes.byDepartment : {})
      setOpenLogins(Array.isArray(attRes?.rows) ? attRes.rows : Array.isArray(attRes?.attendance) ? attRes.attendance : [])
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to load department managers.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, 30000)
    return () => clearInterval(timer)
  }, [load])

  const loginsByDept = openLogins.reduce((acc, row) => {
    const key = normDept(row.floorDepartment)
    if (!key) return acc
    if (!acc[key]) acc[key] = []
    acc[key].push(row)
    return acc
  }, {})

  const optionsForDept = (deptKey) => {
    const fromApi = Array.isArray(optionsByDept[deptKey]) ? optionsByDept[deptKey] : []
    if (fromApi.length) return fromApi
    // Fallback: logged-in employees for this department (exclude FM/PM).
    const seen = new Set()
    return (loginsByDept[deptKey] || []).filter(isEmployeeLogin).filter((row) => {
      const id = String(row.userId)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    }).map((row) => ({
      id: String(row.userId),
      name: row.name,
      employeeCode: row.employeeCode || '',
    }))
  }

  const handleAssign = async (deptKey, managerId) => {
    if (!canAssign) return
    setSavingDept(deptKey)
    try {
      await mgFloorBatchEntriesApi.setDepartmentManager(deptKey, managerId || null)
      const chosen = optionsForDept(deptKey).find((o) => String(o.id) === String(managerId))
      setAssigned((prev) => {
        const next = { ...prev }
        if (chosen) next[deptKey] = { id: chosen.id, name: chosen.name }
        else delete next[deptKey]
        return next
      })
      if (toast) {
        const label = FLOOR_DEPARTMENTS.find((d) => d.key === deptKey)?.label || deptKey
        toast(chosen ? `Assigned ${chosen.name} to ${label}` : `Cleared manager for ${label}`)
      }
      await load()
    } catch (err) {
      if (toast) toast(err?.response?.data?.message || 'Could not assign manager', 'error')
    } finally {
      setSavingDept('')
    }
  }

  const rows = onlyActive
    ? FLOOR_DEPARTMENTS.filter((d) => (loginsByDept[d.key] || []).length > 0)
    : FLOOR_DEPARTMENTS

  const activeDeptCount = FLOOR_DEPARTMENTS.filter((d) => (loginsByDept[d.key] || []).length > 0).length

  return (
    <div style={{ marginBottom: 18 }}>
      <TableWrap>
        <TableHead
          title="Floor Departments & Assigned Managers"
          sub={`${activeDeptCount} department${activeDeptCount === 1 ? '' : 's'} with logged-in staff · ${openLogins.length} active login${openLogins.length === 1 ? '' : 's'}`}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className={`${onlyActive ? B.pri : B.sec} ${B.sm}`}
                onClick={() => setOnlyActive((v) => !v)}
              >
                {onlyActive ? `Active Only (${activeDeptCount})` : 'Show Active Only'}
              </button>
              <button
                type="button"
                className={`${B.sec} ${B.sm}`}
                disabled={loading}
                onClick={load}
              >
                {loading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          }
        />

        {error ? (
          <div style={{ padding: '12px 18px', color: C.red, fontSize: 13 }}>{error}</div>
        ) : null}

        {!loading && !error && !canAssign ? (
          <div style={{ padding: '10px 18px', color: C.t3, fontSize: 13 }}>
            Only Super Admin and Floor Manager (mgFM) can assign department managers.
          </div>
        ) : null}

        {!loading && !error && canAssign ? (
          <div style={{ padding: '8px 18px', color: C.t4, fontSize: 12 }}>
            Each dropdown lists only employees logged in on that department. Assigned employees can approve Metal In/Out and accept incoming on the MG Floor tablet.
          </div>
        ) : null}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 680 }}>
            <thead>
              <tr>
                <th style={TH}>Department</th>
                <th style={TH}>Logged-In Employees</th>
                <th style={TH}>Assigned Manager</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ ...TD, textAlign: 'center', color: C.t4, padding: 20 }}>
                    No employees currently logged in on any tablet.
                  </td>
                </tr>
              ) : (
                rows.map((dept) => {
                  const staff = loginsByDept[dept.key] || []
                  const options = optionsForDept(dept.key)
                  const currentMgr = assigned[dept.key] || null
                  const busy = savingDept === dept.key
                  const locked = !canAssign || busy
                  return (
                    <tr key={dept.key} style={staff.length > 0 ? { background: '#f0fdf4' } : undefined}>
                      <td style={{ ...TD, fontWeight: 700, color: C.t1, whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: staff.length > 0 ? '#16a34a' : '#cbd5e1',
                            marginRight: 8,
                          }}
                        />
                        {dept.label}
                      </td>
                      <td style={TD}>
                        {staff.length === 0 ? (
                          <span style={{ color: C.t4, fontSize: 12 }}>No one logged in</span>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {staff.map((s) => (
                              <span
                                key={s._id || `${s.userId}-${s.loginAt}`}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  padding: '3px 9px',
                                  borderRadius: 999,
                                  background: '#dcfce7',
                                  border: '1px solid #86efac',
                                  color: '#166534',
                                  fontSize: 12,
                                  fontWeight: 600,
                                }}
                              >
                                {s.name}
                                {s.employeeCode ? ` (${s.employeeCode})` : ''}
                                {s.loginAt ? ` · ${fmtTime(s.loginAt)}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ ...TD, width: 260 }}>
                        <select
                          aria-label={`Assigned manager for ${dept.label}`}
                          value={currentMgr?.id || ''}
                          disabled={locked || (options.length === 0 && !currentMgr?.id)}
                          onChange={(e) => handleAssign(dept.key, e.target.value)}
                          style={{
                            width: '100%',
                            padding: '7px 10px',
                            borderRadius: 8,
                            border: '1px solid #cbd5e1',
                            background: locked ? '#f8fafc' : '#ffffff',
                            color: '#0f172a',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: locked ? (busy ? 'wait' : 'not-allowed') : 'pointer',
                          }}
                        >
                          <option value="">— Unassigned —</option>
                          {options.map((m) => (
                            <option key={m.id} value={m.id}>
                              {optionLabel(m)}
                            </option>
                          ))}
                          {currentMgr?.id && !options.some((o) => String(o.id) === String(currentMgr.id)) ? (
                            <option value={currentMgr.id}>{currentMgr.name} (assigned)</option>
                          ) : null}
                        </select>
                        {canAssign && options.length === 0 && !currentMgr?.id ? (
                          <div style={{ marginTop: 4, fontSize: 11, color: C.t4 }}>
                            No employees logged in here yet
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </TableWrap>
    </div>
  )
}
