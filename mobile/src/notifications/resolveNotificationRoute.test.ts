import { describe, expect, it } from 'vitest'
import { resolveMobileNotificationRoute } from './resolveNotificationRoute'
import type { AppNotificationItem } from './notificationMap'

const baseItem = (overrides: Partial<AppNotificationItem> = {}): AppNotificationItem => ({
  id: 'n1',
  title: 'Test',
  message: 'Body',
  createdAt: new Date(),
  read: false,
  type: '',
  data: {},
  ...overrides,
})

describe('resolveMobileNotificationRoute', () => {
  it('routes chat_message DM to chat screen', () => {
    const senderId = '507f1f77bcf86cd799439012'
    expect(resolveMobileNotificationRoute(baseItem({
      type: 'chat_message',
      data: { channelType: 'dm', senderId },
    }))).toEqual({ screen: 'chat', chatId: `d:${senderId}` })
  })

  it('routes voucher approval to Transactions with transactionId', () => {
    expect(resolveMobileNotificationRoute(baseItem({
      type: 'transaction_approved',
      data: { transactionId: '507f1f77bcf86cd799439099', type: 'payment' },
    }))).toEqual({
      screen: 'transactions',
      transactionId: '507f1f77bcf86cd799439099',
    })
  })

  it('routes transaction chat mention to Transactions with transactionId', () => {
    expect(resolveMobileNotificationRoute(baseItem({
      type: 'transaction_chat_mention',
      data: { transactionId: '507f1f77bcf86cd799439099' },
    }))).toEqual({
      screen: 'transactions',
      transactionId: '507f1f77bcf86cd799439099',
    })
  })

  it('routes jv_posted with vocNo to Transactions', () => {
    expect(resolveMobileNotificationRoute(baseItem({
      type: 'jv_posted',
      data: { vocNo: 'Jv/2026/0020' },
    }))).toEqual({
      screen: 'transactions',
      vocNo: 'Jv/2026/0020',
    })
  })

  it('routes account balance alert to ERP enquiry with account', () => {
    expect(resolveMobileNotificationRoute(baseItem({
      type: 'account_balance_sign_changed',
      data: { accountCode: '1000' },
    }))).toEqual({ screen: 'erp', erpSubTab: 'enquiry', account: '1000' })
  })

  it('opens report digest as in-place notification detail', () => {
    expect(resolveMobileNotificationRoute(baseItem({ type: 'report_digest' }))).toEqual({
      screen: 'notification_detail',
    })
  })

  it('opens gold price alert as in-place notification detail', () => {
    expect(resolveMobileNotificationRoute(baseItem({ type: 'gold_price_alert' }))).toEqual({
      screen: 'notification_detail',
    })
  })
})
