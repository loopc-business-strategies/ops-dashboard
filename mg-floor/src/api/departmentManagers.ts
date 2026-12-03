import { apiRequest } from '@/src/api/client'

export type DepartmentManager = {
  id: string
  name: string
  employeeCode?: string
  assignedByName?: string
  assignedAt?: string | null
}
export type ManagerOption = {
  id: string
  name: string
  employeeCode?: string
  productionRole?: string | null
  role?: string
}

/** Every department's assigned manager; canAssign = Super Admin / Floor Manager (mgFM) only. */
export async function fetchDepartmentManagers(opts?: { signal?: AbortSignal }) {
  return apiRequest<{ success: boolean; canAssign: boolean; managers: Record<string, DepartmentManager> }>(
    '/api/mg-floor/department-managers',
    { signal: opts?.signal },
  )
}

/** Logged-in floor employees per department (not ADMIN / mgFM / Nan / other managers). */
export async function fetchManagerOptions() {
  return apiRequest<{
    success: boolean
    byDepartment?: Record<string, ManagerOption[]>
    managers: ManagerOption[]
  }>('/api/mg-floor/department-managers/options')
}

/** Super Admin / Floor Manager only; null removes the assigned manager. */
export async function saveDepartmentManager(department: string, managerId: string | null) {
  return apiRequest<{ success: boolean; department: string; manager: DepartmentManager | null }>(
    `/api/mg-floor/department-managers/${encodeURIComponent(department)}`,
    { method: 'PUT', body: { managerId }, retrySafeGet: false },
  )
}
