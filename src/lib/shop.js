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

/** Items with no selling price can't be sold online (they'd go for UGX 0), so the shop hides them. */
export function pricedOnly(products) {
  return (products || [])
    .map((p) => (p.has_variants ? { ...p, variants: (p.variants || []).filter((v) => Number(v.price) > 0) } : p))
    .filter((p) => (p.has_variants ? p.variants.length > 0 : Number(p.price) > 0))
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
export function buildOrderMessage({ shopName, lines, customerName, note, ref }) {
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
  if (ref) L.push(`Order reference: ${ref}`)
  L.push('')
  L.push('Please confirm it is available. Thank you!')
  return L.join('\n')
}

export function orderLink({ shop, lines, customerName, note, ref }) {
  const text = buildOrderMessage({ shopName: shop.name, lines, customerName, note, ref })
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

// ── Types & models (variants) ─────────────────────────────────────────────
/** "Ceramic – Samsung A15" (type, and the phone model when there is one). */
export const variantLabel = (v) => (v.sub_name ? `${v.name} – ${v.sub_name}` : v.name)

/** The distinct type names of a product, in the order they first appear. */
export function variantTypes(product) {
  return [...new Set((product.variants || []).map((v) => v.name))]
}

/** All models/variants of one type. */
export const variantsOfType = (product, type) => (product.variants || []).filter((v) => v.name === type)

/** Best photo for a product: its own, else the first type that has one. */
export function productImage(product) {
  return product.image_url || (product.variants || []).find((v) => v.image_url)?.image_url || null
}

// ── Placing an order ──────────────────────────────────────────────────────
/** What we send to the database: ids and quantities only. Prices are decided server-side. */
export function orderItems(lines) {
  return (lines || []).map((l) => {
    const [productId, variantId] = String(l.key).split(':')
    return { product_id: l.productId || productId, variant_id: l.variantId || variantId || null, qty: l.qty }
  })
}

/** Plain-language message for a failed order (res = what place_online_order returned). */
export function orderErrorText(res) {
  switch (res?.error) {
    case 'phone': return 'Please enter a phone number the shop can reach you on, for example 0701234567.'
    case 'too_many': return 'You have placed several orders in the last hour. Please wait a little, or contact the shop on WhatsApp.'
    case 'busy': return 'The shop is receiving a lot of orders right now. Please try again in a few minutes, or send your order on WhatsApp.'
    case 'shop_closed': return 'This shop is not taking online orders right now.'
    case 'items': return 'Something is wrong with your order. Please remove the items and add them again.'
    case 'stock': return 'Some items changed since you added them.'
    default: return 'We couldn’t place your order. Check your internet connection and try again, or send it on WhatsApp.'
  }
}

/** Line of text for one stock problem, e.g. "Phone Case: only 3 left". */
export function problemText(p) {
  const name = `${p.name || 'This item'}${p.variant_label ? ` (${p.variant_label})` : ''}`
  if (p.reason === 'unavailable') return `${name} is no longer available.`
  if (p.reason === 'no_price') return `${name} has no price yet. Please ask the shop.`
  return p.available > 0 ? `${name}: only ${p.available} left.` : `${name} is sold out.`
}

/** Cart after fixing the problems: lower quantities to what is left, remove what is gone. */
export function applyProblems(cart, problems) {
  const fix = new Map((problems || []).map((p) => [p.variant_id ? `${p.product_id}:${p.variant_id}` : p.product_id, p]))
  return (cart || [])
    .map((l) => {
      const p = fix.get(l.key)
      if (!p) return l
      return { ...l, qty: p.reason === 'stock' ? Math.min(l.qty, p.available || 0) : 0 }
    })
    .filter((l) => l.qty > 0)
}

// ── Location ────────────────────────────────────────────────────────────────

const MAP_HOSTS = /^(www\.)?(google\.(com|co\.[a-z]{2}|[a-z]{2})|maps\.google\.(com|co\.[a-z]{2}|[a-z]{2})|goo\.gl|maps\.app\.goo\.gl|openstreetmap\.org|waze\.com|ul\.waze\.com|what3words\.com|w3w\.co)$/i

/** A map link the owner pasted, if it is a safe https link to a known map site. */
export function cleanMapUrl(input) {
  const raw = String(input || '').trim()
  if (!raw) return ''
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  try {
    const u = new URL(withScheme)
    if (u.protocol !== 'https:' || !MAP_HOSTS.test(u.hostname)) return ''
    return u.toString()
  } catch { return '' }
}

/** Where "Directions" should go: the owner's map link, else a Maps search of the address text. */
export function directionsLink(shop) {
  const own = cleanMapUrl(shop?.map_url)
  if (own) return own
  const text = [shop?.name, shop?.location].filter(Boolean).join(', ')
  return shop?.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}` : ''
}

/** Map link for a GPS position, used by "Use my current location". */
export const coordsMapUrl = (lat, lng, label = '') => {
  const name = String(label || '').replace(/[()]/g, '').trim()
  return `https://www.google.com/maps?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}${name ? `(${encodeURIComponent(name)})` : ''}`
}

/** "0.351374, 32.561929" (as copied from Google Maps) → {lat, lng}, or null. */
export function parseCoords(input) {
  const m = String(input || '').trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1]), lng = Number(m[2])
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null
}

// ── Install as an app ───────────────────────────────────────────────────────

/** A web-app manifest that installs THIS shop (not the StockTracker staff app). */
export function shopManifest(shop, slug, origin) {
  const accent = getTheme(shop?.theme).accent
  const start = `${origin}/shop/${slug}`
  return {
    name: shop?.name || 'Shop',
    short_name: String(shop?.name || 'Shop').slice(0, 12),
    description: shop?.tagline || `Shop at ${shop?.name || 'our shop'}`,
    id: start,
    start_url: start,
    scope: start,
    display: 'standalone',
    background_color: '#F6F7FB',
    theme_color: accent,
    icons: [
      { src: `${origin}/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${origin}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  }
}

/** Which install help to show: 'ios' needs manual steps, others use the browser prompt. */
export function installPlatform(ua = '', standalone = false) {
  if (standalone) return 'installed'
  const ios = /iphone|ipad|ipod/i.test(ua)
  const safari = /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua)
  if (ios) return safari ? 'ios' : 'ios-other'
  return 'prompt'
}
