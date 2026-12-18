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

import { priceIssue, orderTotal } from './onlineOrders'
import { pricedOnly, problemText } from './shop'

describe('selling price safety', () => {
  it('flags lines with no price or a price below cost', () => {
    expect(priceIssue({ unit_price: 0, quantity: 1 }, 5000)).toEqual({ kind: 'none' })
    expect(priceIssue({ unit_price: 3000, quantity: 2 }, 5000)).toEqual({ kind: 'below_cost', loss: 4000 })
    expect(priceIssue({ unit_price: 8000, quantity: 2 }, 5000)).toBeNull()
    expect(priceIssue({ unit_price: 8000, quantity: 2 }, 0)).toBeNull()
  })
  it('adds up an order after fixing a price', () => {
    expect(orderTotal([{ quantity: 2, unit_price: 25000 }, { quantity: 1, unit_price: 15000 }])).toBe(65000)
  })
  it('hides unpriced products and variants from the shop', () => {
    const out = pricedOnly([
      { id: 'a', has_variants: false, price: 0 },
      { id: 'b', has_variants: false, price: 1000 },
      { id: 'c', has_variants: true, variants: [{ id: 'v1', price: 0 }, { id: 'v2', price: 500 }] },
      { id: 'd', has_variants: true, variants: [{ id: 'v3', price: 0 }] },
    ])
    expect(out.map((p) => p.id)).toEqual(['b', 'c'])
    expect(out[1].variants.map((v) => v.id)).toEqual(['v2'])
  })
  it('explains a no-price problem', () => {
    expect(problemText({ name: 'Cap', reason: 'no_price' })).toContain('no price')
  })
})
