// Every calculation here touches real money in someone's business.
// This file exists so that formula lives in exactly ONE place — pages
// import these instead of re-deriving the math inline. If this file is
// correct, every screen that uses it is correct.
//
// Rounding: commission is rounded to the nearest whole UGX (no cents in
// this currency), everything else stays exact until display time.

/** Commission owed to staff for a given amount and percentage. */
export function calcCommission(amount, commissionPct) {
  const amt = Number(amount) || 0
  const pct = Number(commissionPct) || 0
  return Math.round((amt * pct) / 100)
}

/**
 * Net profit on a single service ticket: what the customer paid, minus
 * what it cost the shop (staff commission + supplies used).
 */
export function calcServiceProfit({ amount, commissionAmount, supplyCost }) {
  return (Number(amount) || 0) - (Number(commissionAmount) || 0) - (Number(supplyCost) || 0)
}

/** Profit on one sold line item: (price - cost) × quantity. Accepts the
 *  raw snake_case shape Supabase returns (quantity, unit_price, unit_cost). */
export function calcSaleItemProfit({ quantity, unit_price, unit_cost }) {
  return (Number(quantity) || 0) * ((Number(unit_price) || 0) - (Number(unit_cost) || 0))
}

/** Sums calcSaleItemProfit across every item in a sale. */
export function calcSaleProfit(saleItems) {
  return (saleItems || []).reduce((sum, item) => sum + calcSaleItemProfit(item), 0)
}

/**
 * Aggregates a list of service tickets into revenue / cost / profit /
 * count totals for a given period (used by Dashboard, Reports, Services).
 */
export function summarizeServiceTickets(tickets) {
  return (tickets || []).reduce(
    (acc, t) => {
      // Only finished work is revenue. Booked / in-progress / ready jobs and
      // cancelled ones are not earned yet. Rows with no status (older data,
      // or queries that don't select it) are treated as completed.
      if (t.status && t.status !== 'completed') return acc
      const commission = Number(t.commission_amount) || 0
      const supply = Number(t.supply_cost) || 0
      const amount = Number(t.amount) || 0
      acc.revenue += amount
      acc.commission += commission
      acc.supply += supply
      acc.profit += calcServiceProfit({ amount, commissionAmount: commission, supplyCost: supply })
      acc.count += 1
      return acc
    },
    { revenue: 0, commission: 0, supply: 0, profit: 0, count: 0 }
  )
}

/** Net profit after subtracting business expenses from gross profit. */
export function calcNetProfit({ grossProfit, totalExpenses }) {
  return (Number(grossProfit) || 0) - (Number(totalExpenses) || 0)
}

/** Sums how much is owed across a list of debtor balances (never negative). */
export function sumOwedBalance(debtors) {
  return (debtors || []).reduce((sum, d) => sum + Math.max(0, Number(d.balance) || 0), 0)
}


/** True when a service ticket counts as earned revenue (see summarizeServiceTickets). */
export function isEarnedTicket(t) {
  return !t?.status || t.status === 'completed'
}

/** Money still to collect on an open job: price minus any deposit already paid. */
export function calcBalanceDue({ amount, depositAmount }) {
  return Math.max(0, (Number(amount) || 0) - (Number(depositAmount) || 0))
}

/** Bulk / contractor price: the price to use for a quantity, given an optional bulk tier. */
export function calcUnitPrice({ basePrice, bulkMinQty, bulkPrice, quantity }) {
  const min = Number(bulkMinQty) || 0
  const bulk = Number(bulkPrice) || 0
  if (min > 0 && bulk > 0 && Number(quantity) >= min) return bulk
  return Number(basePrice) || 0
}

// ── Credit / installment accounting ─────────────────────────────────────
// A credit or installment sale is NOT money in the till yet. Revenue and
// profit are recognised when the customer actually pays (cash basis), and
// each payment is split into the cost part (returns to capital) and the
// profit part (earnings). Cash sales are unchanged.

/** Total cost of goods on a sale: Σ quantity × unit_cost. */
export function calcSaleCost(saleItems) {
  return (saleItems || []).reduce(
    (sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0),
    0
  )
}

/**
 * Splits one customer payment across their open credit entries, oldest
 * first. `openCredits` is [{ sale_id, remaining, costRatio }] where
 * costRatio is cost ÷ sale total (0–1). Anything left over after every
 * open entry is covered (e.g. an opening balance with no known cost) is
 * returned as one row with sale_id null, treated as pure principal.
 * Returns rows of { sale_id, amount, cost_portion, profit_portion }.
 */
export function allocateDebtPayment(amount, openCredits) {
  let left = Number(amount) || 0
  const rows = []
  for (const c of openCredits || []) {
    if (left <= 0) break
    const remaining = Number(c.remaining) || 0
    if (remaining <= 0) continue
    const slice = Math.min(left, remaining)
    const ratio = Math.min(1, Math.max(0, Number(c.costRatio) || 0))
    const cost = Math.round(slice * ratio)
    rows.push({ sale_id: c.sale_id || null, amount: slice, cost_portion: cost, profit_portion: slice - cost })
    left -= slice
  }
  if (left > 0) rows.push({ sale_id: null, amount: left, cost_portion: left, profit_portion: 0 })
  return rows
}

/** True when a sale put cash in hand at the time it was made. */
export function isCashSale(sale) {
  return !sale?.is_credit
}

/** Revenue actually received from sales: cash sales only (refunds excluded). */
export function sumCashSalesRevenue(sales) {
  return (sales || [])
    .filter((s) => !s.is_refunded && isCashSale(s))
    .reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0)
}

/** Profit on cash sales only — credit sales add profit as they are paid. */
export function sumCashSalesProfit(sales) {
  return (sales || [])
    .filter((s) => !s.is_refunded && isCashSale(s))
    .reduce((sum, s) => sum + calcSaleProfit(s.sale_items), 0)
}

/**
 * Totals for debt payments received in a period. Uses cost+profit (not
 * `amount`) so refund reversals, which carry 0/0, never count as cash.
 */
export function summarizeCollections(payments) {
  return (payments || []).reduce(
    (acc, p) => {
      const cost = Number(p.cost_portion) || 0
      const profit = Number(p.profit_portion) || 0
      acc.cost += cost
      acc.profit += profit
      acc.collected += cost + profit
      return acc
    },
    { collected: 0, cost: 0, profit: 0 }
  )
}


/**
 * How much of each credit sale has been paid, worked out the same way the Clients
 * page works out a balance: all of a customer's payments, oldest credit first.
 * This counts payments that were never linked to a sale (older payments, extra money).
 *
 * `ledger`: debt_transactions rows { customer_id, type, amount, sale_id, note, created_at }.
 * `refundedSaleIds`: Set of sale ids that were refunded (skipped, like on the Clients page).
 * Returns Map<saleId, paidAmount>.
 */
export function coverCreditSales(ledger, refundedSaleIds = new Set()) {
  const byCustomer = new Map()
  for (const t of ledger || []) {
    if (!byCustomer.has(t.customer_id)) byCustomer.set(t.customer_id, [])
    byCustomer.get(t.customer_id).push(t)
  }
  const result = new Map()
  for (const rows of byCustomer.values()) {
    rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    let pool = rows
      .filter((t) => t.type === 'payment'
        && !String(t.note || '').toLowerCase().startsWith('refund')
        && !refundedSaleIds.has(t.sale_id))
      .reduce((n, t) => n + Number(t.amount), 0)
    for (const t of rows) {
      if (t.type !== 'credit_sale' || refundedSaleIds.has(t.sale_id)) continue
      const covered = Math.min(pool, Number(t.amount))
      pool -= covered
      if (t.sale_id) result.set(t.sale_id, covered)
    }
  }
  return result
}