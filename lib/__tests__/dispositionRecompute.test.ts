/**
 * Step 2 (X-Ray 5B) — disposition logging carries the corrected re-run.
 *
 * A DispositionRecord built from a single leaf correction must record system_value (the engine number,
 * passed through) AND recomputed_value, where recomputed_value === recompute(input, [that correction])
 * (the STEP-1 kernel). This is the lib-level guarantee behind the panel's two-way audit.
 */

import { buildDispositionRecord } from '../overrideCapture'
import { recomputeRaisePo, recomputeTransferWedge, roleOf } from '../recompute'
import { planAction, type ActionInput } from '../actionPlanner'
import { computeStockBreakdown, buildEffectiveInputs, normalizeAdvancedInputs } from '../planningV2'
import { rebalance } from '../rebalancer'
import type { ParsedInputs, AdvancedRawInputs, InputCorrection, Recommendation } from '../types'

describe('disposition + recompute — buy side (raise_po)', () => {
  const input: ActionInput = {
    band: 'below_norm', effectiveStock: 100, ssUnits: 50, normUnits: 400,
    normDoh: 30, avgDailyDemand: 10, nationalSufficient: false, openPoQty: 0,
    viableTransfer: false, reviewFreqDays: 7,
    transferCostPerUnit: 5, marginPerUnit: 20, vendorLeadDays: 7, transferLt: 3,
  }
  const action = planAction(input)
  const entity = 'LKO@SKU-1'

  it('logs system_value + recomputed_value; recomputed_value === recompute(input, [correction])', () => {
    // Fat-finger the forecast down 10 → 2; recompute drops the PO 270 → 0.
    const correction: InputCorrection = {
      leaf_id: `${entity}:avg_daily_demand`, role: roleOf(`${entity}:avg_daily_demand`),
      old_value: input.avgDailyDemand, new_value: 2,
    }
    const recomputed = recomputeRaisePo(input, [{ leaf_id: correction.leaf_id, new_value: correction.new_value }])

    const record = buildDispositionRecord({
      run_id: 'run-1', recommendation_id: `${entity}:raise_po`, sku: 'SKU-1', node: 'LKO',
      system_value: action.qty,
      disposition: 'overridden', override_value: recomputed,
      reason_code: 'forecast_too_high',
      input_corrections: [correction], recomputed_value: recomputed,
    })

    expect(record.system_value).toBe(action.qty)                 // 270 — engine number, passed through
    expect(record.recomputed_value).toBe(recomputed)             // 0 — the corrected re-run
    expect(record.recomputed_value).toBe(recomputeRaisePo(input, [{ leaf_id: correction.leaf_id, new_value: correction.new_value }]))
    expect(record.input_corrections).toHaveLength(1)
    expect(record.input_corrections![0].leaf_id).toBe(`${entity}:avg_daily_demand`)
    expect(record.recomputed_value).not.toBe(record.system_value)
  })
})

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
  const planning = normalizeAdvancedInputs({} as AdvancedRawInputs)
  const breakdown = computeStockBreakdown(inputs, planning)
  const eff = buildEffectiveInputs(inputs, planning, breakdown)
  const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
  return recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!
}

describe('disposition + recompute — transfer side', () => {
  const rec = transferRec()
  const destEntity = 'N1@SKU-A'

  it('logs system_value + recomputed_value; recomputed_value === recomputeTransferWedge(rec, [correction])', () => {
    const correction: InputCorrection = {
      leaf_id: `${destEntity}:on_hand`, role: roleOf(`${destEntity}:on_hand`),
      old_value: rec.engine_trace!.dest_effective.on_hand, new_value: 300,
    }
    const recomputed = recomputeTransferWedge(rec, [{ leaf_id: correction.leaf_id, new_value: correction.new_value }])

    const record = buildDispositionRecord({
      run_id: rec.run_id || 'run-1', recommendation_id: rec._id || 'rec-1', sku: rec.sku, node: rec.dest_node,
      system_value: rec.transfer_qty,
      disposition: 'overridden', override_value: recomputed,
      reason_code: 'on_hand_inaccurate',
      input_corrections: [correction], recomputed_value: recomputed,
    })

    expect(record.system_value).toBe(rec.transfer_qty)
    expect(record.recomputed_value).toBe(recomputed)
    expect(record.recomputed_value).toBe(recomputeTransferWedge(rec, [{ leaf_id: correction.leaf_id, new_value: correction.new_value }]))
    expect(record.input_corrections![0].leaf_id).toBe(`${destEntity}:on_hand`)
    expect(record.recomputed_value).toBeLessThan(record.system_value)   // more on-hand → smaller transfer
  })
})
