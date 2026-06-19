/**
 * Step 0a — legacy-run `degraded` hint on PoDecisionTree.
 *
 * A trace-backed transfer tree and a breakdown-backed buy tree are the full drill-down → degraded
 * false. A trace-less rec (flat fallback) and a breakdown-less buy input (single effective leaf) are
 * the legacy fallbacks → degraded true. Display-only: the panel renders a "regenerate" hint.
 */

import { computeStockBreakdown, buildEffectiveInputs, normalizeAdvancedInputs } from '../planningV2'
import { rebalance } from '../rebalancer'
import { buildPoDecisionTree, buildRaisePoTree } from '../poDecisionNode'
import { planAction, type ActionInput } from '../actionPlanner'
import type { ParsedInputs, AdvancedRawInputs, EffectiveStockTrace, Recommendation } from '../types'

function transferScenario() {
  const inputs: ParsedInputs = {
    clusters: [
      { node_id: 'N1', node_name: 'Dest', cluster_id: 'C1' } as any,
      { node_id: 'N2', node_name: 'Src', cluster_id: 'C1' } as any,
    ],
    inventory: [
      { node_id: 'N1', sku: 'SKU-A', current_stock: '10' } as any,
      { node_id: 'N2', sku: 'SKU-A', current_stock: '500' } as any,
    ],
    norms: [
      { node_id: 'N1', sku: 'SKU-A', min_doh: '7' } as any,
      { node_id: 'N2', sku: 'SKU-A', min_doh: '7' } as any,
    ],
    forecast: [
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-01', forecast_qty: '10' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-02', forecast_qty: '10' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-03', forecast_qty: '10' } as any,
    ],
    leadTimes: [{ source_node_id: 'N2', dest_node_id: 'N1', lead_time_days: '2' } as any],
  }
  const raw: AdvancedRawInputs = { purchase_orders: [] }
  return { inputs, planning: normalizeAdvancedInputs(raw) }
}

describe('Step 0a — transfer tree degraded flag', () => {
  it('trace-backed rec → degraded false', () => {
    const { inputs, planning } = transferScenario()
    const breakdown = computeStockBreakdown(inputs, planning)
    const eff = buildEffectiveInputs(inputs, planning, breakdown)
    const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
    const rec = recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!
    expect(rec.engine_trace).toBeDefined()
    expect(buildPoDecisionTree({ rec }).degraded).toBe(false)
  })

  it('trace-less rec (flat fallback) → degraded true', () => {
    const legacyRec = {
      dest_node: 'N1', source_node: 'N2', sku: 'SKU-A', transfer_qty: 50,
      dest_current_stock: 10, source_current_stock: 500,
    } as unknown as Recommendation
    const tree = buildPoDecisionTree({ rec: legacyRec })
    expect(legacyRec.engine_trace).toBeUndefined()
    expect(tree.degraded).toBe(true)
    expect(tree.root.value).toBe(50)   // still value-preserving at the root
  })
})

describe('Step 0a — raise-PO tree degraded flag', () => {
  const buyInput: ActionInput = {
    band: 'below_norm', effectiveStock: 100, ssUnits: 50, normUnits: 400,
    normDoh: 30, avgDailyDemand: 10, nationalSufficient: false, openPoQty: 0,
    viableTransfer: false, reviewFreqDays: 7,
    transferCostPerUnit: 5, marginPerUnit: 20, vendorLeadDays: 7, transferLt: 3,
  }
  const action = planAction(buyInput)
  const effective: EffectiveStockTrace = {
    on_hand: 100, in_transit: 0, scheduled_po_inbound: 0, returns: 0, open_po_qty: 0, effective_stock: 100,
  }

  it('breakdown-backed buy input → degraded false', () => {
    expect(buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1', effective }).degraded).toBe(false)
  })

  it('breakdown-less buy input → degraded true', () => {
    const tree = buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1' })
    expect(tree.degraded).toBe(true)
    expect(tree.root.value).toBe(action.qty)   // still value-preserving at the root
  })
})
