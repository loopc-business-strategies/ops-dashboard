const {
  buildCopy,
  buildExpoMessage,
  isLikelyExpoPushToken,
} = require('../services/expoPushNotifications')
const { MOBILE_APP_NAME } = require('../config/mobileApp')

describe('expoPushNotifications', () => {
  test('isLikelyExpoPushToken accepts Exponent and Expo token formats', () => {
    expect(isLikelyExpoPushToken('ExponentPushToken[abc]')).toBe(true)
    expect(isLikelyExpoPushToken('ExpoPushToken[abc]')).toBe(true)
    expect(isLikelyExpoPushToken('not-a-token')).toBe(false)
  })

  test('buildCopy formats chat messages', () => {
    const copy = buildCopy('chat_message', { senderName: 'Alex', message: 'Hello', channelType: 'dm' })
    expect(copy.title).toContain('Alex')
    expect(copy.body).toBe('Hello')
  })

  test('buildExpoMessage includes Android channel and high priority', () => {
    const message = buildExpoMessage(
      'ExponentPushToken[test]',
      'transaction_approved',
      { transactionId: '1' },
      'Voucher approved',
      'Your voucher was approved.',
    )
    expect(message.channelId).toBe('default')
    expect(message.priority).toBe('high')
    expect(message.data.type).toBe('transaction_approved')
  })

  test('buildCopy handles voucher and report types', () => {
    expect(buildCopy('voucher_posted', {
      type: 'payment',
      message: 'Pay/2026/0001 · $100.00 USD to Acme · posted by Jane',
    }).title).toBe('Payment posted')
    expect(buildCopy('voucher_posted', {
      type: 'payment',
      message: 'Pay/2026/0001 · $100.00 USD to Acme · posted by Jane',
    }).body).toContain('Pay/2026/0001')
    expect(buildCopy('jv_posted', { message: 'Jv/2026/0020 · $3,000.00 USD' }).title).toBe('Journal posted')
    expect(buildCopy('jv_posted', { message: '' }).title).toBe('Journal posted')
    expect(buildCopy('report_digest', { title: `${MOBILE_APP_NAME} report`, message: 'line1' }).title).toBe(`${MOBILE_APP_NAME} report`)
    expect(buildCopy('report_digest', { message: 'line1' }).title).toBe(`${MOBILE_APP_NAME} report`)
    expect(buildCopy('gold_price_alert', { message: '' }).title).toBe('Gold price alert')
    expect(buildCopy('gold_price_alert', {
      message: 'Gold(USD) - 1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
      pushTitle: 'Gold(USD)',
      pushBody: '1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
    }).title).toBe('Gold(USD)')
    expect(buildCopy('gold_price_alert', {
      message: 'Gold(USD) - 1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
      pushTitle: 'Gold(USD)',
      pushBody: '1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
    }).body).toBe('1g 121.08, 1oz 3,766.01, 1kg 121,080.00')
    expect(buildCopy('gold_price_alert', {
      message: 'Gold(USD) - 1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
      pushTitle: 'Gold(USD)',
      pushBody: '1g 121.08, 1oz 3,766.01, 1kg 121,080.00',
    }).body.length).toBeLessThanOrEqual(48)
  })
})
