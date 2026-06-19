/**
 * Step 1 (X-Ray 5B) — recompute guardrails (the STOP gate).
 *
 * The MANDATORY identity: with corrections = [], the recomputed wedge equals the engine number
 * (rec.transfer_qty / action.qty), bit-for-bit, off the persisted engine_trace / ActionInput. Plus the
 * correction-driven re-runs STEP 2 logs (down-corrected forecast shrinks the wedge; the §8.3 fat-finger
 * drops the PO to 0).
 */

import {
  recomputeRaisePo, recomputeTransferWedge, isRecomputableLeaf, roleOf,
} from '../recompute'
import { computeStockBreakdown, buildEffectiveInputs, normalizeAdvancedInputs } from '../planningV2'
import { rebalance } from '../rebalancer'
import { planAction, type ActionInput } from '../actionPlanner'
import type { ParsedInputs, AdvancedRawInputs, Recommendation } from '../types'

function transferRec(): Recommendation {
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
  const raw: AdvancedRawInputs = {
    purchase_orders: [{ po_id: 'PO-1', node_id: 'N1', sku: 'SKU-A', qty: '20', status: 'scheduled', appointment_date: '2026-06-02' } as any],
  }
  const planning = normalizeAdvancedInputs(raw)
  const breakdown = computeStockBreakdown(inputs, planning)
  const eff = buildEffectiveInputs(inputs, planning, breakdown)
  const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
  return recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!
}

describe('recomputeTransferWedge — MANDATORY identity + corrections', () => {
  const rec = transferRec()
  const destEntity = 'N1@SKU-A'
  const srcEntity = 'N2@SKU-A'

  it('rec carries a trace and a non-trivial transfer_qty', () => {
    expect(rec.engine_trace).toBeDefined()
    expect(rec.transfer_qty).toBe(60)
  })

  it('MANDATORY: corrections=[] reproduces rec.transfer_qty exactly', () => {
    expect(recomputeTransferWedge(rec, [])).toBe(rec.transfer_qty)
  })

  it('correcting the dest forecast UP raises the shortfall → raises the transfer', () => {
    const higher = recomputeTransferWedge(rec, [{ leaf_id: `${destEntity}:avg_daily_demand`, new_value: 20 }])
    expect(higher).toBeGreaterThan(rec.transfer_qty)
  })

  it('correcting the dest on-hand UP (more stock) shrinks the shortfall → shrinks the transfer', () => {
    const lower = recomputeTransferWedge(rec, [{ leaf_id: `${destEntity}:on_hand`, new_value: 200 }])
    expect(lower).toBeLessThan(rec.transfer_qty)
  })

  it('source surplus binds the clamp: correcting source on-hand below the shortfall caps the transfer', () => {
    // Source has no forecast → source_avg_daily 0 → source_surplus = source_effective. Dropping it to
    // 40 (< shortfall 60) makes surplus the binding term: clamp(10, min(60, 40)) = 40.
    const capped = recomputeTransferWedge(rec, [{ leaf_id: `${srcEntity}:on_hand`, new_value: 40 }])
    expect(capped).toBe(40)
    expect(capped).toBeLessThan(rec.transfer_qty)
  })

  it('an unknown leaf id is ignored — still the engine number', () => {
    expect(recomputeTransferWedge(rec, [{ leaf_id: 'NOPE@SKU-A:foo', new_value: 9999 }])).toBe(rec.transfer_qty)
  })

  it('a trace-less (legacy) rec returns the value-preserving engine number, corrections notwithstanding', () => {
    const legacy = { dest_node: 'N1', source_node: 'N2', sku: 'SKU-A', transfer_qty: 42 } as unknown as Recommendation
    expect(recomputeTransferWedge(legacy, [{ leaf_id: `${destEntity}:avg_daily_demand`, new_value: 1 }])).toBe(42)
  })
})

describe('recomputeRaisePo — MANDATORY identity + corrections', () => {
  // below_norm, no viable transfer → raise_po. S = orderUpToLevel(30,7,10) = 370; PO = 370−100−0 = 270.
  const buyInput: ActionInput = {
    band: 'below_norm', effectiveStock: 100, ssUnits: 50, normUnits: 400,
    normDoh: 30, avgDailyDemand: 10, nationalSufficient: false, openPoQty: 0,
    viableTransfer: false, reviewFreqDays: 7,
    transferCostPerUnit: 5, marginPerUnit: 20, vendorLeadDays: 7, transferLt: 3,
  }
  const action = planAction(buyInput)
  const entity = 'LKO@SKU-1'

  it('the action is raise_po', () => {
    expect(action.action).toBe('raise_po')
    expect(action.qty).toBe(270)
  })

  it('MANDATORY: corrections=[] reproduces action.qty exactly', () => {
    expect(recomputeRaisePo(buyInput, [])).toBe(action.qty)
  })

  it('§8.3 fat-finger: correcting an inflated forecast down drops the PO to 0', () => {
    // avg 10 → 2: S = min((30+7)*2=74, 2*(30*2)=120) = 74; PO = max(0, 74−100−0) = 0.
    const corrected = recomputeRaisePo(buyInput, [{ leaf_id: `${entity}:avg_daily_demand`, new_value: 2 }])
    expect(corrected).toBe(0)
  })

  it('correcting open_po_qty up reduces the PO (no double-order)', () => {
    const corrected = recomputeRaisePo(buyInput, [{ leaf_id: `${entity}:open_po_qty`, new_value: 200 }])
    expect(corrected).toBe(70)   // max(0, 370 − 100 − 200)
  })

  it('correcting effective_stock up reduces the PO', () => {
    const corrected = recomputeRaisePo(buyInput, [{ leaf_id: `${entity}:effective_stock`, new_value: 350 }])
    expect(corrected).toBe(20)   // max(0, 370 − 350 − 0)
  })
})

describe('recompute leaf helpers', () => {
  it('roleOf reads the suffix after the final colon', () => {
    expect(roleOf('LKO@SKU-1:avg_daily_demand')).toBe('avg_daily_demand')
    expect(roleOf('config:min_transfer_qty')).toBe('min_transfer_qty')
  })

  it('isRecomputableLeaf gates the correction affordance per wedge kind', () => {
    expect(isRecomputableLeaf('transfer', 'N1@SKU-A:avg_daily_demand')).toBe(true)
    expect(isRecomputableLeaf('transfer', 'config:min_transfer_qty')).toBe(true)
    expect(isRecomputableLeaf('buy', 'LKO@SKU-1:review_freq_days')).toBe(true)
    expect(isRecomputableLeaf('buy', 'LKO@SKU-1:lead_time_days')).toBe(false) // buy side has no lead-time leaf
  })
})
