import { supabase } from './supabase'
import { allocateDebtPayment, calcSaleCost, coverCreditSales } from './money'

const isRefundRow = (t) => (t.note || '').toLowerCase().startsWith('refund')

// Works out which of the customer's credit entries are still unpaid
// (oldest first) and how much of each is cost vs profit.
async function loadOpenCredits(businessId, customerId) {
    const [{ data: ledger, error: lErr }, { data: sales, error: sErr }] = await Promise.all([
        supabase
            .from('debt_transactions')
            .select('type, amount, sale_id, note, created_at')
            .eq('business_id', businessId)
            .eq('customer_id', customerId)
            .order('created_at', { ascending: true }),
        supabase
            .from('sales')
            .select('id, total_amount, is_refunded, sale_items(quantity, unit_cost)')
            .eq('business_id', businessId)
            .eq('customer_id', customerId)
            .eq('is_credit', true),
    ])
    if (lErr) throw lErr
    if (sErr) throw sErr

    const saleById = new Map((sales || []).map((s) => [s.id, s]))

    // Everything the customer has already paid (refund reversals aren't payments).
    let alreadyPaid = (ledger || [])
        .filter((t) => t.type === 'payment' && !isRefundRow(t) && !saleById.get(t.sale_id)?.is_refunded)
        .reduce((n, t) => n + Number(t.amount), 0)

    const open = []
    for (const t of ledger || []) {
        if (t.type !== 'credit_sale') continue
        const sale = t.sale_id ? saleById.get(t.sale_id) : null
        if (sale?.is_refunded) continue
        const total = Number(t.amount)
        // Opening balances (no sale) have no known cost: treated as principal.
        const costRatio = sale && Number(sale.total_amount) > 0
            ? calcSaleCost(sale.sale_items) / Number(sale.total_amount)
            : 1
        // Skip the part of the oldest entries that earlier payments covered.
        const covered = Math.min(alreadyPaid, total)
        alreadyPaid -= covered
        if (total - covered > 0) open.push({ sale_id: t.sale_id || null, remaining: total - covered, costRatio })
    }
    return open
}

/**
 * Record money collected from a customer (a plain payment OR an
 * installment). Splits it into cost vs profit, writes the ledger rows,
 * and returns ONLY the cost portion to capital. Profit is not capital.
 */
export async function recordDebtPayment({ business, setBusiness, customerId, customerName, amount, note, staffId }) {
    const amt = Number(amount)
    if (!business || !customerId || !amt || amt <= 0) return { costRecovered: 0, profitEarned: 0 }

    const open = await loadOpenCredits(business.id, customerId)
    const rows = allocateDebtPayment(amt, open)

    const { error } = await supabase.from('debt_transactions').insert(
        rows.map((r) => ({
            business_id: business.id,
            customer_id: customerId,
            sale_id: r.sale_id,
            type: 'payment',
            amount: r.amount,
            cost_portion: r.cost_portion,
            profit_portion: r.profit_portion,
            note: note || null,
            staff_user_id: staffId || null,
        }))
    )
    if (error) throw error

    const costRecovered = rows.reduce((n, r) => n + r.cost_portion, 0)
    const profitEarned = rows.reduce((n, r) => n + r.profit_portion, 0)

    if (costRecovered > 0) {
        const { data: biz } = await supabase.from('businesses').select('capital_balance').eq('id', business.id).single()
        const newBalance = Number(biz?.capital_balance || 0) + costRecovered
        await supabase.from('businesses').update({ capital_balance: newBalance }).eq('id', business.id)
        await supabase.from('capital_transactions').insert({
            business_id: business.id,
            type: 'debt_payment',
            amount: costRecovered,
            note: `Cost recovered from ${customerName || 'customer'}${profitEarned > 0 ? ` (UGX ${profitEarned.toLocaleString()} of the payment was profit)` : ''}`,
            staff_user_id: staffId || null,
        })
        if (setBusiness) setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
    }

    return { costRecovered, profitEarned }
}

/** Paid amount per credit sale (Map saleId → amount) for these customers, matching the Clients page balances. */
export async function fetchCreditCoverage(businessId, customerIds) {
    const ids = [...new Set((customerIds || []).filter(Boolean))]
    if (!ids.length) return new Map()
    const [{ data: ledger }, { data: sales }] = await Promise.all([
        supabase.from('debt_transactions')
            .select('customer_id, type, amount, sale_id, note, created_at')
            .eq('business_id', businessId).in('customer_id', ids)
            .order('created_at', { ascending: true }),
        supabase.from('sales').select('id').eq('business_id', businessId)
            .in('customer_id', ids).eq('is_credit', true).eq('is_refunded', true),
    ])
    return coverCreditSales(ledger || [], new Set((sales || []).map((x) => x.id)))
}

/** Debt payments received since `sinceISO` — feeds Dashboard / Sales / Reports. */
export async function fetchCollections(businessId, sinceISO) {
    const { data } = await supabase
        .from('debt_transactions')
        .select('amount, cost_portion, profit_portion, created_at')
        .eq('business_id', businessId)
        .in('type', ['payment', 'refund_payout'])
        .gte('created_at', sinceISO)
    return data || []
}

/**
 * Refund a credit/installment sale. The unpaid part of the sale is simply
 * cancelled. Whatever the customer already paid is handed back as cash:
 * that reverses the profit that had been counted and takes the cost part
 * back out of capital.
 */
export async function refundCreditSale({ business, setBusiness, sale, note, staffId }) {
    const rows = sale.debt_transactions || []
    const paidRows = rows.filter((t) => t.type === 'payment')
    const paid = paidRows.reduce((n, t) => n + Number(t.amount), 0)
    const paidCost = paidRows.reduce((n, t) => n + Number(t.cost_portion || 0), 0)
    const paidProfit = paidRows.reduce((n, t) => n + Number(t.profit_portion || 0), 0)
    const unpaid = Math.max(0, Number(sale.total_amount) - paid)

    if (unpaid > 0) {
        const { error } = await supabase.from('debt_transactions').insert({
            business_id: business.id, customer_id: sale.customer_id, sale_id: sale.id,
            type: 'payment', amount: unpaid, note: `Refund · ${note || 'sale reversed'}`,
            staff_user_id: staffId || null,
        })
        if (error) throw error
    }

    if (paid > 0) {
        const { error } = await supabase.from('debt_transactions').insert({
            business_id: business.id, customer_id: sale.customer_id, sale_id: sale.id,
            type: 'refund_payout', amount: paid,
            cost_portion: -paidCost, profit_portion: -paidProfit,
            note: `Cash refunded · ${note || 'sale reversed'}`, staff_user_id: staffId || null,
        })
        if (error) throw error

        if (paidCost > 0) {
            const { data: biz } = await supabase.from('businesses').select('capital_balance').eq('id', business.id).single()
            const newBalance = Number(biz?.capital_balance || 0) - paidCost
            await supabase.from('businesses').update({ capital_balance: newBalance }).eq('id', business.id)
            await supabase.from('capital_transactions').insert({
                business_id: business.id, type: 'adjustment', amount: -paidCost,
                note: `Refund — cash returned to customer`, staff_user_id: staffId || null,
            })
            if (setBusiness) setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
        }
    }
    return { paid, unpaid }
}

/**
 * Refund a CASH sale. A cash sale returned its cost to capital when it was
 * made (see pushSaleToServer in Sell.jsx), so refunding it must take that
 * cost back out — otherwise capital stays too high.
 *
 * Sales made before capital tracking existed never credited capital, so if
 * the sale is older than the business's first capital entry we skip it.
 */
export async function reverseCashSaleCapital({ business, setBusiness, sale, staffId }) {
    const cost = (sale.sale_items || []).reduce(
        (n, i) => n + (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0),
        0
    )
    if (cost <= 0) return { costReversed: 0 }

    const { data: first } = await supabase
        .from('capital_transactions')
        .select('created_at')
        .eq('business_id', business.id)
        .order('created_at', { ascending: true })
        .limit(1)
    const firstAt = first?.[0]?.created_at
    if (!firstAt || new Date(sale.created_at) < new Date(firstAt)) return { costReversed: 0 }

    const { data: biz } = await supabase.from('businesses').select('capital_balance').eq('id', business.id).single()
    const newBalance = Number(biz?.capital_balance || 0) - cost
    await supabase.from('businesses').update({ capital_balance: newBalance }).eq('id', business.id)
    await supabase.from('capital_transactions').insert({
        business_id: business.id,
        type: 'adjustment',
        amount: -cost,
        note: 'Refund of cash sale — cost taken back out of capital',
        staff_user_id: staffId || null,
    })
    if (setBusiness) setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
    return { costReversed: cost }
}