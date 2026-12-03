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
