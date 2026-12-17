import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const SHOP = {
    name: 'Fredmatic Shop', tagline: 'Phones and accessories', location: 'Bwaise Kikuubo', phone: '0740193837',
    products: [
        { id: 'p1', name: 'Phone Case', category: 'Cases', image_url: 'https://img.test/case.jpg', has_variants: false, price: 25000, status: 'in_stock', variants: [] },
        { id: 'p4', name: 'Power Bank', category: 'Chargers', has_variants: false, price: 60000, status: 'low_stock', variants: [] },
        { id: 'p2', name: 'Old Charger', category: 'Chargers', has_variants: false, price: 10000, status: 'out_of_stock', variants: [] },
        {
            id: 'p3', name: 'Screen Guard', category: 'Cases', has_variants: true, price: 0, status: null,
            variants: [{ id: 'v1', name: 'Ceramic', price: 15000, status: 'in_stock' }, { id: 'v2', name: 'Glass', price: 8000, status: 'low_stock' }]
        },
    ],
}
const rpc = vi.fn(async (name, args) => (args.p_slug === 'fredmatic' ? { data: SHOP, error: null } : { data: null, error: null }))
vi.mock('../lib/supabase', () => ({ supabase: { rpc: (...a) => rpc(...a) } }))

import Shop from './Shop'

const open = (slug) => render(
    <MemoryRouter initialEntries={[`/shop/${slug}`]}>
        <Routes><Route path="/shop/:slug" element={<Shop />} /></Routes>
    </MemoryRouter>
)

describe('public shop page', () => {
    it('shows products with photos, prices and stock, but never cost or quantities', async () => {
        open('fredmatic')
        expect(await screen.findByText('Fredmatic Shop')).toBeTruthy()
        expect(screen.getByText('Phone Case')).toBeTruthy()
        expect(screen.getByAltText('Phone Case').getAttribute('src')).toBe('https://img.test/case.jpg')
        expect(screen.getByLabelText('Price UGX 25,000')).toBeTruthy()
        expect(screen.getByLabelText('Price From UGX 8,000')).toBeTruthy()
        expect(screen.getByLabelText('Sold out')).toBeTruthy()
        expect(screen.getByText('Few left')).toBeTruthy()
    })
    it('adds to the order and builds the WhatsApp link', async () => {
        open('fredmatic')
        await screen.findByText('Phone Case')
        fireEvent.click(screen.getByLabelText('Add Phone Case to order'))
        fireEvent.click(await screen.findByText(/View order \(1\)/))
        const link = await screen.findByText('Send order on WhatsApp')
        const href = link.getAttribute('href')
        expect(href).toContain('https://wa.me/256740193837?text=')
        expect(decodeURIComponent(href)).toContain('Phone Case')
    })
    it('opens a product, picks a type and adds that type', async () => {
        open('fredmatic')
        await screen.findByText('Screen Guard')
        fireEvent.click(screen.getByLabelText('View Screen Guard'))
        fireEvent.click(await screen.findByText('Glass'))
        fireEvent.click(screen.getByText('Add to order'))
        fireEvent.click(await screen.findByText(/View order \(1\)/))
        const href = (await screen.findByText('Send order on WhatsApp')).getAttribute('href')
        expect(decodeURIComponent(href)).toContain('Screen Guard (Glass)')
        expect(decodeURIComponent(href)).toContain('UGX 8,000')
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
})
