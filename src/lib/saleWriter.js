// Writes one finished sale to the database: the sale, its items, the stock
// movements, credit ledger (for credit sales) and capital. Shared by the till
// (Sell page) and by "Mark as sold" on Online orders, so both behave identically.
import { supabase } from './supabase'

export async function pushSaleToServer(business, saleData) {
  const productIds = saleData.items.filter((i) => !i.variant_id).map((i) => i.product_id)
  const variantIds = saleData.items.filter((i) => i.variant_id).map((i) => i.variant_id)

  let currentStock = []
  if (productIds.length > 0) {
    const { data } = await supabase
      .from('product_stock')
      .select('product_id, variant_id, quantity_on_hand')
      .eq('business_id', business.id)
      .is('variant_id', null)
      .in('product_id', productIds)
    currentStock = currentStock.concat(data || [])
  }
  if (variantIds.length > 0) {
    const { data } = await supabase
      .from('product_stock')
      .select('product_id, variant_id, quantity_on_hand')
      .eq('business_id', business.id)
      .in('variant_id', variantIds)
    currentStock = currentStock.concat(data || [])
  }

  const stockShortfalls = []
  for (const item of saleData.items) {
    if (item.untracked) continue
    const key = item.variant_id || item.product_id
    const stockRow = currentStock.find((s) => (s.variant_id || s.product_id) === key)
    const available = stockRow?.quantity_on_hand ?? 0
    if (available < item.quantity) {
      stockShortfalls.push({ name: item.displayName, available, needed: item.quantity })
    }
  }

  const { data: sale, error: saleError } = await supabase
    .from('sales')
    .insert({
      business_id: business.id,
      staff_user_id: saleData.staff_user_id,
      total_amount: saleData.total,
      is_credit: saleData.is_credit,
      customer_id: saleData.customer_id,
      meta: saleData.meta || {},
      ...(saleData.sale_date ? { created_at: new Date(saleData.sale_date).toISOString() } : {}),
    })
    .select()
    .single()
  if (saleError) throw saleError

  const saleItems = saleData.items.map((i) => ({
    sale_id: sale.id,
    product_id: i.product_id,
    variant_id: i.variant_id || null,
    quantity: i.quantity,
    unit_price: i.unit_price,
    unit_cost: i.unit_cost || 0,
  }))
  const { error: itemsError } = await supabase.from('sale_items').insert(saleItems)
  if (itemsError) throw itemsError

  const movements = saleData.items.filter((i) => !i.untracked).map((i) => ({
    product_id: i.product_id,
    variant_id: i.variant_id || null,
    business_id: business.id,
    type: 'sale',
    quantity: -i.quantity,
    staff_user_id: saleData.staff_user_id,
    note: `Sale ${sale.id}${saleData.queuedOffline ? ' (synced from offline)' : ''}${saleData.sale_date ? ' (backdated)' : ''}`,
    ...(saleData.sale_date ? { created_at: new Date(saleData.sale_date).toISOString() } : {}),
  }))
  if (movements.length > 0) {
    const { error: moveError } = await supabase.from('stock_movements').insert(movements)
    if (moveError) throw moveError
  }

  if (saleData.is_credit) {
    const { error: debtError } = await supabase.from('debt_transactions').insert({
      business_id: business.id,
      customer_id: saleData.customer_id,
      sale_id: sale.id,
      type: 'credit_sale',
      amount: saleData.total,
      staff_user_id: saleData.staff_user_id,
      note: 'Credit sale',
    })
    if (debtError) throw debtError
  }

  // Cash sales put cash back in hand straight away, but only the cost
  // portion — the money that was originally spent buying that stock. The
  // markup/profit on top is real earnings, not capital, so it's left out
  // here (it still shows up as profit in Sales/Reports as usual).
  let capitalBalanceAfter = null
  const costRecovered = saleData.items.reduce((sum, i) => sum + Number(i.quantity) * Number(i.unit_cost || 0), 0)
  if (!saleData.is_credit && costRecovered > 0) {
    const { data: biz } = await supabase.from('businesses').select('capital_balance').eq('id', business.id).single()
    capitalBalanceAfter = Number(biz?.capital_balance || 0) + costRecovered
    await supabase.from('businesses').update({ capital_balance: capitalBalanceAfter }).eq('id', business.id)
    await supabase.from('capital_transactions').insert({
      business_id: business.id,
      type: 'sale_income',
      amount: costRecovered,
      note: `Cash sale — cost recovered${saleData.queuedOffline ? ' (synced from offline)' : ''}${saleData.sale_date ? ' (backdated)' : ''}`,
      staff_user_id: saleData.staff_user_id,
      ...(saleData.sale_date ? { created_at: new Date(saleData.sale_date).toISOString() } : {}),
    })
  }

  return { sale, stockShortfalls, capitalBalanceAfter }
}
