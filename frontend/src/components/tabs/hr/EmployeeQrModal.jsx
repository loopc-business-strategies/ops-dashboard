import React, { useState, useRef, useEffect } from 'react'
import attendanceAPI from '../../../api/attendance'

function openPrintWindow(title, badges) {
  const win = window.open('', '_blank', 'width=960,height=720')
  if (!win) return
  const cardsHtml = badges
    .map(
      (b) => `
      <div class="badge-card">
        <div class="badge-header">MG EMPLOYEE BADGE</div>
        <img src="${b.qrDataUrl}" alt="QR" class="badge-qr" />
        <div class="badge-name">${String(b.name || '').replace(/</g, '&lt;')}</div>
        <div class="badge-code">${String(b.employeeCode || '').replace(/</g, '&lt;')}</div>
        ${b.floorDepartment ? `<div class="badge-dept">${String(b.floorDepartment).replace(/_/g, ' ')}</div>` : ''}
      </div>`
    )
    .join('')

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 16px; color: #111827; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    .badge-card { border: 1px solid #d1d5db; border-radius: 10px; padding: 14px; text-align: center; page-break-inside: avoid; }
    .badge-header { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: #6b7280; margin-bottom: 6px; }
    .badge-qr { width: 170px; height: 170px; display: block; margin: 0 auto 8px; }
    .badge-name { font-size: 13px; font-weight: 700; word-break: break-word; }
    .badge-code { font-size: 12px; font-weight: 600; color: #ea580c; margin-top: 2px; }
    .badge-dept { font-size: 11px; color: #4b5563; margin-top: 2px; text-transform: capitalize; }
    @media print { body { margin: 8px; } }
  </style>
</head>
<body>
  <div class="grid">${cardsHtml}</div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`)
  win.document.close()
}

export function SingleEmployeeQrModal({ badge, onClose, onRevoke, revoking }) {
  const [copied, setCopied] = useState(false)
  if (!badge) return null

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(badge.qrToken)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Employee QR Badge"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl border border-gray-200">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">Employee QR Badge</h3>
            <p className="text-xs text-gray-500">
              Works for Attendance clock-in/out and MG Floor tablet login.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-lg leading-none px-1"
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="flex flex-col items-center rounded-lg border border-gray-200 bg-gray-50 p-4 mb-4">
          {badge.qrDataUrl && (
            <img src={badge.qrDataUrl} alt="Employee QR" className="w-48 h-48 mb-2 bg-white p-2 rounded" />
          )}
          <div className="text-sm font-bold text-gray-900 text-center">{badge.employee?.name || badge.name}</div>
          <div className="text-xs font-semibold text-orange-600">{badge.employee?.employeeCode || badge.employeeCode}</div>
          <div className="mt-2 w-full rounded bg-white border border-gray-200 px-2 py-1 text-[11px] font-mono text-gray-600 break-all text-center">
            {badge.qrToken}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-800"
            >
              {copied ? 'Copied!' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={() =>
                openPrintWindow(`QR Badge - ${badge.employee?.name || badge.name}`, [
                  {
                    name: badge.employee?.name || badge.name,
                    employeeCode: badge.employee?.employeeCode || badge.employeeCode,
                    floorDepartment: badge.employee?.floorDepartment || badge.floorDepartment,
                    qrDataUrl: badge.qrDataUrl,
                  },
                ])
              }
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-orange-600 hover:bg-orange-700 text-white"
            >
              Print Badge
            </button>
          </div>
          {onRevoke && (
            <button
              type="button"
              disabled={revoking}
              onClick={onRevoke}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 disabled:opacity-50"
            >
              {revoking ? 'Revoking...' : 'Revoke QR'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function BulkEmployeeQrModal({ badges, onClose }) {
  if (!badges) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Employee QR Badges"
    >
      <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-xl bg-white p-5 shadow-xl border border-gray-200">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">
              Generated Employee QR Badges ({badges.length})
            </h3>
            <p className="text-xs text-gray-500">
              Print or save these badges now — tokens are stored hashed for security.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {badges.length > 0 && (
              <button
                type="button"
                onClick={() => openPrintWindow('MG Employee QR Badges', badges)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-orange-600 hover:bg-orange-700 text-white"
              >
                Print All ({badges.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700"
            >
              Close
            </button>
          </div>
        </div>

        {badges.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-600">
            All active employees already have a QR badge issued. Use an individual employee&apos;s QR button to regenerate a badge.
          </div>
        ) : (
          <div className="overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pr-1">
            {badges.map((b) => (
              <div
                key={b.id}
                className="flex flex-col items-center rounded-lg border border-gray-200 bg-gray-50 p-3 text-center"
              >
                <img src={b.qrDataUrl} alt={b.name} className="w-28 h-28 bg-white p-1 rounded mb-2" />
                <div className="text-xs font-bold text-gray-900 leading-tight">{b.name}</div>
                <div className="text-[11px] font-semibold text-orange-600 mt-0.5">{b.employeeCode}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function QrAttendanceScanModal({ open, onClose, token, onScanned }) {
  const [qrInput, setQrInput] = useState('')
  const [mode, setMode] = useState('auto')
  const [loading, setLoading] = useState(false)
  const [lastResult, setLastResult] = useState(null)
  const [error, setError] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    if (open) {
      setError('')
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open])

  if (!open) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    const code = qrInput.trim()
    if (!code || loading) return
    setLoading(true)
    setError('')
    try {
      const res = await attendanceAPI.scanQrAttendance(token, { qrToken: code, mode })
      setLastResult(res)
      setQrInput('')
      if (onScanned) onScanned(res)
      setTimeout(() => inputRef.current?.focus(), 40)
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to record QR attendance.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="QR Attendance Scanner"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl border border-gray-200">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">QR Attendance Scan</h3>
            <p className="text-xs text-gray-500">
              Scan with a USB/Bluetooth QR scanner or paste an employee&apos;s QR code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-lg leading-none px-1"
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="flex items-center gap-2 mb-3">
          {[
            { id: 'auto', label: 'Auto (In / Out)' },
            { id: 'check_in', label: 'Check-In' },
            { id: 'check_out', label: 'Check-Out' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`px-2.5 py-1 text-xs font-semibold rounded-lg border ${
                mode === m.id
                  ? 'bg-orange-600 text-white border-orange-600'
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2 mb-3">
          <input
            ref={inputRef}
            type="text"
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="Scan or paste mgemp_... code"
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-orange-500"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={loading || !qrInput.trim()}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-orange-600 hover:bg-orange-700 text-white disabled:opacity-50"
          >
            {loading ? 'Saving...' : 'Record'}
          </button>
        </form>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 mb-2">
            {error}
          </div>
        )}

        {lastResult && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
            <div className="font-bold">
              {lastResult.action === 'check_in' ? 'Checked In' : 'Checked Out'} at {lastResult.time}
            </div>
            <div>
              {lastResult.employee?.name} ({lastResult.employee?.employeeCode})
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
