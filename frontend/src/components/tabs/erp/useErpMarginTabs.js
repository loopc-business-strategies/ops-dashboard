import { useCallback, useEffect, useMemo, useState } from 'react'
import { calculateAccountSummaryMetrics } from './statementHelpers'
import { hasNonZeroEquity } from './dashboardMarginRows'
import {
  computeMarginMetricsRaw,
  shouldSuppressSpotMetalMtmForCustomerDashboard,
  shouldSuppressSpotMetalMtmForSupplierDashboard,
} from './metalMarginPolicy'

function positionMarginContextMenu(event) {
  const menuWidth = 292
  const menuHeight = 242
  const viewportPad = 8
  let x = event.clientX + 6
  let y = event.clientY + 6
  if (x + menuWidth > window.innerWidth - viewportPad) {
    x = Math.max(viewportPad, window.innerWidth - menuWidth - viewportPad)
  }
  if (y + menuHeight > window.innerHeight - viewportPad) {
    y = Math.max(viewportPad, window.innerHeight - menuHeight - viewportPad)
  }
  return { x, y }
}

function sortMarginRows(rows, sortKey, nameKey) {
  if (sortKey === 'equity-asc') {
    rows.sort((a, b) => Number(a.equity || 0) - Number(b.equity || 0)
      || String(a[nameKey] || '').localeCompare(String(b[nameKey] || '')))
  } else if (sortKey === 'equity-desc') {
    rows.sort((a, b) => Number(b.equity || 0) - Number(a.equity || 0)
      || String(a[nameKey] || '').localeCompare(String(b[nameKey] || '')))
  } else if (sortKey === 'margin-asc') {
    rows.sort((a, b) => {
      const av = Number.isFinite(a.marginPercent) ? Number(a.marginPercent) : -1
      const bv = Number.isFinite(b.marginPercent) ? Number(b.marginPercent) : -1
      return av - bv
    })
  } else if (sortKey === 'name-asc') {
    rows.sort((a, b) => String(a[nameKey] || '').localeCompare(String(b[nameKey] || '')))
  } else {
    // margin-desc (legacy default)
    rows.sort((a, b) => {
      const av = Number.isFinite(a.marginPercent) ? Number(a.marginPercent) : -1
      const bv = Number.isFinite(b.marginPercent) ? Number(b.marginPercent) : -1
      return bv - av
    })
  }
  return rows
}

function hasLiveSpotPrices(goldPriceUSD, silverPriceUSD) {
  return Number(goldPriceUSD || 0) > 0 || Number(silverPriceUSD || 0) > 0
}

function pickLiveSpotPrice(livePrice, fallbackPrice = 0) {
  const live = Number(livePrice || 0)
  return live > 0 ? live : Number(fallbackPrice || 0)
}

export function useErpCustomerMargin({
  activeTab,
  customers,
  goldPriceUSD,
  silverPriceUSD,
  liveRecalcEnabled = false,
}) {
  const [customerMarginSearch, setCustomerMarginSearch] = useState('')
  const [customerMarginCompactView, setCustomerMarginCompactView] = useState(true)
  const [customerMarginSort, setCustomerMarginSort] = useState('equity-desc')
  const [customerMarginContextMenu, setCustomerMarginContextMenu] = useState({ open: false, x: 0, y: 0, row: null })

  const customerMarginRows = useMemo(() => {
    if (activeTab !== 'customer-margin') return []
    const query = String(customerMarginSearch || '').trim().toLowerCase()
    const rows = (customers || [])
      .map((customer) => {
        const outstanding = Number(customer?.outstandingBalance || 0)
        const goldPosition = Number(customer?.goldPosition || 0)
        const silverPosition = Number(customer?.silverPosition || 0)
        const goldValuationPosition = Number(customer?.goldValuationPosition ?? goldPosition)
        const silverValuationPosition = Number(customer?.silverValuationPosition ?? silverPosition)
        const accountType = customer?.ledgerAccountId?.accountType
        const suppressMetalSpotMtm = shouldSuppressSpotMetalMtmForCustomerDashboard(accountType)

        const useLiveSpotMtm = liveRecalcEnabled && hasLiveSpotPrices(goldPriceUSD, silverPriceUSD)
        // Margin exposure = negated accounting outstanding (credit → +, debit → -).
        const exposureFunds = -outstanding
        if (useLiveSpotMtm) {
          const goldPrice = Number(goldPriceUSD || 0)
          const silverPrice = Number(silverPriceUSD || 0)
          const frozenReval = Number(customer?.marginRevaluation ?? 0)
          const frozenEquity = Number(customer?.marginEquity ?? exposureFunds)
          // equity = funds + revaluation ⇒ funds = equity - revaluation
          const totalFunds = frozenEquity - frozenReval
          const metrics = computeMarginMetricsRaw({
            totalFunds,
            goldPosition: goldValuationPosition,
            silverPosition: silverValuationPosition,
            goldPrice,
            silverPrice,
            suppressMetalSpotMtm,
            revaluationOverride: suppressMetalSpotMtm ? frozenReval : null,
            fundsMode: 'asIs',
            marginRatePercent: customer?.ledgerAccountId?.marginPercent ?? customer?.marginRatePercent,
          })
          const excess = metrics.excess
          const equity = metrics.equity
          return {
            id: customer?._id,
            customerName: String(customer?.name || '-'),
            balanceAbs: Math.abs(excess),
            equity,
            rawOutstanding: outstanding,
            goldPosition,
            silverPosition,
            marginAmount: metrics.margin,
            excess,
            status: metrics.status,
            marginPercent: metrics.marginPercent,
            accountCode: String(customer?.ledgerAccountId?.accountCode || ''),
            description: String(customer?.ledgerAccountId?.accountName || `${String(customer?.name || '').trim()} customer`),
          }
        }

        const goldPrice = pickLiveSpotPrice(goldPriceUSD, customer?.metalRates?.goldPrice)
        const silverPrice = pickLiveSpotPrice(silverPriceUSD, customer?.metalRates?.silverPrice)
        const customerFunds = exposureFunds
        const isLiabilityCustomerLedger = suppressMetalSpotMtm
        const fallbackRevaluation = isLiabilityCustomerLedger
          ? 0
          : (goldValuationPosition * goldPrice) + (silverValuationPosition * silverPrice)
        const fallbackRate = Number(customer?.ledgerAccountId?.marginPercent ?? customer?.marginRatePercent)
        const fallbackRatePercent = Number.isFinite(fallbackRate) && fallbackRate >= 0 ? fallbackRate : 0
        const fallbackMargin = Math.abs(fallbackRevaluation) * (fallbackRatePercent / 100)
        const fallbackMetrics = calculateAccountSummaryMetrics({
          totalFunds: customerFunds,
          revaluation: fallbackRevaluation,
          marginAmount: fallbackMargin,
        })
        const preferLiveFallback = hasLiveSpotPrices(goldPriceUSD, silverPriceUSD)
        const marginAmount = preferLiveFallback ? fallbackMargin : Number(customer?.marginAmount ?? fallbackMargin)
        const excess = preferLiveFallback ? fallbackMetrics.excess : Number(customer?.marginExcess ?? fallbackMetrics.excess)
        const equity = preferLiveFallback ? fallbackMetrics.netEquity : Number(customer?.marginEquity ?? fallbackMetrics.netEquity)
        const marginPercent = preferLiveFallback ? fallbackMetrics.marginPercent : Number(customer?.marginPercent ?? fallbackMetrics.marginPercent)
        const status = String(customer?.marginStatus || (equity > 0 ? 'POSITIVE' : equity < 0 ? 'NEGATIVE' : 'NEUTRAL')).toUpperCase()
        return {
          id: customer?._id,
          customerName: String(customer?.name || '-'),
          balanceAbs: Math.abs(excess),
          equity,
          rawOutstanding: outstanding,
          goldPosition,
          silverPosition,
          marginAmount,
          excess,
          status,
          marginPercent,
          accountCode: String(customer?.ledgerAccountId?.accountCode || ''),
          description: String(customer?.ledgerAccountId?.accountName || `${String(customer?.name || '').trim()} customer`),
        }
      })
      .filter((row) => hasNonZeroEquity(row))
      .filter((row) => {
        if (!query) return true
        return (
          row.customerName.toLowerCase().includes(query)
          || String(row.accountCode || '').toLowerCase().includes(query)
          || String(row.description || '').toLowerCase().includes(query)
        )
      })
    return sortMarginRows(rows, customerMarginSort, 'customerName')
  }, [activeTab, customers, customerMarginSearch, customerMarginSort, goldPriceUSD, silverPriceUSD, liveRecalcEnabled])

  const handleCustomerMarginRowContextMenu = useCallback((event, row) => {
    event.preventDefault()
    const { x, y } = positionMarginContextMenu(event)
    setCustomerMarginContextMenu({ open: true, x, y, row })
  }, [])

  return {
    customerMarginSearch,
    setCustomerMarginSearch,
    customerMarginCompactView,
    setCustomerMarginCompactView,
    customerMarginSort,
    setCustomerMarginSort,
    customerMarginContextMenu,
    setCustomerMarginContextMenu,
    customerMarginRows,
    handleCustomerMarginRowContextMenu,
  }
}

export function useErpSupplierMargin({
  activeTab,
  vendors,
  goldPriceUSD = 0,
  silverPriceUSD = 0,
  liveRecalcEnabled = false,
}) {
  const [supplierMarginSearch, setSupplierMarginSearch] = useState('')
  const [supplierMarginCompactView, setSupplierMarginCompactView] = useState(true)
  const [supplierMarginSort, setSupplierMarginSort] = useState('equity-desc')
  const [supplierMarginContextMenu, setSupplierMarginContextMenu] = useState({ open: false, x: 0, y: 0, row: null })

  const supplierMarginRows = useMemo(() => {
    if (activeTab !== 'supplier-margin') return []
    const query = String(supplierMarginSearch || '').trim().toLowerCase()
    const rows = (vendors || [])
      .map((vendor) => {
        const outstanding = -Math.abs(Number(vendor?.outstanding ?? vendor?.outstandingBalance ?? 0))
        const goldPosition = Number(vendor?.goldPosition || 0)
        const silverPosition = Number(vendor?.silverPosition || 0)

        const useLiveSpotMtm = liveRecalcEnabled && hasLiveSpotPrices(goldPriceUSD, silverPriceUSD)
        if (useLiveSpotMtm) {
          const goldPrice = Number(goldPriceUSD || 0)
          const silverPrice = Number(silverPriceUSD || 0)
          const frozenReval = Number(vendor?.marginRevaluation ?? 0)
          const metrics = computeMarginMetricsRaw({
            totalFunds: outstanding,
            goldPosition,
            silverPosition,
            goldPrice,
            silverPrice,
            suppressMetalSpotMtm: shouldSuppressSpotMetalMtmForSupplierDashboard(),
            revaluationOverride: frozenReval,
            fundsMode: 'asIs',
            marginRatePercent: vendor?.ledgerAccountId?.marginPercent ?? vendor?.marginRatePercent,
          })
          // Keep signed payable equity (do not apply customer favorableCredit abs).
          const excess = metrics.excess
          const equity = metrics.equity
          return {
            id: vendor?._id,
            supplierName: String(vendor?.name || '-'),
            balanceAbs: Math.abs(excess),
            equity,
            rawOutstanding: outstanding,
            goldPosition,
            silverPosition,
            marginAmount: metrics.margin,
            excess,
            status: metrics.status,
            marginPercent: metrics.marginPercent,
            accountCode: String(vendor?.ledgerAccountId?.accountCode || ''),
            description: String(vendor?.ledgerAccountId?.accountName || `${String(vendor?.name || '').trim()} supplier`),
          }
        }

        const goldPrice = pickLiveSpotPrice(goldPriceUSD)
        const silverPrice = pickLiveSpotPrice(silverPriceUSD)
        const preferLiveFallback = hasLiveSpotPrices(goldPriceUSD, silverPriceUSD)
        const fallbackRevaluation = preferLiveFallback
          ? Number(vendor?.marginRevaluation ?? 0)
          : ((goldPosition * goldPrice) + (silverPosition * silverPrice))
        const fallbackRate = Number(vendor?.ledgerAccountId?.marginPercent ?? vendor?.marginRatePercent)
        const fallbackRatePercent = Number.isFinite(fallbackRate) && fallbackRate >= 0 ? fallbackRate : 0
        const fallbackMargin = Math.abs(fallbackRevaluation) * (fallbackRatePercent / 100)
        const fallbackMetrics = calculateAccountSummaryMetrics({
          totalFunds: outstanding,
          revaluation: fallbackRevaluation,
          marginAmount: fallbackMargin,
        })
        const marginAmount = preferLiveFallback ? fallbackMargin : Number(vendor?.marginAmount ?? fallbackMargin)
        const excess = preferLiveFallback ? fallbackMetrics.excess : Number(vendor?.marginExcess ?? fallbackMetrics.excess)
        const equity = preferLiveFallback ? fallbackMetrics.netEquity : Number(vendor?.marginEquity ?? fallbackMetrics.netEquity)
        const marginPercent = preferLiveFallback ? fallbackMetrics.marginPercent : Number(vendor?.marginPercent ?? fallbackMetrics.marginPercent)
        const status = String(vendor?.marginStatus || (equity > 0 ? 'POSITIVE' : equity < 0 ? 'NEGATIVE' : 'NEUTRAL')).toUpperCase()
        return {
          id: vendor?._id,
          supplierName: String(vendor?.name || '-'),
          balanceAbs: Math.abs(excess),
          equity,
          rawOutstanding: outstanding,
          goldPosition,
          silverPosition,
          marginAmount,
          excess,
          status,
          marginPercent,
          accountCode: String(vendor?.ledgerAccountId?.accountCode || ''),
          description: String(vendor?.ledgerAccountId?.accountName || `${String(vendor?.name || '').trim()} supplier`),
        }
      })
      .filter((row) => hasNonZeroEquity(row))
      .filter((row) => {
        if (!query) return true
        return (
          row.supplierName.toLowerCase().includes(query)
          || String(row.accountCode || '').toLowerCase().includes(query)
          || String(row.description || '').toLowerCase().includes(query)
        )
      })
    return sortMarginRows(rows, supplierMarginSort, 'supplierName')
  }, [activeTab, vendors, supplierMarginSearch, supplierMarginSort, goldPriceUSD, silverPriceUSD, liveRecalcEnabled])

  const handleSupplierMarginRowContextMenu = useCallback((event, row) => {
    event.preventDefault()
    const { x, y } = positionMarginContextMenu(event)
    setSupplierMarginContextMenu({ open: true, x, y, row })
  }, [])

  return {
    supplierMarginSearch,
    setSupplierMarginSearch,
    supplierMarginCompactView,
    setSupplierMarginCompactView,
    supplierMarginSort,
    setSupplierMarginSort,
    supplierMarginContextMenu,
    setSupplierMarginContextMenu,
    supplierMarginRows,
    handleSupplierMarginRowContextMenu,
  }
}

export function useErpMarginContextMenuDismissal({
  customerMarginContextMenu,
  setCustomerMarginContextMenu,
  supplierMarginContextMenu,
  setSupplierMarginContextMenu,
}) {
  useEffect(() => {
    if (!customerMarginContextMenu.open && !supplierMarginContextMenu.open) return undefined
    const closeMenu = () => {
      setCustomerMarginContextMenu((prev) => (prev.open ? { open: false, x: 0, y: 0, row: null } : prev))
      setSupplierMarginContextMenu((prev) => (prev.open ? { open: false, x: 0, y: 0, row: null } : prev))
    }
    const handleEscape = (event) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('click', closeMenu)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [
    customerMarginContextMenu.open,
    supplierMarginContextMenu.open,
    setCustomerMarginContextMenu,
    setSupplierMarginContextMenu,
  ])
}
