import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearSavedLoginCredentials,
  loadSavedLoginCredentials,
  saveLoginCredentials,
} from './savedLoginCredentials'
import * as secureStorage from '@/src/utils/secureStorage'

vi.mock('@/src/utils/secureStorage', () => ({
  getSecureItem: vi.fn(),
  setSecureItem: vi.fn(),
  deleteSecureItem: vi.fn(),
}))

describe('savedLoginCredentials', () => {
  beforeEach(() => {
    vi.mocked(secureStorage.getSecureItem).mockReset()
    vi.mocked(secureStorage.setSecureItem).mockReset()
    vi.mocked(secureStorage.deleteSecureItem).mockReset()
  })

  it('returns empty when remember flag is not set', async () => {
    vi.mocked(secureStorage.getSecureItem).mockResolvedValue(null)
    await expect(loadSavedLoginCredentials()).resolves.toEqual({
      remember: false,
      companyCode: '',
      name: '',
    })
  })

  it('loads saved company and username without password', async () => {
    vi.mocked(secureStorage.getSecureItem).mockImplementation(async (key) => {
      if (key === 'nexa_remember_login') return '1'
      if (key === 'nexa_saved_company_code') return 'mg'
      if (key === 'nexa_saved_username') return 'admin'
      if (key === 'nexa_saved_password') return null
      return null
    })
    await expect(loadSavedLoginCredentials()).resolves.toEqual({
      remember: true,
      companyCode: 'mg',
      name: 'admin',
    })
  })

  it('removes legacy saved password on load', async () => {
    vi.mocked(secureStorage.getSecureItem).mockImplementation(async (key) => {
      if (key === 'nexa_remember_login') return '1'
      if (key === 'nexa_saved_company_code') return 'mg'
      if (key === 'nexa_saved_username') return 'admin'
      if (key === 'nexa_saved_password') return 'secret'
      return null
    })
    await loadSavedLoginCredentials()
    expect(secureStorage.deleteSecureItem).toHaveBeenCalledWith('nexa_saved_password')
  })

  it('persists company and username only', async () => {
    await saveLoginCredentials({ companyCode: 'mg', name: 'user' })
    expect(secureStorage.setSecureItem).toHaveBeenCalledWith('nexa_remember_login', '1')
    expect(secureStorage.setSecureItem).toHaveBeenCalledWith('nexa_saved_company_code', 'mg')
    expect(secureStorage.setSecureItem).toHaveBeenCalledWith('nexa_saved_username', 'user')
    expect(secureStorage.deleteSecureItem).toHaveBeenCalledWith('nexa_saved_password')
  })

  it('clears all saved credential keys', async () => {
    await clearSavedLoginCredentials()
    expect(secureStorage.deleteSecureItem).toHaveBeenCalledTimes(4)
  })
})
