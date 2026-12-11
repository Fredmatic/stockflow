import { describe, it, expect } from 'vitest'
import {
  coverCreditSales,
  calcCommission,
  calcServiceProfit,
  calcSaleItemProfit,
  calcSaleProfit,
  summarizeServiceTickets,
  calcNetProfit,
  sumOwedBalance,
  allocateDebtPayment,
  summarizeCollections,
  sumCashSalesRevenue,
  sumCashSalesProfit,
} from './money'

describe('calcCommission', () => {
  it('takes a percentage of the amount', () => {
    expect(calcCommission(20000, 15)).toBe(3000)
  })

  it('rounds to the nearest whole UGX', () => {
    expect(calcCommission(10000, 33)).toBe(3300)
    expect(calcCommission(1000, 12.5)).toBe(125)
  })

  it('is zero when percentage is zero', () => {
    expect(calcCommission(50000, 0)).toBe(0)
  })

  it('treats missing/blank inputs as zero instead of throwing', () => {
    expect(calcCommission(undefined, 10)).toBe(0)
    expect(calcCommission(10000, undefined)).toBe(0)
    expect(calcCommission('', '')).toBe(0)
  })
})

describe('calcServiceProfit', () => {
  it('subtracts commission and supply cost from the amount charged', () => {
    expect(calcServiceProfit({ amount: 20000, commissionAmount: 3000, supplyCost: 2000 })).toBe(15000)
  })

  it('can go negative if costs exceed the amount charged', () => {
    expect(calcServiceProfit({ amount: 5000, commissionAmount: 3000, supplyCost: 4000 })).toBe(-2000)
  })

  it('defaults missing fields to zero', () => {
    expect(calcServiceProfit({ amount: 10000 })).toBe(10000)
  })
})

describe('calcSaleItemProfit', () => {
  it('multiplies quantity by the margin per unit', () => {
    expect(calcSaleItemProfit({ quantity: 3, unit_price: 5000, unit_cost: 3000 })).toBe(6000)
  })

  it('handles a single unit', () => {
    expect(calcSaleItemProfit({ quantity: 1, unit_price: 5000, unit_cost: 3000 })).toBe(2000)
  })

  it('handles zero cost (pure profit)', () => {
    expect(calcSaleItemProfit({ quantity: 2, unit_price: 1000, unit_cost: 0 })).toBe(2000)
  })
})

describe('calcSaleProfit', () => {
  it('sums profit across every line item in a sale', () => {
    const items = [
      { quantity: 2, unit_price: 5000, unit_cost: 3000 }, // 4000
      { quantity: 1, unit_price: 10000, unit_cost: 7000 }, // 3000
    ]
    expect(calcSaleProfit(items)).toBe(7000)
  })

  it('returns 0 for an empty or missing item list', () => {
    expect(calcSaleProfit([])).toBe(0)
    expect(calcSaleProfit(undefined)).toBe(0)
  })
})

describe('summarizeServiceTickets', () => {
  it('aggregates revenue, commission, supply cost, profit, and count', () => {
    const tickets = [
      { amount: 20000, commission_amount: 3000, supply_cost: 2000 }, // profit 15000
      { amount: 15000, commission_amount: 1500, supply_cost: 0 }, // profit 13500
    ]
    const totals = summarizeServiceTickets(tickets)
    expect(totals).toEqual({
      revenue: 35000,
      commission: 4500,
      supply: 2000,
      profit: 28500,
      count: 2,
    })
  })

  it('returns all zeros for an empty list', () => {
    expect(summarizeServiceTickets([])).toEqual({
      revenue: 0, commission: 0, supply: 0, profit: 0, count: 0,
    })
  })

  it('handles a missing/null list without throwing', () => {
    expect(summarizeServiceTickets(undefined).count).toBe(0)
  })
})

describe('calcNetProfit', () => {
  it('subtracts expenses from gross profit', () => {
    expect(calcNetProfit({ grossProfit: 100000, totalExpenses: 40000 })).toBe(60000)
  })

  it('can be negative when expenses exceed profit', () => {
    expect(calcNetProfit({ grossProfit: 10000, totalExpenses: 25000 })).toBe(-15000)
  })
})

describe('sumOwedBalance', () => {
  it('sums positive balances only', () => {
    const debtors = [{ balance: 5000 }, { balance: 3000 }]
    expect(sumOwedBalance(debtors)).toBe(8000)
  })

  it('ignores negative balances (credit, not debt) instead of subtracting them', () => {
    const debtors = [{ balance: 5000 }, { balance: -2000 }]
    expect(sumOwedBalance(debtors)).toBe(5000)
  })

  it('returns 0 for an empty list', () => {
    expect(sumOwedBalance([])).toBe(0)
  })
})

describe('allocateDebtPayment', () => {
  it('splits a payment into cost and profit using the sale cost ratio', () => {
    // sale of 10,000 that cost 6,000 → 60% cost
    const rows = allocateDebtPayment(5000, [{ sale_id: 's1', remaining: 10000, costRatio: 0.6 }])
    expect(rows).toEqual([{ sale_id: 's1', amount: 5000, cost_portion: 3000, profit_portion: 2000 }])
  })

  it('cost + profit always equals the amount paid', () => {
    const rows = allocateDebtPayment(3333, [{ sale_id: 's1', remaining: 10000, costRatio: 0.6 }])
    expect(rows[0].cost_portion + rows[0].profit_portion).toBe(3333)
  })

  it('pays the oldest sale first and carries over to the next', () => {
    const rows = allocateDebtPayment(12000, [
      { sale_id: 'old', remaining: 10000, costRatio: 0.5 },
      { sale_id: 'new', remaining: 8000, costRatio: 0.75 },
    ])
    expect(rows).toEqual([
      { sale_id: 'old', amount: 10000, cost_portion: 5000, profit_portion: 5000 },
      { sale_id: 'new', amount: 2000, cost_portion: 1500, profit_portion: 500 },
    ])
  })

  it('treats leftover (opening balance / overpayment) as pure principal', () => {
    const rows = allocateDebtPayment(7000, [{ sale_id: 's1', remaining: 5000, costRatio: 0.6 }])
    expect(rows[1]).toEqual({ sale_id: null, amount: 2000, cost_portion: 2000, profit_portion: 0 })
  })
})

describe('credit-sale accounting', () => {
  const items = [{ quantity: 1, unit_price: 10000, unit_cost: 6000 }]
  it('ignores credit sales until they are paid', () => {
    const sales = [
      { total_amount: 10000, is_credit: false, sale_items: items },
      { total_amount: 10000, is_credit: true, sale_items: items },
    ]
    expect(sumCashSalesRevenue(sales)).toBe(10000)
    expect(sumCashSalesProfit(sales)).toBe(4000)
  })

  it('sums collections and skips refund reversals (0/0)', () => {
    const r = summarizeCollections([
      { amount: 5000, cost_portion: 3000, profit_portion: 2000 },
      { amount: 10000, cost_portion: 0, profit_portion: 0 },
    ])
    expect(r).toEqual({ collected: 5000, cost: 3000, profit: 2000 })
  })
})


describe('coverCreditSales', () => {
  const L = (type, amount, sale_id, created_at, note = null, customer_id = 'c1') => ({ customer_id, type, amount, sale_id, created_at, note })
  it('pays oldest credit first, even with payments that have no sale link', () => {
    const ledger = [
      L('credit_sale', 100000, 'A', '2026-01-01'),
      L('credit_sale', 50000, 'B', '2026-01-02'),
      L('payment', 120000, null, '2026-01-03'), // old-style unlinked payment
    ]
    const m = coverCreditSales(ledger)
    expect(m.get('A')).toBe(100000)
    expect(m.get('B')).toBe(20000)
  })
  it('counts opening balance first and ignores refunded sales and refund rows', () => {
    const ledger = [
      L('credit_sale', 30000, null, '2026-01-01', 'Opening balance'),
      L('credit_sale', 50000, 'A', '2026-01-02'),
      L('credit_sale', 40000, 'R', '2026-01-03'),
      L('payment', 60000, null, '2026-01-04'),
      L('payment', 40000, 'R', '2026-01-05', 'Refund · reversed'),
    ]
    const m = coverCreditSales(ledger, new Set(['R']))
    expect(m.get('A')).toBe(30000)
    expect(m.has('R')).toBe(false)
  })
  it('keeps customers separate', () => {
    const ledger = [
      L('credit_sale', 10000, 'A', '2026-01-01', null, 'c1'),
      L('credit_sale', 10000, 'B', '2026-01-01', null, 'c2'),
      L('payment', 10000, null, '2026-01-02', null, 'c2'),
    ]
    const m = coverCreditSales(ledger)
    expect(m.get('A')).toBe(0)
    expect(m.get('B')).toBe(10000)
  })
})