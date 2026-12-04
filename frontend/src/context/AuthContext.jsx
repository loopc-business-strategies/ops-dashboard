// FILE: src/context/AuthContext.jsx
// WHAT THIS DOES:
//   Stores the logged-in user and token globally.
//   Any component in the app can read: user, token, isAuthenticated
//   Any component can call: login(), logout()
//   This avoids passing user data as props through every component.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import axios from '../api/client'
import authAPI from '../api/auth'
import { resolveTenantFromHostname, resolveTenantFromSearch } from '../config/tenantBranding'
import { clearStoredActivity, writeStoredActivityAt } from '../hooks/useWebIdleLogout'
import { ensureWebPushSubscription, teardownWebPush } from '../utils/webPushRegister'
import { clearAccountEnquiryCache } from '../utils/erpAccountEnquiryCache'
import { invalidateCatalogCache } from '../utils/erpCatalogCache'
import { clearSummaryAccountsCache, clearErpDashLayoutCache } from '../utils/erpSummaryAccountsCache'
import WebIdleSessionGuard from '../components/WebIdleSessionGuard'

function clearTenantClientCaches({ includeDashLayouts = false } = {}) {
  invalidateCatalogCache()
  clearAccountEnquiryCache()
  clearSummaryAccountsCache()
  if (includeDashLayouts) clearErpDashLayoutCache()
}

const AuthContext = createContext(null)

const DEFAULT_SESSION_POLICY = {
  idleTimeoutMinutes: 120,
  idleWarningMinutes: 30,
}

export function AuthProvider({ children }) {
  const { pathname } = useLocation()
  const hostTenant = resolveTenantFromHostname(window.location.hostname, localStorage.getItem('tenantCompany') || 'loopc')
  const resolvedTenant = resolveTenantFromSearch(window.location.search, hostTenant)
  const isAuthExemptRoute = pathname === '/login' || pathname === '/setup'

  const [user,      setUser]      = useState(null)
  const [token,     setToken]     = useState(null)
  const [company,   setCompany]   = useState(resolvedTenant)
  const [isLoading, setIsLoading] = useState(true) // checking saved session
  const [sessionPolicy, setSessionPolicy] = useState(DEFAULT_SESSION_POLICY)
  const previousCompanyRef = useRef(null)

  // Always tell the backend which tenant this frontend belongs to
  axios.defaults.headers.common['x-tenant'] = resolvedTenant
  axios.defaults.headers.common['x-company'] = resolvedTenant

  useEffect(() => {
    if (previousCompanyRef.current != null && previousCompanyRef.current !== company) {
      clearTenantClientCaches()
    }
    previousCompanyRef.current = company
  }, [company])

  useEffect(() => {
    const hasResponseInterceptor = Boolean(axios?.interceptors?.response?.use)
    if (!hasResponseInterceptor) return undefined

    const interceptorId = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        const status = error?.response?.status
        const requestUrl = String(error?.config?.url || '')
        const isAuthExempt = /\/api\/auth\/(login|setup)\b/i.test(requestUrl)

        if (status === 401 && !isAuthExempt) {
          clearStoredActivity()
          const lastTenant = String(company || resolvedTenant || '').trim().toLowerCase()
          if (lastTenant) localStorage.setItem('tenantCompany', lastTenant)
          clearTenantClientCaches({ includeDashLayouts: true })
          setUser(null)
          setToken(null)
          setSessionPolicy(DEFAULT_SESSION_POLICY)
          setCompany(resolvedTenant)
          if (window.location.pathname !== '/login') {
            const params = new URLSearchParams()
            if (lastTenant) params.set('company', lastTenant)
            const qs = params.toString()
            window.location.replace(qs ? `/login?${qs}` : '/login')
          }
        }

        return Promise.reject(error)
      }
    )

    return () => {
      if (axios?.interceptors?.response?.eject) {
        axios.interceptors.response.eject(interceptorId)
      }
    }
  }, [company, resolvedTenant])

  // On app load: restore session from server cookie
  useEffect(() => {
    let mounted = true
    const currentPath = String(window.location.pathname || '').toLowerCase()
    const shouldSkipSessionRestore = currentPath === '/login' || currentPath === '/setup'

    if (shouldSkipSessionRestore) {
      setIsLoading(false)
      return () => {
        mounted = false
      }
    }

    const restoreSession = async () => {
      try {
        const data = await authAPI.getMe()
        if (!mounted) return
        const nextTenant = resolveTenantFromSearch(
          window.location.search,
          resolveTenantFromHostname(window.location.hostname, data.user?.company || resolvedTenant)
        )
        setUser(data.user)
        setCompany(nextTenant)
        setSessionPolicy(data.sessionPolicy || DEFAULT_SESSION_POLICY)
        localStorage.setItem('tenantCompany', nextTenant)
        axios.defaults.headers.common['x-tenant'] = nextTenant
        axios.defaults.headers.common['x-company'] = nextTenant
        // Restore CSRF token for cross-domain use
        if (data.csrfToken) {
          axios.defaults.headers.common['x-csrf-token'] = data.csrfToken
        }
        // Keep compatibility for existing token checks in tabs.
        setToken('cookie-session')
      } catch {
        if (!mounted) return
        setUser(null)
        setToken(null)
        setSessionPolicy(DEFAULT_SESSION_POLICY)
        setCompany(resolvedTenant)
      } finally {
        if (mounted) setIsLoading(false)
      }
    }

    restoreSession()

    return () => {
      mounted = false
    }
  }, [resolvedTenant])

  useEffect(() => {
    if (!user?.id) return undefined
    void ensureWebPushSubscription()
    return undefined
  }, [user?.id])

  const login = useCallback(async (name, password, selectedCompany) => {
    const tenant = resolveTenantFromSearch(
      window.location.search,
      resolveTenantFromHostname(window.location.hostname, selectedCompany || company || resolvedTenant)
    )
    // Drop prior tenant caches before establishing a new session.
    clearTenantClientCaches({ includeDashLayouts: true })
    const data = await authAPI.login(name, password, tenant)
    const nextTenant = resolveTenantFromSearch(
      window.location.search,
      resolveTenantFromHostname(window.location.hostname, data.user?.company || tenant)
    )
    setUser(data.user)
    setCompany(nextTenant)
    setSessionPolicy(data.sessionPolicy || DEFAULT_SESSION_POLICY)
    localStorage.setItem('tenantCompany', nextTenant)
    axios.defaults.headers.common['x-tenant'] = nextTenant
    axios.defaults.headers.common['x-company'] = nextTenant
    // Store CSRF token from auth response for cross-domain use
    if (data.csrfToken) {
      axios.defaults.headers.common['x-csrf-token'] = data.csrfToken
    }
    setToken('cookie-session')
    writeStoredActivityAt(Date.now())
    return data
  }, [company, resolvedTenant])

  const logout = useCallback(async () => {
    await teardownWebPush()
    try {
      await authAPI.logout()
    } catch {
      // Clear client state even if server session is already invalid.
    }
    clearStoredActivity()
    // Keep last portal tenant so idle/shared-host login does not fall back to loopc.
    const lastTenant = String(company || resolvedTenant || '').trim().toLowerCase()
    if (lastTenant) localStorage.setItem('tenantCompany', lastTenant)
    clearTenantClientCaches({ includeDashLayouts: true })
    setToken(null)
    setUser(null)
    setSessionPolicy(DEFAULT_SESSION_POLICY)
    delete axios.defaults.headers.common['x-tenant']
    delete axios.defaults.headers.common['x-company']
  }, [company, resolvedTenant])

  const value = useMemo(() => ({
    user,
    token,
    company,
    isLoading,
    sessionPolicy,
    isAuthenticated: !!user,
    setCompany,
    login,
    logout,
  }), [user, token, company, isLoading, sessionPolicy, login, logout])

  return (
    <AuthContext.Provider value={value}>
      {children}
      {user && !isLoading && !isAuthExemptRoute ? <WebIdleSessionGuard /> : null}
    </AuthContext.Provider>
  )
}

// Custom hook — use this in any component:
// const { user, login, logout } = useAuth()
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
