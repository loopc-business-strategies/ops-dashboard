import { useCallback, useRef, useState } from 'react'
import {
  allocateJvLedgerEntries,
  applyBankJvExchangeBalancing,
  buildJvPostingPayloads,
  buildJvPrintHtml,
  emptyJvLine,
  filterJvEditableEntries,
  makeJvGroupObjectId,
  normalizeJvCurrencyCode,
  reconstructJvEditLines,
  resolveJvModeMeta,
  validateJvLines,
} from './journalVoucherHelpers'
import { accountLookupText, resolveAccountIdFromInput } from './erpTabUtils'
import { defaultLedgerQuery, peekSharedLedgerPage } from '../../../utils/erpSharedLedger'

/**
 * Journal / Bank JV line editing, validation, edit-load, and multi-line save.
 * Uses a ref so callbacks stay stable while always reading the latest props from ERPTab.
 */
export function useJournalVoucher(props) {
  const propsRef = useRef(props)
  propsRef.current = props
  const [jvError, setJvError] = useState('')
  const saveInFlightRef = useRef(false)

  const extractJvSaveError = (e) =>
    e?.response?.data?.message || e?.message || 'Failed to save Journal Voucher'

  const refreshJvDocNo = async (mode) => {
    const p = propsRef.current
    const refType = resolveJvModeMeta(mode ?? p.jvMode).referenceType
    try {
      if (p.token) {
        const data = await p.erpAccountingAPI.getNextJvDocNo(p.token, refType)
        if (data?.success && data.docNo) return data.docNo
      }
    } catch (_) { /* keep current */ }
    return p.jvHeader.docNo
  }

  const toBatchPostings = (payloads) => payloads.map((payload) => ({
    date: payload.date,
    description: payload.description,
    notes: payload.notes,
    currency: payload.currency,
    exchangeRate: payload.exchangeRate,
    debitAccountId: payload.debitAccountId,
    creditAccountId: payload.creditAccountId,
    amount: payload.amount,
  }))

  const postJournalVoucherBatch = async (postings, replaceEntryIds) => {
    const p = propsRef.current
    return p.erpAccountingAPI.createJournalVoucherBatch(p.token, {
      mode: p.jvMode,
      postings,
      ...(replaceEntryIds?.length ? { replaceEntryIds } : {}),
    })
  }

  const bankBalanceCtx = () => {
    const p = propsRef.current
    return {
      jvMode: p.jvMode,
      entryAccountOptions: p.entryAccountOptions,
      baseCurrencyCode: p.baseCurrencyCode,
      convertJvAmount: p.convertJvAmount,
      inferJvAccountCurrency: p.inferJvAccountCurrency,
      accountLookupText,
    }
  }

  const getJvAccountById = (accountId) => {
    const { entryAccountOptions } = propsRef.current
    return entryAccountOptions.find((item) => String(item?._id) === String(accountId || '')) || null
  }

  /** Stable ref; reads latest `entryAccountOptions` via `propsRef` (avoids stale hook deps in callers). */
  const isExchangeLine = useCallback((line) => {
    const { entryAccountOptions } = propsRef.current
    const acc = entryAccountOptions.find((item) => String(item?._id) === String(line?.accountId || '')) || null
    const code = String(acc?.accountCode || '').trim().toUpperCase()
    return ['4190', '5190'].includes(code)
  }, [])

  const updateJvLine = useCallback((id, field, value) => {
    const p = propsRef.current
    const applyFx = (lines) => applyBankJvExchangeBalancing(lines, bankBalanceCtx())
    p.setJvLines((prev) => {
      const withEdited = prev.map((line) => {
        if (line.id !== id) return line
        if (field === 'debit') return { ...line, debit: value, credit: '', autoFx: false, autoSync: false }
        if (field === 'credit') return { ...line, credit: value, debit: '', autoFx: false, autoSync: false }
        return { ...line, [field]: value, autoFx: false, autoSync: false }
      })
      if (p.jvMode !== 'bank_jv' || !['debit', 'credit'].includes(field)) return withEdited
      const enteredAmount = Number(value || 0)
      if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) return applyFx(withEdited)
      const sourceLine = withEdited.find((line) => line.id === id)
      if (!sourceLine?.accountId) return applyFx(withEdited)
      if (isExchangeLine(sourceLine) && enteredAmount > 0) return withEdited
      const targetField = field === 'debit' ? 'credit' : 'debit'
      const targetLine = withEdited.find((line) => {
        if (line.id === id) return false
        if (!String(line.accountId || '').trim()) return false
        if (isExchangeLine(line)) return false
        return true
      })
      if (!targetLine) return applyFx(withEdited)
      const existingTargetValue = Number(targetLine[targetField] || 0)
      const preserveManualTarget = Number.isFinite(existingTargetValue)
        && existingTargetValue > 0
        && !targetLine.autoSync
      if (preserveManualTarget) {
        return applyFx(withEdited)
      }
      const sourceCurrency = p.inferJvAccountCurrency(sourceLine.accountId)
      const targetCurrency = p.inferJvAccountCurrency(targetLine.accountId)
      const convertedAmount = p.convertJvAmount(enteredAmount, sourceCurrency, targetCurrency)
      if (!Number.isFinite(convertedAmount) || convertedAmount <= 0) return applyFx(withEdited)
      const withSyncedPair = withEdited.map((line) => {
        if (line.id !== targetLine.id) return line
        return targetField === 'debit'
          ? { ...line, debit: String(convertedAmount), credit: '', autoFx: false, autoSync: true }
          : { ...line, credit: String(convertedAmount), debit: '', autoFx: false, autoSync: true }
      })
      return applyFx(withSyncedPair)
    })
  }, [isExchangeLine])

  const resolveJvLineAccount = useCallback((lineId, value, label = '') => {
    const p = propsRef.current
    const resolvedId = resolveAccountIdFromInput(value, p.entryAccountOptions)
    const account = resolvedId ? p.entryAccountOptions.find((a) => String(a._id) === String(resolvedId)) : null
    const resolvedLabel = account ? accountLookupText(account) : label
    p.setJvLines((prev) => {
      const withResolved = prev.map((line) => (
        line.id !== lineId
          ? line
          : { ...line, accountId: resolvedId || '', accountInput: resolvedLabel || '', autoFx: false, autoSync: false }
      ))
      return applyBankJvExchangeBalancing(withResolved, bankBalanceCtx())
    })
  }, [])

  const getJvValidation = useCallback((lines) => {
    const p = propsRef.current
    return validateJvLines({
      lines,
      jvMode: p.jvMode,
      jvHeader: p.jvHeader,
      baseCurrencyCode: p.baseCurrencyCode,
      inventoryTenantKey: p.inventoryTenantKey,
      inferJvAccountCurrency: p.inferJvAccountCurrency,
      convertJvAmount: p.convertJvAmount,
      isExchangeLine,
    })
  }, [isExchangeLine])

  const addJvLine = useCallback(() => {
    const p = propsRef.current
    p.setJvLines((prev) => [...prev, emptyJvLine(p.nextJvLineId)])
    p.setNextJvLineId((n) => n + 1)
  }, [])

  const removeJvLine = useCallback((id) => {
    propsRef.current.setJvLines((prev) => prev.filter((l) => l.id !== id))
  }, [])

  const handleJvLineKeyDown = useCallback((e, idx) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const p = propsRef.current
      if (idx === p.jvLines.length - 1) {
        p.setJvLines((prev) => [...prev, emptyJvLine(p.nextJvLineId)])
        p.setNextJvLineId((n) => n + 1)
      }
    }
  }, [])

  const handleJvAccountKeyDown = useCallback((e, idx) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const p = propsRef.current
      if (idx === p.jvLines.length - 1) {
        p.setJvLines((prev) => [...prev, emptyJvLine(p.nextJvLineId)])
        p.setNextJvLineId((n) => n + 1)
      }
    }
  }, [])

  const resetJvModalChrome = useCallback(() => {
    const p = propsRef.current
    p.setJvModalOffset({ x: 0, y: 0 })
    p.setJvModalDrag({ active: false, pointerX: 0, pointerY: 0, startX: 0, startY: 0 })
    p.setJvModalResize({
      active: false,
      pointerX: 0,
      pointerY: 0,
      startW: p.JV_MODAL_DEFAULT_SIZE.width,
      startH: p.JV_MODAL_DEFAULT_SIZE.height,
    })
    p.setJvModalSize(p.JV_MODAL_DEFAULT_SIZE)
  }, [])

  const resetJvForm = useCallback(async (mode = 'journal') => {
    const p = propsRef.current
    p.setJvMode(mode)
    p.setJvLines([emptyJvLine(1), emptyJvLine(2)])
    p.setNextJvLineId(3)
    p.setJvEditEntryIds([])
    p.setJvReadOnly(false)
    let docNo = p.buildJvDocNo(mode)
    const refType = resolveJvModeMeta(mode).referenceType
    try {
      if (p.token) {
        const data = await p.erpAccountingAPI.getNextJvDocNo(p.token, refType)
        if (data?.success && data.docNo) docNo = data.docNo
      }
    } catch (_) { /* keep client-side sequence */ }
    p.setJvHeader({
      docNo,
      date: new Date().toISOString().slice(0, 10),
      narration: '',
      currency: p.baseCurrencyCode,
    })
  }, [])

  const applyJvEntriesToModal = useCallback((entries, seedEntry, { readOnly = false, fallbackDocNo = '' } = {}) => {
    const p = propsRef.current
    const entry = seedEntry || entries?.[0]
    if (!entry) return false
    const rawDesc = String(entry.description || '')
    const docNoHead = (rawDesc.includes(' — ') ? rawDesc.split(' — ') : rawDesc.split(' - '))[0]?.trim() || ''
    const docNo = docNoHead || fallbackDocNo
    const entryMode = String(entry?.referenceType || '').toLowerCase() === 'bank_jv' ? 'bank_jv' : 'journal'
    const entryId = String(entry?._id || '').trim()

    let editableEntries = filterJvEditableEntries(entries || [], entry, entryMode)
    if (!editableEntries.length && Array.isArray(entries) && entries.length) {
      editableEntries = entries.filter((e) => {
        const refType = String(e?.referenceType || '').toLowerCase()
        return refType === entryMode || (!refType && e?._id)
      })
    }
    if (!editableEntries.length || !editableEntries.some((e) => e?._id && (e?.debitAccountId || e?.creditAccountId))) {
      const label = docNo || entryId || 'this journal'
      p.setError(`Could not open ${label}. Try Open from the Journal list.`)
      setJvError(`Could not open ${label}.`)
      return false
    }

    const seed = editableEntries.find((e) => e?._id) || editableEntries[0] || entry
    const reconstructed = reconstructJvEditLines(editableEntries, seed, {
      baseCurrencyCode: p.baseCurrencyCode,
      normalizeJvCurrencyCode,
      convertJvAmount: p.convertJvAmount,
      inferJvAccountCurrency: p.inferJvAccountCurrency,
    })
    p.setJvMode(reconstructed.entryMode)
    p.setJvEditEntryIds(reconstructed.jvEditEntryIds)
    p.setJvLines(reconstructed.lines)
    p.setNextJvLineId(reconstructed.nextJvLineId)
    p.setJvHeader({
      docNo: reconstructed.headerDocNo || docNo,
      date: reconstructed.entryDate,
      narration: reconstructed.narration,
      currency: reconstructed.headerCurrency,
    })
    p.setJvReadOnly(readOnly)
    resetJvModalChrome()
    p.setShowLedgerForm(true)
    return true
  }, [resetJvModalChrome])

  const loadJvFromEntry = useCallback(async (entry, { readOnly = false, prefetchedEntries = null } = {}) => {
    const p = propsRef.current
    const rawDesc = String(entry.description || '')
    const docNoHead = (rawDesc.includes(' — ') ? rawDesc.split(' — ') : rawDesc.split(' - '))[0]?.trim() || ''
    const docNo = docNoHead
    const compactDoc = String(docNo || '').replace(/\s+/g, '')
    const hasDocPrefix = /^(jv|bnkjv|bankjv)[/-]/i.test(compactDoc)
      || /^(jv|bnkjv)[/-]/i.test(String(docNo || ''))
    const entryMode = String(entry?.referenceType || '').toLowerCase() === 'bank_jv' ? 'bank_jv' : 'journal'
    const refTypeFilter = entryMode
    const entryId = String(entry?._id || '').trim()

    const prefetched = Array.isArray(prefetchedEntries) ? prefetchedEntries.filter((row) => row?._id) : []
    const prefetchedReady = prefetched.some((e) => e?.debitAccountId || e?.creditAccountId)
    if (prefetchedReady) {
      return applyJvEntriesToModal(prefetched, entry, { readOnly, fallbackDocNo: docNo })
    }

    let docMatchedEntries = entryId ? [entry] : []
    try {
      const batchId = entry.referenceId ? String(entry.referenceId).trim() : ''
      if (batchId && /^[a-fA-F0-9]{24}$/.test(batchId)) {
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          referenceType: refTypeFilter,
          referenceId: batchId,
          limit: 300,
          page: 1,
        })
        if (Array.isArray(data?.entries) && data.entries.length) {
          docMatchedEntries = data.entries
        }
      } else if (entryId && /^[a-fA-F0-9]{24}$/.test(entryId) && !entry?.debitAccountId) {
        // Notification deep-link may only have the ledger row id — hydrate full posting(s).
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          entryId,
          limit: 5,
          page: 1,
        })
        const hit = Array.isArray(data?.entries)
          ? data.entries.find((row) => String(row?._id) === entryId) || data.entries[0]
          : null
        if (hit) {
          const refId = String(hit.referenceId || '').trim()
          const hitMode = String(hit.referenceType || refTypeFilter).toLowerCase() === 'bank_jv' ? 'bank_jv' : 'journal'
          if (refId && /^[a-fA-F0-9]{24}$/.test(refId)) {
            const batch = await p.erpAccountingAPI.getLedger(p.token, {
              referenceType: hitMode,
              referenceId: refId,
              limit: 300,
              page: 1,
            })
            docMatchedEntries = Array.isArray(batch?.entries) && batch.entries.length ? batch.entries : [hit]
          } else {
            docMatchedEntries = [hit]
          }
        }
      } else if (docNo && hasDocPrefix) {
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          referenceType: refTypeFilter,
          docNoPrefix: docNo,
          limit: 300,
          page: 1,
        })
        if (Array.isArray(data?.entries) && data.entries.length) {
          docMatchedEntries = data.entries
        } else {
          // Fallback: free-text search by voucher number (older rows / formatting drift).
          const searched = await p.erpAccountingAPI.getLedger(p.token, {
            referenceType: refTypeFilter,
            search: docNo,
            limit: 100,
            page: 1,
          })
          const rows = Array.isArray(searched?.entries) ? searched.entries : []
          const matched = rows.filter((row) => {
            const head = String(row?.description || '').split(/\s+[—\-]\s+/)[0]?.trim() || ''
            return head.toLowerCase() === String(docNo).toLowerCase()
              || String(row?.description || '').toLowerCase().startsWith(String(docNo).toLowerCase())
          })
          if (matched.length) docMatchedEntries = matched
        }
      }
    } catch (e) {
      p.setError(e.response?.data?.message || (readOnly ? 'Failed to load JV lines' : 'Failed to load JV lines for editing'))
      setJvError(e.response?.data?.message || (readOnly ? 'Failed to load JV lines' : 'Failed to load JV lines for editing'))
      return false
    }

    return applyJvEntriesToModal(docMatchedEntries, entry, { readOnly, fallbackDocNo: docNo })
  }, [applyJvEntriesToModal])

  const handleOpenJv = useCallback(async (entry) => {
    return loadJvFromEntry(entry, { readOnly: true })
  }, [loadJvFromEntry])

  /**
   * Notification bell deep-link: open VIEW JV as fast as possible.
   * Prefer already-loaded ledger rows (no network), else one targeted fetch.
   */
  const openJvFromBellJump = useCallback(async (jump = {}) => {
    const p = propsRef.current
    const docNo = String(jump.docNo || '').trim()
    const ledgerId = String(jump.ledgerId || '').trim()
    const referenceId = String(jump.referenceId || '').trim()
    const mode = String(jump.referenceType || '').toLowerCase() === 'bank_jv' ? 'bank_jv' : 'journal'
    const targetAmount = Number(jump.amount)
    const collectCachedLedgerRows = () => {
      const byId = new Map()
      const pushAll = (rows) => {
        for (const row of rows || []) {
          const id = String(row?._id || '')
          if (id) byId.set(id, row)
        }
      }
      pushAll(p.ledger)
      // Shared journal cache from Ledger tab load — same key shape as useErpLedger.
      pushAll(peekSharedLedgerPage(defaultLedgerQuery())?.entries)
      return [...byId.values()]
    }
    const cachedLedger = collectCachedLedgerRows()

    const pickBest = (rows = []) => {
      const list = Array.isArray(rows) ? rows.filter((row) => row?._id) : []
      if (!list.length) return null
      if (Number.isFinite(targetAmount) && targetAmount > 0) {
        const scored = [...list].sort((a, b) => (
          Math.abs(Number(a.amount || 0) - targetAmount) - Math.abs(Number(b.amount || 0) - targetAmount)
        ))
        return scored[0]
      }
      return list[0]
    }

    const matchDocHead = (row) => {
      if (!docNo) return false
      const head = String(row?.description || '').split(/\s+[—–\-]\s+/)[0]?.trim() || ''
      return head.toLowerCase() === docNo.toLowerCase()
        || String(row?.description || '').toLowerCase().startsWith(docNo.toLowerCase())
    }

    const resolveFromCache = () => {
      let rows = []
      if (referenceId && /^[a-fA-F0-9]{24}$/.test(referenceId)) {
        rows = cachedLedger.filter((row) => String(row?.referenceId || '') === referenceId)
      }
      if (!rows.length && ledgerId && /^[a-fA-F0-9]{24}$/.test(ledgerId)) {
        const hit = cachedLedger.find((row) => String(row?._id || '') === ledgerId)
        if (hit) {
          const refId = String(hit.referenceId || '').trim()
          rows = refId
            ? cachedLedger.filter((row) => String(row?.referenceId || '') === refId)
            : [hit]
        }
      }
      if (!rows.length && docNo) {
        rows = cachedLedger.filter(matchDocHead)
        if (Number.isFinite(targetAmount) && targetAmount > 0 && rows.length > 1) {
          const byRef = new Map()
          for (const row of rows) {
            const key = String(row.referenceId || row._id)
            if (!byRef.has(key)) byRef.set(key, [])
            byRef.get(key).push(row)
          }
          let best = null
          let bestDiff = Infinity
          for (const group of byRef.values()) {
            const amt = Number(group[0]?.amount || 0)
            const diff = Math.abs(amt - targetAmount)
            if (diff < bestDiff) {
              bestDiff = diff
              best = group
            }
          }
          if (best) rows = best
        }
      }
      // Prefer rows that already have account refs (ready to paint). Fall back to any id match.
      const withAccounts = rows.filter((row) => row?._id && (row?.debitAccountId || row?.creditAccountId))
      if (withAccounts.length) return withAccounts
      return rows.filter((row) => row?._id)
    }

    // Paint modal shell immediately so the click feels instant.
    p.setJvMode(mode)
    p.setJvReadOnly(true)
    p.setJvEditEntryIds([])
    p.setJvLines([emptyJvLine(1), emptyJvLine(2)])
    p.setNextJvLineId(3)
    p.setJvHeader({
      docNo: docNo || '…',
      date: new Date().toISOString().slice(0, 10),
      narration: 'Loading…',
      currency: p.baseCurrencyCode || 'USD',
    })
    resetJvModalChrome()
    p.setShowLedgerForm(true)

    try {
      const cached = resolveFromCache()
      if (cached.length) {
        return applyJvEntriesToModal(cached, pickBest(cached), { readOnly: true, fallbackDocNo: docNo })
      }

      // One targeted network round-trip (prefer docNo — what bell rows usually have).
      let entries = []
      if (docNo) {
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          referenceType: mode,
          docNoPrefix: docNo,
          limit: 50,
          page: 1,
        })
        entries = Array.isArray(data?.entries) ? data.entries : []
        if (!entries.length && mode === 'journal') {
          const alt = await p.erpAccountingAPI.getLedger(p.token, {
            referenceType: 'bank_jv',
            docNoPrefix: docNo,
            limit: 50,
            page: 1,
          })
          entries = Array.isArray(alt?.entries) ? alt.entries : []
        }
      } else if (referenceId && /^[a-fA-F0-9]{24}$/.test(referenceId)) {
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          referenceType: mode,
          referenceId,
          limit: 50,
          page: 1,
        })
        entries = Array.isArray(data?.entries) ? data.entries : []
      } else if (ledgerId && /^[a-fA-F0-9]{24}$/.test(ledgerId)) {
        const data = await p.erpAccountingAPI.getLedger(p.token, {
          entryId: ledgerId,
          limit: 5,
          page: 1,
        })
        const hit = Array.isArray(data?.entries) ? data.entries[0] : null
        if (hit) {
          const refId = String(hit.referenceId || '').trim()
          if (refId && /^[a-fA-F0-9]{24}$/.test(refId)) {
            const batch = await p.erpAccountingAPI.getLedger(p.token, {
              referenceType: String(hit.referenceType || mode).toLowerCase() === 'bank_jv' ? 'bank_jv' : 'journal',
              referenceId: refId,
              limit: 50,
              page: 1,
            })
            entries = Array.isArray(batch?.entries) && batch.entries.length ? batch.entries : [hit]
          } else {
            entries = [hit]
          }
        }
      }

      if (Number.isFinite(targetAmount) && targetAmount > 0 && entries.length > 1) {
        const seed = pickBest(entries)
        const refId = String(seed?.referenceId || '').trim()
        if (refId) {
          entries = entries.filter((row) => String(row?.referenceId || '') === refId)
        } else {
          entries = [seed]
        }
      }

      const seed = pickBest(entries)
      if (!seed) {
        const label = docNo || ledgerId || 'journal voucher'
        p.setShowLedgerForm(false)
        p.setError(`Could not open ${label} from notification`)
        setJvError(`Could not open ${label}`)
        return false
      }
      return applyJvEntriesToModal(entries, seed, { readOnly: true, fallbackDocNo: docNo })
    } catch (e) {
      p.setShowLedgerForm(false)
      p.setError(e?.response?.data?.message || 'Failed to open journal voucher from notification')
      setJvError(e?.response?.data?.message || 'Failed to open journal voucher from notification')
      return false
    }
  }, [applyJvEntriesToModal, resetJvModalChrome])

  const handleEditJv = useCallback(async (entry) => {
    await loadJvFromEntry(entry, { readOnly: false })
  }, [loadJvFromEntry])

  const closeJvModal = useCallback(() => {
    const p = propsRef.current
    p.setShowLedgerForm(false)
    setJvError('')
    void resetJvForm(p.ledgerVoucherTab)
    resetJvModalChrome()
  }, [resetJvForm, resetJvModalChrome])

  const openJvModal = useCallback(async (mode) => {
    const p = propsRef.current
    setJvError('')
    await resetJvForm(mode ?? p.ledgerVoucherTab)
    resetJvModalChrome()
    p.setShowLedgerForm(true)
  }, [resetJvForm, resetJvModalChrome])

  const switchJvMode = useCallback(async (mode) => {
    const p = propsRef.current
    if (p.jvEditEntryIds.length > 0 || p.jvReadOnly) return
    p.setJvMode(mode)
    let docNo = p.buildJvDocNo(mode)
    try {
      if (p.token) {
        const data = await p.erpAccountingAPI.getNextJvDocNo(p.token, resolveJvModeMeta(mode).referenceType)
        if (data?.success && data.docNo) docNo = data.docNo
      }
    } catch (_) { /* keep client fallback */ }
    p.setJvHeader((prev) => ({ ...prev, docNo }))
  }, [])

  const handleRepairJvFxPreview = useCallback(async () => {
    const p = propsRef.current
    if (!p.canCloseLedgerPeriod || !p.token) return
    p.setSaving(true)
    try {
      const data = await p.erpAccountingAPI.repairJvFxPreview(p.token, { mode: 'coa' })
      const msg = `Preview: ${data.updated} postings would update (${data.candidateRows} base+1 candidates). Skipped line-events: ${data.skipped}.`
      p.showNotification(msg)
      if (Array.isArray(data.skipSamples) && data.skipSamples.length) {
        console.info('[repairJvFx preview skip samples]', data.skipSamples)
      }
      p.setError('')
    } catch (e) {
      p.setError(e.response?.data?.message || 'JV FX repair preview failed')
    } finally {
      p.setSaving(false)
    }
  }, [])

  const handleRepairJvFxApply = useCallback(async () => {
    const p = propsRef.current
    if (!p.canCloseLedgerPeriod || !p.token) return
    const reason = window.prompt('Maintenance reason (min 8 characters)', 'JV ledger backfill store UZS and FX rate')
    if (!reason || String(reason).trim().length < 8) {
      p.showNotification('Apply cancelled: reason must be at least 8 characters.')
      return
    }
    const confirmToken = window.prompt('Enter server DESTRUCTIVE_ADMIN_CONFIRM_TOKEN (production also needs ENABLE_DESTRUCTIVE_ADMIN_API=true)')
    if (!confirmToken?.trim()) {
      p.showNotification('Apply cancelled.')
      return
    }
    p.setSaving(true)
    try {
      const data = await p.erpAccountingAPI.repairJvFxApply(p.token, {
        mode: 'coa',
        confirmToken: String(confirmToken).trim(),
        reason: String(reason).trim(),
      })
      p.showNotification(data.message || `Updated ${data.updated} ledger postings`)
      p.setError('')
      await p.loadLedger()
    } catch (e) {
      p.setError(e.response?.data?.message || 'JV FX repair apply failed')
    } finally {
      p.setSaving(false)
    }
  }, [])

  const handleSaveMultiLineJV = useCallback(async () => {
    const p = propsRef.current
    if (saveInFlightRef.current) return

    const validation = getJvValidation(p.jvLines)
    if (validation.hasLineIssues) {
      const firstLineIssue = Object.values(validation.lineIssuesById)[0]
      const msg = firstLineIssue || 'Please fix JV row errors before saving'
      setJvError(msg)
      p.setError(msg)
      return
    }
    if (!validation.activeLines.length) {
      const msg = 'Add at least one debit row and one credit row'
      setJvError(msg)
      p.setError(msg)
      return
    }
    if (!validation.isBalanced) {
      const msg = 'Debit and Credit totals are not balanced'
      setJvError(msg)
      p.setError(msg)
      return
    }
    const allocation = allocateJvLedgerEntries(validation.activeLines, {
      jvLines: p.jvLines,
      useRawJvLineAmountsForSave: validation.useRawJvLineAmountsForSave,
      amountCurrencyCode: validation.useRawJvLineAmountsForSave
        ? (p.jvHeader?.currency || '')
        : '',
    })
    if (allocation.error) {
      setJvError(allocation.error)
      p.setError(allocation.error)
      return
    }
    const entries = allocation.entries
    const isEdit = p.jvEditEntryIds.length > 0

    let headerForSave = { ...p.jvHeader }
    if (!isEdit) {
      const freshDocNo = await refreshJvDocNo()
      if (freshDocNo) {
        headerForSave = { ...headerForSave, docNo: freshDocNo }
        p.setJvHeader((prev) => ({ ...prev, docNo: freshDocNo }))
      }
    }

    const jvGroupId = makeJvGroupObjectId()
    const built = buildJvPostingPayloads({
      entries,
      jvHeader: headerForSave,
      baseCurrencyCode: p.baseCurrencyCode,
      currencies: p.currencies,
      jvMode: p.jvMode,
      jvGroupId,
      normalizeJvCurrencyCode,
      strictUseDocCurrency: Boolean(validation.useDocCurrency),
    })
    if (built.error) {
      setJvError(built.error)
      p.setError(built.error)
      return
    }

    saveInFlightRef.current = true
    p.setSaving(true)
    setJvError('')
    p.setError('')

    const replaceEntryIds = isEdit ? [...p.jvEditEntryIds] : []
    const runSave = async (postings) => postJournalVoucherBatch(postings, replaceEntryIds)

    try {
      let batchResult
      try {
        batchResult = await runSave(toBatchPostings(built.payloads))
      } catch (e) {
        if (e?.response?.status === 409 && !isEdit) {
          const bumpedDocNo = await refreshJvDocNo()
          const retryHeader = { ...headerForSave, docNo: bumpedDocNo || headerForSave.docNo }
          p.setJvHeader((prev) => ({ ...prev, docNo: retryHeader.docNo }))
          const rebuilt = buildJvPostingPayloads({
            entries,
            jvHeader: retryHeader,
            baseCurrencyCode: p.baseCurrencyCode,
            currencies: p.currencies,
            jvMode: p.jvMode,
            jvGroupId: makeJvGroupObjectId(),
            normalizeJvCurrencyCode,
            strictUseDocCurrency: Boolean(validation.useDocCurrency),
          })
          if (rebuilt.error) throw e
          batchResult = await runSave(toBatchPostings(rebuilt.payloads))
        } else {
          throw e
        }
      }

      const isBankJV = p.jvMode === 'bank_jv'
      const voucherLabel = isBankJV ? 'Bank JV' : 'Journal Voucher'
      const n = Number(batchResult?.count || built.payloads.length)
      closeJvModal()
      await Promise.all([p.loadLedger(), p.loadDashboard()])
      p.showNotification(isEdit
        ? `✅ ${voucherLabel} updated — ${n} entr${n === 1 ? 'y' : 'ies'} reposted`
        : `✅ ${voucherLabel} saved — ${n} entr${n === 1 ? 'y' : 'ies'} posted`)
    } catch (e) {
      const msg = extractJvSaveError(e)
      setJvError(msg)
      p.setError(msg)
    } finally {
      saveInFlightRef.current = false
      p.setSaving(false)
    }
  }, [getJvValidation, closeJvModal])

  const handlePrintJvVoucher = useCallback(async () => {
    const p = propsRef.current
    const validation = getJvValidation(p.jvLines)
    const modeMeta = resolveJvModeMeta(p.jvMode)
    const logoMarkup = await p.buildBrandingLogoTag(p.branding, 'margin-left:auto;')
    const body = buildJvPrintHtml({
      validation,
      jvLines: p.jvLines,
      jvHeader: p.jvHeader,
      modeMeta,
      branding: p.branding,
      defaultCompanyName: p.defaultCompanyName,
      baseCurrencyCode: p.baseCurrencyCode,
      preparedBy: p.user?.name || '',
      logoMarkup,
      getJvAccountById,
    })
    p.openPrintWindow(modeMeta.badge, body)
    p.showNotification('JV print layout opened')
  }, [getJvValidation])

  return {
    jvError,
    setJvError,
    updateJvLine,
    resolveJvLineAccount,
    getJvValidation,
    addJvLine,
    removeJvLine,
    handleJvLineKeyDown,
    handleJvAccountKeyDown,
    resetJvForm,
    loadJvFromEntry,
    handleOpenJv,
    openJvFromBellJump,
    handleEditJv,
    closeJvModal,
    openJvModal,
    switchJvMode,
    handleRepairJvFxPreview,
    handleRepairJvFxApply,
    handleSaveMultiLineJV,
    handlePrintJvVoucher,
    getJvAccountById,
    isExchangeLine,
  }
}
