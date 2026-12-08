const DIGEST_STRINGS = {
  en: {
    title: '{app} daily report',
    expensesToday: 'Expenses today: {amount}',
    bankCash: 'Bank & cash: {amount}',
    gold: 'Gold: {price} {unit}',
    inventory: 'Inventory: {parts}',
  },
  ru: {
    title: 'Ежедневный отчёт {app}',
    expensesToday: 'Расходы сегодня: {amount}',
    bankCash: 'Банк и касса: {amount}',
    gold: 'Золото: {price} {unit}',
    inventory: 'Склад: {parts}',
  },
  uz: {
    title: '{app} kunlik hisobot',
    expensesToday: 'Bugungi xarajatlar: {amount}',
    bankCash: 'Bank va naqd: {amount}',
    gold: 'Oltin: {price} {unit}',
    inventory: 'Ombor: {parts}',
  },
}

function normalizeDigestLanguage(raw) {
  const code = String(raw || '').trim().toLowerCase()
  if (code === 'ru' || code === 'uz' || code === 'en') return code
  return 'en'
}

function fillTemplate(template, vars = {}) {
  return Object.entries(vars).reduce(
    (out, [key, value]) => out.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value)),
    String(template || ''),
  )
}

function digestT(lang, key, vars = {}) {
  const code = normalizeDigestLanguage(lang)
  const dict = DIGEST_STRINGS[code] || DIGEST_STRINGS.en
  const template = dict[key] || DIGEST_STRINGS.en[key] || key
  return fillTemplate(template, vars)
}

module.exports = {
  DIGEST_STRINGS,
  normalizeDigestLanguage,
  digestT,
}
