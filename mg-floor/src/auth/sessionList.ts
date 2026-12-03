import type { LoginMethod } from '@/src/api/auth'

/** Keep list filtering independent of config imports (vitest unit tests). */
function normalizeFloorDepartment(value?: string) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

export type FloorUser = {
  id: string
  name: string
  role: string
  department?: string
  floorDepartment?: string
  productionRole?: string | null
  employeeCode?: string
}

/** One employee logged in on this tablet. */
export type FloorSession = {
  token: string
  user: FloorUser
  permissions: Record<string, boolean>
  shift: unknown
  loginAt: string
  loginMethod: LoginMethod
  /**
   * Department chosen on this tablet at login (Switch Department / login chip).
   * Used to filter the employee table when the tablet view changes; survives /me refresh.
   */
  loginFloorDepartment?: string
}

/** An employee who logged out of this tablet today (kept so the table shows their logout time). */
export type LoggedOutEntry = {
  userId: string
  name: string
  loginAt: string
  logoutAt: string
  floorDepartment?: string
}

export type EmployeeListRow = {
  userId: string
  name: string
  loginAt: string | null
  logoutAt: string | null
  active: boolean
}

export const isManagerSession = (s: FloorSession) => Boolean(s.permissions?.approveBatches)

/** Adds a login; logging in again as someone already on the tablet refreshes their token but keeps the first login time. */
export function upsertSession(list: FloorSession[], next: FloorSession): FloorSession[] {
  const existing = list.find((s) => s.user.id === next.user.id)
  if (!existing) return [...list, next]
  return list.map((s) => (s.user.id === next.user.id ? { ...next, loginAt: existing.loginAt } : s))
}

export function removeSession(list: FloorSession[], userId: string): FloorSession[] {
  return list.filter((s) => s.user.id !== userId)
}

/** The session that drives the dashboard: a manager when one is logged in, otherwise the first employee. */
export function primarySession(list: FloorSession[]): FloorSession | null {
  return list.find(isManagerSession) || list[0] || null
}

/**
 * Any department employee may log in on any tablet (username/password).
 * Kept for call-site compatibility; always allows the login.
 */
export function departmentMismatch(_candidate: FloorSession, _tabletDepartment: string): string | null {
  return null
}

export function sameLocalDay(a: string | Date, b: string | Date = new Date()) {
  const x = new Date(a)
  const y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

export function recordLogout(log: LoggedOutEntry[], session: FloorSession, at = new Date()): LoggedOutEntry[] {
  const entry: LoggedOutEntry = {
    userId: session.user.id,
    name: session.user.name,
    loginAt: session.loginAt,
    logoutAt: at.toISOString(),
    floorDepartment: sessionFloorDepartment(session),
  }
  return [...log.filter((e) => sameLocalDay(e.logoutAt, at)), entry].slice(-50)
}

/** Department this tablet login belongs to (login chip, else account floorDepartment). */
export function sessionFloorDepartment(session: FloorSession | null | undefined): string {
  if (!session) return ''
  return normalizeFloorDepartment(session.loginFloorDepartment || session.user?.floorDepartment || '')
}

/**
 * Hide only the system "Nan" admin from the Employees login/logout table.
 * Nan can still sign in and operate; other employees still show as usual.
 */
export function isHiddenFloorEmployeeListAccount(name?: string, userId?: string) {
  const n = String(name || '').trim().toLowerCase()
  if (n === 'nan') return true
  // Live MG Super Admin Nan (ops-dashboard) — hide even if display name changes later.
  if (String(userId || '') === '69f833b58fdc6aceda8ee2fa') return true
  return false
}

/**
 * Logged-in employees first (by login time), then today's logouts (latest first) for people not logged back in.
 * When `department` is set, only people who logged in for that tablet department are listed.
 */
export function employeeRows(
  sessions: FloorSession[],
  log: LoggedOutEntry[],
  now = new Date(),
  department = '',
): EmployeeListRow[] {
  const dept = normalizeFloorDepartment(department)
  const inView = (floorDepartment?: string) => !dept || normalizeFloorDepartment(floorDepartment) === dept
  const viewSessions = sessions.filter(
    (s) => inView(sessionFloorDepartment(s)) && !isHiddenFloorEmployeeListAccount(s.user?.name, s.user?.id),
  )
  const active = [...viewSessions]
    .sort((a, b) => a.loginAt.localeCompare(b.loginAt))
    .map((s) => ({ userId: s.user.id, name: s.user.name, loginAt: s.loginAt, logoutAt: null, active: true }))
  const activeIds = new Set(viewSessions.map((s) => s.user.id))
  // Also treat a hidden Nan session as "active" so her logout row is not listed either.
  const hiddenActiveIds = new Set(
    sessions
      .filter((s) => isHiddenFloorEmployeeListAccount(s.user?.name, s.user?.id))
      .map((s) => s.user.id),
  )
  const seen = new Set<string>()
  const out = [...log]
    .filter((e) => (
      sameLocalDay(e.logoutAt, now)
      && !activeIds.has(e.userId)
      && !hiddenActiveIds.has(e.userId)
      && !isHiddenFloorEmployeeListAccount(e.name, e.userId)
      && inView(e.floorDepartment)
    ))
    .sort((a, b) => b.logoutAt.localeCompare(a.logoutAt))
    .filter((e) => (seen.has(e.userId) ? false : (seen.add(e.userId), true)))
    .map((e) => ({ userId: e.userId, name: e.name, loginAt: e.loginAt, logoutAt: e.logoutAt, active: false }))
  return [...active, ...out]
}
