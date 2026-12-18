// Small helpers for the Online orders page. Pure functions — easy to test.

export const orderRef = (order) => `WEB-${order.order_no}`

/** Key used to look up an order line's stock: the variant when it has one, else the product. */
export const itemKey = (item) => item.variant_id || item.product_id

/**
 * Is this order line more than what's on the shelf right now?
 * `stock` is a Map of key → { qty, tracked }. Items made to order are never short.
 */
export function shortageOf(item, stock) {
  const s = stock.get(itemKey(item))
  if (!s || s.tracked === false) return false
  return s.qty < item.quantity
}

/** "5 min ago", "3 h ago", "2 days ago", then the date. */
export function timeAgo(iso, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** First message to send a customer about their order. */
export function replyMessage(order, shopName) {
  const items = (order.online_order_items || [])
    .map((i) => `${i.quantity} × ${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}`)
    .join(', ')
  const total = `UGX ${Math.round(Number(order.total) || 0).toLocaleString('en-US')}`
  const hi = order.customer_name ? `Hello ${order.customer_name}` : 'Hello'
  return `${hi}, this is ${shopName}. Thank you for your order ${orderRef(order)}: ${items} (total ${total}). It is available. When would you like to pick it up or have it delivered?`
}

/** Price problems on one order line: no price at all, or sold for less than it cost. */
export function priceIssue(item, cost) {
  const price = Number(item.unit_price) || 0
  if (price <= 0) return { kind: 'none' }
  const c = Number(cost) || 0
  if (c > 0 && price < c) return { kind: 'below_cost', loss: (c - price) * item.quantity }
  return null
}

/** New order total after changing the price of lines. */
export const orderTotal = (items) => (items || []).reduce((n, i) => n + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0), 0)
