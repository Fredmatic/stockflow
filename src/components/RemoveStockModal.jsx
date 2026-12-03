import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import Spinner from './Spinner'

const REASONS = ['Damaged', 'Expired', 'Lost / stolen', 'Given away', 'Other']

// Takes some units out of stock WITHOUT a sale (e.g. 10 of 100 thrown away).
//  - stock goes down by the quantity (stock_movements, type 'damaged')
//  - the cost of those units is deducted from the capital balance, because
//    that money is lost (capital_transactions, type 'adjustment')
// The product itself stays active, so the remaining units are untouched.
export default function RemoveStockModal({ product, onClose, onDone }) {
    const { business, activeStaff, setBusiness } = useAuth()
    const [rows, setRows] = useState([])
    const [loading, setLoading] = useState(true)
    const [selected, setSelected] = useState('')
    const [qty, setQty] = useState('')
    const [reason, setReason] = useState(REASONS[0])
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const keyOf = (r) => r.variant_id || r.product_id
    const labelOf = (r) => (r.variant_name ? `${r.product_name} — ${r.variant_name}` : r.product_name)

    useEffect(() => {
        supabase
            .from('product_stock')
            .select('product_id, variant_id, product_name, variant_name, quantity_on_hand, cost_price')
            .eq('business_id', business.id)
            .eq('product_id', product.id)
            .then(({ data }) => {
                const list = data || []
                setRows(list)
                if (list.length) setSelected(keyOf(list[0]))
                setLoading(false)
            })
    }, [business.id, product.id])

    const row = rows.find((r) => keyOf(r) === selected)
    const onHand = Number(row?.quantity_on_hand || 0)
    const n = Number(qty)
    const unitCost = Number(row?.cost_price || 0)
    const lossValue = Number.isFinite(n) && n > 0 ? n * unitCost : 0

    async function handleSubmit(e) {
        e.preventDefault()
        setError('')
        if (!row) return
        if (!Number.isInteger(n) || n <= 0) return setError('Enter a whole number of 1 or more.')
        if (n > onHand) return setError(`You only have ${onHand} in stock.`)

        setBusy(true)
        try {
            const itemName = labelOf(row)
            const detail = `${reason}${note.trim() ? ` — ${note.trim()}` : ''}`

            const { error: moveError } = await supabase.from('stock_movements').insert({
                product_id: row.product_id,
                variant_id: row.variant_id || null,
                business_id: business.id,
                type: 'damaged',
                quantity: -n,
                note: `Removed, not sold (${detail})`,
                staff_user_id: activeStaff?.id || null,
            })
            if (moveError) throw moveError

            if (lossValue > 0) {
                const { data: latest, error: readError } = await supabase
                    .from('businesses')
                    .select('capital_balance')
                    .eq('id', business.id)
                    .single()
                if (readError) throw readError

                const newBalance = Number(latest?.capital_balance || 0) - lossValue
                const { error: balanceError } = await supabase
                    .from('businesses')
                    .update({ capital_balance: newBalance })
                    .eq('id', business.id)
                if (balanceError) throw balanceError

                const { error: txnError } = await supabase.from('capital_transactions').insert({
                    business_id: business.id,
                    type: 'adjustment',
                    amount: -lossValue,
                    product_id: row.product_id,
                    variant_id: row.variant_id || null,
                    note: `Stock removed, not sold: ${n} x ${itemName} (${detail})`,
                    staff_user_id: activeStaff?.id || null,
                })
                if (txnError) throw txnError

                setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
            }

            onDone()
        } catch (err) {
            setError(err.message)
            setBusy(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black/30 flex items-end md:items-center justify-center p-0 md:p-4 z-[60]">
            <div className="bg-paper-raised w-full md:max-w-md rounded-t-lg md:rounded-lg p-6 max-h-[90vh] overflow-y-auto">
                <h2 className="font-display font-semibold mb-1">Remove stock (not sold)</h2>
                <p className="text-xs text-muted mb-4">
                    Takes units out of stock without a sale. Their cost is deducted from your capital as a loss.
                </p>

                {loading ? (
                    <Spinner />
                ) : rows.length === 0 ? (
                    <p className="text-sm text-muted">Nothing in stock to remove.</p>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-3">
                        {rows.length > 1 && (
                            <label className="block">
                                <span className="text-xs font-medium text-muted mb-1 block">Which type</span>
                                <select className="input" value={selected} onChange={(e) => setSelected(e.target.value)}>
                                    {rows.map((r) => (
                                        <option key={keyOf(r)} value={keyOf(r)}>
                                            {r.variant_name || r.product_name} ({r.quantity_on_hand} in stock)
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}

                        <div className="text-sm">
                            In stock: <span className="font-mono font-semibold">{onHand}</span>
                        </div>

                        <label className="block">
                            <span className="text-xs font-medium text-muted mb-1 block">Quantity to remove</span>
                            <input
                                required autoFocus type="number" min="1" max={onHand}
                                className="input font-mono" placeholder="e.g. 10"
                                value={qty} onChange={(e) => setQty(e.target.value)}
                            />
                        </label>

                        <label className="block">
                            <span className="text-xs font-medium text-muted mb-1 block">Reason</span>
                            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
                                {REASONS.map((r) => <option key={r}>{r}</option>)}
                            </select>
                        </label>

                        <label className="block">
                            <span className="text-xs font-medium text-muted mb-1 block">Note (optional)</span>
                            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
                        </label>

                        {lossValue > 0 && (
                            <p className="text-sm text-brick bg-brick-light rounded-md px-3 py-2">
                                UGX {lossValue.toLocaleString()} will be deducted from your capital
                                ({n} × UGX {unitCost.toLocaleString()}). {Math.max(onHand - n, 0)} will remain in stock.
                            </p>
                        )}

                        {error && <p className="text-brick text-sm">{error}</p>}

                        <div className="flex gap-2 pt-2">
                            <button type="button" onClick={onClose} className="btn-secondary flex-1">Cancel</button>
                            <button type="submit" disabled={busy} className="btn-primary flex-1">
                                {busy ? 'Saving…' : 'Remove stock'}
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    )
}