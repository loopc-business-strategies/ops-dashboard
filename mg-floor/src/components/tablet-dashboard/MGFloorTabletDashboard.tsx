import React, { useEffect, useMemo, useState } from 'react'
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native'
import { useAuth } from '@/src/context/AuthContext'
import { employeeRows } from '@/src/auth/sessionList'
import { EmployeeLoginModal } from './EmployeeLoginModal'
import { tabletDashboard as td } from '@/src/theme'
import { LoginLogoutRow } from './LoginLogoutRow'
import { AssignManagerButton } from './AssignManagerButton'
import { EmployeeTable } from './EmployeeTable'
import { CallFMButton } from './CallFMButton'
import { DepartmentBadge } from './DepartmentBadge'
import { SwitchDepartmentModal } from './SwitchDepartmentModal'
import { effectiveFloorDepartment, floorDepartmentLabel, normalizeFloorDepartment } from '@/src/config/floorDepartments'
import { MetalProcessPanel, type MetalBatchEdit, type MetalPanelRow } from './MetalProcessPanel'
import { AlloyMixPanel } from './AlloyMixPanel'
import { MetalEntryModal } from './MetalEntryModal'
import {
  batchStatusView,
  dayTag,
  editableBatch,
  finishedMetalOutLineFromJob,
  isAlloyMixBatchCode,
  linesFromMixInputComponents,
  localDateKey,
  metalInChoices,
  metalOptionsFor,
  metalOutChoices,
  sentBatchesFor,
  withDefaultMetals,
  type BatchChoice,
  type SentBatch,
} from './batchEntryMapping'
import type { AlloyMixJob } from '@/src/api/alloyMixJobs'
import { useBatchApprovals } from './useBatchApprovals'
import { useBatchStats } from './useBatchStats'
import { BatchTimeCard, MetalLossCard } from './BatchStatsCards'
import { LossLimitModal } from './LossLimitModal'
import type { BatchDirection } from '@/src/api/batchEntries'
import { AssignManagerModal } from './AssignManagerModal'
import { CallFMModal } from './CallFMModal'
import { BreakdownButton } from './BreakdownButton'
import { BreakdownModal } from './BreakdownModal'
import { useBreakdown } from './useBreakdown'
import { breakdownButtonStatus, isMachineDown } from './breakdown'
import { useFmCall } from './useFmCall'
import { useDepartmentManager } from './useDepartmentManager'
import { fmCallButtonStatus } from './fmCall'
import { formatClock } from './metalMapping'
import { IdleFade } from './IdleFade'

const DASH_MIN_WIDTH = 960

/** Open Metal In / Out popup: a new batch, or a rejected batch being fixed. */
type EntryForm = {
  direction: BatchDirection
  initial: MetalBatchEdit
  fixing: boolean
}

function panelRows(batches: SentBatch[], direction: BatchDirection): MetalPanelRow[] {
  return batches.map((b) => ({
    batchLabel: b.batchLabel,
    entryDate: b.entryDate,
    dayTag: dayTag(b.entryDate),
    // Sent batches show exactly what was submitted (mix products), not empty Gold/Alloy defaults.
    lines: b.lines?.length ? b.lines : withDefaultMetals([], direction),
    status: batchStatusView(b.state),
    canFix: b.state.status === 'REJECTED',
  }))
}

export function MGFloorTabletDashboard() {
  const { user, token, logout, logoutUser, sessions, loggedOut, loading } = useAuth()
  const { width } = useWindowDimensions()
  const compact = width < 900

  const [loginOpen, setLoginOpen] = useState(false)
  const [switchOpen, setSwitchOpen] = useState(false)
  /** Tablet view department (can differ from who is logged in — Switch Department keeps staff logged in). */
  const [viewDepartment, setViewDepartment] = useState('')
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false)
  /** Per-row logout confirm (QR / password sessions must not drop on a single tap). */
  const [confirmLogoutUser, setConfirmLogoutUser] = useState<{ id: string; name: string } | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [callOpen, setCallOpen] = useState(false)
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  const [entryForm, setEntryForm] = useState<EntryForm | null>(null)
  const [limitOpen, setLimitOpen] = useState(false)
  const [fullSize, setFullSize] = useState({ width: 0, height: 0 })
  const [openMixJobs, setOpenMixJobs] = useState<AlloyMixJob[]>([])

  const assignedDept = effectiveFloorDepartment({
    floorDepartment: user?.floorDepartment,
    selectedDepartment: '',
    canChooseDepartment: false,
  })
  const dept = normalizeFloorDepartment(viewDepartment) || assignedDept

  useEffect(() => {
    if (!loading && sessions.length === 0) setLoginOpen(true)
  }, [loading, sessions.length])

  // First login with no view chosen yet: follow the signed-in employee's department.
  useEffect(() => {
    if (!viewDepartment && assignedDept) setViewDepartment(assignedDept)
  }, [assignedDept, viewDepartment])

  const departmentManager = useDepartmentManager({ token, department: dept })
  const manager = departmentManager.manager
  const openAssign = () => {
    departmentManager.reload()
    setAssignOpen(true)
  }
  const openCall = () => {
    departmentManager.reload()
    setCallOpen(true)
  }

  const approvals = useBatchApprovals({ token, department: dept })
  const breakdown = useBreakdown({ token, department: dept })

  /** One tap reports; while the machine is still down, tapping again only shows it (and Machine fixed). */
  const onBreakdown = () => {
    if (!isMachineDown(breakdown.phase)) breakdown.report()
    setBreakdownOpen(true)
  }
  const closeBreakdown = () => {
    setBreakdownOpen(false)
    breakdown.dismiss()
  }
  const fmCall = useFmCall({ token })
  const closeCall = () => {
    setCallOpen(false)
    fmCall.dismiss()
  }
  const metalIn = useMemo(() => sentBatchesFor('IN', approvals.states, approvals.sent), [approvals.states, approvals.sent])
  const metalOut = useMemo(() => sentBatchesFor('OUT', approvals.states, approvals.sent), [approvals.states, approvals.sent])
  const today = localDateKey()
  const approvedKey = useMemo(
    () => Object.entries(approvals.states).filter(([, s]) => s?.status === 'APPROVED').map(([k]) => k).sort().join(','),
    [approvals.states],
  )
  const batchStats = useBatchStats({ token, department: dept, refreshKey: approvedKey })
  const openMixCodes = useMemo(
    () => openMixJobs.map((job) => job.mixCode || job.batchNumber || '').filter(Boolean),
    [openMixJobs],
  )
  const nextInChoices = useMemo(
    () => metalInChoices(openMixCodes, metalIn, today),
    [openMixCodes, metalIn, today],
  )

  const batchOptions = useMemo((): BatchChoice[] => {
    if (!entryForm) return []
    if (entryForm.fixing) {
      return [{ entryDate: entryForm.initial.entryDate || today, batchLabel: entryForm.initial.batchLabel }]
    }
    return entryForm.direction === 'IN' ? nextInChoices : metalOutChoices(metalIn, metalOut, today)
  }, [entryForm, nextInChoices, metalIn, metalOut, today])

  const sameEmployeeCode = (a?: string, b?: string) => {
    const x = String(a || '').trim().toUpperCase()
    const y = String(b || '').trim().toUpperCase()
    return Boolean(x && y && x === y)
  }
  const isAssignedManagerSession = (s: { user: { id: string; employeeCode?: string } }) => {
    if (!manager?.id) return false
    if (s.user.id === manager.id) return true
    return sameEmployeeCode(s.user.employeeCode, manager.employeeCode)
  }
  const managerSession = useMemo(
    () => (manager?.id ? sessions.find((s) => isAssignedManagerSession(s)) || null : null),
    // manager fields + sessions; helper closes over manager
    [sessions, manager?.id, manager?.employeeCode],
  )
  const assignedManagerLoggedIn = Boolean(managerSession)
  const requireAssignedManager = () => {
    if (!manager?.id) return null
    if (!assignedManagerLoggedIn) {
      return `${manager.name} must log in on this tablet for Metal In/Out and incoming approve.`
    }
    return null
  }
  /** When a manager is assigned, only they may send Metal In/Out and accept incoming. */
  const canAssignedManagerAct = !manager?.id || assignedManagerLoggedIn
  const canIncomingReceive = canAssignedManagerAct

  const sendHint = !token
    ? 'Log in to send for Floor Manager approval'
    : !dept
      ? 'No floor department is assigned to your account. Ask an admin.'
      : manager?.id && !assignedManagerLoggedIn
        ? `${manager.name} must be logged in on this tablet to send Metal In/Out.`
        : undefined

  const sameMixLabel = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()

  const metalInLines = (choice: BatchChoice) => {
    const batch = metalIn.find(
      (b) => b.entryDate === choice.entryDate && b.batchLabel === choice.batchLabel && b.state.status !== 'REJECTED',
    )
    return batch ? batch.lines : null
  }

  /** Gold Alloy OUT → one finished product row (Post Mix purity). Else Metal In mirror / mix inputs. */
  const resolveLinesForChoice = (choice: BatchChoice, direction: BatchDirection) => {
    const job = openMixJobs.find((j) => sameMixLabel(j.mixCode || j.batchNumber || '', choice.batchLabel))
    if (direction === 'OUT' && isAlloyMixBatchCode(choice.batchLabel) && job) {
      const finished = finishedMetalOutLineFromJob(job)
      if (finished.length) return { lines: finished, preferSeedOnly: true }
    }
    if (direction === 'OUT') {
      const inLines = metalInLines(choice)
      if (inLines?.length) return { lines: inLines, preferSeedOnly: true }
    }
    const mixLines = linesFromMixInputComponents(job?.inputComponents)
    if (mixLines.length) return { lines: mixLines, preferSeedOnly: true }
    return { lines: undefined, preferSeedOnly: false }
  }

  const openNew = (direction: BatchDirection) => {
    const choice = direction === 'IN'
      ? nextInChoices[0]
      : metalOutChoices(metalIn, metalOut, today)[0]
    if (!choice) return
    const seed = resolveLinesForChoice(choice, direction)
    setEntryForm({
      direction,
      initial: editableBatch(choice, seed.lines, direction, { preferSeedOnly: seed.preferSeedOnly }),
      fixing: false,
    })
  }

  const openFix = (direction: BatchDirection, row: MetalPanelRow) => {
    const batch = (direction === 'IN' ? metalIn : metalOut).find(
      (b) => b.entryDate === row.entryDate && b.batchLabel === row.batchLabel,
    )
    setEntryForm({ direction, initial: editableBatch(row, batch?.lines, direction), fixing: true })
  }

  const employees = useMemo(
    () =>
      employeeRows(sessions, loggedOut, new Date(), dept).map((row) => ({
        id: row.userId,
        name: row.name || '—',
        login: formatClock(row.loginAt),
        logout: row.logoutAt ? formatClock(row.logoutAt) : '--',
        active: row.active,
        isManager: Boolean(
          manager?.id
          && (row.userId === manager.id
            || sameEmployeeCode(
              sessions.find((s) => s.user.id === row.userId)?.user.employeeCode,
              manager.employeeCode,
            )),
        ),
      })),
    [sessions, loggedOut, dept, manager?.id, manager?.employeeCode],
  )

  const senders = useMemo(() => sessions.map((s) => ({ id: s.user.id, name: s.user.name })), [sessions])
  const operatorNames = sessions.map((s) => s.user.name).join(', ')

  /** Nobody logged in: the dashboard greys out and its buttons open the login popup. */
  const idle = sessions.length === 0
  const openLogin = () => setLoginOpen(true)

  /** Keep current staff logged in; change the department view, then open login for that department. */
  const onSwitchDepartment = (key: string) => {
    const next = normalizeFloorDepartment(key)
    if (!next) return
    setViewDepartment(next)
    setSwitchOpen(false)
    setLoginOpen(true)
  }

  const onLogout = () => {
    // Always confirm — single QR login must not disappear from an accidental Logout tap.
    setConfirmLogoutAll(true)
  }

  const onRequestLogoutUser = (id: string) => {
    const session = sessions.find((s) => s.user.id === id)
    if (!session) return
    setConfirmLogoutUser({ id: session.user.id, name: session.user.name || 'Employee' })
  }

  const sendBatch = (direction: BatchDirection, batch: MetalBatchEdit, senderId: string | null) => {
    const sender = sessions.find((s) => s.user.id === senderId)
    return approvals.confirm(direction, batch, sender ? { userId: sender.user.id, token: sender.token } : null)
  }

  const contentWidth = Math.max(width, DASH_MIN_WIDTH)
  const padH = compact ? 8 : 14
  const gap = compact ? 6 : 10

  /**
   * The on-screen keyboard shrinks the view; keep the dashboard at its full (keyboard-closed)
   * height so the box being typed in can scroll above the keyboard instead of being squeezed out.
   */
  const onBodyLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height
    setFullSize((prev) => (prev.width === width && prev.height >= h ? prev : { width, height: h }))
  }
  const fullHeight = fullSize.width === width ? fullSize.height : 0

  return (
    <ScrollView
      horizontal
      bounces={false}
      showsHorizontalScrollIndicator
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ minWidth: DASH_MIN_WIDTH, flexGrow: 1 }}
      style={styles.hScroll}
    >
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        onLayout={onBodyLayout}
        style={{ width: contentWidth }}
        contentContainerStyle={{ flexGrow: 1, minHeight: fullHeight || undefined }}
      >
        <View style={[styles.root, { width: contentWidth, paddingHorizontal: padH }]}>
          <View style={[styles.blankHeader, compact && { height: 10 }]} />
          <View style={[styles.grid, { gap: 0 }]}>
            <View style={[styles.col, styles.colLeft, { gap }]}>
              <LoginLogoutRow
                onLogin={openLogin}
                onLogout={onLogout}
                loggedInCount={sessions.length}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Switch Department"
                onPress={() => setSwitchOpen(true)}
                style={({ pressed }) => [styles.switchDeptBtn, pressed && styles.switchDeptPressed]}
              >
                <Text style={styles.switchDeptText}>Switch Department</Text>
              </Pressable>
              {idle ? (
                <Pressable accessibilityRole="button" onPress={openLogin} style={styles.idleBanner}>
                  <Text style={styles.idleBannerText}>No employee logged in — tap Login to start</Text>
                </Pressable>
              ) : null}
              <AssignManagerButton idle={idle} managerName={manager?.name} onPress={idle ? openLogin : openAssign} />
              <DepartmentBadge department={dept} loggedIn={Boolean(token) || Boolean(dept)} />
              <IdleFade idle={idle}>
                <EmployeeTable
                  employees={employees}
                  onLogout={onRequestLogoutUser}
                  emptyLabel={
                    dept
                      ? sessions.length > 0
                        ? `No one logged in for ${floorDepartmentLabel(dept) || 'this department'} (others still signed in — Switch Department to see them). Tap Login to join.`
                        : `No one logged in for ${floorDepartmentLabel(dept) || 'this department'}. Tap Login.`
                      : 'No one logged in yet. Tap Login.'
                  }
                />
              </IdleFade>
              <View style={styles.alloyMixSlot}>
                <AlloyMixPanel
                  token={managerSession?.token || token}
                  department={dept}
                  idle={idle}
                  onIdlePress={openLogin}
                  refreshKey={approvedKey}
                  onJobsChange={setOpenMixJobs}
                  onReceiveDone={approvals.reload}
                  canReceive={canIncomingReceive}
                  receiveBlockedReason={requireAssignedManager()}
                />
              </View>
              <BreakdownButton
                idle={idle}
                status={breakdownButtonStatus(breakdown.phase)}
                onPress={idle ? openLogin : onBreakdown}
              />
              <CallFMButton
                idle={idle}
                status={fmCallButtonStatus(fmCall.phase)}
                onPress={idle ? openLogin : openCall}
              />
            </View>

            <View style={styles.divider} />

            <View style={[styles.col, styles.colMid, { gap }]}>
              <MetalProcessPanel
                title="Metal In"
                rows={panelRows(metalIn, 'IN')}
                onAdd={idle ? openLogin : (!canAssignedManagerAct ? openAssign : () => openNew('IN'))}
                onFix={(row) => (idle ? openLogin() : (!canAssignedManagerAct ? openAssign() : openFix('IN', row)))}
                compact={compact}
                idle={idle || Boolean(manager?.id && !assignedManagerLoggedIn)}
              />
              <IdleFade idle={idle}>
                <MetalLossCard
                  stats={batchStats.stats}
                  today={today}
                  canSetLimit={Boolean(batchStats.stats?.canSetLossLimit)}
                  onEditLimit={() => setLimitOpen(true)}
                />
              </IdleFade>
            </View>

            <View style={styles.divider} />

            <View style={[styles.col, styles.colRight, { gap }]}>
              <View style={styles.metalOutBlock}>
                <MetalProcessPanel
                  title="Metal Out"
                  rows={panelRows(metalOut, 'OUT')}
                  onAdd={idle ? openLogin : (!canAssignedManagerAct ? openAssign : () => openNew('OUT'))}
                  onFix={(row) => (idle ? openLogin() : (!canAssignedManagerAct ? openAssign() : openFix('OUT', row)))}
                  compact={compact}
                  idle={idle || Boolean(manager?.id && !assignedManagerLoggedIn)}
                />
              </View>
              <IdleFade idle={idle}>
                <BatchTimeCard stats={batchStats.stats} today={today} />
              </IdleFade>
            </View>
          </View>
        </View>
      </ScrollView>

      <AssignManagerModal
        visible={assignOpen}
        onClose={() => setAssignOpen(false)}
        department={floorDepartmentLabel(dept)}
        current={manager}
        canAssign={departmentManager.canAssign}
        onAssign={departmentManager.assign}
      />
      <CallFMModal
        visible={callOpen}
        onClose={closeCall}
        department={dept}
        operatorName={operatorNames || user?.name || ''}
        manager={manager}
        phase={fmCall.phase}
        alert={fmCall.alert}
        error={fmCall.error}
        onCall={fmCall.call}
      />
      <BreakdownModal
        visible={breakdownOpen}
        phase={breakdown.phase}
        alert={breakdown.alert}
        error={breakdown.error}
        fixError={breakdown.fixError}
        department={dept}
        onRetry={breakdown.report}
        onFix={breakdown.fix}
        onClose={closeBreakdown}
      />
      {entryForm ? (
        <MetalEntryModal
          visible
          title={entryForm.direction === 'IN' ? 'Metal In' : 'Metal Out'}
          direction={entryForm.direction}
          batchOptions={batchOptions}
          initial={entryForm.initial}
          metalOptions={metalOptionsFor(entryForm.direction)}
          canSend={Boolean(token) && Boolean(dept) && canAssignedManagerAct}
          hint={sendHint}
          senders={managerSession ? [{ id: managerSession.user.id, name: managerSession.user.name }] : senders}
          onSend={(batch, senderId) => {
            if (manager?.id && managerSession) {
              return sendBatch(entryForm.direction, batch, managerSession.user.id)
            }
            return sendBatch(entryForm.direction, batch, senderId)
          }}
          onClose={() => setEntryForm(null)}
          metalInFor={entryForm.direction === 'OUT' ? metalInLines : undefined}
          resolveLines={(choice) => resolveLinesForChoice(choice, entryForm.direction)}
          fixing={entryForm.fixing}
          lossLimitPct={batchStats.stats?.lossLimitPct ?? null}
        />
      ) : null}
      <EmployeeLoginModal
        visible={loginOpen}
        onClose={() => setLoginOpen(false)}
        initialDepartment={dept}
        onDepartmentSelected={(d) => setViewDepartment(normalizeFloorDepartment(d))}
      />
      <SwitchDepartmentModal
        visible={switchOpen}
        current={dept}
        onClose={() => setSwitchOpen(false)}
        onSelect={onSwitchDepartment}
      />
      <LossLimitModal
        visible={limitOpen}
        department={floorDepartmentLabel(dept)}
        current={batchStats.stats?.lossLimitPct ?? null}
        onSave={batchStats.setLossLimit}
        onClose={() => setLimitOpen(false)}
      />
      <Modal visible={confirmLogoutAll} transparent animationType="fade" onRequestClose={() => setConfirmLogoutAll(false)}>
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmSheet}>
            <Text style={styles.confirmTitle}>
              {sessions.length > 1 ? `Logout all ${sessions.length} employees?` : 'Logout this employee?'}
            </Text>
            <Text style={styles.confirmBody}>
              {sessions.length > 1
                ? 'Everyone logged in on this tablet will be logged out.'
                : `${sessions[0]?.user.name || 'This employee'} will be logged out only after you confirm.`}
            </Text>
            <View style={styles.confirmRow}>
              <Pressable accessibilityRole="button" onPress={() => setConfirmLogoutAll(false)} style={[styles.confirmBtn, styles.confirmCancel]}>
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setConfirmLogoutAll(false)
                  logout().catch(() => {})
                }}
                style={[styles.confirmBtn, styles.confirmOk]}
              >
                <Text style={styles.confirmOkText}>{sessions.length > 1 ? 'Logout all' : 'Logout'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={Boolean(confirmLogoutUser)}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmLogoutUser(null)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmSheet}>
            <Text style={styles.confirmTitle}>Logout {confirmLogoutUser?.name}?</Text>
            <Text style={styles.confirmBody}>
              They stay logged in until you confirm. Cancel keeps their QR / password session on this tablet.
            </Text>
            <View style={styles.confirmRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmLogoutUser(null)}
                style={[styles.confirmBtn, styles.confirmCancel]}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const id = confirmLogoutUser?.id
                  setConfirmLogoutUser(null)
                  if (id) logoutUser(id).catch(() => {})
                }}
                style={[styles.confirmBtn, styles.confirmOk]}
              >
                <Text style={styles.confirmOkText}>Logout</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  hScroll: { flex: 1, backgroundColor: td.white },
  root: {
    flex: 1,
    backgroundColor: td.white,
    paddingBottom: 12,
  },
  blankHeader: {
    height: 20,
    backgroundColor: td.white,
  },
  grid: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
  },
  col: {
    minWidth: 0,
    minHeight: 0,
  },
  colLeft: { flex: 30 },
  colMid: { flex: 34 },
  colRight: { flex: 36 },
  divider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: td.borderLight,
    marginHorizontal: 12,
  },
  metalOutBlock: {},
  /** Fills the former empty gap between Employees and BREAKDOWN. */
  alloyMixSlot: { flex: 1, minHeight: 160 },
  switchDeptBtn: {
    minHeight: 40,
    borderWidth: 1,
    borderColor: td.border,
    borderRadius: td.buttonRadius,
    backgroundColor: td.cream,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  switchDeptPressed: { backgroundColor: td.white, transform: [{ scale: 0.98 }] },
  switchDeptText: { color: td.text, fontWeight: '800', fontSize: 13 },
  idleBanner: {
    borderWidth: 1,
    borderColor: td.orange,
    borderRadius: td.radius,
    backgroundColor: td.cream,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  idleBannerText: { color: td.orange, fontWeight: '700', fontSize: 13, textAlign: 'center' },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  confirmSheet: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: td.white,
    borderRadius: td.radius,
    borderWidth: 1,
    borderColor: td.border,
    padding: 18,
  },
  confirmTitle: { color: td.text, fontWeight: '800', fontSize: 18 },
  confirmBody: { color: td.textMuted, fontSize: 14, marginTop: 6 },
  confirmRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  confirmBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: td.radius,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancel: { borderColor: td.borderLight, backgroundColor: td.white },
  confirmCancelText: { color: td.text, fontWeight: '700', fontSize: 16 },
  confirmOk: { borderColor: td.orange, backgroundColor: td.orange },
  confirmOkText: { color: td.white, fontWeight: '800', fontSize: 16 },
})
