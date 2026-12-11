import { Fragment, useEffect, useMemo, useState } from 'react'
import erpAccountingAPI from '../../../../api/erp-accounting'
import {
  GOLD_ALLOY_KARAT_RECIPES,
  addAlloyLineByKey,
  addAvailableFinishedStockToMixLines,
  appendAvailableWashExtrasToMixLines,
  ALLOY_METAL_LOSS_MAPPING_TYPE,
  buildAlloyMixPayload,
  buildAlloyInputStockOptions,
  buildAlloyInputStockOptionsForLine,
  buildAlloyStockOptions,
  buildAvailableStockWashMix,
  createAvailableWashExtraRow,
  alloyPercentToPurityFraction,
  buildAlloyLinesForFinishedGrossUpdate,
  buildAlloyLinesFromPostedMix,
  buildAlloyMixReasonBase,
  buildFinishedUpdateFormFromPosted,
  buildPostedAlloyMixListFromMovements,
  mergePostedMixWithFloorJob,
  groupPostedAlloyMixes,
  injectLinkedMixVersionsFromFloor,
  computeAlloyMetalLoss,
  computeAlloyMixShare,
  computeAlloyPure,
  computeCalculatedGrossFromGoldWeight,
  createBlankAlloyMixLines,
  findFinishedAlloyProductHint,
  inferKaratFromFinishedAlloyOption,
  listAvailableAlloyLineTemplates,
  listAvailableFinishedAlloyStock,
  listFinishedAlloyOptionsForKarat,
  displayAlloyMixBatchNo,
  indexAlloyMixJobsByReasonAndMixCode,
  resolveAlloyMixJobForPostedRow,
  normalizeAlloyMixBatchNo,
  normalizeAlloyPurity,
  patchInventoryCategoryPurity,
  rebalanceAlloyUpdateLinesAfterShareChange,
  removeAlloyExtraLine,
  resolveAlloyUpdateOriginalGross,
  resolveKaratRecipe,
  formatAlloyGramsDisplay,
  roundAlloyGrams,
  suggestAvailableStockAddGross,
  suggestNextAlloyMixBatchNo,
  summarizeAlloyLines,
  validateAlloyMixPost,
} from '../goldAlloyCalculator'


const fieldStyle = {
  width: '100%',
  padding: '0.45rem 0.55rem',
  borderRadius: '0.4rem',
  border: '1px solid #D1D5DB',
  fontSize: '0.88rem',
  background: '#FFFFFF',
}

const labelStyle = {
  display: 'block',
  fontSize: '0.75rem',
  fontWeight: 700,
  color: '#475569',
  marginBottom: '0.28rem',
}

const secondaryBtnStyle = {
  padding: '0.4rem 0.7rem',
  borderRadius: '0.4rem',
  border: '1px solid #D1D5DB',
  background: '#FFFFFF',
  fontWeight: 700,
  fontSize: '0.8rem',
  cursor: 'pointer',
  color: '#334155',
}

function formatAlloyMetalLoss(value) {
  const n = Number(value) || 0
  if (Math.abs(n) < 0.00005) return '0'
  // Keep up to 4 dp (e.g. −0.694) — do not cut to 2 like Ops used to.
  const abs = formatAlloyGramsDisplay(Math.abs(n), { maxDigits: 4, minDigits: 0 })
  return n < 0 ? `-${abs}` : `+${abs}`
}

export default function ERPGoldAlloyTab({
  activeTab,
  C = {},
  inventoryProducts = [],
  mappings = [],
  loadInventory,
  token,
  tenantKey = '',
  showNotification,
  setError,
}) {
  const [karat, setKarat] = useState('')
  const [goldRatio, setGoldRatio] = useState('')
  const [alloyRatio, setAlloyRatio] = useState('')
  const [goldInput, setGoldInput] = useState('')
  const [targetGross, setTargetGross] = useState('')
  const [lines, setLines] = useState(() => createBlankAlloyMixLines())
  const [finishedProductId, setFinishedProductId] = useState('')
  const [posting, setPosting] = useState(false)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [newMixOpen, setNewMixOpen] = useState(false)
  const [postedMixes, setPostedMixes] = useState([])
  const [postedMixesLoading, setPostedMixesLoading] = useState(false)
  const [expandedMixGroups, setExpandedMixGroups] = useState({})
  const [mixActionId, setMixActionId] = useState('')
  const [updateOpen, setUpdateOpen] = useState(false)
  const [updatePosted, setUpdatePosted] = useState(null)
  const [updateFinishedGross, setUpdateFinishedGross] = useState('')
  const [updateFinishedPurityPct, setUpdateFinishedPurityPct] = useState('')
  const [updateOriginalFinishedGross, setUpdateOriginalFinishedGross] = useState(0)
  const [updateMetalLines, setUpdateMetalLines] = useState([])
  const [updating, setUpdating] = useState(false)
  const [editingPosted, setEditingPosted] = useState(null)
  /** Shared New/Edit/View dialog: same form shell; view = read-only selects. */
  const [mixFormMode, setMixFormMode] = useState('new')
  /** Editable BMG batch on New/Edit mix dialog (e.g. BMG-0001). */
  const [batchNo, setBatchNo] = useState('')
  /** New mix dialog tabs: calc form vs finished-alloy available stock. */
  const [newMixTab, setNewMixTab] = useState('mix')
  /** Optional override grams when adding/posting from Available stock (keyed by product id). */
  const [availableStockGrossById, setAvailableStockGrossById] = useState({})
  /** Optional metals (cadmium…) to include with Balance when posting from Available stock. */
  const [availableWashExtras, setAvailableWashExtras] = useState([])
  /** Floor/Ops mix jobs keyed by ERP reasonBase (Update Mix / vault). */
  const [mixJobsByReason, setMixJobsByReason] = useState({})
  /** Same jobs keyed by BMG batch (fallback when ledger reason drifts from reasonBase). */
  const [mixJobsByMixCode, setMixJobsByMixCode] = useState({})
  /** All mix codes (incl. archived) — used to suggest next Batch No. */
  const [mixJobCodes, setMixJobCodes] = useState([])
  const postingEnabled = String(tenantKey || '').toLowerCase() === 'mg'

  useEffect(() => {
    if (activeTab !== 'gold-alloy' || !token || typeof loadInventory !== 'function') return
    Promise.resolve(loadInventory()).catch(() => {})
  }, [activeTab, token, loadInventory])

  const applyMixJobs = (jobs = []) => {
    const { byReason, byMixCode } = indexAlloyMixJobsByReasonAndMixCode(jobs)
    const codes = []
    for (const job of jobs || []) {
      const code = String(job.mixCode || '').trim().toUpperCase()
      if (code) codes.push(code)
    }
    setMixJobsByReason(byReason)
    setMixJobsByMixCode(byMixCode)
    setMixJobCodes(codes)
    return { byReason, byMixCode }
  }

  const enrichPostedWithFloorJobs = (rows = [], jobsByReason = {}, jobsByMixCode = {}) => {
    const enriched = (Array.isArray(rows) ? rows : []).map((row) => {
      const job = resolveAlloyMixJobForPostedRow(row, jobsByReason, jobsByMixCode)
      const merged = mergePostedMixWithFloorJob(row, job)
      if (!job) return merged
      const jobLoss = Number(job.metalLossGross)
      return {
        ...merged,
        mixCode: displayAlloyMixBatchNo(merged.mixCode || job.mixCode || '') || merged.mixCode || job.mixCode || '',
        batchNumber: displayAlloyMixBatchNo(merged.batchNumber || job.batchNumber || job.mixCode || '')
          || merged.batchNumber
          || job.batchNumber
          || job.mixCode
          || '',
        // Floor/Updated Mix loss when ledger has no Posted→Updated pair yet.
        // Linked original rows hide this again in the table via isOriginalInLinkedGroup.
        metalLossGross: Number.isFinite(jobLoss) && jobLoss > 0
          ? jobLoss
          : (merged.metalLossGross ?? null),
      }
    })
    // Restore Show/Hide linked Posted → Updated Mix rows after Metal Out path.
    return injectLinkedMixVersionsFromFloor(enriched, jobsByReason)
  }

  const reloadPostedMixes = async () => {
    if (!token) return
    setPostedMixesLoading(true)
    try {
      // includeDeleted so prior Posted rows remain after Update reverse+repost.
      const data = await erpAccountingAPI.getStockLedger(token, {
        includeDeleted: 1,
        alloyOnly: 1,
        limit: 200,
      })
      const jobsData = postingEnabled
        ? await erpAccountingAPI.listAlloyMixJobs(token, { includeClosed: true }).catch(() => ({ jobs: [] }))
        : { jobs: [] }
      const { byReason, byMixCode } = applyMixJobs(jobsData?.jobs || [])
      setPostedMixes(enrichPostedWithFloorJobs(
        buildPostedAlloyMixListFromMovements(data?.movements || []),
        byReason,
        byMixCode,
      ))
    } catch {
      setPostedMixes([])
    } finally {
      setPostedMixesLoading(false)
    }
  }

  useEffect(() => {
    if (activeTab !== 'gold-alloy' || !token) return
    let cancelled = false
    setPostedMixesLoading(true)
    Promise.all([
      erpAccountingAPI.getStockLedger(token, {
        includeDeleted: 1,
        alloyOnly: 1,
        limit: 200,
      }),
      postingEnabled
        ? erpAccountingAPI.listAlloyMixJobs(token, { includeClosed: true }).catch(() => ({ jobs: [] }))
        : Promise.resolve({ jobs: [] }),
    ])
      .then(([data, jobsData]) => {
        if (cancelled) return
        const { byReason, byMixCode } = applyMixJobs(jobsData?.jobs || [])
        setPostedMixes(enrichPostedWithFloorJobs(
          buildPostedAlloyMixListFromMovements(data?.movements || []),
          byReason,
          byMixCode,
        ))
      })
      .catch(() => {
        if (!cancelled) {
          setPostedMixes([])
          setMixJobsByReason({})
          setMixJobsByMixCode({})
          setMixJobCodes([])
        }
      })
      .finally(() => {
        if (!cancelled) setPostedMixesLoading(false)
      })
    return () => { cancelled = true }
  }, [activeTab, token, postingEnabled])

  const stockOptions = useMemo(
    () => buildAlloyStockOptions(inventoryProducts),
    [inventoryProducts],
  )

  const postedMixGroups = useMemo(
    () => groupPostedAlloyMixes(postedMixes),
    [postedMixes],
  )

  const finishedOptions = useMemo(
    () => listFinishedAlloyOptionsForKarat(karat, stockOptions),
    [karat, stockOptions],
  )

  const availableFinishedStock = useMemo(
    () => listAvailableFinishedAlloyStock(stockOptions, { karat }),
    [stockOptions, karat],
  )

  /** Cadmium / silver / copper… for Available stock wash (not finished Balance / alloyed / bare NK alloy). */
  const availableWashMetalOptions = useMemo(() => {
    const excludeIds = availableFinishedStock.map((row) => row.id)
    return buildAlloyInputStockOptions(stockOptions, { excludeIds }).filter((row) => {
      const text = `${row.mainStock || ''} ${row.name || ''}`.toLowerCase()
      if (/balance/.test(text) && /alloy/.test(text)) return false
      if (/\d+\s*k/.test(text) && /alloy/.test(text)) return false
      if (/alloyed/.test(text)) return false
      return true
    })
  }, [stockOptions, availableFinishedStock])

  // Keep selected finished product aligned with karat (14K → 14K alloy inventory, etc.).
  useEffect(() => {
    if (!karat) return
    const hint = findFinishedAlloyProductHint(karat, stockOptions)
    if (!hint.id) return
    const stillValid = finishedOptions.some((row) => String(row.id) === String(finishedProductId))
    if (!finishedProductId || !stillValid) {
      setFinishedProductId(hint.id)
    }
  }, [karat, stockOptions, finishedOptions, finishedProductId])

  const finishedHint = useMemo(
    () => (karat ? findFinishedAlloyProductHint(karat, stockOptions) : null),
    [karat, stockOptions],
  )

  const summary = useMemo(
    () => summarizeAlloyLines(lines, targetGross),
    [lines, targetGross],
  )

  // Mix calc gross from gold input ÷ karat gold ratio (e.g. 75 @ 18K → 100). Also the post target.
  const calculatedMixGross = useMemo(() => {
    const fromField = computeCalculatedGrossFromGoldWeight(goldInput, goldRatio)
    if (fromField) return fromField
    const goldLine = (lines || []).find((line) => line.role === 'gold')
    return computeCalculatedGrossFromGoldWeight(goldLine?.gross, goldRatio)
  }, [goldInput, lines, goldRatio])

  // Current (latest, not replaced) posted row shows live product on hand; history rows keep their step balance.
  const liveOnHandForRow = (row) => {
    if (row?.linkedPrior) return row.finishedQtyAfter
    const live = stockOptions.find((opt) => String(opt.id) === String(row?.finishedProductId || ''))
    const qty = live ? Number(live.quantity) : NaN
    return Number.isFinite(qty) ? qty : row?.finishedQtyAfter
  }

  // While editing a posted mix, credit back its consumed qty for the stock check
  // (reverse will restore that stock before the new post).
  const stockOptionsForPost = useMemo(() => {
    if (!editingPosted) return stockOptions
    const credits = new Map(
      (editingPosted.consumed || []).map((row) => [String(row.itemId || ''), Number(row.gross) || 0]),
    )
    return stockOptions.map((row) => {
      const credit = credits.get(String(row.id)) || 0
      if (!credit) return row
      return { ...row, quantity: Number(row.quantity || 0) + credit }
    })
  }, [stockOptions, editingPosted])

  const postCheck = useMemo(
    () => validateAlloyMixPost({
      karat,
      targetGross,
      lines,
      finishedProductId,
      stockOptions: stockOptionsForPost,
    }),
    [karat, targetGross, lines, finishedProductId, stockOptionsForPost],
  )

  const availableLineTemplates = useMemo(
    () => listAvailableAlloyLineTemplates(lines, { stockOptions }),
    [lines, stockOptions],
  )

  const syncGoldInputToLinesAndTarget = (nextGoldInput, nextGoldRatio = goldRatio) => {
    const goldGross = nextGoldInput
    const calc = computeCalculatedGrossFromGoldWeight(goldGross, nextGoldRatio)
    setGoldInput(nextGoldInput)
    if (calc) setTargetGross(calc)
    else if (nextGoldInput === '' || nextGoldInput == null) setTargetGross('')
    setLines((prev) => prev.map((line) => {
      if (line.role !== 'gold') return line
      const purity = line.purity === '' || line.purity == null ? '1' : line.purity
      return {
        ...line,
        gross: goldGross,
        pure: computeAlloyPure(goldGross, purity),
      }
    }))
  }

  const resetNewMix = () => {
    setKarat('')
    setGoldRatio('')
    setAlloyRatio('')
    setGoldInput('')
    setTargetGross('')
    setLines(createBlankAlloyMixLines())
    setFinishedProductId('')
    setAddMenuOpen(false)
    setEditingPosted(null)
    setMixFormMode('new')
    setBatchNo('')
    setNewMixTab('mix')
    setAvailableStockGrossById({})
    setAvailableWashExtras([])
  }

  const resolveAvailableGross = (option) => {
    const id = String(option?.id || '')
    const typed = availableStockGrossById[id]
    if (typed !== undefined && typed !== '') {
      const n = Number(typed)
      if (Number.isFinite(n) && n > 0) return roundAlloyGrams(Math.min(n, Number(option.onHand || option.quantity || 0)))
    }
    return suggestAvailableStockAddGross({
      onHand: option.onHand || option.quantity,
      lines,
      targetGross,
    })
  }

  /** Add finished-alloy balance (+ optional metals) into the New mix stock table. */
  const addAvailableStockToMix = (option) => {
    if (formLocked) return
    const qty = resolveAvailableGross(option)
    if (!(qty > 0)) {
      if (typeof setError === 'function') setError('Enter a gross weight within on-hand for this available stock')
      return
    }
    const wash = buildAvailableStockWashMix({
      option,
      balanceGross: qty,
      extras: availableWashExtras,
      stockOptions,
    })
    const summaryBefore = summarizeAlloyLines(lines, targetGross)
    const target = Number(targetGross)
    const shortfall = Number.isFinite(target) && target > 0
      ? roundAlloyGrams(target - Number(summaryBefore.totalGross || 0))
      : 0
    setLines((prev) => {
      let next = addAvailableFinishedStockToMixLines(prev, option, { gross: qty })
      next = appendAvailableWashExtrasToMixLines(next, availableWashExtras, stockOptions)
      return next
    })
    if (!(shortfall > 0.00005)) {
      const addGross = wash.targetGross
      const nextTarget = roundAlloyGrams((Number.isFinite(target) && target > 0 ? target : 0) + addGross)
      setTargetGross(String(nextTarget))
    }
    const karatFromStock = option.karat || inferKaratFromFinishedAlloyOption(option)
    if (karatFromStock && !karat) {
      const recipe = resolveKaratRecipe(karatFromStock)
      setKarat(karatFromStock)
      if (recipe) {
        setGoldRatio(recipe.goldRatio)
        setAlloyRatio(recipe.alloyRatio)
      }
    }
    if (!finishedProductId) setFinishedProductId(String(option.id))
    setAvailableWashExtras([])
    setNewMixTab('mix')
    if (typeof showNotification === 'function') {
      const extraN = wash.lines.filter((l) => l.fromAvailableWashExtra).length
      showNotification(
        extraN
          ? `Added ${formatAlloyGramsDisplay(qty)} g ${option.name || 'available stock'} + ${extraN} metal(s) to mix`
          : `Added ${formatAlloyGramsDisplay(qty)} g ${option.name || 'available stock'} to mix`,
        'success',
      )
    }
  }

  /**
   * Post finished-alloy balance as a BMG mix batch (optional metals e.g. cadmium).
   * Balance purity is system-known; extras use their own gross / purity.
   */
  const postAvailableStockAsMix = async (option) => {
    if (formLocked || posting || !postingEnabled) return
    const qty = resolveAvailableGross(option)
    if (!(qty > 0)) {
      if (typeof setError === 'function') setError('Enter a gross weight within on-hand for this available stock')
      return
    }
    const karatFromStock = option.karat || inferKaratFromFinishedAlloyOption(option)
    if (!karatFromStock) {
      if (typeof setError === 'function') setError('Could not detect karat for this finished alloy stock')
      return
    }
    const recipe = resolveKaratRecipe(karatFromStock)
    const wash = buildAvailableStockWashMix({
      option,
      balanceGross: qty,
      extras: availableWashExtras,
      stockOptions,
    })
    const nextLines = wash.lines
    const nextTarget = wash.targetGross
    setKarat(karatFromStock)
    setGoldRatio(recipe ? recipe.goldRatio : '')
    setAlloyRatio(recipe ? recipe.alloyRatio : '')
    setGoldInput('')
    setTargetGross(String(nextTarget))
    setFinishedProductId(String(option.id))
    setLines(nextLines)
    setEditingPosted(null)
    setMixFormMode('new')
    if (!batchNo) setBatchNo(suggestNextAlloyMixBatchNo(mixJobCodes))
    setNewMixTab('mix')
    const payload = buildAlloyMixPayload({
      karat: karatFromStock,
      targetGross: nextTarget,
      finishedProductId: option.id,
      lines: nextLines,
      reuseMixCode: batchNo || suggestNextAlloyMixBatchNo(mixJobCodes),
    })
    const check = validateAlloyMixPost({
      karat: karatFromStock,
      targetGross: nextTarget,
      lines: nextLines,
      finishedProductId: option.id,
      stockOptions,
    })
    if (!check.ok) {
      if (typeof setError === 'function') setError(check.message || 'Cannot post this available stock as a mix')
      return
    }
    setPosting(true)
    try {
      const result = await erpAccountingAPI.postAlloyMix(token, payload)
      if (typeof loadInventory === 'function') await Promise.resolve(loadInventory()).catch(() => {})
      if (typeof reloadPostedMixes === 'function') await Promise.resolve(reloadPostedMixes()).catch(() => {})
      else await reloadPostedMixes?.()
      setNewMixOpen(false)
      resetNewMix()
      if (typeof showNotification === 'function') {
        showNotification(
          `✅ Available stock posted as mix: ${result?.finishedProduct?.name || option.name} +${result?.targetGross || nextTarget} g`,
          'success',
        )
      }
    } catch (err) {
      if (typeof setError === 'function') setError(err?.message || 'Failed to post available stock as mix')
    } finally {
      setPosting(false)
    }
  }

  const hydratePostedMixForm = (posted) => {
    const job = resolveAlloyMixJobForPostedRow(posted, mixJobsByReason, mixJobsByMixCode)
    const recipe = resolveKaratRecipe(posted.karat)
    const nextLines = buildAlloyLinesFromPostedMix(posted)
    const goldLine = nextLines.find((line) => line.role === 'gold')
    const nextGoldInput = goldLine?.gross != null && goldLine.gross !== ''
      ? String(goldLine.gross)
      : ''
    setKarat(posted.karat || '')
    setGoldRatio(recipe ? recipe.goldRatio : '')
    setAlloyRatio(recipe ? recipe.alloyRatio : '')
    setGoldInput(nextGoldInput)
    setTargetGross(
      posted.targetGross != null && posted.targetGross !== ''
        ? String(posted.targetGross)
        : (computeCalculatedGrossFromGoldWeight(nextGoldInput, recipe?.goldRatio) || ''),
    )
    setFinishedProductId(String(posted.finishedProductId || ''))
    setLines(nextLines)
    setEditingPosted(posted)
    const existingBatch = normalizeAlloyMixBatchNo(
      job?.mixCode || posted.mixCode || posted.batchNumber || '',
    )
    setBatchNo(existingBatch || suggestNextAlloyMixBatchNo(mixJobCodes))
  }

  const closeUpdateDialogState = () => {
    setUpdateOpen(false)
    setUpdatePosted(null)
    setUpdateFinishedGross('')
    setUpdateFinishedPurityPct('')
    setUpdateOriginalFinishedGross(0)
    setUpdateMetalLines([])
  }

  const closeNewMixDialog = () => {
    if (posting) return
    resetNewMix()
    setNewMixOpen(false)
  }

  const openNewMixDialog = () => {
    if (!postingEnabled) {
      if (typeof setError === 'function') setError('Gold alloy posting is MG-only')
      return
    }
    if (updateOpen) closeUpdateDialogState()
    resetNewMix()
    setMixFormMode('new')
    setBatchNo(suggestNextAlloyMixBatchNo(mixJobCodes))
    setNewMixOpen(true)
  }

  const openEditPostedMix = (posted) => {
    if (!postingEnabled) {
      if (typeof setError === 'function') setError('Gold alloy posting is MG-only')
      return
    }
    if (!posted?.reason) {
      if (typeof setError === 'function') setError('This mix cannot be edited (missing reason)')
      return
    }
    const job = resolveAlloyMixJobForPostedRow(posted, mixJobsByReason, mixJobsByMixCode)
    if (job && !job.canUpdateMix && !posted.isHistory) {
      if (typeof setError === 'function') {
        setError(
          job.hasOpenFloorDescendants
            ? `Mix ${job.mixCode} has a split portion still on the floor. `
              + 'Allocate child mix(es) back to Vault Room on MG Floor before Edit.'
            : `Mix ${job.mixCode} is in ${job.currentDepartment}. `
              + 'Allocate back to Vault Room on MG Floor before Edit.',
        )
      }
      return
    }
    // Same dialog as View / New — hydrate into the mix form.
    if (updateOpen) closeUpdateDialogState()
    hydratePostedMixForm(posted)
    setMixFormMode('edit')
    setAddMenuOpen(false)
    setNewMixOpen(true)
    if (typeof showNotification === 'function') {
      showNotification(
        posted.isHistory
          ? `Editing prior ${posted.karat ? `${posted.karat}K ` : ''}${posted.targetGross || ''} g — inventory already restored; post to create again`
          : `Editing ${posted.karat ? `${posted.karat}K ` : ''}${posted.targetGross || ''} g — change the form, then post to replace this mix`,
      )
    }
  }

  const openViewPostedMix = (posted) => {
    if (!posted || posting) return
    // Same dialog as Edit — read-only selects / fields (not a separate popup).
    if (updateOpen) closeUpdateDialogState()
    hydratePostedMixForm(posted)
    setMixFormMode('view')
    setAddMenuOpen(false)
    setNewMixOpen(true)
  }

  const onKaratChange = (value) => {
    const nextKarat = value === '' ? '' : Number(value)
    setKarat(nextKarat === '' ? '' : nextKarat)
    const recipe = resolveKaratRecipe(nextKarat)
    if (!recipe) {
      setGoldRatio('')
      setAlloyRatio('')
      return
    }
    // Ratios fill from karat; gold input → calc mix target.
    setGoldRatio(recipe.goldRatio)
    setAlloyRatio(recipe.alloyRatio)
    const hint = findFinishedAlloyProductHint(nextKarat, stockOptions)
    setFinishedProductId(hint.id || '')
    if (goldInput !== '' && goldInput != null) {
      const calc = computeCalculatedGrossFromGoldWeight(goldInput, recipe.goldRatio)
      if (calc) setTargetGross(calc)
    }
  }

  const onGoldInputChange = (value) => {
    syncGoldInputToLinesAndTarget(value, goldRatio)
  }

  const onGoldRatioChange = (value) => {
    setGoldRatio(value)
    if (goldInput !== '' && goldInput != null) {
      const calc = computeCalculatedGrossFromGoldWeight(goldInput, value)
      if (calc) setTargetGross(calc)
      else setTargetGross('')
    }
  }

  const onAlloyRatioChange = (value) => {
    setAlloyRatio(value)
  }

  const updateLine = (key, patch) => {
    setLines((prev) => {
      const nextLines = prev.map((line) => {
        if (line.key !== key) return line
        const next = { ...line, ...patch }
        if (Object.prototype.hasOwnProperty.call(patch, 'gross') || Object.prototype.hasOwnProperty.call(patch, 'purity')) {
          next.pure = computeAlloyPure(next.gross, next.purity)
        }
        return next
      })
      const touched = nextLines.find((line) => line.key === key)
      if (touched?.role === 'gold' && Object.prototype.hasOwnProperty.call(patch, 'gross')) {
        const calc = computeCalculatedGrossFromGoldWeight(patch.gross, goldRatio)
        setGoldInput(patch.gross === '' || patch.gross == null ? '' : String(patch.gross))
        if (calc) setTargetGross(calc)
        else if (patch.gross === '' || patch.gross == null) setTargetGross('')
      }
      return nextLines
    })
  }

  const onStockChange = (key, stockId) => {
    const option = stockOptions.find((row) => row.id === stockId)
    const line = lines.find((row) => row.key === key)
    const purity = line?.role === 'gold'
      ? '1'
      : (option?.purity || line?.purity || '1')
    updateLine(key, {
      stockId: stockId || '',
      stockLabel: option?.name || '',
      purity: stockId ? purity : (line?.role === 'extra' ? '' : '1'),
    })
  }

  const addRow = (templateKey) => {
    if (!templateKey) return
    setLines((prev) => {
      const next = addAlloyLineByKey(prev, templateKey)
      if (templateKey !== 'gold' || goldInput === '' || goldInput == null) return next
      return next.map((line) => {
        if (line.role !== 'gold') return line
        const purity = line.purity === '' || line.purity == null ? '1' : line.purity
        return {
          ...line,
          gross: goldInput,
          pure: computeAlloyPure(goldInput, purity),
        }
      })
    })
    if (templateKey === 'gold' && goldInput !== '' && goldInput != null) {
      const calc = computeCalculatedGrossFromGoldWeight(goldInput, goldRatio)
      if (calc) setTargetGross(calc)
    }
    setAddMenuOpen(false)
  }

  const removeRow = (key) => {
    setLines((prev) => removeAlloyExtraLine(prev, key))
  }

  const updateFinishedPure = useMemo(() => {
    const gross = Number(updateFinishedGross)
    const frac = normalizeAlloyPurity(updateFinishedPurityPct)
    if (!(gross > 0) || !(frac > 0)) return 0
    return roundAlloyGrams(gross * frac)
  }, [updateFinishedGross, updateFinishedPurityPct])

  // Update dialog uses purity as fraction (0.75), not percent (75).
  const clampPurityFractionInput = (raw) => {
    if (raw === '' || raw == null) return ''
    const text = String(raw)
    if (text === '.' || text === '0.' || /^0\.\d*$/.test(text) || /^\d\.\d*$/.test(text)) {
      const n = Number(text)
      if (text.endsWith('.') || text === '.') return text
      if (!Number.isFinite(n)) return text
      if (n > 1) return '1'
      if (n < 0) return '0'
      return text
    }
    const n = Number(raw)
    if (!Number.isFinite(n)) return text
    const frac = n > 1.2 ? n / 100 : n
    if (frac > 1) return '1'
    if (frac < 0) return '0'
    return String(roundAlloyGrams(frac, 6))
  }

  const buildUpdateMetalLinesFromPosted = (posted, targetGross, previousLines = []) => {
    const scaled = buildAlloyLinesForFinishedGrossUpdate(posted, {
      targetGross: targetGross !== '' && targetGross != null ? targetGross : posted?.targetGross,
    })
    const consumed = Array.isArray(posted?.consumed) ? posted.consumed : []
    return scaled.map((line) => {
      const prev = (previousLines || []).find((row) => (
        row.key === line.key || String(row.stockId) === String(line.stockId)
      ))
      const option = stockOptions.find((row) => String(row.id) === String(line.stockId))
      const postedConsumed = consumed.find((row) => (
        String(row.itemId) === String(line.stockId)
        || String(row.key || '') === String(line.key)
      ))
      // Vault take stays on consumeGross so reverse+repost still consumes the full original.
      const originalFromPosted = resolveAlloyUpdateOriginalGross(postedConsumed)
      // AML loss vs this Update only: remain currently in the bar (posted display gross).
      const priorRemainFromPosted = postedConsumed != null
        ? roundAlloyGrams(Number(postedConsumed.gross || 0))
        : 0
      const gross = line.gross !== '' && line.gross != null ? line.gross : (prev?.gross || '')
      // Update-voucher "purity" = mix share (gross ÷ allowed wt), e.g. 0.75 / 0.13 / 0.11
      const share = computeAlloyMixShare(gross, targetGross)
      const metalPurity = String(normalizeAlloyPurity(option?.purity || line.purity || '1') || 1)
      return {
        ...line,
        stockLabel: line.stockLabel || option?.name || prev?.stockLabel || line.label || '',
        originalGross: prev?.originalGross != null ? Number(prev.originalGross) : originalFromPosted,
        // Freeze prior remain when the modal opens so AML matches Alloy row (−0.082), not cumulative 0.21.
        priorRemainGross: prev?.priorRemainGross != null
          ? Number(prev.priorRemainGross)
          : priorRemainFromPosted,
        gross,
        purityPercent: share || prev?.purityPercent || '',
        metalPurity,
        pure: computeAlloyPure(gross, metalPurity),
      }
    })
  }

  const updateMetalLossTotal = useMemo(() => {
    const finishedLoss = computeAlloyMetalLoss(updateFinishedGross, updateOriginalFinishedGross)
    // Metal Loss AML = vs prior remain in bar (this Update), not vs first vault consume.
    const metalsLoss = roundAlloyGrams(
      (updateMetalLines || []).reduce((sum, line) => {
        const prior = Number(line.priorRemainGross)
        const baseline = Number.isFinite(prior) && prior > 0
          ? prior
          : Number(line.originalGross)
        return sum + computeAlloyMetalLoss(line.gross, baseline)
      }, 0),
    )
    return {
      finished: finishedLoss,
      metals: metalsLoss,
    }
  }, [updateFinishedGross, updateOriginalFinishedGross, updateMetalLines])

  // Remaining metals in the bar must equal Allowed wt. Oxidation = original − remaining.
  const updateMixBalance = useMemo(() => {
    const target = Number(updateFinishedGross) || 0
    const shareSum = roundAlloyGrams(
      (updateMetalLines || []).reduce((sum, line) => sum + (Number(line.purityPercent) || 0), 0),
      6,
    )
    const metalGross = roundAlloyGrams(
      (updateMetalLines || []).reduce((sum, line) => sum + (Number(line.gross) || 0), 0),
    )
    const originalMetalGross = roundAlloyGrams(
      (updateMetalLines || []).reduce((sum, line) => {
        const original = Number(line.originalGross)
        const gross = Number(line.gross) || 0
        return sum + (Number.isFinite(original) && original > 0 ? original : gross)
      }, 0),
    )
    const diff = target > 0 ? roundAlloyGrams(metalGross - target) : 0
    const oxidationLoss = roundAlloyGrams(originalMetalGross - metalGross)
    const balanced = target > 0 && Math.abs(diff) <= 0.0005
    return {
      target,
      shareSum,
      metalGross,
      originalMetalGross,
      oxidationLoss,
      diff,
      balanced,
      message: !target
        ? 'Enter allowed gross weight'
        : balanced
          ? ''
          : metalGross + 0.0005 < target
            ? `Metals remaining ${metalGross} g are below Allowed wt ${target} g. `
              + `For oxidation, set Allowed wt to ${metalGross} g — loss updates Metal Loss grams only (USD is manual).`
            : `Need metals = finished (now ${metalGross} g vs ${target} g). `
              + `Lower shares or raise Allowed wt (share sum ${shareSum}).`,
    }
  }, [updateFinishedGross, updateMetalLines])

  const alloyMetalLossMapping = useMemo(() => (
    (Array.isArray(mappings) ? mappings : []).find((row) => (
      row?.isActive !== false
      && String(row?.mappingType || '').trim().toLowerCase() === ALLOY_METAL_LOSS_MAPPING_TYPE
    )) || null
  ), [mappings])

  const updateAchievedKarat = useMemo(() => {
    const frac = normalizeAlloyPurity(updateFinishedPurityPct)
    if (!(frac > 0)) return ''
    return roundAlloyGrams(frac * 24, 1)
  }, [updateFinishedPurityPct])

  const onUpdateFinishedGrossChange = (value) => {
    setUpdateFinishedGross(value)
    if (!updatePosted) return
    setUpdateMetalLines((prev) => buildUpdateMetalLinesFromPosted(updatePosted, value, prev))
  }

  const patchUpdateMetalLine = (key, patch) => {
    const finished = Number(updateFinishedGross)
    setUpdateMetalLines((prev) => {
      // Mix-share ("purity") edits must rebalance the other metals so shares stay at 1.0
      // and Update stays enabled — otherwise Inputs (OUT) never change after save.
      if (Object.prototype.hasOwnProperty.call(patch, 'purityPercent') && finished > 0) {
        return rebalanceAlloyUpdateLinesAfterShareChange(prev, {
          changedKey: key,
          nextShare: patch.purityPercent,
          finishedGross: finished,
        })
      }
      return prev.map((line) => {
        if (line.key !== key) return line
        const next = { ...line, ...patch }
        if (Object.prototype.hasOwnProperty.call(patch, 'gross')) {
          next.gross = patch.gross
          next.purityPercent = computeAlloyMixShare(next.gross, finished) || next.purityPercent
        }
        next.pure = computeAlloyPure(next.gross, next.metalPurity || '1')
        return next
      })
    })
  }

  const reversePostedMix = async (posted, { skipConfirm = false, preserveMetalLoss = false } = {}) => {
    const reason = String(posted?.reason || '').trim()
    if (!reason) {
      if (typeof setError === 'function') setError('Cannot reverse mix: missing reason')
      return false
    }
    const label = `${posted?.karat ? `${posted.karat}K ` : ''}${posted?.targetGross || ''} g → ${posted?.finishedName || 'finished'}`
    if (!skipConfirm) {
      const ok = window.confirm(`Delete this posted mix and restore inventory?\n\n${label}`)
      if (!ok) return false
    }
    try {
      setMixActionId(posted.id)
      await erpAccountingAPI.reverseAlloyMix(token, { reason, preserveMetalLoss: Boolean(preserveMetalLoss) })
      if (typeof loadInventory === 'function') await loadInventory()
      await reloadPostedMixes()
      return true
    } catch (err) {
      if (typeof setError === 'function') {
        setError(err.response?.data?.message || err.message || 'Failed to reverse alloy mix')
      }
      return false
    } finally {
      setMixActionId('')
    }
  }

  const openUpdatePostedMix = (posted) => {
    if (!postingEnabled) {
      if (typeof setError === 'function') setError('Gold alloy posting is MG-only')
      return
    }
    if (!posted?.reason || !posted?.finishedProductId) {
      if (typeof setError === 'function') setError('This mix cannot be updated (missing finished product or reason)')
      return
    }
    const job = resolveAlloyMixJobForPostedRow(posted, mixJobsByReason, mixJobsByMixCode)
    if (job && !job.canUpdateMix) {
      if (typeof setError === 'function') {
        setError(
          job.hasOpenFloorDescendants
            ? `Mix ${job.mixCode} has a split portion still on the floor. `
              + 'Allocate child mix(es) back to Vault Room on MG Floor before Update mix.'
            : `Mix ${job.mixCode} is in ${job.currentDepartment}. `
              + 'Allocate back to Vault Room on MG Floor before Update mix.',
        )
      }
      return
    }
    // Update only — close New/Edit/View so the correct popup is alone.
    if (newMixOpen) {
      resetNewMix()
      setNewMixOpen(false)
    }
    setEditingPosted(null)
    // Include vault Add metal extras / bumped gross from the Floor job.
    const effectivePosted = mergePostedMixWithFloorJob(posted, job)
    setUpdatePosted(effectivePosted)
    const form = buildFinishedUpdateFormFromPosted(effectivePosted, stockOptions)
    setUpdateFinishedGross(form.gross)
    setUpdateFinishedPurityPct(
      alloyPercentToPurityFraction(form.purityPercent)
      || String(normalizeAlloyPurity(form.purityPercent) || ''),
    )
    setUpdateOriginalFinishedGross(Number(effectivePosted?.targetGross || form.gross || 0))
    setUpdateMetalLines(buildUpdateMetalLinesFromPosted(effectivePosted, form.gross, []))
    setUpdateOpen(true)
  }

  const closeUpdateDialog = () => {
    if (updating) return
    closeUpdateDialogState()
  }

  const submitUpdatePostedMix = async () => {
    if (!updatePosted || updating) return
    const finishedFrac = normalizeAlloyPurity(updateFinishedPurityPct)
    if (!(finishedFrac > 0)) {
      if (typeof setError === 'function') setError('Enter finished purity as a fraction (e.g. 0.75 for 18K)')
      return
    }
    if (finishedFrac > 1) {
      if (typeof setError === 'function') setError('Finished purity cannot be more than 1')
      return
    }
    const active = (updateMetalLines || []).filter((line) => (
      String(line.stockId || '').trim() && Math.abs(Number(line.gross || 0)) > 0.0005
    )).map((line) => ({
      ...line,
      // Mix share is display-only; consume still uses catalog metal purity.
      purity: String(normalizeAlloyPurity(line.metalPurity || line.purity || '1') || 1),
      pure: computeAlloyPure(line.gross, line.metalPurity || line.purity || '1'),
    }))
    if (!active.length) {
      if (typeof setError === 'function') setError('Enter gross weight on at least one metal')
      return
    }
    for (const line of active) {
      const share = Number(line.purityPercent)
      if (!(share > 0)) {
        if (typeof setError === 'function') {
          setError(`Enter mix share for ${line.stockLabel || line.label} (e.g. 0.75)`)
        }
        return
      }
    }
    const nextTarget = Number(updateFinishedGross) > 0
      ? roundAlloyGrams(Number(updateFinishedGross))
      : roundAlloyGrams(active.reduce((sum, line) => sum + Number(line.gross || 0), 0))
    if (!(nextTarget > 0)) {
      if (typeof setError === 'function') setError('Enter finished gross weight (g)')
      return
    }
    const metalGross = roundAlloyGrams(
      active.reduce((sum, line) => sum + Number(line.gross || 0), 0),
    )
    const balanceDiff = roundAlloyGrams(metalGross - nextTarget)
    if (Math.abs(balanceDiff) > 0.0005) {
      if (typeof setError === 'function') {
        setError(
          `Metals remaining must equal Allowed wt (${metalGross} g vs ${nextTarget} g). `
          + `For oxidation, set Allowed wt to ${metalGross} g.`,
        )
      }
      return
    }
    const historyOnly = Boolean(updatePosted.isHistory)
    for (const line of active) {
      const option = stockOptions.find((row) => row.id === line.stockId)
      // Active update reverses first — credit current consume. History is already reversed.
      const postedGross = historyOnly
        ? 0
        : Number(
          (updatePosted.consumed || []).find((row) => String(row.itemId) === String(line.stockId))?.gross || 0,
        )
      const onHand = Number(option?.quantity || 0) + postedGross
      const remain = Number(line.gross || 0)
      const original = Number(line.originalGross)
      const need = Number.isFinite(original) && original > remain + 0.0005 ? original : remain
      if (onHand + 0.0005 < need) {
        if (typeof setError === 'function') {
          setError(`Insufficient stock for ${option?.name || line.label}. Available ~${onHand} g, need ${need} g`)
        }
        return
      }
    }

    try {
      setUpdating(true)

      const catalogProducts = Array.isArray(inventoryProducts) ? inventoryProducts : []
      const finishedProduct = catalogProducts
        .find((row) => String(row._id || row.id) === String(updatePosted.finishedProductId))
      const currentFrac = normalizeAlloyPurity(
        stockOptions.find((row) => String(row.id) === String(updatePosted.finishedProductId))?.purity,
      )
      const nextFrac = finishedFrac
      if (
        finishedProduct
        && nextFrac > 0
        && Math.abs(currentFrac - nextFrac) > 0.00005
      ) {
        await erpAccountingAPI.updateInventoryProduct(token, updatePosted.finishedProductId, {
          category: patchInventoryCategoryPurity(finishedProduct.category, nextFrac),
        })
      }

      // Capture batch before reverse so Update reuses BMG-0001 instead of minting BMG-0002.
      const reuseMixCode = String(
        resolveAlloyMixJobForPostedRow(updatePosted, mixJobsByReason, mixJobsByMixCode)?.mixCode
        || updatePosted.mixCode
        || updatePosted.batchNumber
        || '',
      ).trim().toUpperCase()

      if (!historyOnly) {
        // Keep prior AML on Metal Loss — this Update adds its own step entry.
        const reversed = await reversePostedMix(updatePosted, {
          skipConfirm: true,
          preserveMetalLoss: true,
        })
        if (!reversed) return
      }

      const payload = buildAlloyMixPayload({
        karat: updatePosted.karat,
        targetGross: nextTarget,
        finishedProductId: updatePosted.finishedProductId,
        lines: active,
        description: buildAlloyMixReasonBase({
          karat: updatePosted.karat,
          targetGross: nextTarget,
          status: 'updated',
        }),
        reuseMixCode,
        lossDepartment: 'update',
      })
      const result = await erpAccountingAPI.postAlloyMix(token, payload)
      if (typeof showNotification === 'function') {
        const lossPart = Number(result?.metalLossGross) > 0
          ? ` · metal loss ${result.metalLossGross} g (Metal Loss grams; USD manual)`
          : ''
        const batchPart = result?.mixJob?.mixCode ? ` · batch ${result.mixJob.mixCode}` : ''
        showNotification(
          `✅ Mix updated: ${result?.finishedProduct?.name || updatePosted.finishedName} → ${result?.targetGross || nextTarget} g · purity ${finishedFrac}${lossPart}${batchPart}`,
        )
        if (result?.mixJobWarning) {
          showNotification(`⚠️ Mix job bridge: ${result.mixJobWarning}`)
        }
      }
      if (typeof loadInventory === 'function') await loadInventory()
      await reloadPostedMixes()
      setUpdateOpen(false)
      setUpdatePosted(null)
      setUpdateFinishedGross('')
      setUpdateFinishedPurityPct('')
      setUpdateOriginalFinishedGross(0)
      setUpdateMetalLines([])
    } catch (err) {
      if (typeof setError === 'function') {
        setError(err.response?.data?.message || err.message || 'Failed to update alloy mix')
      }
      await reloadPostedMixes()
    } finally {
      setUpdating(false)
    }
  }

  const purgePostedMixHistory = async (posted) => {
    const reason = String(posted?.reason || '').trim()
    if (!reason) {
      if (typeof setError === 'function') setError('Cannot remove mix history: missing reason')
      return { ok: false, deletedCount: 0 }
    }
    try {
      setMixActionId(posted.id)
      const result = await erpAccountingAPI.clearAlloyMixHistory(token, {
        reason,
        ...(posted?.karat ? { karat: Number(posted.karat) } : {}),
      })
      await reloadPostedMixes()
      return {
        ok: true,
        deletedCount: Number(result?.deletedCount) || 0,
      }
    } catch (err) {
      if (typeof setError === 'function') {
        setError(err.response?.data?.message || err.message || 'Failed to remove alloy mix history')
      }
      return { ok: false, deletedCount: 0 }
    } finally {
      setMixActionId('')
    }
  }

  const onDeletePostedMix = async (posted) => {
    if (!postingEnabled) {
      if (typeof setError === 'function') setError('Gold alloy posting is MG-only')
      return
    }
    const label = `${posted?.karat ? `${posted.karat}K ` : ''}${posted?.targetGross || ''} g → ${posted?.finishedName || 'finished'}`
    if (posted?.isHistory) {
      const ok = window.confirm(
        `Remove this prior mix from the list?\n\n${label}\n\nInventory was already restored.`,
      )
      if (!ok) return
      const purged = await purgePostedMixHistory(posted)
      if (purged.ok && typeof showNotification === 'function') {
        showNotification(
          purged.deletedCount > 0
            ? `🗑️ Prior mix removed from list (${purged.deletedCount} history row${purged.deletedCount === 1 ? '' : 's'})`
            : '🗑️ Prior mix removed from list (no history rows left)',
        )
      }
      return
    }
    const ok = window.confirm(
      `Delete this posted mix, restore inventory, and remove it from the list?\n\n${label}`,
    )
    if (!ok) return
    const removed = await reversePostedMix(posted, { skipConfirm: true })
    if (!removed) return
    const purged = await purgePostedMixHistory(posted)
    if (purged.ok && typeof showNotification === 'function') {
      const purgePart = purged.deletedCount > 0
        ? ` · purged ${purged.deletedCount} history row${purged.deletedCount === 1 ? '' : 's'}`
        : ''
      showNotification(`🗑️ Mix deleted, inventory restored, and removed from list${purgePart}`)
    } else if (typeof showNotification === 'function') {
      showNotification('🗑️ Mix deleted and inventory restored')
    }
  }

  const submitPost = async () => {
    if (!postingEnabled) {
      if (typeof setError === 'function') setError('Gold alloy posting is MG-only')
      return
    }
    if (!postCheck.ok) {
      if (typeof setError === 'function') setError(postCheck.message)
      return
    }
    try {
      setPosting(true)
      // Prefer the Batch No field (editable on New + Edit). Fall back to prior job code on Edit.
      const reuseMixCode = normalizeAlloyMixBatchNo(batchNo)
        || (editingPosted
          ? normalizeAlloyMixBatchNo(
            resolveAlloyMixJobForPostedRow(editingPosted, mixJobsByReason, mixJobsByMixCode)?.mixCode
            || editingPosted.mixCode
            || editingPosted.batchNumber
            || '',
          )
          : '')
      if (batchNo.trim() && !reuseMixCode) {
        if (typeof setError === 'function') {
          setError('Batch No must look like BMG-0001 (or enter 1 / 0001)')
        }
        return
      }
      // Block taken codes before post (Edit frees its own code via reverse first).
      if (reuseMixCode && !editingPosted) {
        const taken = mixJobCodes.some((code) => (
          String(code || '').trim().toUpperCase() === reuseMixCode
        ))
        if (taken) {
          if (typeof setError === 'function') {
            setError(`Batch ${reuseMixCode} is already in use — pick another Batch No`)
          }
          return
        }
      }
      // Active Edit reverses first. History Edit is already reversed — skip reverse.
      if (editingPosted && !editingPosted.isHistory) {
        const reversed = await reversePostedMix(editingPosted, { skipConfirm: true })
        if (!reversed) return
      }
      // Edit = reverse + replace as a normal posted mix (never tag as "updated").
      // Update dialog alone uses status "updated" for metal-loss versions.
      // New mix also sends reuseMixCode so the chosen Batch No is used (not silent next).
      const payload = buildAlloyMixPayload({
        karat,
        targetGross,
        finishedProductId,
        lines,
        reuseMixCode,
        ...(editingPosted
          ? {
            description: buildAlloyMixReasonBase({
              karat,
              targetGross,
              status: 'posted',
            }),
          }
          : {}),
      })
      const result = await erpAccountingAPI.postAlloyMix(token, payload)
      if (typeof showNotification === 'function') {
        const batchPart = result?.mixJob?.mixCode ? ` · batch ${result.mixJob.mixCode}` : ''
        showNotification(
          editingPosted
            ? `✅ Mix edited: ${result?.finishedProduct?.name || 'finished'} → ${result?.targetGross || payload.targetGross} g${batchPart}`
            : `✅ Alloy mix posted: ${result?.finishedProduct?.name || 'finished'} +${result?.targetGross || payload.targetGross} g${batchPart}`,
        )
        if (result?.mixJobWarning) {
          showNotification(`⚠️ Mix job bridge: ${result.mixJobWarning}`)
        }
      }
      if (typeof loadInventory === 'function') await loadInventory()
      await reloadPostedMixes()
      resetNewMix()
      setNewMixOpen(false)
    } catch (err) {
      if (typeof setError === 'function') {
        setError(err.response?.data?.message || err.message || 'Failed to post alloy mix')
      }
      await reloadPostedMixes()
    } finally {
      setPosting(false)
    }
  }

  if (activeTab !== 'gold-alloy') return null

  const goldRatioFraction = Number(goldRatio) > 0
    ? roundAlloyGrams(Number(goldRatio) / 100, 4)
    : ''
  const alloyRatioFraction = Number(alloyRatio) > 0
    ? roundAlloyGrams(Number(alloyRatio) / 100, 4)
    : ''
  const formLocked = posting || mixFormMode === 'view'

  return (
    <div style={{ padding: '1rem 1.15rem 1.5rem', maxWidth: 980 }}>
      <div style={{
        marginBottom: '1rem',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '0.75rem',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
      }}
      >
        <div>
          <h2 style={{ margin: 0, color: C.ink || '#111827', fontSize: '1.35rem', fontWeight: 800 }}>Gold Alloy</h2>
          <p style={{ margin: '0.35rem 0 0', color: C.inkSoft || '#64748B', fontSize: '0.88rem', lineHeight: 1.45 }}>
            Open <strong>New mix</strong> to enter karat, target gross, and stocks. Posted mixes stay below.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewMixDialog}
          disabled={!postingEnabled}
          style={{
            padding: '0.5rem 0.95rem',
            borderRadius: '0.45rem',
            border: 'none',
            background: postingEnabled ? '#EA580C' : '#CBD5E1',
            color: '#FFFFFF',
            fontWeight: 800,
            fontSize: '0.88rem',
            cursor: postingEnabled ? 'pointer' : 'not-allowed',
          }}
        >
          + New mix
        </button>
      </div>

      <div style={{
        border: '1px solid #E5E7EB',
        borderRadius: '0.65rem',
        background: '#FFFFFF',
        overflow: 'hidden',
      }}
      >
        <div style={{
          padding: '0.75rem 0.9rem',
          borderBottom: '1px solid #F1F5F9',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: '0.75rem',
        }}
        >
          <div>
            <p style={{ margin: 0, fontWeight: 800, color: C.ink || '#111827', fontSize: '0.95rem' }}>
              Posted mixes
            </p>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.78rem', color: '#64748B' }}>
              Posted and Updated versions of the same batch (BMG-…) are grouped and linked. Linked history starts expanded — use Hide list / Show list. View / Edit / Update / Delete on every row.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            {postedMixGroups.some((g) => g.rows.length > 1) ? (() => {
              const linkedGroups = postedMixGroups.filter((g) => g.rows.length > 1)
              // Default expanded (missing key = open) so linked history shows like before.
              const allExpanded = linkedGroups.every((g) => expandedMixGroups[g.id] !== false)
              return (
                <button
                  type="button"
                  onClick={() => {
                    const next = {}
                    linkedGroups.forEach((g) => { next[g.id] = !allExpanded })
                    setExpandedMixGroups(next)
                  }}
                  style={{
                    padding: '0.28rem 0.65rem',
                    borderRadius: '0.35rem',
                    border: '1px solid #FED7AA',
                    background: allExpanded ? '#FFF7ED' : '#FFFFFF',
                    color: '#9A3412',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {allExpanded ? 'Hide all lists' : 'Show all lists'}
                </button>
              )
            })() : null}
            <span style={{ fontSize: '0.78rem', color: '#94A3B8', fontWeight: 700 }}>
              {postedMixesLoading
                ? 'Loading…'
                : `${postedMixGroups.length} group${postedMixGroups.length === 1 ? '' : 's'} · ${postedMixes.length} mix${postedMixes.length === 1 ? '' : 'es'}`}
            </span>
          </div>
        </div>
        {!postedMixesLoading && postedMixes.length > 0 && postedMixes.every((row) => row.isHistory) ? (
          <div style={{
            margin: '0.65rem 0.9rem 0',
            padding: '0.55rem 0.7rem',
            borderRadius: '0.4rem',
            border: '1px solid #FDE68A',
            background: '#FFFBEB',
            color: '#92400E',
            fontSize: '0.78rem',
            fontWeight: 600,
            lineHeight: 1.45,
          }}
          >
            No active mix — only prior history. Inventory is already restored. Use <strong>Edit</strong> /
            <strong> Update</strong> on a prior row, or <strong>+ New mix</strong>.
          </div>
        ) : null}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
            <thead>
              <tr style={{ background: '#F8FAFC', textAlign: 'left' }}>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>When</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>Batch</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>Status</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>Karat</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B', textAlign: 'right' }}>Target</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B', textAlign: 'right' }}>Metal loss</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>Finished (IN)</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>Inputs (OUT)</th>
                <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B' }}>By</th>
                {postingEnabled ? (
                  <th style={{ padding: '0.55rem 0.75rem', fontSize: '0.75rem', color: '#64748B', textAlign: 'right' }}>Actions</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {!postedMixesLoading && !postedMixes.length ? (
                <tr>
                  <td colSpan={postingEnabled ? 10 : 9} style={{ padding: '1rem 0.75rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.85rem' }}>
                    No posted mixes yet. Click + New mix to create one.
                  </td>
                </tr>
              ) : null}
              {postedMixGroups.map((group) => {
                const groupTitle = [
                  displayAlloyMixBatchNo(group.batchCode) || group.batchCode || null,
                  group.karat ? `${group.karat}K` : null,
                  group.finishedName || 'Alloy mix',
                ].filter(Boolean).join(' · ')
                const versionCount = group.rows.length
                const isGroupExpanded = expandedMixGroups[group.id] !== false
                const hiddenCount = Math.max(0, versionCount - 1)
                const visibleRows = versionCount > 1 && !isGroupExpanded
                  ? group.rows.slice(0, 1)
                  : group.rows
                return (
                  <Fragment key={group.id}>
                    {versionCount > 1 ? (
                      <tr style={{ background: '#FFF7ED' }}>
                        <td
                          colSpan={postingEnabled ? 10 : 9}
                          style={{
                            padding: '0.45rem 0.75rem',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            color: '#9A3412',
                            borderTop: '1px solid #FED7AA',
                          }}
                        >
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                          }}
                          >
                            <div>
                              Linked mix group · {groupTitle}
                              <span style={{ fontWeight: 600, color: '#C2410C', marginLeft: '0.55rem' }}>
                                · {versionCount} versions (Posted → Updated)
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-expanded={isGroupExpanded}
                              onClick={() => setExpandedMixGroups((prev) => ({
                                ...prev,
                                [group.id]: !(prev[group.id] !== false),
                              }))}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.35rem',
                                padding: '0.24rem 0.6rem',
                                borderRadius: '0.35rem',
                                border: '1px solid #FB923C',
                                background: isGroupExpanded ? '#EA580C' : '#FFFFFF',
                                color: isGroupExpanded ? '#FFFFFF' : '#9A3412',
                                fontSize: '0.74rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              <span>{isGroupExpanded ? '▾' : '▸'}</span>
                              <span>{isGroupExpanded ? 'Hide list' : `Show list (${hiddenCount})`}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                    {visibleRows.map((row, rowIndex) => {
                      const whenLabel = row.at
                        ? new Date(row.at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                        : '—'
                      const busy = mixActionId === row.id
                      const isUpdated = String(row.status || '').toLowerCase() === 'updated'
                      const isHistory = Boolean(row.isHistory)
                      const canAct = postingEnabled
                      const floorJob = resolveAlloyMixJobForPostedRow(
                        row,
                        mixJobsByReason,
                        mixJobsByMixCode,
                        group.batchCode,
                      )
                      const floorStatus = String(floorJob?.status || '').toLowerCase()
                      const floorJobLive = Boolean(
                        floorJob
                        && !floorJob.isDeleted
                        && floorStatus !== 'closed',
                      )
                      // Completed closed job (jewelry / vault remain / Balance close) — not a failed reverse.
                      const jobClosedDone = Boolean(
                        floorJob
                        && !floorJob.isDeleted
                        && floorStatus === 'closed'
                        && !/__REV__/i.test(String(floorJob.mixCode || '')),
                      )
                      // Ledger-only reverse (e.g. BMG-0009__REV__). Live / completed jobs stay non-Reversed.
                      const isReversedOnly = isHistory && !group.hasActive && !floorJobLive && !jobClosedDone
                      const statusLabel = isReversedOnly
                        ? 'Reversed'
                        : (floorJobLive && isHistory
                          ? (floorStatus === 'in_vault' ? 'In vault' : 'On floor')
                          : (jobClosedDone && row.isGroupHead
                            ? 'Closed'
                            : (isUpdated ? 'Updated' : 'Posted')))
                      const updateBlockedByFloor = Boolean(floorJob && !floorJob.canUpdateMix && !isHistory)
                      const floorBlockTitle = floorJob?.hasOpenFloorDescendants
                        ? `Split portion still on floor (${floorJob.mixCode}). Allocate child mix(es) back to Vault Room first.`
                        : (
                          floorJob
                            ? `On floor in ${floorJob.currentDepartment}${floorJob.mixCode ? ` (${floorJob.mixCode})` : ''}. Allocate to Vault Room first.`
                            : ''
                        )
                      const floorRemainG = Number(floorJob?.targetGross)
                      const postedTargetG = Number(row.targetGross)
                      const remainNote = (
                        floorJobLive
                        && Number.isFinite(floorRemainG)
                        && floorRemainG > 0
                        && Number.isFinite(postedTargetG)
                        && floorRemainG + 0.0005 < postedTargetG
                      )
                        ? `remain ${floorRemainG.toLocaleString('en-US', { maximumFractionDigits: 4 })} g`
                        : null
                      const closedDoneNote = (() => {
                        if (!jobClosedDone) return null
                        const hit = [...(floorJob?.history || [])].reverse().find((h) => (
                          /Vault remain closed|Closed to Balance|Finished jewelry|transfer_finished/i
                            .test(`${h.action || ''} ${h.note || ''}`)
                        ))
                        if (hit?.note) return String(hit.note)
                        return 'Completed · closed'
                      })()
                      const linkNote = row.isGroupHead
                        ? (isReversedOnly
                          ? 'Reversed · inventory restored'
                          : (floorJobLive && isHistory
                            ? (floorStatus === 'in_vault'
                              ? (remainNote ? `Floor remain in vault · ${remainNote}` : 'Floor remain in vault')
                              : `Active on floor${floorJob.currentDepartment ? ` · ${floorJob.currentDepartment}` : ''}${remainNote ? ` · ${remainNote}` : ''}`)
                            : (jobClosedDone
                              ? closedDoneNote
                              : (isHistory ? 'Latest history' : (isUpdated ? 'Current updated' : 'Current posted')))))
                        : (isUpdated ? 'Prior update · linked' : 'Original post · linked')
                      // Newest first: prior = next older; original = oldest in the linked group.
                      const priorRow = group.rows[rowIndex + 1] || null
                      const originalRow = group.rows[group.rows.length - 1] || null
                      const showMetalLoss = Boolean(originalRow) && originalRow !== row && (
                        isUpdated || Number(row.targetGross) !== Number(originalRow.targetGross)
                      )
                      // Addon / cumulative from original Post Mix (not overwrite vs prior only).
                      // e.g. Melting −0.694 then Rolling −0.1 → current shows −0.794.
                      const finishedLoss = showMetalLoss
                        ? computeAlloyMetalLoss(row.targetGross, originalRow.targetGross)
                        : (Number(row.metalLossGross) > 0 ? -Math.abs(Number(row.metalLossGross)) : 0)
                      const stepLoss = showMetalLoss && priorRow
                        ? computeAlloyMetalLoss(row.targetGross, priorRow.targetGross)
                        : 0
                      // One loss once: weight-delta rows use showMetalLoss. Floor job loss
                      // is only a fallback on the group head when there is no Updated delta.
                      const showJobMetalLoss = Boolean(row.isGroupHead)
                        && !showMetalLoss
                        && Number(row.metalLossGross) > 0
                      const inputLossByKey = new Map()
                      if (showMetalLoss && originalRow) {
                        ;(row.consumed || []).forEach((item) => {
                          const originalGross = Number(
                            (originalRow.consumed || []).find((c) => (
                              String(c.itemId || '') === String(item.itemId || '')
                              || String(c.name || '') === String(item.name || '')
                            ))?.gross || 0,
                          )
                          inputLossByKey.set(
                            String(item.itemId || item.name || ''),
                            computeAlloyMetalLoss(item.gross, originalGross),
                          )
                        })
                      }
                      return (
                        <tr
                          key={row.id}
                          style={{
                            borderTop: '1px solid #F1F5F9',
                            background: row.linkedPrior
                              ? '#F8FAFC'
                              : (isHistory ? '#F8FAFC' : '#FFFFFF'),
                            opacity: isHistory ? 0.94 : 1,
                          }}
                        >
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            fontSize: '0.82rem',
                            color: isHistory ? '#94A3B8' : '#334155',
                            whiteSpace: 'nowrap',
                            borderLeft: versionCount > 1
                              ? (row.isGroupHead ? '3px solid #EA580C' : '3px solid #FDBA74')
                              : undefined,
                            position: 'relative',
                          }}
                          >
                            {row.linkedPrior ? (
                              <div
                                title="Linked to the version above in this group"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.4rem',
                                  marginBottom: '0.4rem',
                                  padding: '0.22rem 0.55rem',
                                  borderRadius: '0.4rem',
                                  background: 'linear-gradient(180deg, #FFF7ED 0%, #FFEDD5 100%)',
                                  border: '1px solid #FB923C',
                                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.7), 0 1px 2px rgba(234, 88, 12, 0.12)',
                                }}
                              >
                                <svg
                                  aria-hidden="true"
                                  width="13"
                                  height="13"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="#EA580C"
                                  strokeWidth="2.4"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  style={{ flex: '0 0 auto' }}
                                >
                                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                                </svg>
                                <span style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 800,
                                  letterSpacing: '0.03em',
                                  textTransform: 'uppercase',
                                  color: '#C2410C',
                                  lineHeight: 1,
                                }}
                                >
                                  Linked
                                </span>
                              </div>
                            ) : null}
                            <div>{whenLabel}</div>
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            fontSize: '0.82rem',
                            fontWeight: 800,
                            color: isHistory ? '#94A3B8' : '#0F172A',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                            whiteSpace: 'nowrap',
                          }}
                          title={(() => {
                            const raw = floorJob?.mixCode || floorJob?.batchNumber
                              || row.mixCode || row.batchNumber || group.batchCode || ''
                            const shown = displayAlloyMixBatchNo(raw)
                            return shown
                              ? `Batch ${shown} — same id on MG Floor and Operations Production`
                              : 'Batch assigned when the mix job bridges to Floor / Ops'
                          })()}
                          >
                            {displayAlloyMixBatchNo(
                              floorJob?.mixCode
                              || floorJob?.batchNumber
                              || row.mixCode
                              || row.batchNumber
                              || group.batchCode
                              || '',
                            ) || '—'}
                          </td>
                          <td style={{ padding: '0.6rem 0.75rem' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '0.12rem 0.45rem',
                              borderRadius: '0.3rem',
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              letterSpacing: '0.01em',
                              background: isReversedOnly
                                ? '#FEF2F2'
                                : (jobClosedDone && row.isGroupHead
                                  ? '#F1F5F9'
                                  : (floorJobLive && isHistory
                                    ? '#EFF6FF'
                                    : (isHistory
                                      ? '#F1F5F9'
                                      : (isUpdated ? '#FEF3C7' : '#ECFDF5')))),
                              color: isReversedOnly
                                ? '#B91C1C'
                                : (jobClosedDone && row.isGroupHead
                                  ? '#475569'
                                  : (floorJobLive && isHistory
                                    ? '#1D4ED8'
                                    : (isHistory
                                      ? '#64748B'
                                      : (isUpdated ? '#B45309' : '#047857')))),
                              border: isReversedOnly
                                ? '1px solid #FECACA'
                                : (jobClosedDone && row.isGroupHead
                                  ? '1px solid #CBD5E1'
                                  : (floorJobLive && isHistory
                                    ? '1px solid #BFDBFE'
                                    : (isHistory
                                      ? '1px solid #E2E8F0'
                                      : (isUpdated ? '1px solid #FCD34D' : '1px solid #A7F3D0')))),
                            }}
                            >
                              {statusLabel}
                            </span>
                            <div style={{ fontSize: '0.68rem', color: '#94A3B8', marginTop: 3, fontWeight: 600 }}>
                              {linkNote}
                            </div>
                            {(showMetalLoss || showJobMetalLoss) && finishedLoss < 0 ? (
                              <div style={{ fontSize: '0.68rem', color: '#B91C1C', marginTop: 3, fontWeight: 800 }}>
                                {showMetalLoss ? 'Update · ' : ''}metal loss {formatAlloyMetalLoss(finishedLoss)} g total
                                {showMetalLoss && Math.abs(stepLoss - finishedLoss) >= 0.0005 ? (
                                  <span style={{ fontWeight: 600, color: '#94A3B8' }}>
                                    {` · this step ${formatAlloyMetalLoss(stepLoss)} g`}
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            fontWeight: 800,
                            color: isHistory ? '#94A3B8' : '#0F172A',
                            fontSize: '0.85rem',
                          }}
                          >
                            {row.karat ? `${row.karat}K` : '—'}
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            textAlign: 'right',
                            fontWeight: 700,
                            color: isHistory ? '#94A3B8' : '#0F172A',
                            fontSize: '0.85rem',
                          }}
                          >
                            {formatAlloyGramsDisplay(row.targetGross || 0)} g
                            {showMetalLoss && originalRow ? (
                              <div style={{ fontSize: '0.68rem', color: '#94A3B8', fontWeight: 600, marginTop: 2 }}>
                                was {formatAlloyGramsDisplay(originalRow.targetGross || 0)} g original
                              </div>
                            ) : null}
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            textAlign: 'right',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            color: (showMetalLoss || showJobMetalLoss) && finishedLoss < 0
                              ? '#B91C1C'
                              : (showMetalLoss && finishedLoss > 0 ? '#047857' : '#94A3B8'),
                          }}
                          >
                            {(showMetalLoss || showJobMetalLoss)
                              ? `${formatAlloyMetalLoss(finishedLoss)} g`
                              : '—'}
                            {showMetalLoss ? (
                              <div style={{ fontSize: '0.66rem', color: '#94A3B8', fontWeight: 600, marginTop: 2 }}>
                                total from original
                                {Math.abs(stepLoss - finishedLoss) >= 0.0005 ? (
                                  <>
                                    <br />
                                    {`this step ${formatAlloyMetalLoss(stepLoss)} g`}
                                  </>
                                ) : null}
                              </div>
                            ) : null}
                            {showJobMetalLoss ? (
                              <div style={{ fontSize: '0.66rem', color: '#94A3B8', fontWeight: 600, marginTop: 2 }}>
                                floor Metal Out
                              </div>
                            ) : null}
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            fontSize: '0.82rem',
                            color: isHistory ? '#64748B' : '#166534',
                          }}
                          >
                            <div style={{ fontWeight: 700 }}>{row.finishedName || '—'}</div>
                            {!isHistory && row.finishedQtyAfter != null ? (
                              <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: 2 }}>
                                on hand {formatAlloyGramsDisplay(liveOnHandForRow(row))} g
                              </div>
                            ) : null}
                            {row.linkedPrior ? (
                              <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: 2, fontWeight: 600 }}>
                                Replaced by later update in this group
                              </div>
                            ) : null}
                            {!isHistory && isUpdated ? (
                              <div style={{ fontSize: '0.7rem', color: '#B45309', marginTop: 2, fontWeight: 700 }}>
                                Product updated
                              </div>
                            ) : null}
                          </td>
                          <td style={{
                            padding: '0.6rem 0.75rem',
                            fontSize: '0.8rem',
                            color: isHistory ? '#94A3B8' : '#B45309',
                          }}
                          >
                            {(row.consumed || []).length
                              ? (row.consumed || []).map((item) => {
                                const lossKey = String(item.itemId || item.name || '')
                                const lineLoss = inputLossByKey.get(lossKey)
                                return (
                                  <div key={`${row.id}-${item.itemId || item.name}-${item.gross}`}>
                                    {item.name}: {formatAlloyGramsDisplay(item.gross || 0)} g
                                    {showMetalLoss && lineLoss != null && Math.abs(lineLoss) >= 0.0005 ? (
                                      <span style={{
                                        marginLeft: '0.35rem',
                                        color: lineLoss < 0 ? '#B91C1C' : '#047857',
                                        fontWeight: 700,
                                        fontSize: '0.72rem',
                                      }}
                                      >
                                        ({formatAlloyMetalLoss(lineLoss)})
                                      </span>
                                    ) : null}
                                  </div>
                                )
                              })
                              : '—'}
                          </td>
                          <td style={{ padding: '0.6rem 0.75rem', fontSize: '0.8rem', color: '#64748B' }}>
                            {row.actorName || '—'}
                          </td>
                          {postingEnabled ? (
                            <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                onClick={() => openViewPostedMix(row)}
                                disabled={Boolean(mixActionId)}
                                style={{
                                  ...secondaryBtnStyle,
                                  padding: '0.28rem 0.55rem',
                                  fontSize: '0.75rem',
                                  marginRight: '0.35rem',
                                }}
                              >
                                View
                              </button>
                              {canAct ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditPostedMix(row)}
                                    disabled={
                                      Boolean(mixActionId)
                                      || posting
                                      || updating
                                      || updateOpen
                                      || updateBlockedByFloor
                                    }
                                    style={{
                                      ...secondaryBtnStyle,
                                      padding: '0.28rem 0.55rem',
                                      fontSize: '0.75rem',
                                      marginRight: '0.35rem',
                                      opacity: (mixActionId && !busy) || updateBlockedByFloor ? 0.55 : 1,
                                      borderColor: editingPosted?.id === row.id ? '#F59E0B' : secondaryBtnStyle.border,
                                      color: editingPosted?.id === row.id ? '#B45309' : secondaryBtnStyle.color,
                                    }}
                                    title={
                                      updateBlockedByFloor
                                        ? floorBlockTitle
                                        : (isHistory ? 'Edit this prior mix (inventory already restored)' : 'Edit and replace this active mix')
                                    }
                                  >
                                    {editingPosted?.id === row.id ? 'Editing…' : 'Edit'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openUpdatePostedMix(row)}
                                    disabled={
                                      Boolean(mixActionId)
                                      || posting
                                      || updating
                                      || updateOpen
                                      || updateBlockedByFloor
                                    }
                                    style={{
                                      ...secondaryBtnStyle,
                                      padding: '0.28rem 0.55rem',
                                      fontSize: '0.75rem',
                                      marginRight: '0.35rem',
                                      opacity: (mixActionId && !busy) || updateBlockedByFloor ? 0.55 : 1,
                                    }}
                                    title={
                                      updateBlockedByFloor
                                        ? floorBlockTitle
                                        : (isHistory
                                          ? 'Post a new updated mix from this prior (inventory already restored)'
                                          : (floorJob
                                            ? `Update mix (${floorJob.mixCode} in vault)`
                                            : 'Update finished weight / metal loss'))
                                    }
                                  >
                                    {busy ? '…' : 'Update'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeletePostedMix(row)}
                                    disabled={
                                      Boolean(mixActionId)
                                      || posting
                                      || updating
                                      || updateBlockedByFloor
                                    }
                                    style={{
                                      ...secondaryBtnStyle,
                                      padding: '0.28rem 0.55rem',
                                      fontSize: '0.75rem',
                                      color: '#B91C1C',
                                      borderColor: '#FECACA',
                                      opacity: (mixActionId && !busy) || updateBlockedByFloor ? 0.55 : 1,
                                    }}
                                    title={
                                      updateBlockedByFloor
                                        ? floorBlockTitle
                                        : (isHistory
                                          ? 'Remove this prior history from the list'
                                          : 'Delete mix, restore inventory, and remove from list')
                                    }
                                  >
                                    {busy ? '…' : 'Delete'}
                                  </button>
                                </>
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      )
                    })}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {newMixOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            mixFormMode === 'view'
              ? 'View posted mix'
              : (editingPosted ? 'Edit alloy mix' : 'New alloy mix')
          }
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 80,
            padding: '1rem',
          }}
        >
          <div style={{
            width: '100%',
            maxWidth: 920,
            background: '#FFFFFF',
            borderRadius: '0.7rem',
            padding: '1.1rem 1.2rem',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            maxHeight: '92vh',
            overflowY: 'auto',
          }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '0.75rem',
              marginBottom: '0.75rem',
            }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#111827' }}>
                  {mixFormMode === 'view'
                    ? 'View mix'
                    : (editingPosted
                      ? (editingPosted.isHistory ? 'Edit prior mix' : 'Edit posted mix')
                      : 'New mix')}
                </h3>
                <p style={{ margin: '0.35rem 0 0', fontSize: '0.82rem', color: '#475569', lineHeight: 1.45 }}>
                  {mixFormMode === 'view' ? (
                    <>
                      Same mix form as <strong>Edit</strong> — karat, finished product, and stock
                      <strong> selects</strong> are shown read-only. Use <strong>Edit</strong> to change
                      and post, or <strong>Update</strong> for finished-weight / metal-loss only.
                    </>
                  ) : editingPosted ? (
                    <>
                      <strong>Edit</strong> opens the full mix form — change karat, stocks, or weights, then
                      <strong> Post edited mix</strong> to reverse and replace this row as a normal <strong>Posted</strong> mix.
                      For finished-weight / metal-loss only, close and use <strong>Update</strong>.
                    </>
                  ) : (
                    <>
                      Choose karat → ratios fill in. Enter <strong>gold input</strong> → mix
                      <strong> Calc gross</strong> / post target (e.g. 75 @ 18K → 100). Other stocks
                      <strong> gross</strong> / <strong>purity</strong> stay manual.
                    </>
                  )}
                </p>
              </div>
              <button type="button" onClick={closeNewMixDialog} disabled={posting} style={secondaryBtnStyle}>
                Close
              </button>
            </div>

            {editingPosted ? (
              <div style={{
                marginBottom: '0.75rem',
                padding: '0.55rem 0.75rem',
                borderRadius: '0.45rem',
                border: mixFormMode === 'view' ? '1px solid #BBF7D0' : '1px solid #FDE68A',
                background: mixFormMode === 'view' ? '#F0FDF4' : '#FFFBEB',
                color: mixFormMode === 'view' ? '#166534' : '#92400E',
                fontSize: '0.8rem',
                fontWeight: 600,
              }}
              >
                {mixFormMode === 'view' ? 'Viewing' : 'Editing'}
                {' '}
                {editingPosted.karat ? `${editingPosted.karat}K ` : ''}
                {formatAlloyGramsDisplay(editingPosted.targetGross || 0)} g
                {' → '}
                {editingPosted.finishedName || 'finished'}
                {editingPosted.isHistory ? ' · prior history (inventory already restored)' : ''}
              </div>
            ) : null}

            <div style={{ marginBottom: '0.75rem', maxWidth: 148 }}>
              <label style={labelStyle} htmlFor="alloy-mix-batch-no">Batch No</label>
              <input
                id="alloy-mix-batch-no"
                type="text"
                value={batchNo}
                onChange={(e) => setBatchNo(e.target.value.toUpperCase())}
                onBlur={() => {
                  const normalized = normalizeAlloyMixBatchNo(batchNo)
                  if (normalized) setBatchNo(normalized)
                }}
                placeholder="BMG-0001"
                disabled={formLocked}
                readOnly={mixFormMode === 'view'}
                autoComplete="off"
                style={{
                  ...fieldStyle,
                  width: '100%',
                  maxWidth: 148,
                  padding: '0.4rem 0.5rem',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  letterSpacing: '0.02em',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                }}
                aria-label="Batch number"
              />
            </div>

            {mixFormMode === 'new' && !editingPosted ? (
              <div
                role="tablist"
                aria-label="New mix sections"
                style={{
                  display: 'flex',
                  gap: '0.35rem',
                  marginBottom: '0.85rem',
                  borderBottom: '1px solid #E2E8F0',
                  paddingBottom: '0.35rem',
                }}
              >
                {[
                  { id: 'mix', label: 'Mix' },
                  { id: 'available', label: 'Available stock' },
                ].map((tab) => {
                  const active = newMixTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      id={`alloy-mix-tab-${tab.id}`}
                      onClick={() => setNewMixTab(tab.id)}
                      style={{
                        padding: '0.4rem 0.85rem',
                        borderRadius: '0.4rem 0.4rem 0 0',
                        border: active ? '1px solid #FED7AA' : '1px solid transparent',
                        borderBottom: active ? '2px solid #EA580C' : '2px solid transparent',
                        background: active ? '#FFF7ED' : 'transparent',
                        color: active ? '#C2410C' : '#64748B',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                      }}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>
            ) : null}

            {mixFormMode === 'new' && !editingPosted && newMixTab === 'available' ? (
              <div role="tabpanel" aria-labelledby="alloy-mix-tab-available">
                <p style={{ margin: '0 0 0.75rem', fontSize: '0.82rem', color: '#475569', lineHeight: 1.45 }}>
                  Finished alloy on hand (e.g. <strong>Balance 22K Alloy</strong>).
                  Enter <strong>Use (g)</strong> — purity is already known (not editable).
                  Optionally add metal below (e.g. cadmium + gross + purity), then
                  <strong> Post as mix batch</strong> (Balance + metals) or
                  <strong> Add to mix</strong> to review on the Mix tab first.
                </p>
                {!availableFinishedStock.length ? (
                  <div style={{
                    padding: '1.1rem 0.85rem',
                    borderRadius: '0.55rem',
                    border: '1px dashed #CBD5E1',
                    background: '#F8FAFC',
                    color: '#64748B',
                    fontSize: '0.84rem',
                    textAlign: 'center',
                  }}
                  >
                    {karat
                      ? `No ${karat}K finished alloy balance on hand. Clear karat filter on Mix, or restock finished goods.`
                      : 'No finished alloy balance on hand. Post a mix first, or stock finished alloy products.'}
                  </div>
                ) : (
                  <div style={{
                    overflowX: 'auto',
                    border: '1px solid #E5E7EB',
                    borderRadius: '0.55rem',
                    background: '#FFFFFF',
                  }}
                  >
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                      <thead>
                        <tr style={{ background: '#F8FAFC', textAlign: 'left' }}>
                          <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B' }}>Finished stock</th>
                          <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>On hand</th>
                          <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Purity</th>
                          <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Use (g)</th>
                          <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B' }} />
                        </tr>
                      </thead>
                      <tbody>
                        {availableFinishedStock.map((option) => {
                          const id = String(option.id)
                          const suggested = suggestAvailableStockAddGross({
                            onHand: option.onHand,
                            lines,
                            targetGross,
                          })
                          const typed = availableStockGrossById[id]
                          const useValue = typed !== undefined ? typed : (suggested || option.onHand || '')
                          return (
                            <tr key={id} style={{ borderTop: '1px solid #F1F5F9' }}>
                              <td style={{ padding: '0.55rem 0.65rem' }}>
                                <div style={{ fontWeight: 700, color: '#111827', fontSize: '0.84rem' }}>
                                  {option.name}
                                </div>
                                <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: 2 }}>
                                  {option.karat ? `${option.karat}K` : '—'}
                                  {option.mainStock ? ` · ${option.mainStock}` : ''}
                                </div>
                              </td>
                              <td style={{
                                padding: '0.55rem 0.65rem',
                                textAlign: 'right',
                                fontWeight: 700,
                                fontSize: '0.84rem',
                                color: '#334155',
                              }}
                              >
                                {formatAlloyGramsDisplay(option.onHand)}
                              </td>
                              <td style={{
                                padding: '0.55rem 0.65rem',
                                textAlign: 'right',
                                fontSize: '0.82rem',
                                color: '#475569',
                              }}
                              >
                                {option.purity || '—'}
                              </td>
                              <td style={{ padding: '0.35rem 0.65rem', width: 110 }}>
                                <input
                                  aria-label={`Gross grams for ${option.name}`}
                                  type="number"
                                  step="0.0001"
                                  min="0"
                                  max={option.onHand}
                                  value={useValue}
                                  onChange={(e) => setAvailableStockGrossById((prev) => ({
                                    ...prev,
                                    [id]: e.target.value,
                                  }))}
                                  disabled={formLocked}
                                  style={{ ...fieldStyle, textAlign: 'right', fontWeight: 700 }}
                                />
                              </td>
                              <td style={{ padding: '0.45rem 0.65rem', whiteSpace: 'nowrap' }}>
                                <button
                                  type="button"
                                  onClick={() => addAvailableStockToMix(option)}
                                  disabled={formLocked}
                                  style={{
                                    ...secondaryBtnStyle,
                                    marginRight: '0.35rem',
                                    borderColor: '#FDBA74',
                                    color: '#C2410C',
                                    background: '#FFF7ED',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                  }}
                                >
                                  Add to mix
                                </button>
                                {postingEnabled ? (
                                  <button
                                    type="button"
                                    onClick={() => postAvailableStockAsMix(option)}
                                    disabled={formLocked || posting}
                                    style={{
                                      padding: '0.38rem 0.65rem',
                                      borderRadius: '0.4rem',
                                      border: 'none',
                                      background: posting ? '#CBD5E1' : '#EA580C',
                                      color: '#FFFFFF',
                                      fontWeight: 800,
                                      fontSize: '0.76rem',
                                      cursor: posting || formLocked ? 'not-allowed' : 'pointer',
                                    }}
                                  >
                                    {posting ? 'Posting…' : 'Post as mix batch'}
                                  </button>
                                ) : null}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div style={{
                  marginTop: '0.85rem',
                  padding: '0.75rem 0.8rem',
                  borderRadius: '0.55rem',
                  border: '1px solid #FED7AA',
                  background: '#FFF7ED',
                }}
                >
                  <div style={{ fontWeight: 800, color: '#9A3412', fontSize: '0.84rem', marginBottom: 4 }}>
                    Also add metal (optional)
                  </div>
                  <p style={{ margin: '0 0 0.65rem', fontSize: '0.76rem', color: '#9A3412', lineHeight: 1.4 }}>
                    Example: take some Balance 22K Alloy (Use g above) + cadmium gross / purity, then Post as mix batch.
                    Balance purity stays locked; only metal purity is entered here.
                  </p>
                  {availableWashExtras.length ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '0.55rem' }}>
                      {availableWashExtras.map((extra) => {
                        const metalOpt = availableWashMetalOptions.find((row) => String(row.id) === String(extra.stockId))
                          || stockOptions.find((row) => String(row.id) === String(extra.stockId))
                        return (
                          <div
                            key={extra.key}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(140px, 1.4fr) minmax(90px, 0.7fr) minmax(90px, 0.7fr) auto',
                              gap: '0.4rem',
                              alignItems: 'end',
                            }}
                          >
                            <div>
                              <label style={labelStyle} htmlFor={`wash-metal-${extra.key}`}>Metal</label>
                              <select
                                id={`wash-metal-${extra.key}`}
                                aria-label="Metal product for wash"
                                value={extra.stockId}
                                disabled={formLocked}
                                onChange={(e) => {
                                  const stockId = e.target.value
                                  const opt = availableWashMetalOptions.find((row) => String(row.id) === stockId)
                                    || stockOptions.find((row) => String(row.id) === stockId)
                                  setAvailableWashExtras((prev) => prev.map((row) => (
                                    row.key === extra.key
                                      ? {
                                        ...row,
                                        stockId,
                                        purity: opt?.purity != null && opt.purity !== ''
                                          ? String(opt.purity)
                                          : row.purity,
                                      }
                                      : row
                                  )))
                                }}
                                style={fieldStyle}
                              >
                                <option value="">Select metal</option>
                                {availableWashMetalOptions.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.name}
                                    {opt.quantity != null
                                      ? ` · ${formatAlloyGramsDisplay(opt.quantity)} g`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label style={labelStyle} htmlFor={`wash-gross-${extra.key}`}>Gross (g)</label>
                              <input
                                id={`wash-gross-${extra.key}`}
                                aria-label="Metal gross grams"
                                type="number"
                                step="0.0001"
                                min="0"
                                max={metalOpt?.quantity}
                                value={extra.gross}
                                disabled={formLocked}
                                onChange={(e) => setAvailableWashExtras((prev) => prev.map((row) => (
                                  row.key === extra.key ? { ...row, gross: e.target.value } : row
                                )))}
                                style={{ ...fieldStyle, textAlign: 'right', fontWeight: 700 }}
                                placeholder="0"
                              />
                            </div>
                            <div>
                              <label style={labelStyle} htmlFor={`wash-purity-${extra.key}`}>Purity</label>
                              <input
                                id={`wash-purity-${extra.key}`}
                                aria-label="Metal purity"
                                type="number"
                                step="0.0001"
                                min="0"
                                max="1"
                                value={extra.purity}
                                disabled={formLocked}
                                onChange={(e) => setAvailableWashExtras((prev) => prev.map((row) => (
                                  row.key === extra.key ? { ...row, purity: e.target.value } : row
                                )))}
                                style={{ ...fieldStyle, textAlign: 'right' }}
                                placeholder="1"
                              />
                            </div>
                            <button
                              type="button"
                              aria-label="Remove metal"
                              disabled={formLocked}
                              onClick={() => setAvailableWashExtras((prev) => prev.filter((row) => row.key !== extra.key))}
                              style={{ ...secondaryBtnStyle, padding: '0.45rem 0.55rem', marginBottom: 1 }}
                            >
                              Remove
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    disabled={formLocked || !availableWashMetalOptions.length}
                    onClick={() => setAvailableWashExtras((prev) => [...prev, createAvailableWashExtraRow()])}
                    style={{
                      ...secondaryBtnStyle,
                      borderColor: '#FDBA74',
                      color: '#C2410C',
                      background: '#FFFFFF',
                      fontWeight: 800,
                    }}
                  >
                    + Add metal
                  </button>
                  {!availableWashMetalOptions.length ? (
                    <div style={{ marginTop: 6, fontSize: '0.72rem', color: '#9A3412' }}>
                      No metal products in inventory yet (create cadmium / silver / copper in catalog).
                    </div>
                  ) : null}
                </div>

                <div style={{
                  display: 'flex',
                  gap: '0.55rem',
                  alignItems: 'center',
                  marginTop: '0.85rem',
                }}
                >
                  <button
                    type="button"
                    onClick={() => setNewMixTab('mix')}
                    style={secondaryBtnStyle}
                  >
                    ← Back to Mix
                  </button>
                  <button type="button" onClick={closeNewMixDialog} disabled={posting} style={{ ...secondaryBtnStyle, marginLeft: 'auto' }}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div role="tabpanel" aria-labelledby="alloy-mix-tab-mix">

            {finishedHint?.message ? (
              <div style={{
                display: 'inline-block',
                width: 'fit-content',
                maxWidth: '100%',
                marginBottom: '0.75rem',
                padding: '0.4rem 0.55rem',
                borderRadius: '0.4rem',
                border: `1px solid ${finishedHint.id ? '#BBF7D0' : '#E2E8F0'}`,
                background: finishedHint.id ? '#F0FDF4' : '#F8FAFC',
                color: finishedHint.id ? '#166534' : '#475569',
                fontSize: '0.75rem',
                lineHeight: 1.35,
              }}
              >
                {finishedHint.message}
              </div>
            ) : null}

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
              gap: '0.65rem',
              background: '#FFF7ED',
              border: '1px solid #FED7AA',
              borderRadius: '0.55rem',
              padding: '0.8rem',
              marginBottom: '0.85rem',
            }}
            >
              <div>
                <label style={labelStyle} htmlFor="gold-alloy-karat">Karat / allowing gold</label>
                <select
                  id="gold-alloy-karat"
                  aria-label="Karat"
                  value={karat}
                  onChange={(e) => onKaratChange(e.target.value)}
                  disabled={formLocked}
                  style={fieldStyle}
                >
                  <option value="">Select karat</option>
                  {GOLD_ALLOY_KARAT_RECIPES.map((row) => (
                    <option key={row.karat} value={row.karat}>{row.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="gold-alloy-gold-ratio">Gold ratio %</label>
                <input
                  id="gold-alloy-gold-ratio"
                  aria-label="Gold ratio percent"
                  type="number"
                  step="0.001"
                  value={goldRatio}
                  onChange={(e) => onGoldRatioChange(e.target.value)}
                  disabled={formLocked}
                  style={fieldStyle}
                  placeholder="e.g. 75"
                />
                {goldRatioFraction !== '' ? (
                  <div style={{ marginTop: 4, fontSize: '0.7rem', color: '#64748B' }}>
                    = {goldRatioFraction}
                  </div>
                ) : null}
              </div>
              <div>
                <label style={labelStyle} htmlFor="gold-alloy-alloy-ratio">Alloy ratio %</label>
                <input
                  id="gold-alloy-alloy-ratio"
                  aria-label="Alloy ratio percent"
                  type="number"
                  step="0.001"
                  value={alloyRatio}
                  onChange={(e) => onAlloyRatioChange(e.target.value)}
                  disabled={formLocked}
                  style={fieldStyle}
                  placeholder="e.g. 25"
                />
                {alloyRatioFraction !== '' ? (
                  <div style={{ marginTop: 4, fontSize: '0.7rem', color: '#64748B' }}>
                    = {alloyRatioFraction}
                  </div>
                ) : null}
              </div>
              <div>
                <label style={labelStyle} htmlFor="gold-alloy-gold-input">Gold input (g)</label>
                <input
                  id="gold-alloy-gold-input"
                  aria-label="Gold input weight"
                  type="number"
                  step="0.001"
                  min="0"
                  value={goldInput}
                  onChange={(e) => onGoldInputChange(e.target.value)}
                  disabled={formLocked}
                  style={fieldStyle}
                  placeholder="e.g. 75"
                />
                {calculatedMixGross ? (
                  <div style={{ marginTop: 4, fontSize: '0.7rem', color: '#B45309', fontWeight: 700 }}>
                    mix target {Number(calculatedMixGross).toLocaleString(undefined, { maximumFractionDigits: 4 })} g
                  </div>
                ) : null}
              </div>
              <div>
                <label style={labelStyle} htmlFor="gold-alloy-finished">Finished product (inventory IN)</label>
                <select
                  id="gold-alloy-finished"
                  aria-label="Finished alloy product"
                  value={finishedProductId}
                  onChange={(e) => setFinishedProductId(e.target.value)}
                  disabled={formLocked}
                  style={fieldStyle}
                >
                  <option value="">Select finished product</option>
                  {finishedOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label || option.name}
                      {option.quantity != null
                        ? ` · on hand ${formatAlloyGramsDisplay(option.quantity)} g`
                        : ''}
                    </option>
                  ))}
                </select>
                <div style={{ marginTop: 4, fontSize: '0.7rem', color: '#64748B', lineHeight: 1.35 }}>
                  {karat
                    ? `Post / Edit adds finished weight to this ${karat}K product only. Metals go OUT.`
                    : 'Select karat first — finished product locks to that karat’s inventory SKU.'}
                </div>
              </div>
            </div>

            <div style={{ overflowX: 'auto', border: '1px solid #E5E7EB', borderRadius: '0.55rem', background: '#FFFFFF' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', textAlign: 'left' }}>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B' }}>Stock</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B' }}>Product</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>On hand</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Gross</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Purity</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Pure wt</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Calc gross</th>
                    <th style={{ padding: '0.55rem 0.65rem', fontSize: '0.72rem', color: '#64748B' }} />
                  </tr>
                </thead>
                <tbody>
                  {!lines.length ? (
                    <tr>
                      <td colSpan={8} style={{ padding: '1rem 0.65rem', textAlign: 'center', color: '#64748B', fontSize: '0.84rem' }}>
                        Click <strong>+ Add stock</strong> to choose gold, silver, copper…
                      </td>
                    </tr>
                  ) : null}
                  {lines.map((line, index) => {
                    const option = stockOptions.find((row) => row.id === line.stockId)
                    const onHand = Number(option?.quantity || 0)
                    const need = Number(line.gross || 0)
                    const short = line.stockId && need > 0 && onHand + 0.0005 < need
                    const showSingleCalcGross = index === 0
                    const isAvailableStockLine = Boolean(line.fromAvailableStock)
                    const lineStockOptions = buildAlloyInputStockOptionsForLine(stockOptions, line.key, {
                      excludeIds: finishedProductId && !isAvailableStockLine ? [finishedProductId] : [],
                      selectedId: line.stockId,
                    })
                    return (
                      <tr key={line.key} style={{
                        borderTop: '1px solid #F1F5F9',
                        background: isAvailableStockLine ? '#FFFBEB' : undefined,
                      }}
                      >
                        <td style={{ padding: '0.45rem 0.65rem', fontWeight: 700, color: '#111827', textTransform: 'lowercase' }}>
                          {isAvailableStockLine ? 'available' : line.label}
                          {line.role === 'gold' ? (
                            <div style={{ fontWeight: 600, fontSize: '0.68rem', color: '#64748B', marginTop: 2 }}>
                              fine gold
                            </div>
                          ) : null}
                          {isAvailableStockLine ? (
                            <div style={{ fontWeight: 600, fontSize: '0.68rem', color: '#B45309', marginTop: 2 }}>
                              from Available stock
                            </div>
                          ) : null}
                        </td>
                        <td style={{ padding: '0.35rem 0.65rem' }}>
                          {isAvailableStockLine ? (
                            <div style={{
                              padding: '0.45rem 0.55rem',
                              borderRadius: '0.4rem',
                              border: '1px solid #FDE68A',
                              background: '#FFFBEB',
                              fontSize: '0.84rem',
                              fontWeight: 700,
                              color: '#92400E',
                            }}
                            >
                              {line.stockLabel || option?.name || line.label}
                            </div>
                          ) : (
                          <select
                            aria-label={`Product for ${line.label}`}
                            value={line.stockId}
                            onChange={(e) => onStockChange(line.key, e.target.value)}
                            disabled={formLocked}
                            style={fieldStyle}
                          >
                            <option value="">Select product</option>
                            {lineStockOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>{opt.inputLabel || opt.label}</option>
                            ))}
                          </select>
                          )}
                        </td>
                        <td style={{
                          padding: '0.45rem 0.65rem',
                          textAlign: 'right',
                          fontWeight: 700,
                          color: short ? '#B91C1C' : '#334155',
                          fontSize: '0.82rem',
                        }}
                        >
                          {line.stockId ? formatAlloyGramsDisplay(onHand) : '—'}
                        </td>
                        <td style={{ padding: '0.35rem 0.65rem' }}>
                          <input
                            aria-label={`Gross for ${line.label}`}
                            type="number"
                            step="0.0001"
                            value={line.gross}
                            onChange={(e) => updateLine(line.key, { gross: e.target.value })}
                            disabled={formLocked}
                            style={{ ...fieldStyle, textAlign: 'right' }}
                            placeholder="0"
                          />
                        </td>
                        <td style={{ padding: '0.35rem 0.65rem' }}>
                          <input
                            aria-label={`Purity for ${line.label}`}
                            type="number"
                            step="0.0001"
                            value={line.purity}
                            onChange={(e) => updateLine(line.key, { purity: e.target.value })}
                            disabled={formLocked || isAvailableStockLine}
                            readOnly={isAvailableStockLine}
                            style={{
                              ...fieldStyle,
                              textAlign: 'right',
                              background: isAvailableStockLine ? '#FFFBEB' : fieldStyle.background,
                            }}
                            placeholder="1"
                          />
                        </td>
                        <td style={{ padding: '0.45rem 0.65rem', textAlign: 'right', fontWeight: 700, color: '#0F172A', fontSize: '0.82rem' }}>
                          {Number(line.pure || 0)
                            ? formatAlloyGramsDisplay(line.pure)
                            : '—'}
                        </td>
                        {showSingleCalcGross ? (
                          <td
                            rowSpan={Math.max(lines.length, 1)}
                            style={{
                              padding: '0.45rem 0.65rem',
                              textAlign: 'right',
                              fontWeight: 800,
                              color: '#B45309',
                              fontSize: '0.95rem',
                              background: calculatedMixGross ? '#FFFBEB' : 'transparent',
                              verticalAlign: 'middle',
                              borderLeft: '1px solid #F1F5F9',
                            }}
                          >
                            {calculatedMixGross
                              ? Number(calculatedMixGross).toLocaleString(undefined, { maximumFractionDigits: 4 })
                              : '—'}
                            {calculatedMixGross ? (
                              <div style={{ fontSize: '0.68rem', color: '#94A3B8', fontWeight: 600, marginTop: 4 }}>
                                mix total
                              </div>
                            ) : null}
                          </td>
                        ) : null}
                        <td style={{ padding: '0.35rem 0.4rem' }}>
                          {mixFormMode === 'view' ? null : (
                          <button
                            type="button"
                            aria-label={`Remove ${line.label}`}
                            onClick={() => removeRow(line.key)}
                            disabled={formLocked}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: '#94A3B8',
                              fontWeight: 700,
                              cursor: formLocked ? 'not-allowed' : 'pointer',
                              fontSize: '0.78rem',
                            }}
                          >
                            Remove
                          </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid #E2E8F0', background: '#F8FAFC' }}>
                    <td colSpan={3} style={{ padding: '0.6rem 0.65rem', fontWeight: 800, color: '#111827', fontSize: '0.82rem' }}>
                      Total / target
                    </td>
                    <td style={{ padding: '0.6rem 0.65rem', textAlign: 'right', fontWeight: 800 }}>
                      {formatAlloyGramsDisplay(summary.totalGross)}
                    </td>
                    <td />
                    <td style={{
                      padding: '0.6rem 0.65rem',
                      textAlign: 'right',
                      fontWeight: 800,
                      color: summary.balanced ? '#166534' : '#B45309',
                      fontSize: '0.8rem',
                    }}
                    >
                      {summary.checkLabel}
                    </td>
                    <td style={{ padding: '0.6rem 0.65rem', textAlign: 'right', fontWeight: 800, color: '#B45309', fontSize: '0.82rem' }}>
                      {calculatedMixGross
                        ? Number(calculatedMixGross).toLocaleString(undefined, { maximumFractionDigits: 4 })
                        : '—'}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.55rem',
              alignItems: 'center',
              marginTop: '0.75rem',
              position: 'relative',
              zIndex: 5,
            }}
            >
              {mixFormMode === 'view' ? (
                <>
                  {postingEnabled && editingPosted ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditPostedMix(editingPosted)}
                        style={secondaryBtnStyle}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => openUpdatePostedMix(editingPosted)}
                        style={{
                          padding: '0.45rem 0.8rem',
                          borderRadius: '0.4rem',
                          border: 'none',
                          background: '#EA580C',
                          color: '#FFFFFF',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        Update
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeNewMixDialog()
                          onDeletePostedMix(editingPosted)
                        }}
                        style={{
                          ...secondaryBtnStyle,
                          color: '#B91C1C',
                          borderColor: '#FECACA',
                        }}
                      >
                        Delete
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={closeNewMixDialog}
                    disabled={posting}
                    style={{ ...secondaryBtnStyle, marginLeft: 'auto' }}
                  >
                    Close
                  </button>
                </>
              ) : (
                <>
                  <div style={{ position: 'relative', flex: '0 0 auto' }}>
                    <button
                      type="button"
                      aria-label="Add stock"
                      aria-haspopup="menu"
                      aria-expanded={addMenuOpen}
                      onClick={() => setAddMenuOpen((open) => !open)}
                      disabled={!availableLineTemplates.length || formLocked}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        padding: '0.38rem 0.7rem',
                        borderRadius: '0.4rem',
                        border: '1px solid #FDBA74',
                        background: availableLineTemplates.length ? '#FFF7ED' : '#F8FAFC',
                        color: availableLineTemplates.length ? '#C2410C' : '#94A3B8',
                        fontWeight: 800,
                        fontSize: '0.8rem',
                        cursor: availableLineTemplates.length && !formLocked ? 'pointer' : 'not-allowed',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      + Add stock
                      <span aria-hidden="true" style={{ fontSize: '0.65rem', lineHeight: 1 }}>
                        {addMenuOpen ? '▴' : '▾'}
                      </span>
                    </button>
                    {addMenuOpen && availableLineTemplates.length ? (
                      <div
                        role="menu"
                        aria-label="Choose stock to add"
                        style={{
                          position: 'absolute',
                          bottom: 'calc(100% + 0.4rem)',
                          left: 0,
                          minWidth: 168,
                          background: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          borderRadius: '0.5rem',
                          boxShadow: '0 12px 28px rgba(15, 23, 42, 0.16)',
                          zIndex: 120,
                          padding: '0.35rem',
                        }}
                      >
                        {availableLineTemplates.map((row) => (
                          <button
                            key={row.key}
                            type="button"
                            role="menuitem"
                            onClick={() => addRow(row.key)}
                            style={{
                              display: 'block',
                              width: '100%',
                              textAlign: 'left',
                              padding: '0.48rem 0.65rem',
                              border: 'none',
                              borderRadius: '0.35rem',
                              background: 'transparent',
                              fontWeight: 700,
                              fontSize: '0.82rem',
                              color: '#0F172A',
                              cursor: 'pointer',
                              textTransform: 'capitalize',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = '#FFF7ED' }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                          >
                            {row.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <button type="button" onClick={closeNewMixDialog} disabled={posting} style={secondaryBtnStyle}>
                    Cancel
                  </button>
                  {postingEnabled ? (
                    <button
                      type="button"
                      onClick={submitPost}
                      disabled={posting || !postCheck.ok}
                      style={{
                        marginLeft: 'auto',
                        padding: '0.5rem 0.9rem',
                        borderRadius: '0.45rem',
                        border: 'none',
                        background: postCheck.ok && !posting ? '#EA580C' : '#CBD5E1',
                        color: '#FFFFFF',
                        fontWeight: 800,
                        fontSize: '0.85rem',
                        cursor: postCheck.ok && !posting ? 'pointer' : 'not-allowed',
                      }}
                    >
                      {posting
                        ? 'Posting…'
                        : (editingPosted
                          ? (editingPosted.isHistory ? 'Post mix to inventory' : 'Post edited mix')
                          : 'Post mix to inventory')}
                    </button>
                  ) : null}
                </>
              )}
            </div>

            {mixFormMode !== 'view' && !postCheck.ok && postingEnabled ? (
              <p style={{ margin: '0.55rem 0 0', fontSize: '0.78rem', color: '#B45309' }}>{postCheck.message}</p>
            ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {updateOpen && updatePosted ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Update posted alloy mix"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 80,
            padding: '1rem',
          }}
        >
          <div style={{
            width: '100%',
            maxWidth: 720,
            background: '#FFFFFF',
            borderRadius: '0.7rem',
            padding: '1.1rem 1.2rem',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            maxHeight: '90vh',
            overflowY: 'auto',
          }}
          >
            <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#111827' }}>Update posted mix</h3>
            <p style={{ margin: '0.45rem 0 0.75rem', fontSize: '0.84rem', color: '#475569', lineHeight: 1.5 }}>
              <strong>Update</strong> adjusts finished weight / oxidation loss and posts a new <strong>Updated</strong> version
              (keeps the original as linked history). Remaining metals must equal <strong>Allowed wt</strong>.
              {' '}
              Loss vs original inputs (oxidation) updates <strong>Metal Loss metal balance only</strong>
              {' '}(AML grams via mapping <strong>{ALLOY_METAL_LOSS_MAPPING_TYPE}</strong>
              {alloyMetalLossMapping ? ' ✓' : ' — create in Mappings first'}; USD is entered manually).
              {' '}
              Further Updates keep <strong>cumulative</strong> loss from the first consume (e.g. 1 g then +0.5 g → 1.5 g), not only the last delta. Currency does not auto-post. <strong>Purity</strong> = mix share.
            </p>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: '0.65rem',
              marginBottom: '0.85rem',
              padding: '0.7rem 0.8rem',
              borderRadius: '0.5rem',
              border: '1px dashed #86EFAC',
              background: '#F0FDF4',
            }}
            >
              <div>
                <div style={{ ...labelStyle, color: '#166534' }}>Allowed wt / Gross (g)</div>
                <input
                  aria-label="Update finished gross weight"
                  type="number"
                  step="0.001"
                  min="0"
                  value={updateFinishedGross}
                  onChange={(e) => onUpdateFinishedGrossChange(e.target.value)}
                  style={{ ...fieldStyle, fontWeight: 800 }}
                />
                <div style={{ marginTop: 4, fontSize: '0.7rem', color: '#64748B' }}>
                  was {formatAlloyGramsDisplay(updateOriginalFinishedGross || 0)} g
                </div>
              </div>
              <div>
                <div style={{ ...labelStyle, color: '#166534' }}>Pure / achieved</div>
                <div style={{
                  padding: '0.45rem 0.55rem',
                  borderRadius: '0.4rem',
                  border: '1px solid #BBF7D0',
                  background: '#FFFFFF',
                  fontWeight: 800,
                  color: '#0F172A',
                  fontSize: '0.9rem',
                }}
                >
                  {updateFinishedPure
                    ? `${formatAlloyGramsDisplay(updateFinishedPure)} g`
                    : '—'}
                  {normalizeAlloyPurity(updateFinishedPurityPct) > 0 ? (
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#047857', marginTop: 2 }}>
                      {normalizeAlloyPurity(updateFinishedPurityPct).toFixed(2)}
                      {updateAchievedKarat !== '' ? ` · ${updateAchievedKarat}K` : ''}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '0.75rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', background: '#F8FAFC' }}>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B' }}>Stock</th>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B' }}>Product</th>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Gross (g)</th>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Purity</th>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Pure</th>
                  <th style={{ padding: '0.45rem 0.5rem', fontSize: '0.72rem', color: '#64748B', textAlign: 'right' }}>Metal loss</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ borderTop: '1px solid #F1F5F9', background: '#FFFBEB' }}>
                  <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.82rem', fontWeight: 700, color: '#0F172A' }}>
                    finished
                    <div style={{ fontWeight: 600, fontSize: '0.7rem', color: '#94A3B8' }}>
                      {updatePosted.karat ? `${updatePosted.karat}K IN` : 'IN'}
                    </div>
                  </td>
                  <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.82rem', fontWeight: 600, color: '#334155' }}>
                    {updatePosted.finishedName || 'Finished alloy'}
                  </td>
                  <td style={{ padding: '0.45rem 0.5rem', textAlign: 'right', fontWeight: 800, fontSize: '0.82rem' }}>
                    {Number(updateFinishedGross) > 0
                      ? formatAlloyGramsDisplay(updateFinishedGross)
                      : '—'}
                  </td>
                  <td style={{
                    padding: '0.45rem 0.5rem',
                    textAlign: 'right',
                    fontSize: '0.82rem',
                    color: '#CBD5E1',
                  }}
                  >
                    —
                  </td>
                  <td style={{ padding: '0.45rem 0.5rem', textAlign: 'right', fontWeight: 700, fontSize: '0.82rem', color: '#334155' }}>
                    {updateFinishedPure
                      ? formatAlloyGramsDisplay(updateFinishedPure)
                      : '—'}
                  </td>
                  <td style={{
                    padding: '0.45rem 0.5rem',
                    textAlign: 'right',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    color: updateMetalLossTotal.finished < 0 ? '#B91C1C' : (updateMetalLossTotal.finished > 0 ? '#047857' : '#64748B'),
                  }}
                  >
                    {formatAlloyMetalLoss(updateMetalLossTotal.finished)}
                  </td>
                </tr>
                {(updateMetalLines || []).map((line) => {
                  const loss = computeAlloyMetalLoss(line.gross, line.originalGross)
                  return (
                    <tr key={line.key} style={{ borderTop: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.82rem', fontWeight: 700, color: '#0F172A', textTransform: 'lowercase' }}>
                        {line.label || line.key}
                        <div style={{ fontWeight: 500, fontSize: '0.7rem', color: '#94A3B8' }}>OUT</div>
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.82rem', fontWeight: 600, color: '#334155' }}>
                        {line.stockLabel || line.label || 'Metal'}
                      </td>
                      <td
                        style={{
                          padding: '0.45rem 0.5rem',
                          textAlign: 'right',
                          fontWeight: 700,
                          fontSize: '0.82rem',
                          color: '#0F172A',
                        }}
                        title="Metal gross = mix share × Allowed wt (updates when purity/share changes)"
                      >
                        {Number(line.gross) > 0
                          ? formatAlloyGramsDisplay(line.gross)
                          : '—'}
                      </td>
                      <td style={{ padding: '0.35rem 0.5rem' }}>
                        <input
                          aria-label={`Update ${line.stockLabel || line.label} purity fraction`}
                          type="number"
                          step="0.0001"
                          min="0"
                          max="1"
                          value={line.purityPercent ?? ''}
                          onChange={(e) => patchUpdateMetalLine(line.key, {
                            purityPercent: clampPurityFractionInput(e.target.value),
                          })}
                          style={{ ...fieldStyle, textAlign: 'right' }}
                          placeholder="e.g. 0.75"
                        />
                      </td>
                      <td style={{
                        padding: '0.45rem 0.5rem',
                        textAlign: 'right',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        color: '#334155',
                      }}
                      >
                        {Number(line.pure) > 0
                          ? formatAlloyGramsDisplay(line.pure)
                          : '—'}
                      </td>
                      <td style={{
                        padding: '0.45rem 0.5rem',
                        textAlign: 'right',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        color: loss < 0 ? '#B91C1C' : (loss > 0 ? '#047857' : '#64748B'),
                      }}
                      >
                        {formatAlloyMetalLoss(loss)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: '2px solid #E2E8F0', background: '#F8FAFC' }}>
                  <td colSpan={2} style={{ padding: '0.55rem 0.5rem', fontWeight: 800, fontSize: '0.8rem' }}>
                    Achieved purity
                  </td>
                  <td style={{ padding: '0.55rem 0.5rem', textAlign: 'right', fontWeight: 800, fontSize: '0.85rem' }}>
                    {Number(updateFinishedGross) > 0
                      ? `${formatAlloyGramsDisplay(updateFinishedGross)} g`
                      : '—'}
                  </td>
                  <td colSpan={2} style={{ padding: '0.55rem 0.5rem', textAlign: 'right', fontSize: '0.78rem', color: '#047857', fontWeight: 700 }}>
                    {normalizeAlloyPurity(updateFinishedPurityPct) > 0
                      ? `${normalizeAlloyPurity(updateFinishedPurityPct).toFixed(2)} · ${updateAchievedKarat || '—'}K · pure ${formatAlloyGramsDisplay(updateFinishedPure || 0)}`
                      : '—'}
                  </td>
                  <td style={{
                    padding: '0.55rem 0.5rem',
                    textAlign: 'right',
                    fontWeight: 800,
                    fontSize: '0.8rem',
                    color: updateMetalLossTotal.metals < 0 ? '#B91C1C' : '#64748B',
                  }}
                  >
                    metals {formatAlloyMetalLoss(updateMetalLossTotal.metals)}
                  </td>
                </tr>
              </tfoot>
            </table>
            {!updateMixBalance.balanced ? (
              <div style={{ margin: '0 0 0.65rem' }}>
                <p style={{ margin: 0, fontSize: '0.78rem', color: '#B45309', fontWeight: 600 }}>
                  {updateMixBalance.message}
                </p>
                {updateMixBalance.metalGross > 0 && updateMixBalance.metalGross + 0.0005 < updateMixBalance.target ? (
                  <button
                    type="button"
                    onClick={() => onUpdateFinishedGrossChange(String(updateMixBalance.metalGross))}
                    style={{ ...secondaryBtnStyle, marginTop: '0.45rem', borderColor: '#F59E0B', color: '#92400E' }}
                  >
                    Set Allowed wt to {updateMixBalance.metalGross} g (metals remaining)
                  </button>
                ) : null}
              </div>
            ) : updateMixBalance.oxidationLoss > 0.0005 ? (
              <p style={{ margin: '0 0 0.65rem', fontSize: '0.78rem', color: '#B45309', fontWeight: 600 }}>
                Cumulative oxidation {updateMixBalance.oxidationLoss} g (from first consume) will update Metal Loss grams
                {' '}({alloyMetalLossMapping
                  ? `mapping ${ALLOY_METAL_LOSS_MAPPING_TYPE}`
                  : `mapping ${ALLOY_METAL_LOSS_MAPPING_TYPE} — create in Mappings first`}
                ; USD manual).
              </p>
            ) : null}
            <div style={{ display: 'flex', gap: '0.55rem', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={closeUpdateDialog}
                disabled={updating}
                style={secondaryBtnStyle}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitUpdatePostedMix}
                disabled={
                  updating
                  || !updateMixBalance.balanced
                  || !(Number(updateFinishedPurityPct) > 0)
                  || !(updateMetalLines || []).some((line) => Number(line.gross) > 0 && Number(line.purityPercent) > 0)
                }
                style={{
                  padding: '0.45rem 0.8rem',
                  borderRadius: '0.4rem',
                  border: 'none',
                  background: (
                    updating
                    || !updateMixBalance.balanced
                    || !(Number(updateFinishedPurityPct) > 0)
                    || !(updateMetalLines || []).some((line) => Number(line.gross) > 0 && Number(line.purityPercent) > 0)
                  )
                    ? '#CBD5E1'
                    : '#EA580C',
                  color: '#FFFFFF',
                  fontWeight: 800,
                  cursor: (
                    updating
                    || !updateMixBalance.balanced
                    || !(Number(updateFinishedPurityPct) > 0)
                    || !(updateMetalLines || []).some((line) => Number(line.gross) > 0 && Number(line.purityPercent) > 0)
                  )
                    ? 'not-allowed'
                    : 'pointer',
                }}
              >
                {updating ? 'Updating…' : 'Update mix'}
              </button>
            </div>
          </div>
        </div>
      ) : null}


    </div>
  )
}
