import React from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { FLOOR_DEPARTMENTS, normalizeFloorDepartment } from '@/src/config/floorDepartments'
import { tabletDashboard as td } from '@/src/theme'

type Props = {
  visible: boolean
  current?: string
  onClose: () => void
  /** Called with the chosen department key; parent should switch the view and open login. */
  onSelect: (department: string) => void
}

/** Pick a floor department to watch (staff / batches), then sign someone in for that department. */
export function SwitchDepartmentModal({ visible, current, onClose, onSelect }: Props) {
  const currentKey = normalizeFloorDepartment(current)

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Switch Department</Text>
              <Text style={styles.sub}>
                Choose a department to view logged-in staff and running batches. Login opens next so an employee can join that department.
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}>
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
            {FLOOR_DEPARTMENTS.map((dept) => {
              const active = currentKey === dept.key
              return (
                <Pressable
                  key={dept.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelect(dept.key)}
                  style={({ pressed }) => [
                    styles.row,
                    active && styles.rowActive,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <Text style={[styles.rowText, active && styles.rowTextActive]}>{dept.label}</Text>
                  {active ? <Text style={styles.currentTag}>Current</Text> : null}
                </Pressable>
              )
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  sheet: {
    maxHeight: '80%',
    borderRadius: 14,
    backgroundColor: td.white,
    borderWidth: 1,
    borderColor: td.border,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: td.border,
  },
  title: { color: td.text, fontWeight: '800', fontSize: 17 },
  sub: { color: td.textMuted, fontSize: 12, marginTop: 4, lineHeight: 17 },
  close: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: td.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: td.cream,
  },
  closeText: { color: td.textMuted, fontSize: 16, fontWeight: '700' },
  list: { padding: 12, gap: 8 },
  row: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: td.border,
    backgroundColor: td.cream,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowActive: {
    backgroundColor: td.orange,
    borderColor: td.orange,
  },
  rowPressed: { opacity: 0.9 },
  rowText: { color: td.text, fontWeight: '700', fontSize: 15 },
  rowTextActive: { color: '#ffffff' },
  currentTag: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
    opacity: 0.9,
  },
})
