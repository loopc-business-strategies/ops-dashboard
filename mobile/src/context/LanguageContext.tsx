import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import ar from '@/src/locales/ar.json'
import en from '@/src/locales/en.json'
import { getSecureItem, setSecureItem } from '@/src/utils/secureStorage'

export type LangCode = 'en' | 'ar'

export type LanguageMeta = {
  code: LangCode
  label: string
  nativeLabel: string
  short: string
}

export const LANGUAGES: LanguageMeta[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', short: 'EN' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', short: 'AR' },
]

const DICTS: Record<LangCode, Record<string, string>> = {
  en: en as Record<string, string>,
  ar: ar as Record<string, string>,
}

const STORAGE_KEY = 'app_language'

type LanguageContextValue = {
  langCode: LangCode
  langMeta: LanguageMeta
  switchLanguage: (code: LangCode) => Promise<void>
  t: (key: string, vars?: Record<string, string | number>) => string
  LANGUAGES: LanguageMeta[]
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

function normalizeLang(raw: string | null | undefined): LangCode {
  const code = String(raw || '').trim().toLowerCase()
  if (code === 'ar' || code === 'en') return code
  if (code === 'ru' || code === 'uz') return 'en'
  return 'en'
}

function applyVars(template: string, vars?: Record<string, string | number>) {
  if (!vars) return template
  return Object.entries(vars).reduce(
    (out, [key, value]) => out.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value)),
    template,
  )
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [langCode, setLangCode] = useState<LangCode>('en')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const stored = await getSecureItem(STORAGE_KEY)
        if (!cancelled) setLangCode(normalizeLang(stored))
      } catch {
        /* keep default EN until preference loads */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const langMeta = LANGUAGES.find((l) => l.code === langCode) || LANGUAGES[0]

  const switchLanguage = useCallback(async (code: LangCode) => {
    const next = normalizeLang(code)
    setLangCode(next)
    // Persist off the critical path so language chips feel instant.
    void setSecureItem(STORAGE_KEY, next).catch(() => {
      /* ignore persistence errors */
    })
  }, [])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const dict = DICTS[langCode] || DICTS.en
      const raw = dict[key] ?? DICTS.en[key] ?? key
      return applyVars(raw, vars)
    },
    [langCode],
  )

  const value = useMemo(
    () => ({ langCode, langMeta, switchLanguage, t, LANGUAGES }),
    [langCode, langMeta, switchLanguage, t],
  )

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  const ctx = useContext(LanguageContext)
  if (!ctx) throw new Error('useLanguage must be used inside <LanguageProvider>')
  return ctx
}
