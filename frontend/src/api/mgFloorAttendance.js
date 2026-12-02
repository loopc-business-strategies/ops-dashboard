import axios, { API_ORIGIN } from './client'

/** MG Floor tablet logins / logouts — Floor and Production Managers only. */
export const mgFloorAttendanceApi = {
  /** `from` / `to`: ISO start and end of the local day to show; optional `status` ('OPEN' | 'CLOSED'). */
  list: async ({ from, to, status, limit = 500 } = {}, { signal } = {}) =>
    (await axios.get(`${API_ORIGIN}/api/mg-floor/attendance`, {
      params: { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(status ? { status } : {}), limit },
      signal,
    })).data,
}
