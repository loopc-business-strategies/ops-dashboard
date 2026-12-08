const DIGEST_STRINGS = {
  en: {
    title: '{app} daily report',
    expensesToday: 'Expenses today: {amount}',
    bankCash: 'Bank & cash: {amount}',
    gold: 'Gold: {price} {unit}',
    inventory: 'Inventory: {parts}',
    pnl: 'P&L (YTD): {amount}',
    pnlYtd: 'P&L (YTD): {amount}',
    pnlThroughToday: 'P&L (year till today): {amount}',
    pnlThroughYesterday: 'P&L (year till yesterday): {amount}',
  },
  ar: {
    title: 'التقرير اليومي لـ {app}',
    expensesToday: 'مصروفات اليوم: {amount}',
    bankCash: 'البنك والنقد: {amount}',
    gold: 'الذهب: {price} {unit}',
    inventory: 'المخزون: {parts}',
    pnl: 'الأرباح والخسائر (منذ بداية السنة): {amount}',
    pnlYtd: 'الأرباح والخسائر (منذ بداية السنة): {amount}',
    pnlThroughToday: 'الأرباح والخسائر (من بداية السنة حتى اليوم): {amount}',
    pnlThroughYesterday: 'الأرباح والخسائر (من بداية السنة حتى أمس): {amount}',
  },
}

function normalizeDigestLanguage(raw) {
  const code = String(raw || '').trim().toLowerCase()
  if (code === 'ar' || code === 'en') return code
  if (code === 'ru' || code === 'uz') return 'en'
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