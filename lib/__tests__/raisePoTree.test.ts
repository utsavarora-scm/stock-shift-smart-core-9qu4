/**
 * Chunk 4 — PART B: buy-side Raise PO tree, value-preservation.
 *
 * root === action.qty (engine passthrough); norm_units / order_up_to_level recompute via the SAME
 * metrics calls planAction used (no drift); the effective 4-leaf node sums to input.effectiveStock;
 * absent optional sources read 'defaulted' (honest), still value-preserving; every buy-side
 * formula_human variable resolves to a drillable node.
 */

import { buildRaisePoTree } from '../poDecisionNode'
import { planAction, type ActionInput } from '../actionPlanner'
import { normUnits, orderUpToLevel } from '../metrics'
import type { EffectiveStockTrace } from '../types'

// below_norm, no viable transfer → remediation path 4 → raise_po.
// S = orderUpToLevel(30,7,10) = min((30+7)*10, 2*300) = 370; raise = max(0, 370 − 100 − 0) = 270.
const buyInput: ActionInput = {
  band: 'below_norm', effectiveStock: 100, ssUnits: 50, normUnits: 400,
  normDoh: 30, avgDailyDemand: 10, nationalSufficient: false, openPoQty: 0,
  viableTransfer: false, reviewFreqDays: 7,
  transferCostPerUnit: 5, marginPerUnit: 20, vendorLeadDays: 7, transferLt: 3,
}

// effective_stock decomposition whose total equals input.effectiveStock (100), as persisted on NodeState.
const effective: EffectiveStockTrace = {
  on_hand: 100, in_transit: 0, scheduled_po_inbound: 0, returns: 0, open_po_qty: 0, effective_stock: 100,
}

describe('raise-PO tree — value preservation (Chunk 4)', () => {
  const action = planAction(buyInput)
  const entity = 'LKO@SKU-1'
  const { root, nodes } = buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1', effective })
  const byId = (id: string) => { const n = nodes[id]; expect(n).toBeDefined(); return n }
  const v = (id: string) => byId(id).value as number
  const EFF_ROLES = ['on_hand', 'in_transit', 'scheduled_po_inbound', 'returns'] as const

  it('action is raise_po and root === action.qty', () => {
    expect(action.action).toBe('raise_po')
    expect(root.value).toBe(action.qty)          // 270
    expect(root.id).toBe(`${entity}:raise_po`)
  })

  it('norm_units === normUnits(normDoh, avg_daily) and drills to norm_days + avg_daily', () => {
    expect(v(`${entity}:norm_units`)).toBe(normUnits(buyInput.normDoh, buyInput.avgDailyDemand))   // 300
    expect(v(`${entity}:norm_doh`)).toBe(buyInput.normDoh)                                          // Norm Days leaf
    expect(byId(`${entity}:norm_doh`).label).toBe('Norm Days')
  })

  it('order_up_to_level === orderUpToLevel(...) and names norm_days/review/avg_daily/norm_units', () => {
    expect(v(`${entity}:order_up_to_level`)).toBe(orderUpToLevel(buyInput.normDoh, buyInput.reviewFreqDays, buyInput.avgDailyDemand)) // 370
    const roles = byId(`${entity}:order_up_to_level`).inputs!.map(r => r.role).sort()
    expect(roles).toEqual(['avg_daily', 'norm_days', 'norm_units', 'review_freq_days'])
  })

  it('effective 4-leaf node sums to input.effectiveStock (no drift)', () => {
    const eff = byId(`${entity}:effective_stock`)
    expect(eff.value).toBe(buyInput.effectiveStock)               // 100
    expect(EFF_ROLES.reduce((s, r) => s + v(`${entity}:${r}`), 0)).toBe(buyInput.effectiveStock)
  })

  it('root reconstructs: max(0, order_up_to_level − effective_stock − open_po_qty)', () => {
    const re = Math.max(0, v(`${entity}:order_up_to_level`) - v(`${entity}:effective_stock`) - v(`${entity}:open_po_qty`))
    expect(re).toBe(root.value)
  })

  it('every input ref resolves (panel recursion) — closes item 6 for the buy side', () => {
    for (const n of Object.values(nodes))
      for (const ref of n.inputs ?? []) expect(nodes[ref.node_id]).toBeDefined()
  })
})

describe('raise-PO tree — source-presence honesty (Chunk 4 / Chunk-3 gap #3)', () => {
  const action = planAction(buyInput)
  const entity = 'LKO@SKU-1'

  it('absent optional sources → "defaulted"; on_hand "real"; value-preserving', () => {
    const present = { in_transit: false, scheduled_po_inbound: false, returns: false }
    const { nodes } = buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1', effective, sourcesPresent: present })
    expect(nodes[`${entity}:on_hand`].trust.completeness).toBe('real')
    for (const role of ['in_transit', 'scheduled_po_inbound', 'returns'])
      expect(nodes[`${entity}:${role}`].trust.completeness).toBe('defaulted')
    const sum = ['on_hand', 'in_transit', 'scheduled_po_inbound', 'returns'].reduce((s, r) => s + (nodes[`${entity}:${r}`].value as number), 0)
    expect(sum).toBe(buyInput.effectiveStock)
  })

  it('legacy NodeState without a breakdown → single value-preserving effective leaf', () => {
    const { nodes } = buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1' }) // no effective
    expect(nodes[`${entity}:effective_stock`].value).toBe(buyInput.effectiveStock)
  })
})
