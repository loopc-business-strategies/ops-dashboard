import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import hrAPI from '../api/hr'

const HrModuleLockContext = createContext(null)

function applyStatus(data) {
  const remainingMs = Math.max(0, Number(data?.remainingMs) || 0)
  const locked = data?.locked !== false ? (remainingMs <= 0 || data?.locked === true) : remainingMs <= 0
  return {
    locked: locked || remainingMs <= 0,
    expiresAt: data?.expiresAt || null,
    remainingMs,
    approvedByName: data?.approvedByName || '',
  }
}

export function useHrModuleLockState() {
  const [locked, setLocked] = useState(true)
  const [remainingMs, setRemainingMs] = useState(0)
  const [expiresAt, setExpiresAt] = useState(null)
  const [approvedByName, setApprovedByName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expiredNotice, setExpiredNotice] = useState(false)
  const expiresAtRef = useRef(null)
  const wasUnlockedRef = useRef(false)

  const syncFromServer = useCallback(async () => {
    try {
      const data = await hrAPI.getHrUnlockStatus()
      const next = applyStatus(data)
      if (wasUnlockedRef.current && next.locked) {
        setExpiredNotice(true)
      }
      wasUnlockedRef.current = !next.locked
      setLocked(next.locked)
      setRemainingMs(next.remainingMs)
      setExpiresAt(next.expiresAt)
      expiresAtRef.current = next.expiresAt
      setApprovedByName(next.approvedByName)
      return next
    } catch {
      setLocked(true)
      setRemainingMs(0)
      setExpiresAt(null)
      expiresAtRef.current = null
      return { locked: true, remainingMs: 0 }
    }
  }, [])

  useEffect(() => {
    let mounted = true
    ;(async () => {
      if (!mounted) return
      await syncFromServer()
    })()
    const onFocus = () => { syncFromServer() }
    window.addEventListener('focus', onFocus)
    const poll = setInterval(() => { syncFromServer() }, 15000)
    return () => {
      mounted = false
      window.removeEventListener('focus', onFocus)
      clearInterval(poll)
    }
  }, [syncFromServer])

  // Local countdown from server expiresAt (does not extend on refresh)
  useEffect(() => {
    if (!expiresAt || locked) return undefined
    const tick = () => {
      const end = new Date(expiresAtRef.current || expiresAt).getTime()
      const rem = Math.max(0, end - Date.now())
      setRemainingMs(rem)
      if (rem <= 0) {
        setLocked(true)
        if (wasUnlockedRef.current) setExpiredNotice(true)
        wasUnlockedRef.current = false
        syncFromServer()
      }
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [expiresAt, locked, syncFromServer])

  const unlock = useCallback(async ({ hrAdminUsername, hrAdminPassword }) => {
    setBusy(true)
    setError('')
    setExpiredNotice(false)
    try {
      const data = await hrAPI.unlockHr({ hrAdminUsername, hrAdminPassword })
      const next = applyStatus({ ...data, locked: false })
      wasUnlockedRef.current = true
      setLocked(next.locked)
      setRemainingMs(next.remainingMs)
      setExpiresAt(next.expiresAt)
      expiresAtRef.current = next.expiresAt
      setApprovedByName(next.approvedByName)
      return data
    } catch (err) {
      const message = err?.response?.data?.message || 'HR authorization failed.'
      setError(message)
      throw err
    } finally {
      setBusy(false)
    }
  }, [])

  const lockNow = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      await hrAPI.lockHr()
      wasUnlockedRef.current = false
      setLocked(true)
      setRemainingMs(0)
      setExpiresAt(null)
      expiresAtRef.current = null
      setApprovedByName('')
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to lock HR.')
      throw err
    } finally {
      setBusy(false)
    }
  }, [])

  const clearExpiredNotice = useCallback(() => setExpiredNotice(false), [])

  return useMemo(() => ({
    locked,
    remainingMs,
    expiresAt,
    approvedByName,
    busy,
    error,
    setError,
    expiredNotice,
    clearExpiredNotice,
    unlock,
    lockNow,
    refresh: syncFromServer,
    hrWritable: !locked,
  }), [
    locked,
    remainingMs,
    expiresAt,
    approvedByName,
    busy,
    error,
    expiredNotice,
    clearExpiredNotice,
    unlock,
    lockNow,
    syncFromServer,
  ])
}

export function HrModuleLockProvider({ children }) {
  const value = useHrModuleLockState()
  return (
    <HrModuleLockContext.Provider value={value}>
      {children}
    </HrModuleLockContext.Provider>
  )
}

export function useHrModuleLock() {
  const ctx = useContext(HrModuleLockContext)
  if (!ctx) {
    return {
      locked: true,
      remainingMs: 0,
      expiresAt: null,
      approvedByName: '',
      busy: false,
      error: '',
      setError: () => {},
      expiredNotice: false,
      clearExpiredNotice: () => {},
      unlock: async () => {},
      lockNow: async () => {},
      refresh: async () => {},
      hrWritable: false,
    }
  }
  return ctx
}

export function formatUnlockCountdown(remainingMs) {
  const total = Math.max(0, Math.ceil(Number(remainingMs) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
