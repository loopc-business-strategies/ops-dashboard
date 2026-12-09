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

const MODAL_OVERLAY = {
  position: 'fixed',
  inset: 0,
  zIndex: 980,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'rgba(15, 23, 42, 0.55)',
  padding: '20px',
}

const BTN_BASE = {
  padding: '8px 14px',
  borderRadius: '8px',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  lineHeight: 1.2,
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
      style={MODAL_OVERLAY}
      role="dialog"
      aria-modal="true"
      aria-label="Employee QR Badge"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '440px',
          background: '#ffffff',
          borderRadius: '14px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
          padding: '24px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '17px', fontWeight: 700, color: '#0f172a', margin: 0 }}>Employee QR Badge</h3>
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', marginBottom: 0 }}>
              Works for Attendance clock-in/out and MG Floor tablet login.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
              background: '#f8fafc',
              color: '#475569',
              fontSize: '18px',
              lineHeight: 1,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            &times;
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            background: '#f8fafc',
            padding: '20px 16px',
            marginBottom: '18px',
          }}
        >
          {badge.qrDataUrl && (
            <img
              src={badge.qrDataUrl}
              alt="Employee QR"
              style={{ width: '192px', height: '192px', background: '#ffffff', padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '12px' }}
            />
          )}
          <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a', textAlign: 'center' }}>
            {badge.employee?.name || badge.name}
          </div>
          <div style={{ fontSize: '13px', fontWeight: 700, color: '#ea580c', marginTop: '3px' }}>
            {badge.employee?.employeeCode || badge.employeeCode}
          </div>
          <div
            style={{
              marginTop: '12px',
              width: '100%',
              borderRadius: '8px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              padding: '8px 10px',
              fontSize: '11px',
              fontFamily: 'monospace',
              color: '#475569',
              wordBreak: 'break-all',
              textAlign: 'center',
            }}
          >
            {badge.qrToken}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={handleCopy}
              style={{ ...BTN_BASE, border: '1px solid #cbd5e1', background: '#ffffff', color: '#1e293b' }}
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
              style={{ ...BTN_BASE, border: '1px solid #ea580c', background: '#ea580c', color: '#ffffff' }}
            >
              Print Badge
            </button>
          </div>
          {onRevoke && (
            <button
              type="button"
              disabled={revoking}
              onClick={onRevoke}
              style={{
                ...BTN_BASE,
                border: '1px solid #fecaca',
                background: '#fef2f2',
                color: '#b91c1c',
                opacity: revoking ? 0.5 : 1,
              }}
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
      style={MODAL_OVERLAY}
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Employee QR Badges"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '920px',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '14px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
          padding: '24px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '17px', fontWeight: 700, color: '#0f172a', margin: 0 }}>
              Generated Employee QR Badges ({badges.length})
            </h3>
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', marginBottom: 0 }}>
              Print or save these badges now — tokens are stored hashed for security.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {badges.length > 0 && (
              <button
                type="button"
                onClick={() => openPrintWindow('MG Employee QR Badges', badges)}
                style={{ ...BTN_BASE, border: '1px solid #ea580c', background: '#ea580c', color: '#ffffff' }}
              >
                Print All ({badges.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              style={{ ...BTN_BASE, border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155' }}
            >
              Close
            </button>
          </div>
        </div>

        {badges.length === 0 ? (
          <div style={{ padding: '40px 16px', textAlign: 'center', fontSize: '13px', color: '#475569' }}>
            All active employees already have a QR badge issued. Use an individual employee&apos;s QR button to regenerate a badge.
          </div>
        ) : (
          <div
            style={{
              overflowY: 'auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
              gap: '12px',
              paddingRight: '4px',
            }}
          >
            {badges.map((b) => (
              <div
                key={b.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  padding: '14px 10px',
                  textAlign: 'center',
                }}
              >
                <img src={b.qrDataUrl} alt={b.name} style={{ width: '116px', height: '116px', background: '#ffffff', padding: '6px', borderRadius: '8px', marginBottom: '8px' }} />
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', lineHeight: 1.25 }}>{b.name}</div>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#ea580c', marginTop: '3px' }}>{b.employeeCode}</div>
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
      style={MODAL_OVERLAY}
      role="dialog"
      aria-modal="true"
      aria-label="QR Attendance Scanner"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          borderRadius: '14px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
          padding: '24px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '17px', fontWeight: 700, color: '#0f172a', margin: 0 }}>QR Attendance Scan</h3>
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', marginBottom: 0 }}>
              Scan with a USB/Bluetooth QR scanner or paste an employee&apos;s QR code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
              background: '#f8fafc',
              color: '#475569',
              fontSize: '18px',
              lineHeight: 1,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            &times;
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
          {[
            { id: 'auto', label: 'Auto (In / Out)' },
            { id: 'check_in', label: 'Check-In' },
            { id: 'check_out', label: 'Check-Out' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              style={{
                ...BTN_BASE,
                padding: '6px 12px',
                border: mode === m.id ? '1px solid #ea580c' : '1px solid #cbd5e1',
                background: mode === m.id ? '#ea580c' : '#ffffff',
                color: mode === m.id ? '#ffffff' : '#334155',
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
          <input
            ref={inputRef}
            type="text"
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="Scan or paste mgemp_... code"
            autoComplete="off"
            style={{
              flex: 1,
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              padding: '9px 12px',
              fontSize: '12px',
              fontFamily: 'monospace',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={loading || !qrInput.trim()}
            style={{
              ...BTN_BASE,
              border: '1px solid #ea580c',
              background: '#ea580c',
              color: '#ffffff',
              opacity: loading || !qrInput.trim() ? 0.5 : 1,
            }}
          >
            {loading ? 'Saving...' : 'Record'}
          </button>
        </form>

        {error && (
          <div style={{ borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', padding: '10px 12px', fontSize: '12px', color: '#b91c1c', marginBottom: '10px' }}>
            {error}
          </div>
        )}

        {lastResult && (
          <div style={{ borderRadius: '8px', border: '1px solid #a7f3d0', background: '#ecfdf5', padding: '12px 14px', fontSize: '12px', color: '#065f46' }}>
            <div style={{ fontWeight: 700, marginBottom: '2px' }}>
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
