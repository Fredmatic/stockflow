import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { normalizePhone, whatsappLink } from '../lib/whatsapp'
import {
    cartKey, cartTotal, cartCount, isAvailable, isListable, priceRange,
    productAvailable, orderLink, reconcileCart,
} from '../lib/shop'

const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`

// Public shop — opened by customers, NOT signed in. It only talks to the
// public_shop() database function, which returns the safe, public part of the catalogue.
export default function Shop() {
    const { slug } = useParams()
    // Result of loading `slug`. Loading = we don't have a result for the current slug yet.
    const [result, setResult] = useState({ slug: null, shop: undefined, error: '' })
    const shop = result.slug === slug ? result.shop : undefined // undefined = loading, null = not found
    const loadError = result.slug === slug ? result.error : ''
    const [search, setSearch] = useState('')
    const [category, setCategory] = useState('All')
    const [cart, setCart] = useState(() => readCart(slug))
    const [cartOpen, setCartOpen] = useState(false)
    const [customerName, setCustomerName] = useState('')
    const [note, setNote] = useState('')

    useEffect(() => {
        let alive = true
        supabase.rpc('public_shop', { p_slug: String(slug || '').toLowerCase() }).then(({ data, error }) => {
            if (!alive) return
            if (error) { setResult({ slug, shop: null, error: error.message }); return }
            setResult({ slug, shop: data || null, error: '' })
            // Cart remembered from an earlier visit → today's prices, drop what is gone or sold out.
            if (data?.products) setCart((prev) => reconcileCart(prev, data.products))
        })
        return () => { alive = false }
    }, [slug])

    useEffect(() => {
        if (!shop?.name) return
        const before = document.title
        document.title = `${shop.name} — Shop`
        return () => { document.title = before }
    }, [shop?.name])

    useEffect(() => { writeCart(slug, cart) }, [slug, cart])

    const products = useMemo(
        () => (shop?.products || []).filter(isListable),
        [shop]
    )

    const categories = useMemo(() => {
        const set = new Set(products.map((p) => p.category || 'Other'))
        return ['All', ...[...set].sort((a, b) => a.localeCompare(b))]
    }, [products])

    const shown = useMemo(() => {
        const q = search.trim().toLowerCase()
        return products
            .filter((p) => (category === 'All' || (p.category || 'Other') === category))
            .filter((p) => !q || p.name.toLowerCase().includes(q))
            .sort((a, b) => Number(productAvailable(b)) - Number(productAvailable(a)) || a.name.localeCompare(b.name))
    }, [products, search, category])

    function addToCart(product, variant) {
        const key = cartKey(product, variant)
        setCart((prev) => {
            const existing = prev.find((l) => l.key === key)
            if (existing) return prev.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
            return [...prev, {
                key,
                name: product.name,
                variantName: variant?.name || null,
                price: Number(variant ? variant.price : product.price),
                qty: 1,
            }]
        })
    }

    function changeQty(key, delta) {
        setCart((prev) => prev
            .map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l))
            .filter((l) => l.qty > 0))
    }

    if (shop === undefined) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="w-8 h-8 rounded-full border-2 border-line border-t-brand-dark animate-spin" />
            </div>
        )
    }

    if (shop === null) {
        return (
            <div className="min-h-screen flex items-center justify-center px-4 bg-paper">
                <div className="max-w-sm text-center space-y-2">
                    <h1 className="font-display text-lg font-semibold">Shop not found</h1>
                    <p className="text-sm text-muted">
                        {loadError
                            ? `We couldn't load this shop (${loadError}). Check your internet and try again.`
                            : 'This shop link is not active. Please check the link with the shop.'}
                    </p>
                </div>
            </div>
        )
    }

    const count = cartCount(cart)
    const phoneDigits = normalizePhone(shop.phone, shop.country_code || undefined)

    return (
        <div className="min-h-screen bg-paper pb-28">
            {/* Header */}
            <header className="bg-brand-dark text-white">
                <div className="max-w-5xl mx-auto px-4 py-6">
                    <h1 className="font-display text-2xl font-semibold">{shop.name}</h1>
                    {shop.tagline && <p className="text-sm text-white/80 mt-0.5">{shop.tagline}</p>}
                    {shop.location && <p className="text-sm text-white/80 mt-2">📍 {shop.location}</p>}
                    {(phoneDigits || shop.social_handle) && (
                        <div className="flex flex-wrap gap-2 mt-4">
                            {phoneDigits && (
                                <>
                                    <a href={`tel:+${phoneDigits}`} className="text-sm font-medium bg-white/15 hover:bg-white/25 rounded-md px-3 py-1.5">📞 Call</a>
                                    <a href={whatsappLink(shop.phone, `Hello ${shop.name}`, shop.country_code || undefined)} target="_blank" rel="noopener noreferrer"
                                        className="text-sm font-medium bg-[#128C7E] hover:bg-[#0f776b] rounded-md px-3 py-1.5">WhatsApp us</a>
                                </>
                            )}
                            {shop.social_handle && (
                                <span className="text-sm bg-white/15 rounded-md px-3 py-1.5">{shop.social_platform ? `${shop.social_platform}: ` : ''}{shop.social_handle}</span>
                            )}
                        </div>
                    )}
                </div>
            </header>

            <main className="max-w-5xl mx-auto px-4 py-4 space-y-4">
                {/* Search + categories */}
                <div className="space-y-3 sticky top-0 bg-paper py-2 z-10">
                    <input
                        className="input"
                        type="search"
                        placeholder="Search products…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                    {categories.length > 2 && (
                        <div className="flex gap-2 overflow-x-auto pb-1">
                            {categories.map((c) => (
                                <button
                                    key={c}
                                    onClick={() => setCategory(c)}
                                    className={`text-sm whitespace-nowrap rounded-full px-3 py-1 border ${category === c ? 'bg-brand-dark text-white border-brand-dark' : 'bg-paper-raised text-ink border-line'
                                        }`}
                                >
                                    {c}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Products */}
                {shown.length === 0 ? (
                    <p className="text-sm text-muted text-center py-12">
                        {products.length === 0 ? 'No products listed yet. Please check back soon.' : 'No products match your search.'}
                    </p>
                ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                        {shown.map((p) => <ProductCard key={p.id} product={p} onAdd={addToCart} />)}
                    </div>
                )}

                <p className="text-xs text-muted text-center pt-6">
                    Prices and availability are live from the shop. Orders are confirmed on WhatsApp.
                </p>
            </main>

            {/* Cart bar */}
            {count > 0 && (
                <div className="fixed bottom-0 inset-x-0 p-3 bg-paper-raised border-t border-line z-20">
                    <button onClick={() => setCartOpen(true)} className="btn-primary w-full flex items-center justify-between">
                        <span>🛒 View order ({count})</span>
                        <span>{money(cartTotal(cart))}</span>
                    </button>
                </div>
            )}

            {cartOpen && (
                <CartSheet
                    shop={shop}
                    cart={cart}
                    customerName={customerName}
                    setCustomerName={setCustomerName}
                    note={note}
                    setNote={setNote}
                    changeQty={changeQty}
                    clear={() => { setCart([]); setCartOpen(false) }}
                    onClose={() => setCartOpen(false)}
                />
            )}
        </div>
    )
}

function ProductCard({ product, onAdd }) {
    const available = productAvailable(product)
    const firstFree = (product.variants || []).find((v) => isAvailable(v.status))
    const [variantId, setVariantId] = useState(firstFree?.id || '')
    const [added, setAdded] = useState(false)

    const variant = product.has_variants ? (product.variants || []).find((v) => v.id === variantId) : null
    const range = priceRange(product)
    const status = product.has_variants ? (variant?.status || (available ? 'in_stock' : 'out_of_stock')) : product.status
    const price = variant ? Number(variant.price) : null

    function add() {
        if (product.has_variants && !variant) return
        onAdd(product, variant)
        setAdded(true)
        setTimeout(() => setAdded(false), 1200)
    }

    return (
        <div className={`card p-3 flex flex-col ${available ? '' : 'opacity-60'}`}>
            <div className="aspect-[4/3] rounded-md bg-brand-light flex items-center justify-center text-brand-dark font-display text-3xl font-semibold mb-2 select-none">
                {product.name.trim().charAt(0).toUpperCase()}
            </div>
            {product.category && <div className="text-[11px] uppercase tracking-wide text-muted">{product.category}</div>}
            <div className="text-sm font-medium leading-snug">{product.name}</div>

            <div className="font-mono text-sm font-semibold text-brand-dark mt-1">
                {price != null ? money(price)
                    : range ? (range.min === range.max ? money(range.min) : `From ${money(range.min)}`)
                        : '—'}
            </div>
            <StockBadge status={status} />

            {product.has_variants && available && (
                <select className="input mt-2 !py-1.5 text-sm" value={variantId} onChange={(e) => setVariantId(e.target.value)}>
                    {(product.variants || []).map((v) => (
                        <option key={v.id} value={v.id} disabled={!isAvailable(v.status)}>
                            {v.name}{isAvailable(v.status) ? '' : ' (out of stock)'}
                        </option>
                    ))}
                </select>
            )}

            <button
                onClick={add}
                disabled={!available || (product.has_variants && !isAvailable(variant?.status))}
                className="btn-primary w-full mt-auto !py-1.5 text-sm"
                style={{ marginTop: '0.6rem' }}
            >
                {!available ? 'Out of stock' : added ? '✓ Added' : 'Add to order'}
            </button>
        </div>
    )
}

function StockBadge({ status }) {
    if (status === 'out_of_stock') return <span className="text-xs text-brick mt-0.5">Out of stock</span>
    if (status === 'low_stock') return <span className="text-xs text-amber mt-0.5">● Few left</span>
    return <span className="text-xs text-brand mt-0.5">● In stock</span>
}

function CartSheet({ shop, cart, customerName, setCustomerName, note, setNote, changeQty, clear, onClose }) {
    const canOrder = !!normalizePhone(shop.phone, shop.country_code || undefined)
    return (
        <div className="fixed inset-0 bg-black/40 z-30 flex items-end md:items-center justify-center" onClick={onClose}>
            <div className="bg-paper-raised w-full md:max-w-md rounded-t-lg md:rounded-lg p-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3">
                    <h2 className="font-display font-semibold">Your order</h2>
                    <button onClick={onClose} className="text-muted text-xl leading-none px-2" aria-label="Close">×</button>
                </div>

                <div className="divide-y divide-line">
                    {cart.map((l) => (
                        <div key={l.key} className="py-2 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="text-sm font-medium">{l.name}</div>
                                {l.variantName && <div className="text-xs text-muted">{l.variantName}</div>}
                                <div className="text-xs text-muted">{money(l.price)} each</div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <button onClick={() => changeQty(l.key, -1)} className="btn-secondary !px-2.5 !py-1" aria-label="Less">−</button>
                                <span className="w-6 text-center text-sm font-mono">{l.qty}</span>
                                <button onClick={() => changeQty(l.key, 1)} className="btn-secondary !px-2.5 !py-1" aria-label="More">+</button>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="flex items-center justify-between py-3 border-t border-line mt-1">
                    <span className="font-semibold">Total</span>
                    <span className="font-mono font-semibold text-brand-dark">{money(cartTotal(cart))}</span>
                </div>

                <div className="space-y-2">
                    <input className="input" placeholder="Your name (optional)" maxLength={60} value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                    <input className="input" placeholder="Note, e.g. colour or delivery (optional)" maxLength={160} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>

                {canOrder ? (
                    <a
                        href={orderLink({ shop, lines: cart, customerName, note })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 w-full inline-flex justify-center items-center gap-2 rounded-md bg-[#128C7E] text-white font-semibold text-sm py-2.5"
                    >
                        Send order on WhatsApp
                    </a>
                ) : (
                    <p className="text-sm text-brick mt-3">This shop hasn’t added a WhatsApp number yet, so orders can’t be sent from here.</p>
                )}
                <p className="text-xs text-muted mt-2 text-center">The shop will confirm availability and arrange payment and pickup/delivery with you.</p>
                <button onClick={clear} className="text-xs text-muted underline mt-2 block mx-auto">Clear order</button>
            </div>
        </div>
    )
}

// The cart is remembered on the customer's phone (per shop) so a refresh doesn't empty it.
function readCart(slug) {
    try {
        const raw = localStorage.getItem(`shopcart:${slug}`)
        const parsed = raw ? JSON.parse(raw) : []
        return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
}
function writeCart(slug, cart) {
    try { localStorage.setItem(`shopcart:${slug}`, JSON.stringify(cart)) } catch { /* private mode etc. */ }
}
