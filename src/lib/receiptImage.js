// Receipt → PNG image, and sharing that image (WhatsApp etc.).
//
// No dependencies: the receipt is drawn straight onto a <canvas>.
// Sharing order of preference:
//   1. Web Share API with the image file (phones: opens the share sheet → WhatsApp → chat)
//   2. Fallback (desktop / unsupported browsers): download the PNG, copy it to the
//      clipboard when allowed, so the owner can attach/paste it in WhatsApp.

const W = 720          // logical width in px
const PAD = 44
const SCALE = 2        // render at 2x so the image stays sharp when zoomed in WhatsApp
const FONT = 'Arial, Helvetica, sans-serif'

const C = {
    ink: '#202820',
    brand: '#163d2a',
    muted: '#68736c',
    line: '#c9d1cb',
    green: '#16803d',
    amber: '#b7791f',
    white: '#ffffff',
}

const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`

export function paymentLabel(method) {
    return method === 'cash' ? 'Cash' : method === 'credit' ? 'On Credit' : 'Installments'
}

function statusLabel(method) {
    return method === 'cash' ? 'PAYMENT RECEIVED' : method === 'credit' ? 'PAYMENT PENDING' : 'PAYMENT PLAN'
}

/** Word-wrap `text` to `maxW` (using the ctx's current font); very long words are split by character. */
export function wrapText(ctx, text, maxW) {
    const out = []
    let current = ''
    const pushWord = (word) => {
        const candidate = current ? `${current} ${word}` : word
        if (ctx.measureText(candidate).width <= maxW) { current = candidate; return }
        if (current) { out.push(current); current = '' }
        if (ctx.measureText(word).width <= maxW) { current = word; return }
        // single word wider than the line — break it by characters
        let chunk = ''
        for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxW && chunk) { out.push(chunk); chunk = ch } else chunk += ch
        }
        current = chunk
    }
    String(text ?? '').split(/\s+/).filter(Boolean).forEach(pushWord)
    if (current) out.push(current)
    return out.length ? out : ['']
}

function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
}

/** Resolves to the loaded image, or null if it can't be loaded (offline, blocked, no CORS) — never rejects. */
function loadImage(src, timeoutMs = 5000) {
    return new Promise((resolve) => {
        if (!src) return resolve(null)
        const img = new Image()
        img.crossOrigin = 'anonymous' // otherwise the canvas gets "tainted" and can't be exported
        const timer = setTimeout(() => resolve(null), timeoutMs)
        img.onload = () => { clearTimeout(timer); resolve(img) }
        img.onerror = () => { clearTimeout(timer); resolve(null) }
        img.src = src
    })
}

/**
 * Lay out (dry = true) or draw (dry = false) the whole receipt. Returns the total height.
 * Running it twice — once to measure, once to paint — keeps height calculation and drawing in sync.
 */
function render(ctx, r, qr, dry) {
    const inner = W - PAD * 2
    let y = 0
    ctx.textBaseline = 'middle'

    // Draws wrapped text and advances y.
    function block(text, { size = 24, weight = '', color = C.ink, align = 'left', lh = size + 10, gap = 0 } = {}) {
        ctx.font = `${weight} ${size}px ${FONT}`.trim()
        const lines = wrapText(ctx, text, inner)
        if (!dry) {
            ctx.fillStyle = color
            ctx.textAlign = align
            const x = align === 'center' ? W / 2 : PAD
            lines.forEach((line, i) => ctx.fillText(line, x, y + lh * i + lh / 2))
        }
        y += lines.length * lh + gap
    }

    // Label on the left, value pinned to the right edge.
    function row(left, right, { size = 24, leftWeight = '', rightWeight = 'bold', leftColor = C.muted, rightColor = C.ink, lh = size + 12, gap = 0 } = {}) {
        ctx.font = `${rightWeight} ${size}px ${FONT}`.trim()
        const rightW = ctx.measureText(right).width
        ctx.font = `${leftWeight} ${size}px ${FONT}`.trim()
        const lines = wrapText(ctx, left, Math.max(120, inner - rightW - 20))
        if (!dry) {
            ctx.textAlign = 'left'
            ctx.fillStyle = leftColor
            lines.forEach((line, i) => ctx.fillText(line, PAD, y + lh * i + lh / 2))
            ctx.font = `${rightWeight} ${size}px ${FONT}`.trim()
            ctx.textAlign = 'right'
            ctx.fillStyle = rightColor
            ctx.fillText(right, W - PAD, y + lh / 2)
        }
        y += lines.length * lh + gap
    }

    function divider(dashed = true) {
        y += 8
        if (!dry) {
            ctx.save()
            ctx.strokeStyle = C.line
            ctx.lineWidth = 2
            if (dashed) ctx.setLineDash([8, 7])
            ctx.beginPath()
            ctx.moveTo(PAD, y)
            ctx.lineTo(W - PAD, y)
            ctx.stroke()
            ctx.restore()
        }
        y += 16
    }

    // ── Header band ──
    const brandFont = `bold 38px ${FONT}`
    const tagFont = `22px ${FONT}`
    ctx.font = brandFont
    const brandLines = wrapText(ctx, r.businessName || 'Shop', inner)
    ctx.font = tagFont
    const tagLines = r.tagline ? wrapText(ctx, r.tagline, inner) : []
    const bandH = 30 + brandLines.length * 46 + (tagLines.length ? 8 + tagLines.length * 30 : 0) + 26
    if (!dry) {
        ctx.fillStyle = C.brand
        ctx.fillRect(0, 0, W, bandH)
        ctx.textAlign = 'center'
        ctx.fillStyle = C.white
        ctx.font = brandFont
        brandLines.forEach((line, i) => ctx.fillText(line, W / 2, 30 + i * 46 + 23))
        if (tagLines.length) {
            ctx.fillStyle = '#cfe3d6'
            ctx.font = tagFont
            tagLines.forEach((line, i) => ctx.fillText(line, W / 2, 30 + brandLines.length * 46 + 8 + i * 30 + 15))
        }
    }
    y = bandH + 22

    // ── Meta ──
    const d = r.date instanceof Date ? r.date : new Date(r.date || Date.now())
    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    const timeStr = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    row('Receipt No', `#${r.receiptNumber}`)
    row('Date', `${dateStr}  ${timeStr}`, { rightWeight: '' })
    if (r.customerName) row('Customer', r.customerName)
    divider()

    // ── Items ──
    block('ITEMS', { size: 22, weight: 'bold', color: C.muted, lh: 34 })
        ; (r.items || []).forEach((it) => {
            block(it.name, { size: 25, weight: 'bold', lh: 34 })
            row(`${it.quantity} × ${money(it.unitPrice)}`, money(it.quantity * it.unitPrice), { size: 23, rightWeight: '', rightColor: C.ink, gap: 6 })
        })
    divider(false)

    // ── Total ──
    row('TOTAL', money(r.total), { size: 32, leftWeight: 'bold', leftColor: C.brand, rightColor: C.brand, lh: 48 })
    row('Payment', paymentLabel(r.paymentMethod), { size: 23, rightWeight: '' })
        ; (r.extraLines || []).forEach((line) => block(line, { size: 23, color: C.muted, lh: 32 }))
    y += 12

    // ── Status pill ──
    const paid = r.paymentMethod === 'cash'
    const statusColor = paid ? C.green : C.amber
    const pillH = 54
    if (!dry) {
        ctx.save()
        roundRectPath(ctx, PAD, y, inner, pillH, 12)
        ctx.fillStyle = paid ? '#e8f5ec' : '#fdf3df'
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = statusColor
        ctx.stroke()
        ctx.restore()
        ctx.textAlign = 'center'
        ctx.fillStyle = statusColor
        ctx.font = `bold 25px ${FONT}`
        ctx.fillText(statusLabel(r.paymentMethod), W / 2, y + pillH / 2 + 1)
    }
    y += pillH + 8
    if (!paid) row('Amount Due', money(r.total), { size: 26, leftWeight: 'bold', leftColor: C.ink, rightColor: statusColor, lh: 42 })
    y += 6

    // ── Contact ──
    if (r.location || r.phone || r.socialLine) {
        divider()
        if (r.location) block(`Location: ${r.location}`, { size: 22, color: C.muted, align: 'center', lh: 32 })
        if (r.phone) block(`Call / WhatsApp: ${r.phone}`, { size: 22, color: C.muted, align: 'center', lh: 32 })
        if (r.socialLine) block(r.socialLine, { size: 22, color: C.muted, align: 'center', lh: 32 })
    }

    // ── QR ──
    if (qr) {
        y += 12
        const size = 170
        if (!dry) ctx.drawImage(qr, (W - size) / 2, y, size, size)
        y += size + 6
        block('Scan to chat with us on WhatsApp', { size: 20, color: C.muted, align: 'center', lh: 30 })
    }

    // ── Thanks ──
    divider()
    block(`Thank you for shopping with ${r.businessName || 'us'}!`, { size: 24, weight: 'bold', color: C.brand, align: 'center', lh: 34 })
    block('We truly appreciate your business.', { size: 21, color: C.muted, align: 'center', lh: 32 })
    y += 28

    return Math.ceil(y)
}

/** Draw the receipt to a canvas and return it as a PNG Blob. */
export async function createReceiptImage(receipt) {
    const qr = await loadImage(receipt.qrUrl)

    const canvas = document.createElement('canvas')
    const measure = canvas.getContext('2d')
    const height = render(measure, receipt, qr, true)

    canvas.width = W * SCALE
    canvas.height = height * SCALE
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)
    ctx.fillStyle = C.white
    ctx.fillRect(0, 0, W, height)
    render(ctx, receipt, qr, false)

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create receipt image.'))), 'image/png')
    })
}

// One image per receipt object. The modal pre-renders it, so by the time the owner taps
// "Share as image" the file is ready — iOS Safari only allows navigator.share() right after a tap,
// and would refuse it if we were still waiting on the QR image to download.
const cache = new WeakMap()

export function prepareReceiptImage(receipt) {
    if (!receipt) return Promise.reject(new Error('No receipt'))
    let p = cache.get(receipt)
    if (!p) {
        p = createReceiptImage(receipt)
        p.catch(() => cache.delete(receipt)) // allow a retry if it failed
        cache.set(receipt, p)
    }
    return p
}

function receiptFile(blob, receipt) {
    const safe = String(receipt.receiptNumber || 'stocktracer').replace(/[^A-Za-z0-9_-]/g, '')
    return new File([blob], `receipt-${safe}.png`, { type: 'image/png' })
}

/**
 * Share the receipt as an image.
 * Resolves to 'shared' | 'cancelled' | 'downloaded' | 'copied'; throws only if the image couldn't be made.
 * 'downloaded' / 'copied' mean the caller should tell the owner to attach/paste it in WhatsApp.
 */
export async function shareReceiptImage(receipt) {
    const blob = await prepareReceiptImage(receipt)
    const file = receiptFile(blob, receipt)
    const title = `Receipt from ${receipt.businessName}`

    if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
            await navigator.share({ files: [file], title, text: title })
            return 'shared'
        } catch (err) {
            if (err?.name === 'AbortError') return 'cancelled'
            // NotAllowedError etc. → fall through to download
        }
    }

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)

    try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
            return 'copied'
        }
    } catch { /* clipboard blocked — the download is enough */ }
    return 'downloaded'
}