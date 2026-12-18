import { describe, it, expect } from 'vitest'
import { orderRef, itemKey, shortageOf, timeAgo, replyMessage } from './onlineOrders'

describe('online order helpers', () => {
  it('names orders', () => {
    expect(orderRef({ order_no: 12 })).toBe('WEB-12')
  })
  it('spots lines that are more than the stock on the shelf', () => {
    const stock = new Map([['v1', { qty: 1, tracked: true }], ['p2', { qty: 0, tracked: false }], ['p3', { qty: 5, tracked: true }]])
    expect(itemKey({ product_id: 'p1', variant_id: 'v1' })).toBe('v1')
    expect(shortageOf({ product_id: 'p1', variant_id: 'v1', quantity: 2 }, stock)).toBe(true)
    expect(shortageOf({ product_id: 'p1', variant_id: 'v1', quantity: 1 }, stock)).toBe(false)
    expect(shortageOf({ product_id: 'p2', quantity: 3 }, stock)).toBe(false) // made to order
    expect(shortageOf({ product_id: 'p3', quantity: 3 }, stock)).toBe(false)
    expect(shortageOf({ product_id: 'zzz', quantity: 3 }, stock)).toBe(false) // unknown: don't warn
  })
  it('says how long ago', () => {
    const now = new Date('2026-12-18T12:00:00Z').getTime()
    expect(timeAgo('2026-12-18T11:59:40Z', now)).toBe('Just now')
    expect(timeAgo('2026-12-18T11:30:00Z', now)).toBe('30 min ago')
    expect(timeAgo('2026-12-18T09:00:00Z', now)).toBe('3 h ago')
    expect(timeAgo('2026-12-16T12:00:00Z', now)).toBe('2 days ago')
  })
  it('writes a first reply to the customer', () => {
    const msg = replyMessage({ order_no: 3, customer_name: 'Joan', total: 65000, online_order_items: [{ quantity: 2, name: 'Phone Case' }, { quantity: 1, name: 'Guard', variant_label: 'Ceramic – A15' }] }, 'Fredmatic')
    expect(msg).toContain('Hello Joan, this is Fredmatic')
    expect(msg).toContain('WEB-3')
    expect(msg).toContain('2 × Phone Case, 1 × Guard (Ceramic – A15)')
    expect(msg).toContain('UGX 65,000')
  })
})
