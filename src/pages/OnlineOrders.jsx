import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import Spinner from '../components/Spinner'
import { isStockTracked } from '../lib/businessTypes'
import { pushSaleToServer } from '../lib/saleWriter'
import { whatsappLink, normalizePhone } from '../lib/whatsapp'
import { orderRef, timeAgo, itemKey, shortageOf, replyMessage, priceIssue, orderTotal } from '../lib/onlineOrders'

const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`

const TABS = [
  { key: 'new', label: 'New' },
  { key: 'sold', label: 'Sold' },
  { key: 'cancelled', label: 'Cancelled' },
]

// Orders customers placed on the public shop page. Nothing leaves stock until
// "Mark as sold" — that records a normal cash sale, exactly like the Sell page.
export default function OnlineOrders() {
  const { business, activeStaff } = useAuth()
  const [tab, setTab] = useState('new')
  const [orders, setOrders] = useState([])
  const [stock, setStock] = useState(() => new Map()) // product or variant id → { qty, tracked }
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!business) return
    const { data, error: err } = await supabase
      .from('online_orders')
      .select('*, online_order_items(*)')
      .eq('business_id', business.id)
      .order('created_at', { ascending: false })
      .limit(200)
    if (err) {
      setError(err.message)
      setLoading(false)
      return
    }
    const list = data || []
    setOrders(list)

    // Current stock for the items in NEW orders, so you can see problems before you confirm.
    const productIds = [...new Set(list.filter((o) => o.status === 'new').flatMap((o) => (o.online_order_items || []).map((i) => i.product_id)).filter(Boolean))]
    if (productIds.length) {
      const [{ data: stockRows }, { data: prodRows }] = await Promise.all([
        supabase.from('product_stock').select('product_id, variant_id, quantity_on_hand, cost_price').eq('business_id', business.id).in('product_id', productIds),
        supabase.from('products').select('id, attributes').eq('business_id', business.id).in('id', productIds),
      ])
      const tracked = new Map((prodRows || []).map((p) => [p.id, isStockTracked(p.attributes)]))
      const map = new Map()
      for (const s of stockRows || []) {
        map.set(s.variant_id || s.product_id, { qty: Number(s.quantity_on_hand) || 0, cost: Number(s.cost_price) || 0, tracked: tracked.get(s.product_id) !== false })
      }
      setStock(map)
    } else {
      setStock(new Map())
    }
    setError('')
    setLoading(false)
    window.dispatchEvent(new Event('online-orders-changed'))
  }, [business])

  useEffect(() => { load() }, [load])

  // Pick up new orders while the page is open and when you come back to it.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load() }
    const id = setInterval(tick, 30000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const counts = useMemo(() => {
    const c = { new: 0, sold: 0, cancelled: 0 }
    for (const o of orders) c[o.status] = (c[o.status] || 0) + 1
    return c
  }, [orders])

  const shown = useMemo(() => {
    const list = orders.filter((o) => o.status === tab)
    // New orders: oldest first (first come, first served). Others: newest first.
    return tab === 'new' ? [...list].reverse() : list
  }, [orders, tab])

  async function markSold(order) {
    const items = order.online_order_items || []
    if (items.some((i) => !i.product_id)) {
      return alert('One of these products was deleted, so this order can’t be recorded automatically. Record it on the Sell page instead, then cancel this order.')
    }
    const unpriced = items.filter((i) => priceIssue(i, 0)?.kind === 'none')
    if (unpriced.length) {
      return alert(`These items have no selling price, so selling them would be recorded as a loss:\n${unpriced.map((i) => `• ${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}`).join('\n')}\n\nType the price you are charging on the order line first (and save the selling price on the Products page).`)
    }
    const loss = items.reduce((n, i) => {
      const issue = priceIssue(i, stock.get(itemKey(i))?.cost)
      return n + (issue?.kind === 'below_cost' ? issue.loss : 0)
    }, 0)
    const short = items.filter((i) => shortageOf(i, stock))
    const lines = short.map((i) => `• ${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}: ${stock.get(itemKey(i))?.qty ?? 0} in stock, ordered ${i.quantity}`).join('\n')
    const ok = confirm(
      `Record ${orderRef(order)} as a cash sale of ${money(order.total)}? Stock will be reduced.` +
      (loss > 0 ? `\n\n⚠ Some items are priced below what they cost you. This sale loses ${money(loss)}.` : '') +
      (short.length ? `\n\nStock is short:\n${lines}\n\nRecord it anyway?` : '')
    )
    if (!ok) return

    setBusyId(order.id)
    setError('')
    // 1) Lock the order first so a double tap (or another phone) can't sell it twice.
    const { data: locked, error: lockErr } = await supabase
      .from('online_orders')
      .update({ status: 'sold', handled_by: activeStaff?.id || null, handled_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('status', 'new')
      .select('id')
    if (lockErr) { setBusyId(null); return setError(lockErr.message) }
    if (!locked || locked.length === 0) {
      setBusyId(null)
      alert('This order was already handled on another device.')
      return load()
    }

    try {
      // 2) Costs and "made to order" flags, like the till does.
      const ids = [...new Set(items.map((i) => i.product_id))]
      const [{ data: costRows }, { data: prodRows }] = await Promise.all([
        supabase.from('product_stock').select('product_id, variant_id, cost_price').eq('business_id', business.id).in('product_id', ids),
        supabase.from('products').select('id, attributes').eq('business_id', business.id).in('id', ids),
      ])
      const cost = new Map((costRows || []).map((r) => [r.variant_id || r.product_id, Number(r.cost_price) || 0]))
      const untracked = new Map((prodRows || []).map((p) => [p.id, !isStockTracked(p.attributes)]))

      // 3) Record the sale.
      const { sale } = await pushSaleToServer(business, {
        staff_user_id: activeStaff?.id || null,
        total: Number(order.total),
        is_credit: false,
        customer_id: null,
        meta: {
          online_order: orderRef(order),
          customer_name: order.customer_name || '',
          customer_phone: order.customer_phone,
        },
        items: items.map((i) => ({
          product_id: i.product_id,
          variant_id: i.variant_id || null,
          quantity: i.quantity,
          unit_price: Number(i.unit_price),
          unit_cost: cost.get(itemKey(i)) || 0,
          untracked: !!untracked.get(i.product_id),
          displayName: i.name,
        })),
      })
      await supabase.from('online_orders').update({ sale_id: sale.id }).eq('id', order.id)
    } catch (err) {
      // Put the order back so nothing is lost, and say why.
      await supabase.from('online_orders').update({ status: 'new', handled_by: null, handled_at: null }).eq('id', order.id)
      setError(`Couldn’t record ${orderRef(order)}: ${err.message}. The order is back under New.`)
    }
    setBusyId(null)
    load()
  }

  // Fix the price of one line on a NEW order (and the order total with it).
  async function setLinePrice(order, item, price) {
    const value = Math.round(Number(price))
    if (!(value > 0)) return alert('Type a price above 0.')
    setError('')
    const nextItems = (order.online_order_items || []).map((i) => (i.id === item.id ? { ...i, unit_price: value } : i))
    const { error: e1 } = await supabase.from('online_order_items').update({ unit_price: value }).eq('id', item.id)
    if (e1) return setError(e1.message)
    const { error: e2 } = await supabase.from('online_orders').update({ total: orderTotal(nextItems) }).eq('id', order.id).eq('status', 'new')
    if (e2) return setError(e2.message)
    load()
  }

  async function cancel(order) {
    const reason = prompt(`Cancel ${orderRef(order)}? You can add a reason (optional):`, '')
    if (reason === null) return
    setBusyId(order.id)
    const { error: err } = await supabase
      .from('online_orders')
      .update({ status: 'cancelled', cancel_reason: reason.trim() || null, handled_by: activeStaff?.id || null, handled_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('status', 'new')
    setBusyId(null)
    if (err) return setError(err.message)
    load()
  }

  if (!business) return null

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold">Online orders</h1>
        <p className="text-muted text-sm">
          Orders customers place on your shop page. Stock only goes down when you tap “Mark as sold”.
        </p>
      </div>

      {!business.shop_enabled && (
        <div className="card p-4 text-sm">
          Your online shop is switched off, so customers can’t place orders.{' '}
          <Link to="/business-info" className="text-brand-dark underline">Turn it on in Business info</Link>.
        </div>
      )}

      <div className="flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={`text-sm font-medium rounded-full px-4 py-1.5 border ${tab === t.key ? 'bg-brand-dark text-white border-brand-dark' : 'bg-paper-raised border-line text-ink'}`}
          >
            {t.label}{counts[t.key] > 0 ? ` (${counts[t.key]})` : ''}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-brick">{error}</p>}

      {loading ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">
          {tab === 'new' ? 'No new orders. When a customer orders on your shop page, it shows up here.' : `No ${tab} orders yet.`}
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              business={business}
              stock={stock}
              busy={busyId === o.id}
              onSold={() => markSold(o)}
              onSetPrice={(item, price) => setLinePrice(o, item, price)}
              onCancel={() => cancel(o)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function OrderCard({ order, business, stock, busy, onSold, onCancel, onSetPrice }) {
  const items = order.online_order_items || []
  const isNew = order.status === 'new'
  const phoneOk = !!normalizePhone(order.customer_phone, business.settings?.country_code || undefined)
  const message = replyMessage(order, business.name)

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-display font-semibold">
            {orderRef(order)}
            {order.status === 'sold' && <span className="ml-2 text-xs font-sans text-brand-dark bg-brand-light rounded-full px-2 py-0.5">Sold</span>}
            {order.status === 'cancelled' && <span className="ml-2 text-xs font-sans text-white bg-gray-400 rounded-full px-2 py-0.5">Cancelled</span>}
          </div>
          <div className="text-xs text-muted">{timeAgo(order.created_at)}</div>
        </div>
        <div className="font-mono font-semibold text-brand-dark">{money(order.total)}</div>
      </div>

      <div className="text-sm">
        <span className="font-medium">{order.customer_name || 'No name given'}</span>
        <span className="text-muted"> — {order.customer_phone}</span>
      </div>
      {order.note && <p className="text-sm bg-paper rounded-md px-3 py-2">“{order.note}”</p>}

      <div className="divide-y divide-line text-sm">
        {items.map((i) => {
          const short = isNew && shortageOf(i, stock)
          const have = stock.get(itemKey(i))?.qty ?? 0
          const issue = isNew ? priceIssue(i, stock.get(itemKey(i))?.cost) : null
          return (
            <div key={i.id} className="py-1.5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                {i.quantity} × {i.name}{i.variant_label ? ` (${i.variant_label})` : ''}
                {short && (
                  <span className="ml-2 text-xs text-amber bg-amber-light rounded-full px-2 py-0.5">
                    {have <= 0 ? 'Out of stock now' : `Only ${have} in stock now`}
                  </span>
                )}
                {issue?.kind === 'none' && (
                  <span className="ml-2 text-xs text-brick bg-brick-light rounded-full px-2 py-0.5">No selling price</span>
                )}
                {issue?.kind === 'below_cost' && (
                  <span className="ml-2 text-xs text-amber bg-amber-light rounded-full px-2 py-0.5">Below cost: loses {money(issue.loss)}</span>
                )}
                {issue && <PriceFix item={i} onSave={(price) => onSetPrice(i, price)} />}
              </div>
              <div className="font-mono text-xs shrink-0">{money(i.quantity * i.unit_price)}</div>
            </div>
          )
        })}
      </div>

      {order.status === 'cancelled' && order.cancel_reason && (
        <p className="text-xs text-muted">Reason: {order.cancel_reason}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {phoneOk && (
          <>
            <a
              href={whatsappLink(order.customer_phone, message, business.settings?.country_code || undefined)}
              target="_blank" rel="noopener noreferrer"
              className="text-sm font-medium text-white bg-[#128C7E] rounded-md px-3 py-1.5"
            >
              WhatsApp customer
            </a>
            <a href={`tel:${order.customer_phone}`} className="btn-secondary text-sm !py-1.5">Call</a>
          </>
        )}
        {isNew && (
          <>
            <button onClick={onSold} disabled={busy} className="btn-primary text-sm !py-1.5">{busy ? 'Working…' : 'Mark as sold'}</button>
            <button onClick={onCancel} disabled={busy} className="text-sm text-brick px-2">Cancel order</button>
          </>
        )}
      </div>
    </div>
  )
}

// Type the price per item you are really charging, then save it on the order line.
function PriceFix({ item, onSave }) {
  const [value, setValue] = useState('')
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <input
        type="number" min="0" inputMode="numeric"
        aria-label={`Price per item for ${item.name}`}
        className="input !py-1 w-28 font-mono text-sm"
        placeholder="Price each"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="button" onClick={() => onSave(value)} className="btn-secondary text-xs !py-1">Save price</button>
    </div>
  )
}
