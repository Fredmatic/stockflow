import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { normalizePhone, whatsappLink } from '../lib/whatsapp'
import {
    cartKey, cartTotal, cartCount, isAvailable, isListable, priceRange,
    productAvailable, orderLink, reconcileCart, getTheme,
    variantLabel, variantTypes, variantsOfType, productImage,
    orderItems, orderErrorText, problemText, applyProblems,
    directionsLink, shopManifest, installPlatform, pricedOnly,
} from '../lib/shop'

const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,700;12..96,800&display=swap'

// Look of the public shop: a bold colour block, photo-first tiles, and price stickers
// like the ones on a market stall. It is deliberately different from the StockTracer app.
const CSS = `
.shop-root { --ink:#101540; --bg:#EEF0F7; --muted:#5B6085; font-family:'Bricolage Grotesque', system-ui, -apple-system, 'Segoe UI', sans-serif; color:var(--ink); background:var(--bg); min-height:100vh; }
.shop-root button, .shop-root input, .shop-root select { font-family:inherit; }
.shop-root :focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
.shop-hero { background:var(--accent); color:var(--on); }
.shop-pill { background:color-mix(in srgb, var(--on) 16%, transparent); color:var(--on); }
.shop-pill-solid { background:var(--on); color:var(--accent); }
.shop-sticker { background:var(--accent); color:var(--on); transform:rotate(-3deg); }
.shop-sticker-out { background:var(--ink); color:#fff; transform:rotate(-3deg); }
.shop-btn { background:var(--accent); color:var(--on); }
.shop-btn:disabled { background:#C9CCE0; color:#fff; }
.shop-tile-empty { background:color-mix(in srgb, var(--accent) 14%, white); color:color-mix(in srgb, var(--accent) 55%, var(--ink)); }
.shop-chip { background:#fff; color:var(--ink); }
.shop-chip[aria-pressed="true"] { background:var(--ink); color:#fff; }
.shop-variant { background:#fff; border:2px solid #D9DCEC; color:var(--ink); }
.shop-variant[aria-pressed="true"] { border-color:var(--ink); background:var(--ink); color:#fff; }
.shop-variant:disabled { opacity:.45; text-decoration:line-through; }
.shop-sheet-in { animation:shop-sheet .22s ease-out; }
@keyframes shop-sheet { from { transform:translateY(28px); opacity:0; } to { transform:none; opacity:1; } }
@media (prefers-reduced-motion: reduce) { .shop-sheet-in { animation:none; } }
`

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
    const [openProduct, setOpenProduct] = useState(null)
    const install = useInstall()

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

    // The shop's own typeface, loaded only on this page.
    useEffect(() => {
        if (document.querySelector('link[data-shop-font]')) return
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = FONT_HREF
        link.setAttribute('data-shop-font', '1')
        document.head.appendChild(link)
    }, [])

    useEffect(() => {
        if (!shop?.name) return
        const before = document.title
        document.title = `${shop.name} — Shop`
        return () => { document.title = before }
    }, [shop?.name])

    // Make "Install" put THIS shop on the home screen (own name, colour and start page),
    // not the StockTracker staff app.
    useEffect(() => {
        if (!shop?.name) return
        const link = document.querySelector('link[rel="manifest"]')
        const theme = document.querySelector('meta[name="theme-color"]')
        const prevHref = link?.getAttribute('href')
        const prevColor = theme?.getAttribute('content')
        let url
        try {
            url = URL.createObjectURL(new Blob([JSON.stringify(shopManifest(shop, slug, window.location.origin))], { type: 'application/manifest+json' }))
            link?.setAttribute('href', url)
            theme?.setAttribute('content', getTheme(shop.theme).accent)
        } catch { /* install just stays unavailable */ }
        return () => {
            if (prevHref) link?.setAttribute('href', prevHref)
            if (prevColor) theme?.setAttribute('content', prevColor)
            if (url) URL.revokeObjectURL(url)
        }
    }, [shop, slug])

    useEffect(() => { writeCart(slug, cart) }, [slug, cart])

    const products = useMemo(() => pricedOnly(shop?.products).filter(isListable), [shop])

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
                productId: product.id,
                variantId: variant?.id || null,
                variantName: variant ? variantLabel(variant) : null,
                price: Number(variant ? variant.price : product.price),
                image: variant?.image_url || productImage(product),
                qty: 1,
            }]
        })
    }

    function changeQty(key, delta) {
        setCart((prev) => prev
            .map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l))
            .filter((l) => l.qty > 0))
    }

    const theme = getTheme(shop?.theme)
    const themeVars = { '--accent': theme.accent, '--on': theme.on }

    if (shop === undefined) {
        return (
            <div className="shop-root flex items-center justify-center" style={themeVars}>
                <style>{CSS}</style>
                <div className="w-9 h-9 rounded-full border-[3px] border-[#D9DCEC] border-t-[var(--accent)] animate-spin" />
            </div>
        )
    }

    if (shop === null) {
        return (
            <div className="shop-root flex items-center justify-center px-6" style={themeVars}>
                <style>{CSS}</style>
                <div className="max-w-sm text-center">
                    <h1 className="text-3xl font-extrabold tracking-tight">This shop isn’t open</h1>
                    <p className="mt-2 text-[var(--muted)]">
                        {loadError
                            ? `We couldn’t load it (${loadError}). Check your internet connection and try again.`
                            : 'The link may be wrong or the shop may be switched off. Ask the shop for its current link.'}
                    </p>
                </div>
            </div>
        )
    }

    const count = cartCount(cart)
    const phoneDigits = normalizePhone(shop.phone, shop.country_code || undefined)

    return (
        <div className="shop-root pb-32" style={themeVars}>
            <style>{CSS}</style>

            {/* Hero */}
            <header className="shop-hero rounded-b-[2rem]">
                <div className="max-w-5xl mx-auto px-5 pt-10 pb-12 md:pt-16 md:pb-16">
                    <h1 className="font-extrabold leading-[0.92] tracking-tight break-words text-[clamp(2.6rem,11.5vw,5.75rem)]">
                        {shop.name}
                    </h1>
                    {shop.tagline && <p className="mt-4 text-lg md:text-xl max-w-xl opacity-90">{shop.tagline}</p>}
                    <div className="flex flex-wrap gap-2 mt-7 text-sm font-medium">
                        {shop.location && <span className="shop-pill rounded-full px-4 py-2">📍 {shop.location}</span>}
                        {directionsLink(shop) && (
                            <a href={directionsLink(shop)} target="_blank" rel="noopener noreferrer" className="shop-pill-solid rounded-full px-4 py-2 font-bold">Get directions</a>
                        )}
                        {phoneDigits && (
                            <>
                                <a href={`tel:+${phoneDigits}`} className="shop-pill rounded-full px-4 py-2">📞 Call</a>
                                <a href={whatsappLink(shop.phone, `Hello ${shop.name}`, shop.country_code || undefined)} target="_blank" rel="noopener noreferrer"
                                    className="shop-pill-solid rounded-full px-4 py-2 font-bold">WhatsApp us</a>
                            </>
                        )}
                        {shop.social_handle && (
                            <span className="shop-pill rounded-full px-4 py-2">{shop.social_platform ? `${shop.social_platform} ` : ''}{shop.social_handle}</span>
                        )}
                    </div>
                </div>
            </header>

            <InstallBanner shop={shop} install={install} />

            {/* Search + categories */}
            <div className="sticky top-0 z-20 backdrop-blur bg-[color-mix(in_srgb,var(--bg)_97%,transparent)]">
                <div className="max-w-5xl mx-auto px-5 pt-4 pb-3 space-y-3">
                    <input
                        className="w-full rounded-full bg-white px-5 py-3 text-base placeholder:text-[var(--muted)] border-0 shadow-[0_1px_0_#D9DCEC]"
                        type="search"
                        aria-label="Search products"
                        placeholder="Search products"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                    {categories.length > 2 && (
                        <div className="flex gap-2 overflow-x-auto -mx-5 px-5 pb-1">
                            {categories.map((c) => (
                                <button
                                    key={c}
                                    aria-pressed={category === c}
                                    onClick={() => setCategory(c)}
                                    className="shop-chip text-sm font-medium whitespace-nowrap rounded-full px-4 py-1.5"
                                >
                                    {c}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <main className="max-w-5xl mx-auto px-5 pt-4">
                {shown.length === 0 ? (
                    <div className="text-center py-20">
                        <p className="text-xl font-bold">{products.length === 0 ? 'Nothing here yet' : 'No matches'}</p>
                        <p className="text-[var(--muted)] mt-1">
                            {products.length === 0 ? 'This shop hasn’t listed products yet. Check back soon.' : 'Try another word, or pick a different category.'}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-3 md:gap-x-5 gap-y-8">
                        {shown.map((p) => (
                            <ProductTile key={p.id} product={p} onOpen={setOpenProduct} onAdd={addToCart} />
                        ))}
                    </div>
                )}

                <p className="text-sm text-[var(--muted)] text-center pt-14 pb-2">
                    Prices and stock are live from the shop. The shop confirms every order on WhatsApp.
                </p>
                <p className="text-xs text-[var(--muted)] text-center opacity-70">Made with StockTracer</p>
            </main>

            {/* Order bar */}
            {count > 0 && (
                <div className="fixed bottom-0 inset-x-0 z-30 p-3">
                    <button
                        onClick={() => setCartOpen(true)}
                        className="shop-btn max-w-5xl mx-auto w-full rounded-full px-6 py-4 flex items-center justify-between text-base font-bold shadow-[0_8px_24px_rgba(16,21,64,.28)]"
                    >
                        <span>View order ({count})</span>
                        <span>{money(cartTotal(cart))}</span>
                    </button>
                </div>
            )}

            {openProduct && (
                <ProductSheet
                    product={openProduct}
                    onAdd={addToCart}
                    onClose={() => setOpenProduct(null)}
                />
            )}

            {cartOpen && (
                <CartSheet
                    shop={shop}
                    slug={slug}
                    cart={cart}
                    setCart={setCart}
                    changeQty={changeQty}
                    clear={() => { setCart([]); setCartOpen(false) }}
                    onClose={() => setCartOpen(false)}
                />
            )}
        </div>
    )
}

// What the tile's sticker says, and what stock state to show.
function tileInfo(product) {
    const range = priceRange(product)
    const available = productAvailable(product)
    let low = false
    if (available) {
        const statuses = product.has_variants ? (product.variants || []).filter((v) => isAvailable(v.status)).map((v) => v.status) : [product.status]
        low = statuses.length > 0 && statuses.every((s) => s === 'low_stock')
    }
    let price = '—'
    if (range) price = range.min === range.max ? money(range.min) : `From ${money(range.min)}`
    return { price, available, low }
}

function Photo({ name, src, className = '', soldOut = false }) {
    if (src) {
        return (
            <img
                src={src}
                alt={name}
                loading="lazy"
                decoding="async"
                className={`w-full h-full object-cover ${className}`}
                style={soldOut ? { filter: 'grayscale(1)', opacity: 0.5 } : undefined}
            />
        )
    }
    return (
        <div className={`shop-tile-empty w-full h-full flex items-center justify-center font-extrabold text-6xl select-none ${className}`} aria-hidden="true">
            {name.trim().charAt(0).toUpperCase()}
        </div>
    )
}

function ProductTile({ product, onOpen, onAdd }) {
    const { price, available, low } = tileInfo(product)
    const quickAdd = available && !product.has_variants

    return (
        <article>
            <div className="relative">
                <button
                    onClick={() => onOpen(product)}
                    aria-label={`View ${product.name}`}
                    className="block w-full aspect-square rounded-[22px] overflow-hidden bg-white"
                >
                    <Photo name={product.name} src={productImage(product)} soldOut={!available} />
                </button>
                <span
                    className={`${available ? 'shop-sticker' : 'shop-sticker-out'} absolute -bottom-3 left-3 rounded-lg px-3 py-1 text-sm font-extrabold shadow-[0_2px_0_rgba(16,21,64,.18)]`}
                    aria-label={available ? `Price ${price}` : 'Sold out'}
                >
                    {available ? price : 'Sold out'}
                </span>
                {quickAdd && (
                    <button
                        onClick={() => onAdd(product, null)}
                        aria-label={`Add ${product.name} to order`}
                        className="shop-btn absolute bottom-2 right-2 w-11 h-11 rounded-full text-2xl font-bold leading-none shadow-[0_4px_12px_rgba(16,21,64,.25)]"
                    >
                        +
                    </button>
                )}
            </div>
            <button onClick={() => onOpen(product)} className="text-left mt-6 w-full">
                <h3 className="font-bold leading-snug">{product.name}</h3>
                {product.category && <p className="text-sm text-[var(--muted)]">{product.category}</p>}
                {low && <p className="text-sm font-semibold text-[#C2410C]">Few left</p>}
            </button>
        </article>
    )
}

// Closes on Escape and stops the page behind from scrolling while a sheet is open.
function useSheet(onClose) {
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose() }
        document.addEventListener('keydown', onKey)
        const before = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.removeEventListener('keydown', onKey)
            document.body.style.overflow = before
        }
    }, [onClose])
}

function ProductSheet({ product, onAdd, onClose }) {
    useSheet(onClose)
    const { available, low } = tileInfo(product)
    const types = variantTypes(product)
    const firstFree = (product.variants || []).find((v) => isAvailable(v.status))
    const [type, setType] = useState(firstFree?.name || types[0] || '')
    const [variantId, setVariantId] = useState(firstFree?.id || '')
    const [added, setAdded] = useState(false)

    const models = product.has_variants ? variantsOfType(product, type) : []
    const hasModels = models.some((v) => v.sub_name)
    const variant = product.has_variants ? (product.variants || []).find((v) => v.id === variantId) : null
    const price = product.has_variants ? (variant ? money(variant.price) : tileInfo(product).price) : money(product.price)
    const selectedOk = product.has_variants ? !!variant && isAvailable(variant.status) : available
    const selectedLow = product.has_variants ? variant?.status === 'low_stock' : low
    const photo = variant?.image_url || productImage(product)

    function pickType(t) {
        setType(t)
        const ofType = variantsOfType(product, t)
        setVariantId((ofType.find((v) => isAvailable(v.status)) || ofType[0])?.id || '')
    }

    function add() {
        if (!selectedOk) return
        onAdd(product, variant)
        setAdded(true)
        setTimeout(() => setAdded(false), 1800)
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={product.name}
            className="fixed inset-0 z-40 flex items-end md:items-center justify-center bg-[rgba(16,21,64,.55)]"
            onClick={onClose}
        >
            <div
                className="shop-sheet-in bg-white w-full md:max-w-3xl md:grid md:grid-cols-2 rounded-t-[28px] md:rounded-[28px] overflow-hidden max-h-[92vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="relative aspect-[5/4] md:aspect-auto md:min-h-[24rem] bg-white">
                    <Photo name={product.name} src={photo} soldOut={!available} />
                    <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 w-10 h-10 rounded-full bg-white/90 text-2xl leading-none shadow">×</button>
                </div>
                <div className="p-5 md:p-7 flex flex-col gap-4">
                    <div>
                        <h2 className="text-2xl md:text-3xl font-extrabold leading-tight tracking-tight">{product.name}</h2>
                        {product.category && <p className="text-[var(--muted)]">{product.category}</p>}
                    </div>

                    <p className="text-3xl font-extrabold">{available ? price : 'Sold out'}</p>

                    {product.has_variants && available && types.length > 1 && (
                        <div>
                            <p className="text-sm font-medium mb-2">Type</p>
                            <div className="flex flex-wrap gap-2">
                                {types.map((t) => {
                                    const ok = variantsOfType(product, t).some((v) => isAvailable(v.status))
                                    return (
                                        <button
                                            key={t}
                                            aria-pressed={type === t}
                                            disabled={!ok}
                                            onClick={() => pickType(t)}
                                            className="shop-variant rounded-full px-4 py-2 text-sm font-semibold"
                                        >
                                            {t}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    )}

                    {product.has_variants && available && (hasModels || (types.length <= 1 && models.length > 1)) && (
                        <div>
                            <p className="text-sm font-medium mb-2">{hasModels ? 'Model' : 'Choose one'}</p>
                            {models.length > 8 ? (
                                <select
                                    className="w-full rounded-xl bg-[var(--bg)] px-4 py-3 text-base"
                                    value={variantId}
                                    onChange={(e) => setVariantId(e.target.value)}
                                    aria-label="Model"
                                >
                                    {models.map((v) => (
                                        <option key={v.id} value={v.id} disabled={!isAvailable(v.status)}>
                                            {v.sub_name || v.name}{isAvailable(v.status) ? '' : ' (out of stock)'}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <div className="flex flex-wrap gap-2">
                                    {models.map((v) => (
                                        <button
                                            key={v.id}
                                            aria-pressed={variantId === v.id}
                                            disabled={!isAvailable(v.status)}
                                            onClick={() => setVariantId(v.id)}
                                            className="shop-variant rounded-full px-4 py-2 text-sm font-semibold"
                                        >
                                            {v.sub_name || v.name}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    <p className="text-sm font-medium">
                        {!selectedOk ? <span className="text-[#B42318]">Out of stock</span>
                            : selectedLow ? <span className="text-[#C2410C]">Few left</span>
                                : <span className="text-[#0F7A43]">In stock</span>}
                    </p>

                    <button onClick={add} disabled={!selectedOk} className="shop-btn rounded-full py-4 text-base font-bold mt-auto">
                        {!selectedOk ? 'Out of stock' : added ? '✓ Added to your order' : 'Add to order'}
                    </button>
                </div>
            </div>
        </div>
    )
}

function CartSheet({ shop, slug, cart, setCart, changeQty, clear, onClose }) {
    useSheet(onClose)
    const saved = readCustomer()
    const [name, setName] = useState(saved.name || '')
    const [phone, setPhone] = useState(saved.phone || '')
    const [note, setNote] = useState('')
    const [status, setStatus] = useState('idle') // idle | sending | failed | done
    const [message, setMessage] = useState('')
    const [problems, setProblems] = useState([])
    const [placed, setPlaced] = useState(null) // what was ordered, kept after the cart is emptied
    const canWhatsApp = !!normalizePhone(shop.phone, shop.country_code || undefined)

    async function place() {
        if (status === 'sending') return
        setMessage('')
        setProblems([])
        if (phone.replace(/\D/g, '').length < 9) return setMessage(orderErrorText({ error: 'phone' }))
        setStatus('sending')
        const { data, error } = await supabase.rpc('place_online_order', {
            p_slug: String(slug || '').toLowerCase(),
            p_name: name,
            p_phone: phone,
            p_note: note,
            p_items: orderItems(cart),
        })
        if (error || !data) {
            setStatus('failed')
            return setMessage(orderErrorText(null))
        }
        if (data.ok) {
            writeCustomer({ name, phone })
            setPlaced({ ref: data.ref, lines: cart, name, phone, note })
            setStatus('done')
            setCart([])
            return
        }
        setStatus('idle')
        setMessage(orderErrorText(data))
        if (data.problems) setProblems(data.problems)
    }

    const shell = (children) => (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Your order"
            className="fixed inset-0 z-40 flex items-end md:items-center justify-center bg-[rgba(16,21,64,.55)]"
            onClick={onClose}
        >
            <div className="shop-sheet-in bg-white w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-5 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                {children}
            </div>
        </div>
    )

    if (status === 'done' && placed) {
        return shell(
            <div className="text-center py-4">
                <div className="shop-btn w-16 h-16 rounded-full mx-auto flex items-center justify-center text-3xl font-bold">✓</div>
                <h2 className="text-2xl font-extrabold tracking-tight mt-4">Order received</h2>
                <p className="mt-2">Your order number is <strong>{placed.ref}</strong>.</p>
                <p className="text-[var(--muted)] mt-1">The shop will contact you on {placed.phone} to confirm.</p>
                {canWhatsApp && (
                    <a
                        href={orderLink({ shop, lines: placed.lines, customerName: placed.name, note: placed.note, ref: placed.ref })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-5 w-full inline-flex justify-center items-center rounded-full bg-[#128C7E] text-white font-bold py-4"
                    >
                        Also send it on WhatsApp
                    </a>
                )}
                <p className="text-sm text-[var(--muted)] mt-2">Sending it on WhatsApp too helps the shop see your order sooner.</p>
                <button onClick={onClose} className="mt-4 text-sm underline text-[var(--muted)]">Back to the shop</button>
            </div>
        )
    }

    return shell(
        <>
            <div className="flex items-center justify-between mb-2">
                <h2 className="text-2xl font-extrabold tracking-tight">Your order</h2>
                <button onClick={onClose} aria-label="Close" className="w-10 h-10 rounded-full bg-[var(--bg)] text-2xl leading-none">×</button>
            </div>

            <div className="divide-y divide-[#E6E8F2]">
                {cart.map((l) => (
                    <div key={l.key} className="py-3 flex items-center gap-3">
                        <div className="w-14 h-14 rounded-xl overflow-hidden bg-[var(--bg)] shrink-0">
                            {l.image
                                ? <img src={l.image} alt="" className="w-full h-full object-cover" />
                                : <div className="shop-tile-empty w-full h-full flex items-center justify-center font-extrabold text-xl">{l.name.trim().charAt(0).toUpperCase()}</div>}
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="font-bold leading-snug">{l.name}</div>
                            {l.variantName && <div className="text-sm text-[var(--muted)]">{l.variantName}</div>}
                            <div className="text-sm text-[var(--muted)]">{money(l.price)} each</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button onClick={() => changeQty(l.key, -1)} className="w-9 h-9 rounded-full bg-[var(--bg)] text-xl leading-none" aria-label={`Less ${l.name}`}>−</button>
                            <span className="w-5 text-center font-bold">{l.qty}</span>
                            <button onClick={() => changeQty(l.key, 1)} className="w-9 h-9 rounded-full bg-[var(--bg)] text-xl leading-none" aria-label={`More ${l.name}`}>+</button>
                        </div>
                    </div>
                ))}
            </div>

            <div className="flex items-center justify-between py-4 border-t-2 border-[var(--ink)] mt-1">
                <span className="text-lg font-bold">Total</span>
                <span className="text-2xl font-extrabold">{money(cartTotal(cart))}</span>
            </div>

            <div className="space-y-2">
                <input className="w-full rounded-xl bg-[var(--bg)] px-4 py-3 text-base" placeholder="Your name" aria-label="Your name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
                <input className="w-full rounded-xl bg-[var(--bg)] px-4 py-3 text-base" placeholder="Phone number (WhatsApp)" aria-label="Phone number" inputMode="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
                <input className="w-full rounded-xl bg-[var(--bg)] px-4 py-3 text-base" placeholder="Note, e.g. colour or delivery (optional)" aria-label="Note" maxLength={160} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>

            {message && <p className="text-sm text-[#B42318] mt-3" role="alert">{message}</p>}
            {problems.length > 0 && (
                <div className="mt-2 text-sm bg-[#FFF4E5] rounded-xl p-3">
                    <ul className="space-y-1">{problems.map((p, i) => <li key={i}>{problemText(p)}</li>)}</ul>
                    <button
                        onClick={() => { setCart((prev) => applyProblems(prev, problems)); setProblems([]); setMessage('') }}
                        className="mt-2 font-bold underline"
                    >
                        Update my order
                    </button>
                </div>
            )}

            <button onClick={place} disabled={status === 'sending' || cart.length === 0} className="shop-btn mt-4 w-full rounded-full py-4 text-base font-bold">
                {status === 'sending' ? 'Sending…' : 'Place order'}
            </button>

            {status === 'failed' && canWhatsApp && (
                <a
                    href={orderLink({ shop, lines: cart, customerName: name, note })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 w-full inline-flex justify-center items-center rounded-full bg-[#128C7E] text-white font-bold py-3"
                >
                    Send order on WhatsApp instead
                </a>
            )}
            <p className="text-sm text-[var(--muted)] mt-3 text-center">You pay the shop directly. They confirm availability and arrange pickup or delivery with you.</p>
            <button onClick={clear} className="text-sm text-[var(--muted)] underline mt-3 block mx-auto">Clear order</button>
        </>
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

// Name and phone are remembered on the customer's phone so a repeat order is quick.
function readCustomer() {
    try { return JSON.parse(localStorage.getItem('shopcustomer') || '{}') || {} } catch { return {} }
}
function writeCustomer(c) {
    try { localStorage.setItem('shopcustomer', JSON.stringify(c)) } catch { /* private mode etc. */ }
}

// ── Install as an app ───────────────────────────────────────────────────────

const INSTALL_DISMISSED = 'shopinstalldismissed'

/** Captures the browser's install prompt (Chrome/Edge/Android) and says how to install on iPhone. */
function useInstall() {
    const [deferred, setDeferred] = useState(() => (typeof window !== 'undefined' && window.__shopInstallEvent) || null)
    const [installed, setInstalled] = useState(false)
    const [dismissed, setDismissed] = useState(() => {
        try { return localStorage.getItem(INSTALL_DISMISSED) === '1' } catch { return false }
    })
    const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
    const platform = installPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : '', standalone)

    useEffect(() => {
        const onPrompt = (e) => { e.preventDefault(); setDeferred(e) }
        const onInstalled = () => { setInstalled(true); setDeferred(null) }
        window.addEventListener('beforeinstallprompt', onPrompt)
        window.addEventListener('appinstalled', onInstalled)
        return () => {
            window.removeEventListener('beforeinstallprompt', onPrompt)
            window.removeEventListener('appinstalled', onInstalled)
        }
    }, [])

    const dismiss = () => {
        setDismissed(true)
        try { localStorage.setItem(INSTALL_DISMISSED, '1') } catch { /* ignore */ }
    }
    async function install() {
        if (!deferred) return
        deferred.prompt()
        try { await deferred.userChoice } catch { /* ignore */ }
        window.__shopInstallEvent = null
        setDeferred(null)
    }
    return { platform, canPrompt: !!deferred, installed, dismissed, dismiss, install }
}

function InstallBanner({ shop, install }) {
    const [help, setHelp] = useState(false)
    const { platform, canPrompt, installed, dismissed } = install
    if (installed || dismissed || platform === 'installed') return null
    const manual = platform === 'ios' || platform === 'ios-other'
    if (!canPrompt && !manual) return null

    return (
        <section aria-label="Install this shop" className="max-w-5xl mx-auto px-5 mt-5">
            <div className="rounded-2xl bg-white border border-[#D9DCEC] px-4 py-3 flex items-center gap-3">
                <span aria-hidden="true" className="shop-btn w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-xl font-extrabold">{shop.name.trim().charAt(0).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                    <p className="font-bold leading-tight">Add {shop.name} to your phone</p>
                    <p className="text-sm text-[var(--muted)] leading-snug">Open the shop in one tap, like an app.</p>
                </div>
                {canPrompt
                    ? <button type="button" onClick={install.install} className="shop-btn rounded-full px-4 py-2 text-sm font-bold shrink-0">Install</button>
                    : <button type="button" onClick={() => setHelp((h) => !h)} aria-expanded={help} className="shop-btn rounded-full px-4 py-2 text-sm font-bold shrink-0">How</button>}
                <button type="button" onClick={install.dismiss} aria-label="Hide install suggestion" className="text-[var(--muted)] text-xl leading-none px-1 shrink-0">×</button>
            </div>
            {manual && help && (
                <p className="mt-2 rounded-2xl bg-white border border-[#D9DCEC] px-4 py-3 text-sm leading-relaxed">
                    {platform === 'ios-other'
                        ? 'Open this page in Safari, then tap the Share button and choose “Add to Home Screen”.'
                        : 'Tap the Share button at the bottom of Safari, scroll down, choose “Add to Home Screen”, then tap Add.'}
                </p>
            )}
        </section>
    )
}
