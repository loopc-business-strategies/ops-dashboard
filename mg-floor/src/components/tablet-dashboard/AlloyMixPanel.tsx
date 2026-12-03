import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  type AppStateStatus,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { buttonShadow, tabletDashboard as td } from '@/src/theme'
import {
  addMetalToVaultMixJob,
  allocateAlloyMixJob,
  listAlloyMixJobs,
  listInventoryProducts,
  receiveAlloyMixJob,
  transferVaultMixToFinished,
  type AlloyMixJob,
} from '@/src/api/alloyMixJobs'
import { FLOOR_DEPARTMENTS, floorDepartmentLabel } from '@/src/config/floorDepartments'
import {
  buildAllocateWeightPayload,
  formatAllocateSuccess,
  formatInputComponents,
  formatTotalGramsLabel,
  resolveAllocateWeight,
  sumInputComponentGrams,
} from './alloyMixAllocate'
import { IdleFade } from './IdleFade'
import {
  groupVaultMetalOptions,
  vaultMetalProductOptions,
  type VaultMetalProductOption,
} from './vaultAddMetal'

/** Soft refresh so ERP Post / PD allocate appear without remount (no socket on tablet). */
const MIX_JOBS_POLL_MS = 60000

type Props = {
  token: string | null
  department: string
  idle?: boolean
  onIdlePress?: () => void
  /** Bump to force reload (e.g. after FM workbook sync). */
  refreshKey?: string
  /** Open mixes in this department — used so Metal In/Out can reuse AMX as batch no. */
  onJobsChange?: (jobs: AlloyMixJob[]) => void
  /** After Approve seeds Metal In — refresh batch approval list immediately. */
  onReceiveDone?: () => void
  /** Incoming Accept/Reject — only the assigned department manager. */
  canReceive?: boolean
  receiveBlockedReason?: string | null
}

export function AlloyMixPanel({
  token,
  department,
  idle = false,
  onIdlePress,
  refreshKey = '',
  onJobsChange,
  onReceiveDone,
  canReceive = true,
  receiveBlockedReason = null,
}: Props) {
  const [jobs, setJobs] = useState<AlloyMixJob[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [allocating, setAllocating] = useState<AlloyMixJob | null>(null)
  const [allocWeight, setAllocWeight] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [addingMetal, setAddingMetal] = useState<AlloyMixJob | null>(null)
  const [metalCatalog, setMetalCatalog] = useState<VaultMetalProductOption[]>([])
  const [selectedMetal, setSelectedMetal] = useState<VaultMetalProductOption | null>(null)
  const [metalPickerOpen, setMetalPickerOpen] = useState(false)
  const [addGross, setAddGross] = useState('')
  const [addPurity, setAddPurity] = useState('')
  const [transferringFinished, setTransferringFinished] = useState<AlloyMixJob | null>(null)
  const [finishedMode, setFinishedMode] = useState<'existing' | 'new'>('existing')
  const [finishedProductId, setFinishedProductId] = useState('')
  const [finishedNewName, setFinishedNewName] = useState('')
  const [finishedNewSku, setFinishedNewSku] = useState('')
  const [finishedGross, setFinishedGross] = useState('')
  const [finishedPcs, setFinishedPcs] = useState('')
  const [finishedNote, setFinishedNote] = useState('')
  const requestRef = useRef(0)
  const isVault = department === 'vault_room'

  const load = useCallback(async (opts?: { soft?: boolean }) => {
    if (!token || !department) {
      setJobs([])
      return
    }
    const request = ++requestRef.current
    if (!opts?.soft) setLoading(true)
    if (!opts?.soft) setError('')
    try {
      const res = await listAlloyMixJobs({ token, department })
      if (request !== requestRef.current) return
      setJobs(Array.isArray(res.jobs) ? res.jobs : [])
      if (!opts?.soft) setError('')
    } catch (err: unknown) {
      if (request !== requestRef.current) return
      const message = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || 'Failed to load mixes')
        : 'Failed to load mixes'
      // Soft poll failures keep the last list so a blip does not blank the panel.
      if (!opts?.soft) {
        setError(message)
        setJobs([])
      }
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [token, department])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  const incoming = useMemo(
    () => jobs.filter((j) => j.status === 'pending_receive' || j.pendingReceive),
    [jobs],
  )
  const activeJobs = useMemo(
    () => jobs.filter((j) => j.status !== 'pending_receive' && !j.pendingReceive),
    [jobs],
  )

  useEffect(() => {
    // Metal In batch choices only use accepted (in_department / vault) mixes.
    onJobsChange?.(activeJobs)
  }, [activeJobs, onJobsChange])

  useEffect(() => {
    if (!token || !department) return undefined
    const id = setInterval(() => {
      load({ soft: true })
    }, MIX_JOBS_POLL_MS)
    return () => clearInterval(id)
  }, [token, department, load])

  useEffect(() => {
    if (!token || !department) return undefined
    const onChange = (state: AppStateStatus) => {
      if (state === 'active') load({ soft: true })
    }
    const sub = AppState.addEventListener('change', onChange)
    return () => sub.remove()
  }, [token, department, load])

  useEffect(() => {
    if (!successMsg) return undefined
    const id = setTimeout(() => setSuccessMsg(''), 3500)
    return () => clearTimeout(id)
  }, [successMsg])

  const destOptions = useMemo(
    () => FLOOR_DEPARTMENTS.filter((d) => d.key !== department),
    [department],
  )

  const metalGroups = useMemo(() => groupVaultMetalOptions(metalCatalog), [metalCatalog])

  const loadMetalCatalog = useCallback(async () => {
    if (!token || !isVault) {
      setMetalCatalog([])
      return
    }
    try {
      const res = await listInventoryProducts({ token })
      setMetalCatalog(vaultMetalProductOptions(res.products || []))
    } catch {
      setMetalCatalog([])
    }
  }, [token, isVault])

  useEffect(() => {
    loadMetalCatalog()
  }, [loadMetalCatalog, refreshKey])

  const openAllocate = (job: AlloyMixJob) => {
    setAddingMetal(null)
    setAllocating(job)
    setAllocWeight(String(job.targetGross ?? ''))
    setSuccessMsg('')
    setError('')
  }

  const openAddMetal = (job: AlloyMixJob) => {
    setAllocating(null)
    setAddingMetal(job)
    setSelectedMetal(null)
    setMetalPickerOpen(false)
    setAddGross('')
    setAddPurity('')
    setSuccessMsg('')
    setError('')
    loadMetalCatalog()
  }

  const closeAddMetal = (force = false) => {
    if (busyId && !force) return
    setAddingMetal(null)
    setSelectedMetal(null)
    setMetalPickerOpen(false)
    setAddGross('')
    setAddPurity('')
  }

  const pickMetal = (opt: VaultMetalProductOption) => {
    setSelectedMetal(opt)
    setAddPurity(opt.purity || '')
    setMetalPickerOpen(false)
  }

  const onSaveAddMetal = async () => {
    if (!token || !addingMetal || !selectedMetal) {
      setError('Select a metal product')
      return
    }
    const gross = Number(String(addGross).replace(',', '.'))
    if (!Number.isFinite(gross) || gross <= 0) {
      setError('Enter gross greater than zero')
      return
    }
    const purityRaw = String(addPurity || '').trim()
    let purityNum: number | null = purityRaw ? Number(purityRaw.replace(',', '.')) : null
    if (purityRaw) {
      if (!Number.isFinite(purityNum as number) || (purityNum as number) <= 0) {
        setError('Enter purity as a fraction (e.g. 1 or 0.999)')
        return
      }
      // Accept Post Mix style (1) or legacy percent (100) — normalize to fraction.
      if ((purityNum as number) > 1.2 && (purityNum as number) <= 100) {
        purityNum = Math.round(((purityNum as number) / 100) * 1e6) / 1e6
      } else if ((purityNum as number) > 100) {
        purityNum = Math.round(((purityNum as number) / 1000) * 1e6) / 1e6
      }
      if ((purityNum as number) > 1) {
        setError('Purity cannot be more than 1')
        return
      }
    }
    const mixCode = addingMetal.mixCode
    setBusyId(addingMetal.id)
    setError('')
    try {
      const res = await addMetalToVaultMixJob({
        token,
        mixId: addingMetal.id,
        productId: selectedMetal.id,
        gross,
        purity: purityNum,
      })
      const metalName = selectedMetal.name
      const nextGross = res.job?.targetGross
      setBusyId('')
      closeAddMetal(true)
      await load({ soft: true })
      setSuccessMsg(
        `Added ${metalName} +${gross} g to ${mixCode}`
        + (nextGross != null ? ` · now ${nextGross} g` : ''),
      )
      return
    } catch (err: unknown) {
      const message = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || 'Add metal failed')
        : 'Add metal failed'
      setError(message)
    } finally {
      setBusyId('')
    }
  }

  const openFinishedTransfer = (job: AlloyMixJob) => {
    setError('')
    setSuccessMsg('')
    setTransferringFinished(job)
    setFinishedMode('existing')
    setFinishedProductId('')
    setFinishedNewName('')
    setFinishedNewSku('')
    setFinishedGross(job.targetGross != null ? String(job.targetGross) : '')
    setFinishedPcs('')
    setFinishedNote('')
  }

  const closeFinishedTransfer = (force = false) => {
    if (busyId && !force) return
    setTransferringFinished(null)
    setError('')
  }

  const confirmFinishedTransfer = async () => {
    if (!token || !transferringFinished) return
    const gross = Number(String(finishedGross).replace(',', '.'))
    if (!Number.isFinite(gross) || gross <= 0) {
      setError('Enter transfer weight (g) greater than 0')
      return
    }
    const maxGross = Number(transferringFinished.targetGross || 0)
    if (maxGross > 0 && gross > maxGross + 0.0005) {
      setError(`Weight cannot exceed vault available (${maxGross} g)`)
      return
    }
    const pcs = finishedPcs.trim() === '' ? 0 : Math.max(0, Math.round(Number(finishedPcs) || 0))
    if (finishedMode === 'new' && !finishedNewName.trim()) {
      setError('Enter a name for the new finished jewelry product')
      return
    }
    if (finishedMode === 'existing' && !finishedProductId) {
      setError('Select an existing product or switch to + New Product')
      return
    }
    const mixCode = transferringFinished.mixCode
    setBusyId(transferringFinished.id)
    setError('')
    try {
      const res = await transferVaultMixToFinished({
        token,
        mixId: transferringFinished.id,
        ...(finishedMode === 'new'
          ? { newProduct: { name: finishedNewName.trim(), sku: finishedNewSku.trim(), category: 'Finished Jewelry' } }
          : { productId: finishedProductId }),
        gross,
        pcs,
        note: finishedNote.trim(),
      })
      setBusyId('')
      closeFinishedTransfer(true)
      await load({ soft: true })
      setSuccessMsg(
        `Transferred ${gross} g of ${mixCode} → ${res.product?.name || 'Finished Jewelry'}`
        + (pcs ? ` (${pcs} pcs)` : ''),
      )
    } catch (err: unknown) {
      const message = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || 'Transfer failed')
        : 'Transfer failed'
      setError(message)
    } finally {
      setBusyId('')
    }
  }

  const onAllocate = async (toDepartment: string) => {
    if (!token || !allocating) return
    const { available, weight, error: weightError } = resolveAllocateWeight(
      allocating.targetGross,
      allocWeight,
    )
    if (weightError) {
      setError(weightError)
      return
    }
    const fromCode = allocating.mixCode
    const destLabel = floorDepartmentLabel(toDepartment) || toDepartment
    setBusyId(allocating.id)
    setError('')
    try {
      const res = await allocateAlloyMixJob({
        token,
        mixId: allocating.id,
        toDepartment,
        ...buildAllocateWeightPayload(available, weight),
      })
      setAllocating(null)
      setAllocWeight('')
      await load({ soft: true })
      setSuccessMsg(formatAllocateSuccess({
        partial: res.partial,
        pendingReceive: res.pendingReceive ?? res.job?.pendingReceive ?? res.job?.status === 'pending_receive',
        fromCode,
        destLabel,
        weight,
        childMixCode: res.childJob?.mixCode,
        parentRemaining: res.parentJob?.targetGross,
      }))
    } catch (err: unknown) {
      const message = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || 'Allocate failed')
        : 'Allocate failed'
      setError(message)
    } finally {
      setBusyId('')
    }
  }

  const onReceive = async (job: AlloyMixJob, decision: 'APPROVED' | 'REJECTED') => {
    if (!token) return
    if (idle) {
      onIdlePress?.()
      return
    }
    if (!canReceive) {
      setError(receiveBlockedReason || 'Only the assigned manager can approve or reject incoming batches.')
      return
    }
    setBusyId(job.id)
    setError('')
    try {
      const res = await receiveAlloyMixJob({ token, mixId: job.id, decision })
      await load({ soft: true })
      if (decision === 'APPROVED') onReceiveDone?.()
      setSuccessMsg(
        decision === 'APPROVED'
          ? `Approved ${res.job.mixCode} — Metal In queued for F.M`
          : `Rejected ${job.mixCode} — returned to ${floorDepartmentLabel(job.pendingFromDepartment) || 'Vault Room'}`,
      )
    } catch (err: unknown) {
      const message = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || 'Receive failed')
        : 'Receive failed'
      setError(message)
    } finally {
      setBusyId('')
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={[styles.header, idle && styles.headerIdle]}>
        <Text style={styles.headerText}>Alloy Mix</Text>
        <Text style={styles.headerSub}>
          {floorDepartmentLabel(department) || 'Department'}
        </Text>
      </View>
      <IdleFade idle={idle} style={styles.body}>
        {loading ? (
          <ActivityIndicator color={td.orange} style={{ marginVertical: 12 }} />
        ) : null}
        {successMsg ? (
          <Pressable accessibilityRole="button" onPress={() => setSuccessMsg('')} style={styles.successBanner}>
            <Text style={styles.successText}>{successMsg}</Text>
          </Pressable>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {incoming.length ? (
          <View style={styles.incomingBlock}>
            <Text style={styles.incomingTitle}>Incoming — Approve or Reject</Text>
            {incoming.map((job) => (
              <View key={`in-${job.id}`} style={styles.incomingCard}>
                <View style={styles.cardTop}>
                  <Text style={styles.code} numberOfLines={2}>{job.mixCode}</Text>
                  <Text style={styles.karat} numberOfLines={1}>
                    {job.karat}K · {job.targetGross} g
                  </Text>
                </View>
                <Text style={styles.name} numberOfLines={1}>
                  {job.finishedProductName || 'Alloy'}
                </Text>
                {formatTotalGramsLabel(
                  sumInputComponentGrams(job.inputComponents) || job.targetGross,
                ) ? (
                  <Text style={styles.total}>
                    {formatTotalGramsLabel(
                      sumInputComponentGrams(job.inputComponents) || job.targetGross,
                    )}
                  </Text>
                ) : null}
                {formatInputComponents(job.inputComponents) ? (
                  <Text style={styles.inputs} numberOfLines={4}>
                    {formatInputComponents(job.inputComponents)}
                  </Text>
                ) : null}
                <Text style={styles.meta}>
                  From {floorDepartmentLabel(job.pendingFromDepartment) || 'Vault Room'} · waiting
                </Text>
                <View style={styles.receiveRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Approve ${job.mixCode}`}
                    disabled={Boolean(busyId) || idle || !canReceive}
                    onPress={() => onReceive(job, 'APPROVED')}
                    style={({ pressed }) => [
                      styles.approveBtn,
                      pressed && styles.allocBtnPressed,
                      (busyId === job.id || idle) && styles.allocBtnDisabled,
                    ]}
                  >
                    <Text style={styles.allocBtnText}>
                      {busyId === job.id ? '…' : 'Approve'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Reject ${job.mixCode}`}
                    disabled={Boolean(busyId) || idle || !canReceive}
                    onPress={() => onReceive(job, 'REJECTED')}
                    style={({ pressed }) => [
                      styles.rejectBtn,
                      pressed && styles.allocBtnPressed,
                      (busyId === job.id || idle) && styles.allocBtnDisabled,
                    ]}
                  >
                    <Text style={styles.rejectBtnText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {!loading && incoming.length === 0 && activeJobs.length === 0 ? (
          <Text style={styles.empty}>
            No alloy mix in this department. Post Mix in ERP Gold Alloy lands in Vault Room.
          </Text>
        ) : null}
        <ScrollView style={styles.list} nestedScrollEnabled>
          {activeJobs.map((job) => (
            <View key={job.id} style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.code} numberOfLines={2}>
                  {job.mixCode}
                </Text>
                <Text style={styles.karat} numberOfLines={1}>
                  {job.karat}K · {job.targetGross} g
                </Text>
              </View>
              <Text style={styles.name} numberOfLines={1}>
                {job.finishedProductName || 'Alloy'}
              </Text>
              {formatTotalGramsLabel(
                sumInputComponentGrams(job.inputComponents) || job.targetGross,
              ) ? (
                <Text style={styles.total}>
                  {formatTotalGramsLabel(
                    sumInputComponentGrams(job.inputComponents) || job.targetGross,
                  )}
                </Text>
              ) : null}
              {formatInputComponents(job.inputComponents) ? (
                <Text style={styles.inputs} numberOfLines={4}>
                  {formatInputComponents(job.inputComponents)}
                </Text>
              ) : null}
              <Text style={styles.meta}>
                {job.hasOpenFloorDescendants
                  ? (job.status === 'in_vault'
                    ? 'In vault — split still on floor (ERP update blocked)'
                    : 'On floor — split still open (ERP update blocked)')
                  : job.canUpdateMix
                    ? 'In vault — Update Mix allowed in ERP · can update'
                    : job.status === 'in_vault'
                      ? 'In vault'
                      : 'On floor'}
              </Text>
              <View style={styles.actionRow}>
                {isVault && job.status === 'in_vault' && !job.hasOpenFloorDescendants ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Add metal to ${job.mixCode}`}
                      disabled={Boolean(busyId) || idle}
                      onPress={() => (idle ? onIdlePress?.() : openAddMetal(job))}
                      style={({ pressed }) => [
                        styles.addMetalBtn,
                        pressed && styles.allocBtnPressed,
                        (busyId === job.id || idle) && styles.allocBtnDisabled,
                      ]}
                    >
                      <Text style={styles.addMetalBtnText}>Add metal</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Transfer ${job.mixCode} to Finished Jewelry`}
                      disabled={Boolean(busyId) || idle}
                      onPress={() => (idle ? onIdlePress?.() : openFinishedTransfer(job))}
                      style={({ pressed }) => [
                        styles.addMetalBtn,
                        pressed && styles.allocBtnPressed,
                        (busyId === job.id || idle) && styles.allocBtnDisabled,
                      ]}
                    >
                      <Text style={styles.addMetalBtnText}>Finished</Text>
                    </Pressable>
                  </>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Allocate ${job.mixCode}`}
                  disabled={Boolean(busyId) || idle || job.canAllocate === false}
                  onPress={() => (idle ? onIdlePress?.() : openAllocate(job))}
                  style={({ pressed }) => [
                    styles.allocBtn,
                    styles.allocBtnFlex,
                    pressed && styles.allocBtnPressed,
                    (busyId === job.id || idle || job.canAllocate === false) && styles.allocBtnDisabled,
                  ]}
                >
                  <Text style={styles.allocBtnText}>
                    {busyId === job.id ? 'Allocating…' : 'Allocate to'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ))}
        </ScrollView>
      </IdleFade>

      <Modal
        visible={Boolean(allocating)}
        transparent
        animationType="fade"
        onRequestClose={() => setAllocating(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setAllocating(null)}>
          <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.modalTitle}>Allocate to</Text>
            <Text style={styles.modalSub}>
              {allocating?.mixCode} · available {allocating?.targetGross} g
              {formatTotalGramsLabel(
                sumInputComponentGrams(allocating?.inputComponents) || allocating?.targetGross,
              )
                ? ` · ${formatTotalGramsLabel(
                  sumInputComponentGrams(allocating?.inputComponents) || allocating?.targetGross,
                )}`
                : ''}
            </Text>
            {formatInputComponents(allocating?.inputComponents) ? (
              <Text style={styles.modalInputs}>
                Inputs: {formatInputComponents(allocating?.inputComponents)}
              </Text>
            ) : null}
            <Text style={styles.weightLabel}>Weight (g) — less than available splits a new mix</Text>
            <TextInput
              value={allocWeight}
              onChangeText={setAllocWeight}
              keyboardType="decimal-pad"
              placeholder={String(allocating?.targetGross ?? '')}
              style={styles.weightInput}
            />
            <ScrollView style={{ maxHeight: 280 }}>
              {destOptions.map((d) => (
                <Pressable
                  key={d.key}
                  accessibilityRole="button"
                  onPress={() => onAllocate(d.key)}
                  style={({ pressed }) => [
                    styles.destRow,
                    pressed && styles.destRowPressed,
                  ]}
                >
                  <Text style={styles.destText}>{d.label}</Text>
                  {d.key === 'vault_room' ? (
                    <Text style={styles.destHint}>Update Mix unlocks</Text>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              onPress={() => {
                setAllocating(null)
                setAllocWeight('')
              }}
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(addingMetal)}
        transparent
        animationType="fade"
        onRequestClose={() => closeAddMetal()}
      >
        <View style={styles.modalBackdrop} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss add metal"
            style={styles.modalDismissFill}
            onPress={() => closeAddMetal()}
          />
          <View style={styles.modalCard} pointerEvents="auto">
            <Text style={styles.modalTitle}>Add metal</Text>
            <Text style={styles.modalSub}>
              {addingMetal?.mixCode} · {addingMetal?.targetGross} g
              {addingMetal?.finishedProductName ? ` · ${addingMetal.finishedProductName}` : ''}
            </Text>
            <Text style={styles.weightLabel}>Metal (created stock product)</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMetalPickerOpen((v) => !v)}
              style={styles.metalSelect}
            >
              <Text style={selectedMetal ? styles.metalSelectValue : styles.metalSelectPlaceholder}>
                {selectedMetal ? selectedMetal.name : 'Select metal…'}
              </Text>
            </Pressable>
            {metalPickerOpen ? (
              <ScrollView style={styles.metalPickerList} nestedScrollEnabled>
                {metalGroups.length === 0 ? (
                  <Text style={styles.empty}>No created stock products found.</Text>
                ) : (
                  metalGroups.map((group) => (
                    <View key={group.key}>
                      <Text style={styles.metalGroupLabel}>{group.label}</Text>
                      {group.items.map((opt) => (
                        <Pressable
                          key={opt.id}
                          accessibilityRole="button"
                          onPress={() => pickMetal(opt)}
                          style={({ pressed }) => [
                            styles.destRow,
                            selectedMetal?.id === opt.id && styles.destRowSelected,
                            pressed && styles.destRowPressed,
                          ]}
                        >
                          <Text style={styles.destText}>{opt.name}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ))
                )}
              </ScrollView>
            ) : null}
            <Text style={styles.weightLabel}>Gross (g)</Text>
            <TextInput
              value={addGross}
              onChangeText={setAddGross}
              keyboardType="decimal-pad"
              placeholder="0"
              style={styles.weightInput}
            />
            <Text style={styles.weightLabel}>Purity</Text>
            <TextInput
              value={addPurity}
              onChangeText={setAddPurity}
              keyboardType="decimal-pad"
              placeholder={selectedMetal?.purity || 'e.g. 1'}
              style={styles.weightInput}
            />
            {error && addingMetal ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={Boolean(busyId)}
              onPress={onSaveAddMetal}
              style={({ pressed }) => [
                styles.allocBtn,
                pressed && styles.allocBtnPressed,
                busyId && styles.allocBtnDisabled,
              ]}
            >
              <Text style={styles.allocBtnText}>
                {busyId === addingMetal?.id ? 'Saving…' : 'Save'}
              </Text>
            </Pressable>
            <Pressable onPress={() => closeAddMetal()} style={styles.cancelBtn}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(transferringFinished)}
        transparent
        animationType="fade"
        onRequestClose={() => closeFinishedTransfer()}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.modalDismissFill} onPress={() => closeFinishedTransfer()} />
          <View style={styles.modalCard} pointerEvents="auto">
            <Text style={styles.modalTitle}>To Finished Jewelry</Text>
            <Text style={styles.modalSub}>
              {transferringFinished?.mixCode} · Vault available: {transferringFinished?.targetGross} g
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => { setFinishedMode('existing'); setError('') }}
                style={[styles.addMetalBtn, finishedMode === 'existing' && styles.allocBtn]}
              >
                <Text style={finishedMode === 'existing' ? styles.allocBtnText : styles.addMetalBtnText}>
                  Existing Product
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => { setFinishedMode('new'); setError('') }}
                style={[styles.addMetalBtn, finishedMode === 'new' && styles.allocBtn]}
              >
                <Text style={finishedMode === 'new' ? styles.allocBtnText : styles.addMetalBtnText}>
                  + New Product
                </Text>
              </Pressable>
            </View>
            {finishedMode === 'existing' ? (
              <ScrollView style={{ maxHeight: 150, marginBottom: 8 }}>
                {metalCatalog
                  .filter((p) => p.name !== transferringFinished?.finishedProductName)
                  .map((p) => {
                    const active = finishedProductId === String(p.id)
                    return (
                      <Pressable
                        key={p.id}
                        accessibilityRole="button"
                        onPress={() => setFinishedProductId(String(p.id))}
                        style={[
                          styles.addMetalBtn,
                          { marginBottom: 6, alignItems: 'flex-start', paddingHorizontal: 10 },
                          active && styles.allocBtn,
                        ]}
                      >
                        <Text style={active ? styles.allocBtnText : styles.addMetalBtnText}>
                          {p.name}
                        </Text>
                      </Pressable>
                    )
                  })}
              </ScrollView>
            ) : (
              <>
                <Text style={styles.weightLabel}>Product Name</Text>
                <TextInput
                  value={finishedNewName}
                  onChangeText={setFinishedNewName}
                  placeholder="e.g. 22K Gold Bangles"
                  style={styles.weightInput}
                />
                <Text style={styles.weightLabel}>SKU (optional)</Text>
                <TextInput
                  value={finishedNewSku}
                  onChangeText={setFinishedNewSku}
                  placeholder="e.g. FJ-22K-BGL"
                  style={styles.weightInput}
                />
              </>
            )}
            <Text style={styles.weightLabel}>Transfer Weight (g)</Text>
            <TextInput
              value={finishedGross}
              onChangeText={setFinishedGross}
              keyboardType="decimal-pad"
              placeholder="0"
              style={styles.weightInput}
            />
            <Text style={styles.weightLabel}>Pieces (optional)</Text>
            <TextInput
              value={finishedPcs}
              onChangeText={setFinishedPcs}
              keyboardType="number-pad"
              placeholder="0"
              style={styles.weightInput}
            />
            <Text style={styles.weightLabel}>Note (optional)</Text>
            <TextInput
              value={finishedNote}
              onChangeText={setFinishedNote}
              placeholder="e.g. QC passed"
              style={styles.weightInput}
            />
            {error && transferringFinished ? <Text style={styles.error}>{error}</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={Boolean(busyId)}
              onPress={confirmFinishedTransfer}
              style={[styles.allocBtn, { marginTop: 10 }, Boolean(busyId) && styles.allocBtnDisabled]}
            >
              <Text style={styles.allocBtnText}>
                {busyId === transferringFinished?.id ? 'Transferring…' : 'Transfer to Inventory'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={Boolean(busyId)}
              onPress={() => closeFinishedTransfer()}
              style={{ marginTop: 8, alignItems: 'center', paddingVertical: 6 }}
            >
              <Text style={{ color: '#64748B', fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    borderWidth: 1,
    borderColor: td.border || '#E5E7EB',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#FFF',
    minHeight: 160,
  },
  header: {
    backgroundColor: '#92400E',
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerIdle: { opacity: 0.55 },
  headerText: {
    color: '#FFF',
    fontWeight: '800',
    fontSize: 16,
  },
  headerSub: {
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '600',
  },
  body: { padding: 8, flex: 1, minHeight: 0 },
  list: { flex: 1, minHeight: 0 },
  empty: {
    color: '#64748B',
    fontSize: 12,
    lineHeight: 17,
    paddingVertical: 8,
  },
  error: {
    color: '#991B1B',
    fontSize: 12,
    marginBottom: 6,
  },
  successBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
    marginBottom: 8,
  },
  successText: {
    color: '#166534',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  incomingBlock: { marginBottom: 8 },
  incomingTitle: {
    color: '#9A3412',
    fontWeight: '800',
    fontSize: 12,
    marginBottom: 6,
    letterSpacing: 0.2,
  },
  incomingCard: {
    borderWidth: 1,
    borderColor: '#FDBA74',
    backgroundColor: '#FFF7ED',
    borderRadius: 6,
    padding: 8,
    marginBottom: 8,
  },
  receiveRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  approveBtn: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 6,
    paddingVertical: 8,
    alignItems: 'center',
    ...buttonShadow,
  },
  rejectBtn: {
    flex: 1,
    backgroundColor: '#FFF',
    borderWidth: 1.5,
    borderColor: '#B91C1C',
    borderRadius: 6,
    paddingVertical: 8,
    alignItems: 'center',
  },
  rejectBtnText: { color: '#B91C1C', fontWeight: '800', fontSize: 13 },
  card: {
    borderWidth: 1,
    borderColor: '#FDE68A',
    backgroundColor: '#FFFBEB',
    borderRadius: 6,
    padding: 8,
    marginBottom: 8,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  code: {
    flex: 1,
    minWidth: 0,
    fontWeight: '800',
    color: '#78350F',
    fontSize: 12,
    lineHeight: 15,
  },
  karat: {
    flexShrink: 0,
    fontWeight: '700',
    color: '#92400E',
    fontSize: 12,
  },
  name: { color: '#334155', fontSize: 12, marginTop: 2 },
  total: {
    color: '#9A3412',
    fontSize: 12,
    fontWeight: '800',
    marginTop: 3,
  },
  inputs: {
    color: '#C2410C',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
    lineHeight: 15,
  },
  meta: { color: '#64748B', fontSize: 11, marginTop: 2, marginBottom: 6 },
  actionRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  addMetalBtn: {
    flex: 1,
    backgroundColor: '#FFF',
    borderWidth: 1.5,
    borderColor: '#B45309',
    borderRadius: 6,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addMetalBtnText: { color: '#B45309', fontWeight: '800', fontSize: 13 },
  allocBtn: {
    backgroundColor: '#B45309',
    borderRadius: 6,
    paddingVertical: 8,
    alignItems: 'center',
    ...buttonShadow,
  },
  allocBtnFlex: { flex: 1 },
  allocBtnPressed: { opacity: 0.85 },
  allocBtnDisabled: { opacity: 0.5 },
  allocBtnText: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  metalSelect: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 10,
    marginBottom: 8,
    backgroundColor: '#F8FAFC',
  },
  metalSelectValue: { fontSize: 15, fontWeight: '700', color: '#111827' },
  metalSelectPlaceholder: { fontSize: 15, fontWeight: '600', color: '#94A3B8' },
  metalPickerList: { maxHeight: 200, marginBottom: 8 },
  metalGroupLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#92400E',
    marginTop: 6,
    marginBottom: 2,
    paddingHorizontal: 4,
  },
  destRowSelected: { backgroundColor: '#E5E7EB' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalDismissFill: {
    ...StyleSheet.absoluteFill,
    zIndex: 0,
  },
  modalCard: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    padding: 14,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
    zIndex: 2,
    elevation: 8,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#111827' },
  modalSub: { color: '#64748B', marginBottom: 4, marginTop: 2 },
  modalInputs: {
    color: '#C2410C',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
    marginBottom: 8,
  },
  weightLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 4 },
  weightInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 10,
    backgroundColor: '#F8FAFC',
  },
  destRow: {
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  destRowPressed: { backgroundColor: '#FFFBEB' },
  destText: { fontSize: 15, fontWeight: '700', color: '#1F2937' },
  destHint: { fontSize: 11, color: '#B45309', fontWeight: '600' },
  cancelBtn: { marginTop: 10, alignItems: 'center', padding: 10 },
  cancelText: { fontWeight: '700', color: '#64748B' },
})
