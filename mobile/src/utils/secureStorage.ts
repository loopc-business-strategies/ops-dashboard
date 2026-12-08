import { Platform } from 'react-native'

/**
 * Web-safe key/value storage.
 * expo-secure-store has no web native module (getValueWithKeyAsync missing) —
 * use localStorage on web; SecureStore on iOS/Android.
 */
async function nativeStore() {
  return import('expo-secure-store')
}

function webGet(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function webSet(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(key, value)
  } catch {
    /* ignore quota / private mode */
  }
}

function webDelete(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

export async function getSecureItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return webGet(key)
  const SecureStore = await nativeStore()
  return SecureStore.getItemAsync(key)
}

export async function setSecureItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    webSet(key, value)
    return
  }
  const SecureStore = await nativeStore()
  await SecureStore.setItemAsync(key, value)
}

export async function deleteSecureItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    webDelete(key)
    return
  }
  const SecureStore = await nativeStore()
  await SecureStore.deleteItemAsync(key)
}
