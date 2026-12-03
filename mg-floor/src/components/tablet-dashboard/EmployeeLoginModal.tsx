import React, { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { KeyboardAvoidingView, KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useAuth, type FloorSession } from '@/src/context/AuthContext'
import { toApiError } from '@/src/api/errors'
import { biometricAvailable } from '@/src/auth/sessionPrefs'
import {
  LEGACY_QUICK_ID,
  hasQuickLogin,
  listQuickLogins,
  removeQuickLogin,
  saveQuickLogin,
  unlockQuickLogin,
  type QuickLoginCredential,
  type QuickLoginEntry,
} from '@/src/auth/quickLogin'
import { buttonShadow, tabletDashboard as td } from '@/src/theme'

type Mode = 'qr' | 'password' | 'done'

const FLOOR_DEPARTMENTS = [
  { key: 'vault_room', label: 'Vault Room' },
  { key: 'melting', label: 'Melting' },
  { key: 'rolling', label: 'Rolling' },
  { key: 'stamping', label: 'Stamping' },
  { key: 'pendent_section', label: 'Pendant Section' },
  { key: 'bangle_area', label: 'Bangle Area' },
  { key: 'welding_area', label: 'Welding Area' },
  { key: 'assembly', label: 'Assembly' },
  { key: 'qc', label: 'QC' },
  { key: 'finished_goods', label: 'Finished Goods' },
] as const

type Props = {
  visible: boolean
  onClose: () => void
  /** Pre-select this department when the popup opens (e.g. after Switch Department). */
  initialDepartment?: string
  /** Told to the parent when a login uses a department chip, so the tablet view stays on that department. */
  onDepartmentSelected?: (department: string) => void
}

/** Space the login button (plus sheet and backdrop padding) takes below the scrolling fields. */
const FOOTER_HEIGHT = 120

/** Employees join the tablet by scanning their QR badge, or with Employee ID + password / biometric. */
export function EmployeeLoginModal({ visible, onClose, initialDepartment = '', onDepartmentSelected }: Props) {
  const { login, loginWithQr } = useAuth()
  const [mode, setMode] = useState<Mode>('qr')
  const [selectedDept, setSelectedDept] = useState<string>('')
  const [employee, setEmployee] = useState('')
  const [password, setPassword] = useState('')
  const [qrInput, setQrInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [quick, setQuick] = useState<QuickLoginEntry[]>([])
  const [bioReady, setBioReady] = useState(false)
  const [joined, setJoined] = useState<FloorSession | null>(null)
  const [canEnrollBio, setCanEnrollBio] = useState(false)
  const [cameraPerm, requestCameraPerm] = useCameraPermissions()
  const [cameraFacing, setCameraFacing] = useState<'back' | 'front'>('back')
  /** Prevents duplicate scans while a QR login request is in flight. */
  const qrLockRef = useRef(false)
  /** The login just used, kept only while this popup is open so the employee can save it for fingerprint. */
  const lastCred = useRef<QuickLoginCredential | null>(null)

  const reset = () => {
    setMode('qr')
    setSelectedDept('')
    setEmployee('')
    setPassword('')
    setQrInput('')
    setError(null)
    setNotice(null)
    setJoined(null)
    setCanEnrollBio(false)
    setBusy(false)
    qrLockRef.current = false
    lastCred.current = null
  }

  useEffect(() => {
    reset()
    if (!visible) return
    const preset = String(initialDepartment || '').trim()
    if (preset) setSelectedDept(preset)
    let cancelled = false
    ;(async () => {
      const [avail, list] = await Promise.all([biometricAvailable(), listQuickLogins()])
      if (cancelled) return
      setBioReady(avail)
      setQuick(list)
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [visible, initialDepartment])

  /** Always dismiss — Done and ✕ must close even if a biometric enroll is still busy. */
  const dismiss = () => {
    lastCred.current = null
    setBusy(false)
    onClose()
  }

  /** On the password form, ignore accidental backdrop taps while a login request is in flight. */
  const close = () => {
    if (busy && mode === 'password') return
    dismiss()
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await fn()
    } catch (err) {
      setError(toApiError(err).message || 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  const submitQr = (rawCode?: string) =>
    run(async () => {
      const token = String(rawCode ?? qrInput).trim()
      if (!token) throw new Error('Scan or enter an employee QR badge.')
      await loginWithQr(token, { floorDepartment: selectedDept || undefined })
      if (selectedDept && onDepartmentSelected) onDepartmentSelected(selectedDept)
      dismiss()
    })

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    const token = String(data || '').trim()
    if (!token || busy || qrLockRef.current) return
    if (!token.startsWith('mgqr_') && !token.startsWith('mgemp_')) {
      setError('Not an MG employee QR badge.')
      return
    }
    qrLockRef.current = true
    submitQr(token).finally(() => {
      setTimeout(() => {
        qrLockRef.current = false
      }, 1500)
    })
  }

  const submitPassword = () =>
    run(async () => {
      const id = employee.trim()
      if (!id || !password) throw new Error('Enter your Employee ID and password.')
      const session = await login(id, password, { floorDepartment: selectedDept || undefined })
      if (selectedDept && onDepartmentSelected) onDepartmentSelected(selectedDept)
      const cred: QuickLoginCredential = { kind: 'password', name: id, password }
      if (!bioReady || (await hasQuickLogin(session.user.id))) {
        dismiss()
        return
      }
      lastCred.current = cred
      setJoined(session)
      setCanEnrollBio(true)
      setMode('done')
    })

  const quickLogin = (entry: QuickLoginEntry) =>
    run(async () => {
      const cred = await unlockQuickLogin(entry)
      if (!cred) throw new Error('Fingerprint / Face ID was cancelled.')
      try {
        const session = await login(cred.name, cred.password, {
          method: 'biometric',
          floorDepartment: selectedDept || undefined,
        })
        if (selectedDept && onDepartmentSelected) onDepartmentSelected(selectedDept)
        if (entry.id === LEGACY_QUICK_ID) {
          await saveQuickLogin({ id: session.user.id, name: session.user.name, employeeCode: session.user.employeeCode }, cred)
          await removeQuickLogin(LEGACY_QUICK_ID)
        }
        dismiss()
      } catch (err) {
        const e = toApiError(err)
        if (e.kind === 'AUTH_ERROR') {
          await removeQuickLogin(entry.id)
          setQuick((list) => list.filter((q) => q.id !== entry.id))
          throw new Error(`The saved fingerprint login for ${entry.name} no longer works (password changed). Log in with your password and turn it on again.`)
        }
        throw err
      }
    })

  const enrollBio = () =>
    run(async () => {
      if (!joined || !lastCred.current) return
      const ok = await saveQuickLogin(
        { id: joined.user.id, name: joined.user.name, employeeCode: joined.user.employeeCode },
        lastCred.current,
      )
      if (!ok) throw new Error('Could not save fingerprint login on this tablet.')
      setCanEnrollBio(false)
      setNotice(`Fingerprint / Face ID is on for ${joined.user.name}.`)
    })

  const title = mode === 'done' ? `${joined?.user.name || 'Employee'} logged in` : 'Employee login'

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={dismiss}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Dismiss login" />
        <View style={styles.sheet} collapsable={false}>
          <View style={styles.titleBar}>
            <Text style={styles.title}>{title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close login" hitSlop={10} onPress={dismiss}>
              <Text style={styles.closeX}>✕</Text>
            </Pressable>
          </View>

          <KeyboardAwareScrollView
            keyboardShouldPersistTaps="handled"
            bottomOffset={FOOTER_HEIGHT}
            contentContainerStyle={styles.content}
          >
            {mode !== 'done' ? (
              <View style={{ marginBottom: 12 }}>
                <Text style={styles.label}>Department</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, paddingVertical: 6 }}
                >
                  {FLOOR_DEPARTMENTS.map((dept) => {
                    const active = selectedDept === dept.key
                    return (
                      <Pressable
                        key={dept.key}
                        accessibilityRole="button"
                        onPress={() => {
                          setError(null)
                          setSelectedDept(active ? '' : dept.key)
                        }}
                        style={[
                          styles.chip,
                          active && { backgroundColor: td.orange, borderColor: td.orange },
                        ]}
                      >
                        <Text style={[styles.chipText, active && { color: '#ffffff' }]}>
                          {dept.label}
                        </Text>
                      </Pressable>
                    )
                  })}
                </ScrollView>
              </View>
            ) : null}

            {mode !== 'done' ? (
              <View style={styles.modeTabs}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setError(null)
                    setMode('qr')
                  }}
                  style={[styles.modeTab, mode === 'qr' && styles.modeTabActive]}
                >
                  <Text style={[styles.modeTabText, mode === 'qr' && styles.modeTabTextActive]}>Scan QR Badge</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setError(null)
                    setMode('password')
                  }}
                  style={[styles.modeTab, mode === 'password' && styles.modeTabActive]}
                >
                  <Text style={[styles.modeTabText, mode === 'password' && styles.modeTabTextActive]}>ID & Password</Text>
                </Pressable>
              </View>
            ) : null}

            {mode === 'qr' ? (
              <View style={styles.section}>
                {Platform.OS !== 'web' ? (
                  cameraPerm?.granted ? (
                    <View>
                      <View style={styles.cameraWrap}>
                        <CameraView
                          style={styles.camera}
                          facing={cameraFacing}
                          autofocus="on"
                          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                          onBarcodeScanned={busy ? undefined : handleBarcodeScanned}
                        />
                        <View style={styles.cameraOverlay} pointerEvents="none">
                          <View style={styles.scanFrame} />
                        </View>
                      </View>
                      <View style={styles.cameraControls}>
                        <Text style={styles.cameraLabel}>
                          Camera: {cameraFacing === 'back' ? 'Back' : 'Front'}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setCameraFacing((f) => (f === 'back' ? 'front' : 'back'))}
                          style={styles.switchCamBtn}
                        >
                          <Text style={styles.switchCamText}>
                            Switch to {cameraFacing === 'back' ? 'Front' : 'Back'} Camera
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => requestCameraPerm()}
                      style={styles.offer}
                    >
                      <Text style={styles.offerTitle}>Allow camera to scan QR badges</Text>
                      <Text style={styles.offerBody}>
                        Tap here to grant camera permission so employees can hold their QR badge in front of the tablet.
                      </Text>
                    </Pressable>
                  )
                ) : null}

                <Text style={styles.or}>
                  {Platform.OS === 'web'
                    ? 'Scan with a USB QR scanner or paste the QR code'
                    : 'Or scan with a USB/Bluetooth QR scanner'}
                </Text>
                <TextInput
                  accessibilityLabel="QR badge code"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, { marginTop: 8 }]}
                  value={qrInput}
                  onChangeText={setQrInput}
                  placeholder="mgemp_... or mgqr_..."
                  placeholderTextColor={td.textMuted}
                  editable={!busy}
                  returnKeyType="go"
                  onSubmitEditing={() => submitQr()}
                />
              </View>
            ) : null}

            {mode === 'password' && quick.length ? (
              <View style={styles.section}>
                <Text style={styles.label}>Fingerprint / Face ID</Text>
                <View style={styles.chips}>
                  {quick.map((q) => (
                    <Pressable
                      key={q.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Fingerprint login ${q.name}`}
                      disabled={busy}
                      onPress={() => quickLogin(q)}
                      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
                    >
                      <Text style={styles.chipText}>☝ {q.name}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.or}>or log in with your password</Text>
              </View>
            ) : null}

            {mode === 'password' ? (
              <>
                <View style={styles.section}>
                  <Text style={styles.label}>Employee ID</Text>
                  <TextInput
                    accessibilityLabel="Employee ID"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.input}
                    value={employee}
                    onChangeText={setEmployee}
                    placeholder="Username"
                    placeholderTextColor={td.textMuted}
                    editable={!busy}
                    returnKeyType="next"
                  />
                </View>
                <View style={styles.section}>
                  <Text style={styles.label}>Password</Text>
                  <TextInput
                    accessibilityLabel="Password"
                    secureTextEntry
                    style={styles.input}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Password"
                    placeholderTextColor={td.textMuted}
                    editable={!busy}
                    returnKeyType="go"
                    onSubmitEditing={submitPassword}
                  />
                </View>
              </>
            ) : null}

            {mode === 'done' && joined ? (
              <View style={styles.section}>
                <Text style={styles.doneText}>✓ {joined.user.name} is logged in on this tablet.</Text>
                {canEnrollBio ? (
                  <Pressable accessibilityRole="button" disabled={busy} onPress={enrollBio} style={styles.offer}>
                    <Text style={styles.offerTitle}>Turn on fingerprint / Face ID for {joined.user.name}</Text>
                    <Text style={styles.offerBody}>
                      Any fingerprint or face saved on this tablet will be able to log in as {joined.user.name}.
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {notice ? <Text style={styles.notice}>{notice}</Text> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </KeyboardAwareScrollView>

          {mode === 'done' ? (
            <Pressable accessibilityRole="button" onPress={dismiss} style={[styles.primary, buttonShadow]}>
              <Text style={styles.primaryText}>DONE</Text>
            </Pressable>
          ) : mode === 'qr' ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy || !qrInput.trim()}
              onPress={() => submitQr()}
              style={({ pressed }) => [
                styles.primary,
                buttonShadow,
                { opacity: busy || !qrInput.trim() ? 0.55 : pressed ? 0.85 : 1 },
              ]}
            >
              {busy ? <ActivityIndicator color={td.white} /> : <Text style={styles.primaryText}>SIGN IN WITH QR</Text>}
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={submitPassword}
              style={({ pressed }) => [styles.primary, buttonShadow, { opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}
            >
              {busy ? <ActivityIndicator color={td.white} /> : <Text style={styles.primaryText}>LOGIN</Text>}
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '94%',
    flexShrink: 1,
    backgroundColor: td.white,
    borderRadius: td.radius,
    borderWidth: 1,
    borderColor: td.border,
    padding: 16,
    zIndex: 2,
    elevation: 8,
  },
  titleBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { color: td.text, fontWeight: '800', fontSize: 20, flex: 1 },
  closeX: { color: td.textMuted, fontWeight: '800', fontSize: 18, paddingHorizontal: 4 },
  content: { paddingBottom: 4 },
  section: { marginTop: 8 },
  label: { color: td.textMuted, fontWeight: '600', marginBottom: 6 },
  or: { color: td.textMuted, fontSize: 13, textAlign: 'center', marginTop: 12 },
  input: {
    borderWidth: 1,
    borderColor: td.borderLight,
    borderRadius: td.radius,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 46,
    color: td.text,
    fontWeight: '700',
    fontSize: 17,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: td.orange,
    backgroundColor: td.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipPressed: { backgroundColor: td.cream },
  chipText: { color: td.orange, fontWeight: '700', fontSize: 15 },
  doneText: { color: '#15803D', fontWeight: '800', fontSize: 16, marginBottom: 6 },
  offer: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: td.orange,
    borderRadius: td.radius,
    backgroundColor: td.cream,
    padding: 12,
  },
  offerTitle: { color: td.orange, fontWeight: '800', fontSize: 15 },
  offerBody: { color: td.textMuted, fontSize: 13, marginTop: 2 },
  notice: { color: '#15803D', fontSize: 14, fontWeight: '600', marginTop: 10 },
  error: { color: '#B91C1C', fontSize: 14, fontWeight: '600', marginTop: 10 },
  primary: {
    backgroundColor: td.orange,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: td.radius,
    marginTop: 12,
  },
  primaryText: { color: td.white, fontWeight: '800', fontSize: 17, letterSpacing: 0.4 },
  modeTabs: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  modeTab: {
    flex: 1,
    minHeight: 40,
    borderRadius: td.radius,
    borderWidth: 1,
    borderColor: td.borderLight,
    backgroundColor: td.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    borderColor: td.orange,
    backgroundColor: td.cream,
  },
  modeTabText: {
    color: td.textMuted,
    fontWeight: '700',
    fontSize: 14,
  },
  modeTabTextActive: {
    color: td.orange,
  },
  cameraWrap: {
    height: 220,
    borderRadius: td.radius,
    overflow: 'hidden',
    backgroundColor: '#111',
    position: 'relative',
  },
  camera: {
    flex: 1,
  },
  cameraOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    width: 156,
    height: 156,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: td.orange,
    backgroundColor: 'transparent',
  },
  cameraControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  cameraLabel: {
    color: td.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  switchCamBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: td.orange,
    backgroundColor: td.cream,
  },
  switchCamText: {
    color: td.orange,
    fontSize: 13,
    fontWeight: '700',
  },
})
