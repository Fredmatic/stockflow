import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import Spinner from '../components/Spinner'
import { getProfile } from '../lib/businessTypes'
import { fetchCollections, fetchCreditCoverage, refundCreditSale, reverseCashSaleCapital } from '../lib/debtPayments'
import { summarizeCollections, sumCashSalesRevenue, sumCashSalesProfit } from '../lib/money'
function exportToCSV(sales, businessName) {
  const rows = [['Date', 'Time', 'Staff', 'Customer', 'Type', 'Items', 'Total (UGX)', 'Cost (UGX)', 'Profit (UGX)', 'Refunded']]
  sales.forEach(sale => {
    const date = new Date(sale.created_at)
    const items = (sale.sale_items || []).map(i => {
      const name = i.products?.name || 'Deleted'
      const variant = i.product_variants?.name ? ` — ${i.product_variants.name}` : ''
      return `${i.quantity}x ${name}${variant}`
    }).join(' | ')
    const total = (sale.sale_items || []).reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0)
    const cost = (sale.sale_items || []).reduce((s, i) => s + Number(i.unit_cost) * Number(i.quantity), 0)
    rows.push([
      date.toLocaleDateString('en-UG'),
      date.toLocaleTimeString('en-UG', { hour: '2-digit', minute: '2-digit' }),
      sale.staff_users?.name || '—',
      sale.customers?.name || '—',
      sale.is_credit ? 'Credit' : 'Cash',
      items,
      total,
      cost,
      total - cost,
      sale.is_refunded ? 'Yes' : 'No',
    ])
  })
  const csv = rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${businessName || 'stocktracer'}-sales-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
]

function startOfRange(key) {
  const now = new Date()
  if (key === 'today') {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    return d
  }
  if (key === '7d') {
    const d = new Date(now)
    d.setDate(d.getDate() - 7)
    return d
  }
  if (key === '30d') {
    const d = new Date(now)
    d.setDate(d.getDate() - 30)
    return d
  }
  return null // 'all'
}

function itemName(item) {
  const base = item.products?.name || 'Deleted product'
  return item.product_variants?.name ? `${base} — ${item.product_variants.name}` : base
}

export default function Sales() {
  const { business, activeStaff, setBusiness } = useAuth()
  const profile = getProfile(business)
  const metaLabels = {
    ...Object.fromEntries(profile.sale.fields.map((f) => [f.key, f.label.replace(/ \(optional\)$/, '')])),
    online_order: 'Online order',
    customer_name: 'Customer',
    customer_phone: 'Phone',
  }
  const [range, setRange] = useState('today')
  const [sales, setSales] = useState([])
  const [expensesTotal, setExpensesTotal] = useState(0)
  const [collections, setCollections] = useState([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(null)
  const [coverage, setCoverage] = useState(() => new Map()) // credit sale id → amount paid
  const lastLoadRef = useRef(0)

  const canSeeNetProfit = activeStaff?.role === 'owner'
  const canRefund = activeStaff?.role === 'owner' || activeStaff?.role === 'manager'
  const canExport = activeStaff?.role === 'owner'

  useEffect(() => {
    if (!business) return
    load()
  }, [business, range])

  // Come back to this page/tab (e.g. after taking a payment on the Clients page) → refresh quietly.
  useEffect(() => {
    if (!business) return
    function refreshIfVisible() {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastLoadRef.current < 3000) return
      load(true)
    }
    document.addEventListener('visibilitychange', refreshIfVisible)
    window.addEventListener('focus', refreshIfVisible)
    return () => {
      document.removeEventListener('visibilitychange', refreshIfVisible)
      window.removeEventListener('focus', refreshIfVisible)
    }
  }, [business, range])

  async function load(silent = false) {
    lastLoadRef.current = Date.now()
    if (!silent) setLoading(true)
    let query = supabase
      .from('sales')
      .select('*, staff_users!sales_staff_user_id_fkey(name), customers(name), debt_transactions(type, amount, cost_portion, profit_portion), sale_items(id, quantity, unit_price, unit_cost, product_id, variant_id, products(name), product_variants(name))')
      .eq('business_id', business.id)
      .order('created_at', { ascending: false })

    const from = startOfRange(range)
    if (from) query = query.gte('created_at', from.toISOString())

    const { data, error } = await query
    if (error) {
      console.error('Sales load error:', error)
      setSales([])
    } else {
      setSales(data || [])
    }

    // How much of each credit sale is paid (same maths as the Clients page balance).
    setCoverage(await fetchCreditCoverage(
      business.id,
      (data || []).filter((x) => x.is_credit).map((x) => x.customer_id)
    ))

    // Money customers paid in this range against credit / installments.
    setCollections(await fetchCollections(business.id, from ? from.toISOString() : '1970-01-01T00:00:00Z'))

    if (canSeeNetProfit) {
      let expQuery = supabase.from('expenses').select('amount').eq('business_id', business.id)
      if (from) expQuery = expQuery.gte('created_at', from.toISOString())
      const { data: expData } = await expQuery
      setExpensesTotal((expData || []).reduce((sum, e) => sum + Number(e.amount), 0))
    }

    setLoading(false)
  }

  const summary = useMemo(() => {
    const activeSales = sales.filter((s) => !s.is_refunded)
    // Cash basis: a credit/installment sale only counts as revenue/profit
    // once the customer pays. Until then it is shown as "on credit".
    const collected = summarizeCollections(collections)
    const totalRevenue = sumCashSalesRevenue(activeSales) + collected.collected
    const totalItems = activeSales.reduce(
      (sum, s) => sum + (s.sale_items || []).reduce((isum, i) => isum + i.quantity, 0),
      0
    )
    const totalProfit = sumCashSalesProfit(activeSales) + collected.profit
    const creditGiven = activeSales.filter((s) => s.is_credit).reduce((sum, s) => sum + Number(s.total_amount), 0)
    const refundCount = sales.filter((s) => s.is_refunded).length
    return { totalRevenue, totalItems, totalProfit, creditGiven, collected: collected.collected, count: activeSales.length, refundCount }
  }, [sales, collections])

  const productBreakdown = useMemo(() => {
    const byProduct = {}
    for (const s of sales) {
      if (s.is_refunded) continue
      // Credit sales count only for the share the customer has paid so far.
      const f = paidFraction(s)
      for (const item of s.sale_items || []) {
        const name = itemName(item)
        const key = item.variant_id || item.product_id || name
        if (!byProduct[key]) {
          byProduct[key] = { name, units: 0, revenue: 0, profit: 0 }
        }
        byProduct[key].units += item.quantity
        byProduct[key].revenue += f * item.quantity * Number(item.unit_price)
        byProduct[key].profit += f * item.quantity * (Number(item.unit_price) - Number(item.unit_cost || 0))
      }
    }
    return Object.values(byProduct).sort((a, b) => b.revenue - a.revenue)
  }, [sales, coverage])

  const staffBreakdown = useMemo(() => {
    const byStaff = {}
    for (const s of sales) {
      if (s.is_refunded) continue
      const name = s.staff_users?.name || 'Unknown staff'
      const key = s.staff_user_id || name
      if (!byStaff[key]) {
        byStaff[key] = { name, salesCount: 0, revenue: 0, profit: 0, itemsSold: 0 }
      }
      byStaff[key].salesCount += 1
      byStaff[key].revenue += paidFraction(s) * Number(s.total_amount)
      byStaff[key].profit += paidFraction(s) * saleProfit(s)
      byStaff[key].itemsSold += (s.sale_items || []).reduce((sum, i) => sum + i.quantity, 0)
    }
    return Object.values(byStaff).sort((a, b) => b.revenue - a.revenue)
  }, [sales, coverage])

  // Share of a sale that is money in hand: 1 for cash sales; for credit /
  // installment sales, how much of the total the customer has paid so far.
  function paidFraction(s) {
    if (!s.is_credit) return 1
    const total = Number(s.total_amount)
    if (!total) return 0
    return Math.min(1, paidAmount(s) / total)
  }

  // Money received so far on a credit sale. Falls back to the payments linked to the sale
  // if the coverage lookup hasn't returned this sale.
  function paidAmount(s) {
    if (coverage.has(s.id)) return coverage.get(s.id)
    return (s.debt_transactions || [])
      .filter((t) => t.type === 'payment')
      .reduce((n, t) => n + Number(t.amount), 0)
  }

  function saleProfit(s) {
    return (s.sale_items || []).reduce(
      (sum, i) => sum + i.quantity * (Number(i.unit_price) - Number(i.unit_cost || 0)),
      0
    )
  }

  async function refundSale(sale) {
    const alreadyPaid = sale.is_credit
      ? (sale.debt_transactions || []).filter((t) => t.type === 'payment').reduce((n, t) => n + Number(t.amount), 0)
      : 0
    const paidNote = alreadyPaid > 0
      ? `\n\nThe customer already paid UGX ${alreadyPaid.toLocaleString()} of this. That money will be recorded as handed back to them.`
      : ''
    if (!confirm(`Refund this sale of UGX ${Number(sale.total_amount).toLocaleString()}? Stock will be added back.${paidNote}`)) return
    const note = window.prompt('Reason for refund (optional):') ?? ''
    try {
      // 1. Mark sale as refunded
      const { error: sErr } = await supabase
        .from('sales')
        .update({
          is_refunded: true,
          refunded_at: new Date().toISOString(),
          refund_note: note || null,
          refunded_by: activeStaff?.id || null,
        })
        .eq('id', sale.id)
      if (sErr) throw sErr

      // 2. Reverse stock for each item
      for (const item of sale.sale_items || []) {
        await supabase.from('stock_movements').insert({
          product_id: item.product_id,
          variant_id: item.variant_id || null,
          business_id: business.id,
          type: 'return',
          quantity: item.quantity,
          note: `Refund of sale ${sale.id.slice(0, 8)}${note ? ' · ' + note : ''}`,
          staff_user_id: activeStaff?.id || null,
        })
      }

      // 3. If credit sale — cancel what is still owed, and hand back whatever
      //    the customer already paid (reverses profit + capital share).
      if (sale.is_credit && sale.customer_id) {
        await refundCreditSale({ business, setBusiness, sale, note, staffId: activeStaff?.id })
      } else if (!sale.is_credit) {
        // 4. Cash sale — its cost was returned to capital at sale time; take it back.
        await reverseCashSaleCapital({ business, setBusiness, sale, staffId: activeStaff?.id })
      }

      await load()
    } catch (err) {
      alert('Refund failed: ' + err.message)
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-xl font-semibold">{profile.vocab.sales}</h1>
        <p className="text-muted text-sm">Total revenue, items sold, and full sale history.</p>
      </div>

      <div className="flex gap-2 flex-wrap">
        {RANGES.map((r) => (
          <button
            key={r.key}
            onClick={() => setRange(r.key)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium border ${range === r.key
              ? 'bg-brand-light text-brand-dark border-brand-light'
              : 'border-line text-muted hover:bg-paper'
              }`}
          >
            {r.label}
          </button>
        ))}
        {canExport && sales.length > 0 && (
          <button
            onClick={() => exportToCSV(sales, business?.name)}
            className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-line text-muted hover:bg-paper"
          >
            ⬇ Export CSV
          </button>
        )}
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <SummaryCard label="Money received" value={`UGX ${summary.totalRevenue.toLocaleString()}`} />
            <SummaryCard label="Profit" value={`UGX ${summary.totalProfit.toLocaleString()}`} highlight />
            <SummaryCard label="Sales" value={summary.count} />
            <SummaryCard label="Items sold" value={summary.totalItems} />
          </div>

          {summary.creditGiven > 0 && (
            <div className="card p-3 text-xs text-muted">
              UGX {summary.creditGiven.toLocaleString()} sold on credit/installments in this range is not counted above until customers pay
              {summary.collected > 0 ? ` (UGX ${summary.collected.toLocaleString()} collected from customers is included)` : ''}.
            </div>
          )}

          {canSeeNetProfit && (
            <div className="card p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs text-muted mb-1">Net profit (after expenses)</div>
                <Link to="/expenses" className="text-xs text-brand-dark hover:underline">Manage expenses →</Link>
              </div>
              <div
                className={`font-mono text-2xl font-semibold ${summary.totalProfit - expensesTotal < 0 ? 'text-brick' : 'text-brand-dark'}`}
              >
                UGX {(summary.totalProfit - expensesTotal).toLocaleString()}
              </div>
              <div className="text-xs text-muted mt-1">
                {`UGX ${summary.totalProfit.toLocaleString()} profit − UGX ${expensesTotal.toLocaleString()} expenses`}
              </div>
            </div>
          )}

          {canSeeNetProfit && staffBreakdown.length > 0 && (
            <Section title="Sales by staff" subtitle="Money received per staff member (credit sales count as they are paid)">
              <div className="card divide-y divide-line">
                {staffBreakdown.map((st) => (
                  <div key={st.name} className="px-4 py-3 flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">{st.name}</div>
                      <div className="text-xs text-muted">{st.salesCount} sale{st.salesCount === 1 ? '' : 's'} · {st.itemsSold} items</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-sm font-semibold text-brand-dark">UGX {st.revenue.toLocaleString()}</div>
                      <div className="text-xs text-amber">+{st.profit.toLocaleString()} profit</div>
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <ProductBreakdown products={productBreakdown} />

          <Section
            title="History"
            subtitle={
              summary.count + ' sale' + (summary.count === 1 ? '' : 's') + ' in this range' +
              (summary.refundCount > 0 ? ' · ' + summary.refundCount + ' refunded' : '')
            }
          >
            {sales.length === 0 ? (
              <EmptyNote text="No sales in this range yet." />
            ) : (
              <div className="card divide-y divide-line">
                {sales.map((s) => {
                  const isOpen = expanded === s.id
                  const itemCount = (s.sale_items || []).reduce((sum, i) => sum + i.quantity, 0)
                  return (
                    <div key={s.id} className={s.is_refunded ? "opacity-50" : ""}>
                      <button
                        onClick={() => setExpanded(isOpen ? null : s.id)}
                        className="w-full text-left px-4 py-3 flex items-center justify-between hover:bg-paper"
                      >
                        <div>
                          <div className="text-sm font-medium">
                            {new Date(s.created_at).toLocaleString(undefined, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </div>
                          <div className="text-xs text-muted">
                            {s.staff_users?.name || 'Unknown staff'} · {itemCount} item{itemCount === 1 ? '' : 's'}
                            {s.is_credit && !s.is_refunded && (() => {
                              const total = Number(s.total_amount)
                              const paid = Math.min(total, Math.round(paidAmount(s)))
                              const who = s.customers?.name ? ` · ${s.customers.name}` : ''
                              if (paid >= total) {
                                return (
                                  <span className="ml-2 text-brand-dark bg-brand-light rounded-full px-2 py-0.5">
                                    ✓ Paid in full{who} · UGX {total.toLocaleString()}
                                  </span>
                                )
                              }
                              return (
                                <span className={`ml-2 rounded-full px-2 py-0.5 ${paid > 0 ? 'text-amber-700 bg-amber-100' : 'text-brick bg-brick-light'}`}>
                                  {paid > 0 ? 'Partly paid' : 'Unpaid credit'}{who} · paid UGX {paid.toLocaleString()} of {total.toLocaleString()}
                                </span>
                              )
                            })()}
                            {s.is_refunded && (
                              <span className="ml-2 text-white bg-gray-400 rounded-full px-2 py-0.5">
                                Refunded
                              </span>
                            )}
                          </div>
                          {s.meta && Object.keys(s.meta).length > 0 && (
                            <div className="text-xs text-muted mt-0.5">
                              {Object.entries(s.meta)
                                .filter(([, v]) => v)
                                .map(([k, v]) => `${metaLabels[k] || k}: ${v}`)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-sm font-semibold text-brand-dark">
                            UGX {Number(s.total_amount).toLocaleString()}
                          </div>
                          <div className="font-mono text-xs text-amber">
                            +{saleProfit(s).toLocaleString()} profit
                          </div>
                        </div>
                      </button>
                      {isOpen && (
                        <div className="px-4 pb-4 -mt-1 space-y-1 bg-paper">
                          {(s.sale_items || []).map((item) => {
                            const itemProfit = item.quantity * (Number(item.unit_price) - Number(item.unit_cost || 0))
                            return (
                              <div key={item.id} className="flex items-center justify-between text-xs text-muted pl-2">
                                <span>
                                  {item.quantity} × {itemName(item)}
                                </span>
                                <span className="font-mono">
                                  UGX {(item.quantity * Number(item.unit_price)).toLocaleString()}
                                  <span className="text-amber ml-2">+{itemProfit.toLocaleString()}</span>
                                </span>
                              </div>
                            )
                          })}

                          {s.is_refunded ? (
                            <div className="mt-3 pt-2 border-t border-line text-xs text-muted">
                              <span className="font-medium text-gray-500">Refunded</span>
                              {s.refunded_at && (
                                <span className="ml-2">
                                  {new Date(s.refunded_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                                </span>
                              )}
                              {s.refund_note && <span className="ml-2">· {s.refund_note}</span>}
                            </div>
                          ) : canRefund ? (
                            <div className="mt-3 pt-2 border-t border-line">
                              <button
                                onClick={(e) => { e.stopPropagation(); refundSale(s) }}
                                className="text-xs font-medium text-brick border border-brick/30 rounded-md px-3 py-1.5 hover:bg-brick/5"
                              >
                                ↩ Refund this sale
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  )
}

function SummaryCard({ label, value, highlight }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted mb-2">{label}</div>
      <div className={`font-mono text-2xl font-semibold ${highlight ? 'text-amber' : 'text-brand-dark'}`}>{value}</div>
    </div>
  )
}

function ProductBreakdown({ products }) {
  const [view, setView] = useState('best')

  if (products.length === 0) return null

  const sorted = view === 'best' ? products : [...products].reverse()
  const shown = sorted.slice(0, 5)
  const maxRevenue = shown[0]?.revenue || 1

  return (
    <Section title="Top products" subtitle="Ranked by money received in this range (credit sales count as they are paid)">
      <div className="flex gap-2 mb-3">
        <button
          onClick={() => setView('best')}
          className={`px-3 py-1.5 rounded-md text-xs font-medium border ${view === 'best' ? 'bg-brand-light text-brand-dark border-brand-light' : 'border-line text-muted hover:bg-paper'
            }`}
        >
          Best sellers
        </button>
        <button
          onClick={() => setView('worst')}
          className={`px-3 py-1.5 rounded-md text-xs font-medium border ${view === 'worst' ? 'bg-brand-light text-brand-dark border-brand-light' : 'border-line text-muted hover:bg-paper'
            }`}
        >
          Slowest movers
        </button>
      </div>
      <div className="card divide-y divide-line">
        {shown.map((p, idx) => (
          <div key={p.name + idx} className="px-4 py-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-sm font-medium">{p.name}</span>
              <span className="font-mono text-sm font-semibold text-brand-dark">
                UGX {p.revenue.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-muted mb-1.5">
              <span>{p.units} sold</span>
              <span className="text-amber">+{p.profit.toLocaleString()} profit</span>
            </div>
            <div className="h-1.5 bg-paper rounded-full overflow-hidden">
              <div
                className="h-full bg-brand rounded-full"
                style={{ width: `${Math.max(4, (p.revenue / maxRevenue) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </Section>
  )
}

function Section({ title, subtitle, children }) {
  return (
    <div>
      <div className="mb-3 pb-2 ledger-rule">
        <h2 className="font-display text-sm font-semibold">{title}</h2>
        <p className="text-xs text-muted">{subtitle}</p>
      </div>
      {children}
    </div>
  )
}

function EmptyNote({ text }) {
  return <p className="text-sm text-muted card px-4 py-6 text-center">{text}</p>
}