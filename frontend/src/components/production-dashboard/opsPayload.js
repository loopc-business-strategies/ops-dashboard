/** Only publish workbook rows when the API responded — never wipe prior rows with [] on null/fail. */
export function opsEntriesPublishPatch(opsEntriesRes, opsEntriesAllRes) {
  const patch = {}
  if (opsEntriesRes != null) {
    const rows = opsEntriesRes.entries || opsEntriesRes.items || []
    patch.opsEntries = Array.isArray(rows) ? rows : []
  }
  if (opsEntriesAllRes != null) {
    const rows = opsEntriesAllRes.entries || opsEntriesAllRes.items || []
    patch.opsEntriesAll = Array.isArray(rows) ? rows : []
  }
  return patch
}

export function hasFloorLoadSignal({
  summaryRes,
  boardRes,
  widgetsRes,
  opsEntriesRes,
  opsEntriesAllRes,
  floorAttendanceRes,
  isMg,
}) {
  if (summaryRes || boardRes || widgetsRes) return true
  if (opsEntriesRes != null || opsEntriesAllRes != null) return true
  if (isMg && floorAttendanceRes != null) return true
  return false
}

/** Settle a PD floor fetch: log real failures, never throw, return null on error/abort. */
export async function settleApi(label, promise) {
  try {
    return await promise
  } catch (err) {
    if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED' || err?.name === 'AbortError') {
      return null
    }
    const status = err?.response?.status
    const message = err?.response?.data?.message || err?.message || 'request failed'
    const url = err?.config?.url || err?.response?.config?.url || undefined
    console.warn('[pd-floor]', { label, status, message, code: err?.code, url })
    return null
  }
}

export function floorLoadErrorMessage(failedLabels = []) {
  const labels = (failedLabels || []).filter(Boolean)
  if (!labels.length) return 'Unable to load production floor data'
  return `Unable to load production floor data (${labels.join(', ')})`
}
