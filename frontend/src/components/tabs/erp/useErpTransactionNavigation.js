import { useCallback } from 'react'

export function useErpTransactionNavigation({
  setSelectedTransactionId,
  setVoucherSource,
  setActiveTabGuarded,
  loadTransactions,
  showNotification,
}) {
  const handleJumpToTransaction = useCallback(async (transactionId) => {
    if (!transactionId) return
    // Select + switch tab immediately; refresh list in the background.
    setSelectedTransactionId(transactionId)
    setVoucherSource(null)
    setActiveTabGuarded('transactions')
    showNotification('✅ Jumped to linked transaction')
    window.requestAnimationFrame(() => {
      const row = document.getElementById(`erp-transaction-row-${transactionId}`)
      row?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    })
    void Promise.resolve()
      .then(() => loadTransactions())
      .then(() => {
        window.requestAnimationFrame(() => {
          const row = document.getElementById(`erp-transaction-row-${transactionId}`)
          row?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
        })
      })
      .catch(() => {
        // Errors are handled by loadTransactions state updates.
      })
  }, [
    setSelectedTransactionId,
    setVoucherSource,
    setActiveTabGuarded,
    loadTransactions,
    showNotification,
  ])

  return { handleJumpToTransaction }
}
