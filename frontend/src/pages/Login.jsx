// FILE: src/pages/Login.jsx

import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { applyTenantDocumentMeta, applyTenantTheme, getTenantBranding, isLocalTenantHost, resolveTenantFromHostname, resolveTenantFromSearch } from '../config/tenantBranding'
import TenantLoginShell from './TenantLoginShell'
import authAPI from '../api/auth'

function Login() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const { t } = useLanguage()

  const storedTenant = localStorage.getItem('tenantCompany') || 'loopc'
  const hostTenant = resolveTenantFromHostname(window.location.hostname, storedTenant)
  const company = resolveTenantFromSearch(window.location.search, hostTenant)
  const isPlainLocalHost = isLocalTenantHost(window.location.hostname)

  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [idleNotice, setIdleNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPass, setShowPass] = useState(false)
  const [needsSetup, setNeedsSetup] = useState(false)
  const branding = getTenantBranding(company)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('reason') === 'idle') {
      setIdleNotice(t('loginIdleMessage'))
    }
  }, [t])

  useEffect(() => {
    let mounted = true
    authAPI.setupStatus(company).then((data) => {
      if (mounted && data?.needsSetup) setNeedsSetup(true)
    }).catch(() => {})
    return () => { mounted = false }
  }, [company])

  useEffect(() => {
    const restoreTheme = applyTenantTheme(branding.colors)
    const restoreMeta = applyTenantDocumentMeta(branding)
    return () => {
      restoreTheme?.()
      restoreMeta?.()
    }
  }, [branding])

  useEffect(() => {
    if (!isPlainLocalHost) return
    if (window.location.search.includes('company=') || window.location.search.includes('tenant=')) return

    const target = new URL(window.location.href)
    target.hostname = `${company}.localhost`
    window.location.replace(target.toString())
  }, [company, isPlainLocalHost])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!company || !name.trim() || !password) return setError(t('loginErrEmpty'))
    setLoading(true)
    setError('')
    setIdleNotice('')
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.has('reason')) {
        params.delete('reason')
        const nextSearch = params.toString()
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`
        window.history.replaceState({}, '', nextUrl)
      }
      await login(name.trim(), password, company)
      const dashboardPath = window.location.search.includes('company=') || window.location.search.includes('tenant=')
        ? `/dashboard${window.location.search}`
        : (isPlainLocalHost ? `/dashboard?company=${company}` : '/dashboard')
      navigate(dashboardPath)
    } catch (err) {
      setLoading(false)
      if (!err.response) {
        setError(t('loginErrNetwork'))
      } else if (err.response?.data?.code === 'TENANT_DB_NOT_CONFIGURED' || err.response?.data?.code === 'TENANT_DB_UNREACHABLE') {
        setError(err.response.data.message || t('loginErrServer'))
      } else if (err.response.status >= 500) {
        setError(err.response?.data?.message || t('loginErrServer'))
      } else if (err.response?.data?.code === 'TENANT_NEEDS_SETUP') {
        setNeedsSetup(true)
        setError(err.response.data.message)
      } else {
        setError(err.response?.data?.message || t('loginErrInvalid'))
      }
    }
  }

  return (
    <TenantLoginShell
      branding={branding}
      name={name}
      setName={setName}
      password={password}
      setPassword={setPassword}
      error={error}
      idleNotice={idleNotice}
      setError={setError}
      loading={loading}
      showPass={showPass}
      setShowPass={setShowPass}
      handleSubmit={handleSubmit}
      t={t}
      setupNotice={needsSetup ? (
        <span>
          No admin exists for {branding.displayName} yet.{' '}
          <Link to="/setup" style={{ color: 'inherit', fontWeight: 700 }}>Create the first Super Admin</Link>
        </span>
      ) : null}
    />
  )
}

export default Login
