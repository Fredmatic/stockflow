import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const SHOP = {
    name: 'Fredmatic Shop', map_url: 'https://maps.app.goo.gl/abc', tagline: 'Phones and accessories', location: 'Bwaise Kikuubo', phone: '0740193837',
    products: [
        { id: 'p1', name: 'Phone Case', category: 'Cases', image_url: 'https://img.test/case.jpg', has_variants: false, price: 25000, status: 'in_stock', variants: [] },
        { id: 'p4', name: 'Power Bank', category: 'Chargers', has_variants: false, price: 60000, status: 'low_stock', variants: [] },
        { id: 'p2', name: 'Old Charger', category: 'Chargers', has_variants: false, price: 10000, status: 'out_of_stock', variants: [] },
        {
            id: 'p3', name: 'Screen Guard', category: 'Cases', has_variants: true, price: 0, status: null,
            variants: [
                { id: 'v1', name: 'Ceramic', sub_name: 'Samsung A15', image_url: 'https://img.test/a15.jpg', price: 15000, status: 'in_stock' },
                { id: 'v2', name: 'Ceramic', sub_name: 'iPhone 14', price: 18000, status: 'low_stock' },
                { id: 'v3', name: 'Full Glue', price: 8000, status: 'in_stock' },
                { id: 'v4', name: 'Privacy', price: 20000, status: 'out_of_stock' },
            ]
        },
    ],
}

const rpc = vi.fn()
vi.mock('../lib/supabase', () => ({ supabase: { rpc: (...a) => rpc(...a) } }))
import Shop from './Shop'

let orderResult
beforeEach(() => {
    rpc.mockReset()
    orderResult = { data: { ok: true, ref: 'WEB-7', total: 25000 }, error: null }
    rpc.mockImplementation(async (name, args) => {
        if (name === 'place_online_order') return orderResult
        return args.p_slug === 'fredmatic' ? { data: SHOP, error: null } : { data: null, error: null }
    })
})

const open = (slug) => render(
    <MemoryRouter initialEntries={[`/shop/${slug}`]}>
        <Routes><Route path="/shop/:slug" element={<Shop />} /></Routes>
    </MemoryRouter>
)
const orderCalls = () => rpc.mock.calls.filter((c) => c[0] === 'place_online_order')
async function addCaseAndOpenCart() {
    await screen.findByText('Phone Case')
    fireEvent.click(screen.getByLabelText('Add Phone Case to order'))
    fireEvent.click(await screen.findByText(/View order \(1\)/))
    await screen.findByText('Place order')
}

describe('public shop page', () => {
    it('shows products with photos, prices and stock, but never cost or quantities', async () => {
        open('fredmatic')
        expect(await screen.findByText('Fredmatic Shop')).toBeTruthy()
        expect(screen.getByAltText('Phone Case').getAttribute('src')).toBe('https://img.test/case.jpg')
        expect(screen.getByLabelText('Price UGX 25,000')).toBeTruthy()
        expect(screen.getByLabelText('Price From UGX 8,000')).toBeTruthy()
        expect(screen.getByLabelText('Sold out')).toBeTruthy()
        expect(screen.getAllByText('Few left').length).toBeGreaterThan(0)
    })

    it('uses a type photo on the tile when the product has none', async () => {
        open('fredmatic')
        await screen.findByText('Screen Guard')
        expect(screen.getByAltText('Screen Guard').getAttribute('src')).toBe('https://img.test/a15.jpg')
    })

    it('lets the customer pick a type and a model, and shows it in the order', async () => {
        open('fredmatic')
        await screen.findByText('Screen Guard')
        fireEvent.click(screen.getByLabelText('View Screen Guard'))
        fireEvent.click(await screen.findByText('iPhone 14'))
        expect(screen.getByText('UGX 18,000')).toBeTruthy()
        fireEvent.click(screen.getByText('Add to order'))
        fireEvent.click(await screen.findByText(/View order \(1\)/))
        expect(await screen.findByText('Ceramic – iPhone 14')).toBeTruthy()
    })

    it('places an order: sends only ids, quantities and contact details, then confirms', async () => {
        open('fredmatic')
        await addCaseAndOpenCart()
        fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Joan' } })
        fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '0701234567' } })
        fireEvent.click(screen.getByText('Place order'))
        expect(await screen.findByText('Order received')).toBeTruthy()
        expect(screen.getByText('WEB-7')).toBeTruthy()
        expect(orderCalls()).toHaveLength(1)
        expect(orderCalls()[0][1]).toEqual({
            p_slug: 'fredmatic', p_name: 'Joan', p_phone: '0701234567', p_note: '',
            p_items: [{ product_id: 'p1', variant_id: null, qty: 1 }],
        })
        const wa = screen.getByText('Also send it on WhatsApp').getAttribute('href')
        expect(decodeURIComponent(wa)).toContain('Order reference: WEB-7')
    })

    it('asks for a phone number before sending', async () => {
        open('fredmatic')
        await addCaseAndOpenCart()
        fireEvent.click(screen.getByText('Place order'))
        expect((await screen.findByRole('alert')).textContent).toContain('phone number')
        expect(orderCalls()).toHaveLength(0)
    })

    it('explains stock problems and fixes the order', async () => {
        orderResult = { data: { ok: false, error: 'stock', problems: [{ product_id: 'p1', variant_id: null, name: 'Phone Case', reason: 'stock', available: 0 }] }, error: null }
        open('fredmatic')
        await addCaseAndOpenCart()
        fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '0701234567' } })
        fireEvent.click(screen.getByText('Place order'))
        expect(await screen.findByText('Phone Case is sold out.')).toBeTruthy()
        fireEvent.click(screen.getByText('Update my order'))
        await waitFor(() => expect(screen.queryByText('Phone Case is sold out.')).toBeNull())
        expect(screen.getByText('Place order').disabled).toBe(true) // nothing left to order
    })

    it('falls back to WhatsApp if the order cannot be saved', async () => {
        orderResult = { data: null, error: { message: 'network' } }
        open('fredmatic')
        await addCaseAndOpenCart()
        fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '0701234567' } })
        fireEvent.click(screen.getByText('Place order'))
        const link = await screen.findByText('Send order on WhatsApp instead')
        expect(link.getAttribute('href')).toContain('https://wa.me/256740193837?text=')
    })

    it('searches', async () => {
        open('fredmatic')
        await screen.findByText('Phone Case')
        fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'guard' } })
        await waitFor(() => expect(screen.queryByText('Phone Case')).toBeNull())
        expect(screen.getByText('Screen Guard')).toBeTruthy()
    })

    it('shows a friendly page for an unknown or switched-off shop', async () => {
        open('nope')
        expect(await screen.findByText('This shop isn’t open')).toBeTruthy()
    })

    it('offers directions to the shop', async () => {
        open('fredmatic')
        const a = await screen.findByText('Get directions')
        expect(a.getAttribute('href')).toBe('https://maps.app.goo.gl/abc')
    })

    it('offers install when the browser allows it, and remembers a dismissal', async () => {
        open('fredmatic')
        await screen.findByText('Phone Case')
        expect(screen.queryByLabelText('Install this shop')).toBeNull()
        const prompt = vi.fn()
        const ev = new Event('beforeinstallprompt', { cancelable: true })
        ev.prompt = prompt
        ev.userChoice = Promise.resolve({ outcome: 'accepted' })
        act(() => { window.dispatchEvent(ev) })
        fireEvent.click(await screen.findByText('Install'))
        expect(prompt).toHaveBeenCalled()
        await waitFor(() => expect(screen.queryByLabelText('Install this shop')).toBeNull())
    })

    it('uses a manifest for this shop while the page is open', async () => {
        document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#1F6F5C">'
        URL.createObjectURL = vi.fn(() => 'blob:shop'); URL.revokeObjectURL = vi.fn()
        const { unmount } = open('fredmatic')
        await screen.findByText('Phone Case')
        expect(document.querySelector('link[rel="manifest"]').getAttribute('href')).toBe('blob:shop')
        unmount()
        expect(document.querySelector('link[rel="manifest"]').getAttribute('href')).toBe('/manifest.webmanifest')
    })
})
