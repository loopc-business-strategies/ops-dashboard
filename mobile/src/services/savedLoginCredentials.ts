import { deleteSecureItem, getSecureItem, setSecureItem } from '@/src/utils/secureStorage'

const REMEMBER_KEY = 'nexa_remember_login'
const COMPANY_KEY = 'nexa_saved_company_code'
const USERNAME_KEY = 'nexa_saved_username'
const LEGACY_PASSWORD_KEY = 'nexa_saved_password'

export type SavedLoginCredentials = {
  remember: boolean
  companyCode: string
  name: string
}

export async function loadSavedLoginCredentials(): Promise<SavedLoginCredentials> {
  const remember = (await getSecureItem(REMEMBER_KEY)) === '1'
  if (!remember) {
    return { remember: false, companyCode: '', name: '' }
  }
  const [companyCode, name, legacyPassword] = await Promise.all([
    getSecureItem(COMPANY_KEY),
    getSecureItem(USERNAME_KEY),
    getSecureItem(LEGACY_PASSWORD_KEY),
  ])
  if (legacyPassword) {
    await deleteSecureItem(LEGACY_PASSWORD_KEY)
  }
  return {
    remember: true,
    companyCode: companyCode || '',
    name: name || '',
  }
}

export async function saveLoginCredentials(input: {
  companyCode: string
  name: string
}): Promise<void> {
  await setSecureItem(REMEMBER_KEY, '1')
  await setSecureItem(COMPANY_KEY, input.companyCode.trim().toLowerCase())
  await setSecureItem(USERNAME_KEY, input.name.trim())
  await deleteSecureItem(LEGACY_PASSWORD_KEY)
}

export async function clearSavedLoginCredentials(): Promise<void> {
  await Promise.all([
    deleteSecureItem(REMEMBER_KEY),
    deleteSecureItem(COMPANY_KEY),
    deleteSecureItem(USERNAME_KEY),
    deleteSecureItem(LEGACY_PASSWORD_KEY),
  ])
}
