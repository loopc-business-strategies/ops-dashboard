import { useEffect, useRef } from 'react'
import axios from '../../../api/client'
import { peekSharedVoucherList } from '../../../utils/erpSharedVoucherList'
import { BASE, cfg } from './voucherTabShared'

/**
 * Open a voucher from a notification or statement deep link (→ ERP vouchers).
 * Prefer in-memory / shared cache, then a single GET by id — avoid waiting on full list loads.
 */
export function useVoucherPendingOpen({
  pendingOpenTransactionId,
  pendingOpenTransactionType,
  pendingOpenNonce = null,
  onPendingOpenTransactionConsumed,
  canView,
  token,
  enabledVoucherTypes,
  sortVouchers,
  vouchers = [],
  setError,
  setVoucherType,
  setVouchers,
  openVoucherRef,
}) {
  const latestRef = useRef({
    onPendingOpenTransactionConsumed,
    enabledVoucherTypes,
    sortVouchers,
    vouchers,
    setError,
    setVoucherType,
    setVouchers,
    openVoucherRef,
    token,
  })
  latestRef.current = {
    onPendingOpenTransactionConsumed,
    enabledVoucherTypes,
    sortVouchers,
    vouchers,
    setError,
    setVoucherType,
    setVouchers,
    openVoucherRef,
    token,
  }

  useEffect(() => {
    const cur = latestRef.current
    if (!pendingOpenTransactionId || !pendingOpenTransactionType || typeof cur.onPendingOpenTransactionConsumed !== 'function') {
      return undefined
    }
    if (!canView || !token) {
      cur.onPendingOpenTransactionConsumed()
      return undefined
    }
    const tnorm = String(pendingOpenTransactionType || '').toLowerCase()
    if (!tnorm || !cur.enabledVoucherTypes.includes(tnorm)) {
      cur.setError('This voucher type is not available for your tenant or role.')
      cur.onPendingOpenTransactionConsumed()
      return undefined
    }

    const id = String(pendingOpenTransactionId)
    const findInRows = (rows = []) => (rows || []).find((row) => String(row?._id) === id) || null

    // Switch type immediately so the list chrome matches the notification.
    cur.setVoucherType(tnorm)

    const cachedHit = findInRows(cur.vouchers)
      || findInRows(peekSharedVoucherList(token, { type: tnorm })?.transactions)
    if (cachedHit) {
      cur.setVouchers((prev) => (
        prev.some((row) => String(row._id) === id) ? prev : [cachedHit, ...prev]
      ))
      cur.openVoucherRef.current?.(cachedHit)
      cur.onPendingOpenTransactionConsumed()
      return undefined
    }

    let cancelled = false
    ;(async () => {
      try {
        let v = null
        try {
          const singleRes = await axios.get(`${BASE}/transactions/${encodeURIComponent(id)}`, cfg())
          const fetched = singleRes?.data?.transaction || singleRes?.data?.data || singleRes?.data
          if (fetched && String(fetched._id) === id) {
            v = fetched
          }
        } catch {
          // Fall back to shared/list lookup below.
        }
        if (cancelled) return

        if (!v) {
          // One more cache peek in case a parallel list load finished while we fetched.
          v = findInRows(peekSharedVoucherList(latestRef.current.token, { type: tnorm })?.transactions)
        }

        if (!v) {
          const res = await axios.get(`${BASE}/transactions`, {
            ...cfg(),
            params: { type: tnorm, limit: 50 },
          })
          const txs = latestRef.current.sortVouchers(
            (res.data.transactions || []).filter((row) => row.voucherMeta && row.voucherMeta.vocNo),
            tnorm,
          )
          if (cancelled) return
          latestRef.current.setVouchers(txs)
          v = findInRows(txs)
        } else {
          latestRef.current.setVouchers((prev) => (
            prev.some((row) => String(row._id) === String(v._id)) ? prev : [v, ...prev]
          ))
        }

        if (cancelled) return
        if (v) {
          latestRef.current.openVoucherRef.current?.(v)
        } else {
          latestRef.current.setError('That voucher was not found in the list. Try opening Vouchers and refreshing.')
        }
      } catch (e) {
        if (!cancelled) latestRef.current.setError(e.response?.data?.message || 'Failed to open voucher')
      } finally {
        if (!cancelled) latestRef.current.onPendingOpenTransactionConsumed()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    pendingOpenTransactionId,
    pendingOpenTransactionType,
    pendingOpenNonce,
    canView,
    token,
  ])
}
