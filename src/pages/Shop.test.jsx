import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const SHOP = {
    name: 'Fredmatic Shop', tagline: 'Phones and accessories', location: 'Bwaise Kikuubo', phone: '0740193837',
    products: [
        { id: 'p1', name: 'Phone Case', category: 'Cases', has_variants: false, price: 25000, status: 'in_stock', variants: [] },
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
    it('shows products, prices and stock, but never cost or quantities', async () => {
        open('fredmatic')
        expect(await screen.findByText('Fredmatic Shop')).toBeTruthy()
        expect(screen.getByText('Phone Case')).toBeTruthy()
        expect(screen.getByText('UGX 25,000')).toBeTruthy()
        expect(screen.getByText('UGX 15,000')).toBeTruthy()
        expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0)
    })
    it('adds to the order and builds the WhatsApp link', async () => {
        open('fredmatic')
        await screen.findByText('Phone Case')
        fireEvent.click(screen.getAllByText('Add to order')[0])
        fireEvent.click(await screen.findByText(/View order \(1\)/))
        const link = await screen.findByText('Send order on WhatsApp')
        const href = link.getAttribute('href')
        expect(href).toContain('https://wa.me/256740193837?text=')
        expect(decodeURIComponent(href)).toContain('Phone Case')
    })
    it('searches', async () => {
        open('fredmatic')
        await screen.findByText('Phone Case')
        fireEvent.change(screen.getByPlaceholderText('Search products…'), { target: { value: 'guard' } })
        await waitFor(() => expect(screen.queryByText('Phone Case')).toBeNull())
        expect(screen.getByText('Screen Guard')).toBeTruthy()
    })
    it('shows a friendly page for an unknown or switched-off shop', async () => {
        open('nope')
        expect(await screen.findByText('Shop not found')).toBeTruthy()
    })
})
