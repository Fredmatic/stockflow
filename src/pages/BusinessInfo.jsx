import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import BusinessTypePicker from '../components/BusinessTypePicker'
import { getProfile, servicesEnabled } from '../lib/businessTypes'
import { slugify, isValidSlug, shopUrl, SLUG_HELP, SHOP_THEMES, getTheme, cleanMapUrl, coordsMapUrl, parseCoords } from '../lib/shop'
import { whatsappLink } from '../lib/whatsapp'

const SOCIAL_PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'X (Twitter)']

export default function BusinessInfo() {
    const { business, setBusiness } = useAuth()

    const [tagline, setTagline] = useState(business?.tagline || '')
    const [location, setLocation] = useState(business?.location || '')
    const [phone, setPhone] = useState(business?.phone || '')
    const [socialPlatform, setSocialPlatform] = useState(business?.social_platform || '')
    const [socialHandle, setSocialHandle] = useState(business?.social_handle || '')

    const [saving, setSaving] = useState(false)
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')

    async function handleSave(e) {
        e.preventDefault()
        if (!business?.id) return
        setSaving(true)
        setError('')
        setMessage('')

        const updates = {
            tagline: tagline.trim() || null,
            location: location.trim() || null,
            phone: phone.trim() || null,
            social_platform: socialHandle.trim() ? (socialPlatform || null) : null,
            social_handle: socialHandle.trim() || null,
        }

        const { error: err } = await supabase.from('businesses').update(updates).eq('id', business.id)
        setSaving(false)
        if (err) {
            setError(err.message)
            return
        }
        setBusiness((prev) => (prev ? { ...prev, ...updates } : prev))
        setMessage('Saved.')
        setTimeout(() => setMessage(''), 3000)
    }

    return (
        <div className="max-w-md space-y-6">
            <div>
                <h1 className="font-display text-xl font-semibold">Business info</h1>
                <p className="text-muted text-sm">
                    Shown on your receipts — location, contact, and the WhatsApp QR code your customers scan.
                    Anything left blank is simply left off the receipt.
                </p>
            </div>

            <form onSubmit={handleSave} className="card p-4 space-y-4">
                <div>
                    <label className="text-sm font-medium block mb-1">Tagline</label>
                    <input
                        className="input w-full"
                        placeholder="e.g. Fashion • Style • Quality"
                        value={tagline}
                        onChange={(e) => setTagline(e.target.value)}
                    />
                </div>

                <div>
                    <label className="text-sm font-medium block mb-1">Location</label>
                    <input
                        className="input w-full"
                        placeholder="e.g. Bwaise Kikuubo Arcade"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                    />
                </div>

                <div>
                    <label className="text-sm font-medium block mb-1">Phone / WhatsApp number</label>
                    <input
                        className="input w-full"
                        placeholder="e.g. 0740193837"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                    />
                    <p className="text-xs text-muted mt-1">
                        Used for "Call/WhatsApp" on your receipt, and to generate your receipt's QR code.
                        Enter it the way you'd tell a customer to dial it — Ugandan numbers starting with 0 are handled automatically.
                    </p>
                </div>

                <div>
                    <label className="text-sm font-medium block mb-1">Social media (optional)</label>
                    <div className="flex gap-2">
                        <select
                            className="input"
                            style={{ flex: '0 0 130px' }}
                            value={socialPlatform}
                            onChange={(e) => setSocialPlatform(e.target.value)}
                        >
                            <option value="">Platform</option>
                            {SOCIAL_PLATFORMS.map((p) => (
                                <option key={p} value={p}>{p}</option>
                            ))}
                        </select>
                        <input
                            className="input flex-1"
                            placeholder="e.g. Fredmatic"
                            value={socialHandle}
                            onChange={(e) => setSocialHandle(e.target.value)}
                        />
                    </div>
                </div>

                {message && <p className="text-sm text-brand-dark">{message}</p>}
                {error && <p className="text-sm text-brick">{error}</p>}

                <button type="submit" disabled={saving} className="btn-primary w-full">
                    {saving ? 'Saving…' : 'Save business info'}
                </button>
            </form>

            <ShopCard />

            <SetupCard />
        </div>
    )
}

// Name, kind of business, and which modules are switched on.
function SetupCard() {
    const { business, setBusiness } = useAuth()
    const [name, setName] = useState(business?.name || '')
    const [type, setType] = useState(business?.type || 'retail')
    const [services, setServices] = useState(servicesEnabled(business))
    const [saving, setSaving] = useState(false)
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')

    // Picking another type resets the Services switch to that type's default.
    function changeType(t) {
        setType(t)
        setServices(!!getProfile(t).modules.services)
    }

    async function save(e) {
        e.preventDefault()
        setSaving(true)
        setError('')
        const updates = {
            name: name.trim() || business.name,
            type,
            settings: { ...(business.settings || {}), services },
        }
        const { error: err } = await supabase.from('businesses').update(updates).eq('id', business.id)
        setSaving(false)
        if (err) return setError(err.message)
        setBusiness((prev) => (prev ? { ...prev, ...updates } : prev))
        setMessage('Saved — your menus now match this business.')
        setTimeout(() => setMessage(''), 3000)
    }

    return (
        <form onSubmit={save} className="card p-4 space-y-4">
            <div>
                <h2 className="font-display text-sm font-semibold">Business setup</h2>
                <p className="text-xs text-muted">Changing the type changes the menus, fields and wording. Your data is not touched.</p>
            </div>
            <div>
                <label className="text-sm font-medium block mb-1">Business name</label>
                <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
                <label className="text-sm font-medium block mb-1">Type of business</label>
                <BusinessTypePicker value={type} onChange={changeType} />
            </div>
            <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="w-4 h-4 mt-0.5" checked={services} onChange={(e) => setServices(e.target.checked)} />
                <span>
                    Also offer services (repairs, bookings, haircuts…)
                    <span className="block text-xs text-muted">Adds a Services page with staff commission, deposits and job tracking.</span>
                </span>
            </label>
            {message && <p className="text-sm text-brand-dark">{message}</p>}
            {error && <p className="text-sm text-brick">{error}</p>}
            <button type="submit" disabled={saving} className="btn-primary w-full">{saving ? 'Saving…' : 'Save setup'}</button>
        </form>
    )
}
// The public online shop: turn it on, pick the web address, share the link / QR.
function ShopCard() {
    const { business, setBusiness } = useAuth()
    const [enabled, setEnabled] = useState(!!business?.shop_enabled)
    const [slug, setSlug] = useState(business?.shop_slug || slugify(business?.name))
    const [theme, setTheme] = useState(getTheme(business?.shop_theme).key)
    const [mapUrl, setMapUrl] = useState(business?.shop_map_url || '')
    const [locating, setLocating] = useState(false)
    const [saving, setSaving] = useState(false)
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')
    const [copied, setCopied] = useState(false)

    const savedSlug = business?.shop_slug
    const live = !!business?.shop_enabled && !!savedSlug
    const link = savedSlug ? shopUrl(window.location.origin, savedSlug) : ''

    async function save(e) {
        e.preventDefault()
        setError('')
        const clean = slugify(slug)
        if (enabled && !isValidSlug(clean)) return setError(`Shop address must be ${SLUG_HELP}.`)
        setSaving(true)
        const pt = parseCoords(mapUrl)
        const cleanMap = pt ? coordsMapUrl(pt.lat, pt.lng, business?.name) : cleanMapUrl(mapUrl)
        if (mapUrl.trim() && !cleanMap) return setError('That map link doesn’t look right. Paste the link from Google Maps (Share → Copy link), or the numbers like 0.351374, 32.561929.')
        const updates = { shop_enabled: enabled, shop_theme: theme, shop_map_url: cleanMap || null, shop_slug: isValidSlug(clean) ? clean : (business.shop_slug || null) }
        const { error: err } = await supabase.from('businesses').update(updates).eq('id', business.id)
        setSaving(false)
        if (err) {
            return setError(err.code === '23505' ? 'That shop address is already taken — try another.' : err.message)
        }
        setSlug(updates.shop_slug || clean)
        setBusiness((prev) => (prev ? { ...prev, ...updates } : prev))
        setMessage(enabled ? 'Saved — your shop is live.' : 'Saved — your shop is switched off.')
        setTimeout(() => setMessage(''), 3000)
    }

    function fillMyLocation() {
        setError('')
        if (!navigator.geolocation) return setError('This phone can’t share its location. Paste a Google Maps link instead.')
        setLocating(true)
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setMapUrl(coordsMapUrl(pos.coords.latitude, pos.coords.longitude, business?.name))
                setLocating(false)
                const m = Math.round(pos.coords.accuracy || 0)
                if (m > 30) setError(`Your phone could only find you to about ${m} metres, so the pin may be off. Do this on a phone, outside the shop, or pick the exact spot on Google Maps and paste its numbers here.`)
            },
            () => { setLocating(false); setError('Couldn’t get your location. Allow location access, or paste a Google Maps link instead.') },
            { enableHighAccuracy: true, timeout: 15000 },
        )
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(link)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
        } catch { window.prompt('Copy your shop link:', link) }
    }

    return (
        <form onSubmit={save} className="card p-4 space-y-4">
            <div>
                <h2 className="font-display text-sm font-semibold">Online shop</h2>
                <p className="text-xs text-muted">
                    A public page where customers see your products, live prices and what is in stock, and send you their order on WhatsApp.
                    Cost price, profit and exact quantities are never shown.
                </p>
            </div>

            <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="w-4 h-4 mt-0.5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>Turn my online shop on</span>
            </label>

            <div>
                <label className="text-sm font-medium block mb-1">Shop address</label>
                <div className="flex items-center gap-1 text-sm">
                    <span className="text-muted whitespace-nowrap">{window.location.host}/shop/</span>
                    <input className="input flex-1" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="fredmatic-shop" />
                </div>
                <p className="text-xs text-muted mt-1">{SLUG_HELP}. Customers order on the WhatsApp number in Business info above.</p>
            </div>

            <div>
                <label className="text-sm font-medium block mb-1">Shop colour</label>
                <div className="flex flex-wrap gap-2">
                    {SHOP_THEMES.map((t) => (
                        <button
                            key={t.key}
                            type="button"
                            onClick={() => setTheme(t.key)}
                            aria-pressed={theme === t.key}
                            aria-label={t.label}
                            title={t.label}
                            className="w-9 h-9 rounded-full border-2"
                            style={{ background: t.accent, borderColor: theme === t.key ? '#101540' : 'transparent', boxShadow: theme === t.key ? '0 0 0 2px #fff inset' : 'none' }}
                        />
                    ))}
                </div>
                <p className="text-xs text-muted mt-1">The main colour of your shop page. Add product photos on the Products page — they show on the shop automatically.</p>
            </div>

            <div>
                <label className="text-sm font-medium block mb-1" htmlFor="shop-map-url">Shop location on the map</label>
                <input id="shop-map-url" className="input w-full" value={mapUrl} onChange={(e) => setMapUrl(e.target.value)} placeholder="Paste a Google Maps link" inputMode="url" />
                <div className="flex flex-wrap items-center gap-2 mt-2">
                    <button type="button" onClick={fillMyLocation} disabled={locating} className="btn-secondary !py-1.5 text-sm">{locating ? 'Finding you…' : 'Use my current location'}</button>
                    {mapUrl && <a href={(parseCoords(mapUrl) ? coordsMapUrl(parseCoords(mapUrl).lat, parseCoords(mapUrl).lng) : cleanMapUrl(mapUrl)) || undefined} target="_blank" rel="noopener noreferrer" className="text-sm text-brand-dark underline">Check on map</a>}
                </div>
                <p className="text-xs text-muted mt-1">Most exact: in Google Maps, press and hold on your shop’s doorway, then copy the numbers shown (like 0.351374, 32.561929) and paste them here. Or tap “Use my current location” on a phone while standing at the shop, or paste a Google Maps link. Customers get a “Get directions” button. Without a link, they get directions from the address in Business info.</p>
            </div>

            {message && <p className="text-sm text-brand-dark">{message}</p>}
            {error && <p className="text-sm text-brick">{error}</p>}

            <button type="submit" disabled={saving} className="btn-primary w-full">{saving ? 'Saving…' : 'Save shop settings'}</button>

            {live && (
                <div className="border-t border-line pt-4 space-y-3">
                    <p className="text-sm font-medium">Your shop is live</p>
                    <p className="text-xs font-mono break-all text-brand-dark">{link}</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={copy} className="btn-secondary !py-1.5 text-sm">{copied ? 'Copied ✓' : 'Copy link'}</button>
                        <a href={link} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-1.5 text-sm">Open shop</a>
                        <a href={whatsappLink('', `Shop online with us 👉 ${link}`)} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-1.5 text-sm">Share on WhatsApp</a>
                    </div>
                    <div>
                        <img
                            src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(link)}`}
                            alt="QR code for your shop link"
                            width={180}
                            height={180}
                            className="border border-line rounded-md bg-white"
                        />
                        <p className="text-xs text-muted mt-1">Print this QR and stick it at your shop front — people scan it to open your shop.</p>
                    </div>
                </div>
            )}
        </form>
    )
}
