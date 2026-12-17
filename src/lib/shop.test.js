import { describe, it, expect } from 'vitest'
import { slugify, isValidSlug, shopUrl, cartTotal, cartCount, priceRange, isListable, productAvailable, buildOrderMessage, orderLink } from './shop'

describe('shop helpers', () => {
  it('makes web-address slugs', () => {
    expect(slugify('Fredmatic Shop!')).toBe('fredmatic-shop')
    expect(slugify('  --IPHONESANG & Co--  ')).toBe('iphonesang-co')
    expect(isValidSlug('fredmatic-shop')).toBe(true)
    expect(isValidSlug('ab')).toBe(false)
    expect(isValidSlug('Has Space')).toBe(false)
  })
  it('builds the shop link', () => {
    expect(shopUrl('https://x.vercel.app/', 'fred')).toBe('https://x.vercel.app/shop/fred')
  })
  it('totals the cart', () => {
    const lines = [{ qty: 2, price: 25000 }, { qty: 1, price: 35000 }]
    expect(cartTotal(lines)).toBe(85000)
    expect(cartCount(lines)).toBe(3)
  })
  it('handles variants for price and availability', () => {
    const p = { has_variants: true, variants: [{ id: 'a', price: 10000, status: 'out_of_stock' }, { id: 'b', price: 15000, status: 'in_stock' }, { id: 'c', price: 20000, status: 'low_stock' }] }
    expect(priceRange(p)).toEqual({ min: 15000, max: 20000 })
    expect(productAvailable(p)).toBe(true)
    expect(productAvailable({ has_variants: true, variants: [{ status: 'out_of_stock' }] })).toBe(false)
    expect(isListable({ has_variants: true, variants: [] })).toBe(false)
    expect(isListable({ has_variants: false })).toBe(true)
  })
  it('writes the WhatsApp order message', () => {
    const lines = [{ name: 'Phone case', variantName: 'Blue', qty: 2, price: 25000 }, { name: 'Charger', qty: 1, price: 35000 }]
    const msg = buildOrderMessage({ shopName: 'Fredmatic', lines, customerName: 'Joan', note: 'pickup' })
    expect(msg).toContain('1. Phone case (Blue) × 2 — UGX 50,000')
    expect(msg).toContain('2. Charger × 1 — UGX 35,000')
    expect(msg).toContain('*Total: UGX 85,000*')
    expect(msg).toContain('Name: Joan')
    expect(msg).toContain('Note: pickup')
    const link = orderLink({ shop: { name: 'Fredmatic', phone: '0740193837' }, lines })
    expect(link.startsWith('https://wa.me/256740193837?text=')).toBe(true)
  })
})

import { reconcileCart } from './shop'
describe('reconcileCart', () => {
  const products = [
    { id: 'p1', has_variants: false, price: 30000, status: 'in_stock' },
    { id: 'p2', has_variants: false, price: 5000, status: 'out_of_stock' },
    { id: 'p3', has_variants: true, variants: [{ id: 'v1', price: 12000, status: 'low_stock' }] },
  ]
  it('updates prices and drops sold-out or removed items', () => {
    const cart = [
      { key: 'p1', price: 25000, qty: 1 }, { key: 'p2', price: 5000, qty: 1 },
      { key: 'p3:v1', price: 10000, qty: 2 }, { key: 'gone', price: 1, qty: 1 },
    ]
    expect(reconcileCart(cart, products)).toEqual([{ key: 'p1', price: 30000, qty: 1 }, { key: 'p3:v1', price: 12000, qty: 2 }])
  })
  it('returns the same cart when nothing changed', () => {
    const cart = [{ key: 'p1', price: 30000, qty: 1 }]
    expect(reconcileCart(cart, products)).toBe(cart)
  })
})

import { getTheme, SHOP_THEMES } from './shop'
describe('shop themes', () => {
  it('falls back to the first theme for missing or unknown keys', () => {
    expect(getTheme(null).key).toBe('cobalt')
    expect(getTheme('nonsense').key).toBe('cobalt')
    expect(getTheme('gold').accent).toBe('#F5B700')
    expect(SHOP_THEMES.length).toBe(6)
  })
})
