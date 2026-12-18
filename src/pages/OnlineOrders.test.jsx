import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../lib/supabase', async () => await import('../test/mockSupabase.js'))
const auth = { current: null }
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.current }))

import OnlineOrders from './OnlineOrders'

const business = { id: 'b1', name: 'Fredmatic Shop', type: 'electronics', shop_enabled: true, settings: {} }
const order = (over = {}) => ({
  id: 'o1', order_no: 5, business_id: 'b1', customer_name: 'Joan', customer_phone: '0701234567', note: 'pickup tomorrow',
  status: 'new', total: 65000, created_at: new Date().toISOString(),
  online_order_items: [
    { id: 'i1', product_id: 'p1', variant_id: null, name: 'Phone Case', variant_label: null, quantity: 2, unit_price: 25000 },
    { id: 'i2', product_id: 'p2', variant_id: 'v1', name: 'Screen Guard', variant_label: 'Ceramic – A15', quantity: 1, unit_price: 15000 },
  ],
  ...over,
})
const setup = (orders, stock = []) => {
  auth.current = { business, activeStaff: { id: 's1', name: 'Fred', role: 'owner' } }
  globalThis.__tables = { online_orders: orders, product_stock: stock, products: [] }
  globalThis.__writes = []
  return render(<MemoryRouter><OnlineOrders /></MemoryRouter>)
}

beforeEach(() => { globalThis.__tables = {}; globalThis.__writes = [] })

describe('Online orders page', () => {
  it('lists new orders with customer, items, note and total', async () => {
    setup([order()])
    expect(await screen.findByText('WEB-5')).toBeTruthy()
    expect(screen.getByText('Joan')).toBeTruthy()
    expect(screen.getByText(/pickup tomorrow/)).toBeTruthy()
    expect(screen.getByText(/2 × Phone Case/)).toBeTruthy()
    expect(screen.getByText(/Screen Guard \(Ceramic – A15\)/)).toBeTruthy()
    expect(screen.getByText('UGX 65,000')).toBeTruthy()
    expect(screen.getByText('Mark as sold')).toBeTruthy()
  })

  it('warns when stock has dropped since the order was placed', async () => {
    setup([order()], [
      { product_id: 'p1', variant_id: null, quantity_on_hand: 1 },
      { product_id: 'p2', variant_id: 'v1', quantity_on_hand: 0 },
    ])
    expect(await screen.findByText('Only 1 in stock now')).toBeTruthy()
    expect(screen.getByText('Out of stock now')).toBeTruthy()
  })

  it('links to WhatsApp and call for the customer', async () => {
    setup([order()])
    const wa = await screen.findByText('WhatsApp customer')
    expect(wa.getAttribute('href')).toContain('https://wa.me/256701234567?text=')
    expect(screen.getByText('Call').getAttribute('href')).toBe('tel:0701234567')
  })

  it('cancels an order with a reason', async () => {
    setup([order()])
    vi.spyOn(window, 'prompt').mockReturnValue('Customer changed mind')
    fireEvent.click(await screen.findByText('Cancel order'))
    await waitFor(() => expect(globalThis.__writes.length).toBeGreaterThan(0))
    const w = globalThis.__writes[0]
    expect(w.table).toBe('online_orders')
    expect(w.args[0]).toMatchObject({ status: 'cancelled', cancel_reason: 'Customer changed mind' })
  })

  it('shows sold orders under the Sold tab, without action buttons', async () => {
    setup([order({ status: 'sold' })])
    fireEvent.click(await screen.findByText(/^Sold/))
    expect(await screen.findByText('WEB-5')).toBeTruthy()
    expect(screen.queryByText('Mark as sold')).toBeNull()
  })

  it('tells the owner when the shop is switched off', async () => {
    auth.current = { business: { ...business, shop_enabled: false }, activeStaff: { id: 's1', role: 'owner' } }
    globalThis.__tables = { online_orders: [], product_stock: [], products: [] }
    render(<MemoryRouter><OnlineOrders /></MemoryRouter>)
    expect(await screen.findByText(/switched off/)).toBeTruthy()
  })

  it('blocks selling a line with no price, and lets you set the price', async () => {
    const o = order({ online_order_items: [{ id: 'i1', product_id: 'p1', variant_id: null, name: 'Phone Case', variant_label: null, quantity: 1, unit_price: 0 }], total: 0 })
    setup([o])
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { })
    expect(await screen.findByText('No selling price')).toBeTruthy()
    fireEvent.click(screen.getByText('Mark as sold'))
    expect(alertSpy).toHaveBeenCalled()
    expect(globalThis.__writes).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('Price per item for Phone Case'), { target: { value: '25000' } })
    fireEvent.click(screen.getByText('Save price'))
    await waitFor(() => expect(globalThis.__writes.length).toBeGreaterThan(0))
    expect(globalThis.__writes[0]).toMatchObject({ table: 'online_order_items' })
    expect(globalThis.__writes[0].args[0]).toMatchObject({ unit_price: 25000 })
  })

  it('warns when an item is below its cost', async () => {
    const o = order({ online_order_items: [{ id: 'i1', product_id: 'p1', variant_id: null, name: 'Phone Case', variant_label: null, quantity: 2, unit_price: 3000 }], total: 6000 })
    setup([o], [{ product_id: 'p1', variant_id: null, quantity_on_hand: 9, cost_price: 5000 }])
    expect(await screen.findByText(/Below cost: loses UGX 4,000/)).toBeTruthy()
  })
})
