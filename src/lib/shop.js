// Helpers for the public online shop (/shop/<slug>). Pure functions — easy to test.
import { whatsappLink } from './whatsapp'

const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`

/** "Fredmatic Shop!" → "fredmatic-shop" (the web-address part of the shop link). */
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}

export const SLUG_HELP = '3–40 letters, numbers or hyphens'
export const isValidSlug = (s) => /^[a-z0-9][a-z0-9-]{2,39}$/.test(String(s || ''))

/** The public link for a shop. */
export function shopUrl(origin, slug) {
  return `${String(origin).replace(/\/$/, '')}/shop/${slug}`
}

/** One "thing you can add to the cart": a plain product, or one variant of a product. */
export function cartKey(product, variant) {
  return variant ? `${product.id}:${variant.id}` : product.id
}

export function cartTotal(lines) {
  return (lines || []).reduce((n, l) => n + l.qty * l.price, 0)
}

export function cartCount(lines) {
  return (lines || []).reduce((n, l) => n + l.qty, 0)
}

/** Is this item (or variant) available to order? */
export const isAvailable = (status) => status !== 'out_of_stock'

/** Cheapest/most expensive price of a product with variants (for "From UGX …"). */
export function priceRange(product) {
  const prices = product.has_variants
    ? (product.variants || []).filter((v) => isAvailable(v.status)).map((v) => Number(v.price))
    : [Number(product.price)]
  if (!prices.length) return null
  return { min: Math.min(...prices), max: Math.max(...prices) }
}

/** Does the product have anything to buy at all? (variant products with no variants are hidden) */
export function isListable(product) {
  return !product.has_variants || (product.variants || []).length > 0
}

export function productAvailable(product) {
  return product.has_variants
    ? (product.variants || []).some((v) => isAvailable(v.status))
    : isAvailable(product.status)
}

/** The WhatsApp message the customer sends to the shop. */
export function buildOrderMessage({ shopName, lines, customerName, note }) {
  const L = []
  L.push(`Hello ${shopName}, I would like to order:`)
  L.push('')
  lines.forEach((l, i) => {
    L.push(`${i + 1}. ${l.name}${l.variantName ? ` (${l.variantName})` : ''} × ${l.qty} — ${money(l.qty * l.price)}`)
  })
  L.push('')
  L.push(`*Total: ${money(cartTotal(lines))}*`)
  if (customerName?.trim()) L.push(`Name: ${customerName.trim()}`)
  if (note?.trim()) L.push(`Note: ${note.trim()}`)
  L.push('')
  L.push('Please confirm it is available. Thank you!')
  return L.join('\n')
}

export function orderLink({ shop, lines, customerName, note }) {
  const text = buildOrderMessage({ shopName: shop.name, lines, customerName, note })
  return whatsappLink(shop.phone, text, shop.country_code || undefined)
}

/** A cart remembered from an earlier visit: use today's prices, drop items that are gone or sold out. */
export function reconcileCart(cart, products) {
  const live = new Map()
  for (const p of products || []) {
    if (p.has_variants) (p.variants || []).forEach((v) => live.set(`${p.id}:${v.id}`, { price: Number(v.price), ok: isAvailable(v.status) }))
    else live.set(p.id, { price: Number(p.price), ok: isAvailable(p.status) })
  }
  const next = (cart || []).filter((l) => live.get(l.key)?.ok).map((l) => ({ ...l, price: live.get(l.key).price }))
  const same = next.length === (cart || []).length && next.every((l, i) => l.price === cart[i].price)
  return same ? cart : next
}

// Accent colours the owner can pick for the shop. `on` = text colour that reads on the accent.
export const SHOP_THEMES = [
  { key: 'cobalt', label: 'Cobalt', accent: '#2548FF', on: '#FFFFFF' },
  { key: 'sunrise', label: 'Sunrise', accent: '#FF6A1A', on: '#101540' },
  { key: 'leaf', label: 'Leaf', accent: '#0F8A4B', on: '#FFFFFF' },
  { key: 'magenta', label: 'Magenta', accent: '#D81B8C', on: '#FFFFFF' },
  { key: 'gold', label: 'Gold', accent: '#F5B700', on: '#101540' },
  { key: 'plum', label: 'Plum', accent: '#6B2FD6', on: '#FFFFFF' },
]
export const getTheme = (key) => SHOP_THEMES.find((t) => t.key === key) || SHOP_THEMES[0]
