/**
 * Chunk 1 — engine trace + 4-leaf effective-stock breakdown (value-preservation).
 *
 * Guardrail: every intermediate the X-Ray transfer tree will read equals the number rebalance()
 * actually used. The four effective-stock leaves sum to the rec's stock; the clamp reconstructs
 * transfer_qty; projected_doh reconstructs from its leaves.
 */

import { computeStockBreakdown, buildEffectiveInputs, effectiveStockOf } from '../planningV2'
import { rebalance } from '../rebalancer'
import { normalizeAdvancedInputs } from '../planningV2'
import type { ParsedInputs, AdvancedRawInputs } from '../types'

/** Dest (N1) is short and holds a scheduled PO; source (N2) has ample surplus. Lane N2→N1, LT 2d. */
function scenario(): { inputs: ParsedInputs; planning: ReturnType<typeof normalizeAdvancedInputs> } {
  const inputs: ParsedInputs = {
    clusters: [
      { node_id: 'N1', node_name: 'Dest', cluster_id: 'C1', zone: 'Z1', tier: 'forward' } as any,
      { node_id: 'N2', node_name: 'Src', cluster_id: 'C1', zone: 'Z1', tier: 'deep' } as any,
    ],
    inventory: [
      { node_id: 'N1', sku: 'SKU-A', current_stock: '10' } as any,   // on-hand 10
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
    purchase_orders: [
      // scheduled PO at the DEST → folds into effective stock (10 on-hand + 20 = 30 effective).
      { po_id: 'PO-1', node_id: 'N1', sku: 'SKU-A', qty: '20', status: 'scheduled', appointment_date: '2026-06-02' } as any,
      // an OPEN PO at the dest → must NOT touch effective stock.
      { po_id: 'PO-2', node_id: 'N1', sku: 'SKU-A', qty: '99', status: 'open' } as any,
    ],
  }
  return { inputs, planning: normalizeAdvancedInputs(raw) }
}

describe('computeStockBreakdown — components sum to effective; open excluded', () => {
  const { inputs, planning } = scenario()
  const breakdown = computeStockBreakdown(inputs, planning)

  it('dest effective = on_hand + scheduled_po_inbound (open NOT included)', () => {
    const b = breakdown.get('N1__SKU-A')!
    expect(b.on_hand).toBe(10)
    expect(b.scheduled_po_inbound).toBe(20)
    expect(b.in_transit).toBe(0)
    expect(b.returns).toBe(0)
    expect(b.open_po_qty).toBe(99)            // tracked, but separate
    expect(effectiveStockOf(b)).toBe(30)      // 10 + 20; open's 99 excluded
  })

  it('buildEffectiveInputs inventory equals effectiveStockOf(breakdown) per key', () => {
    const eff = buildEffectiveInputs(inputs, planning, breakdown)
    const dest = eff.inventory.find(i => i.node_id === 'N1' && i.sku === 'SKU-A')!
    expect(Number(dest.current_stock)).toBe(30)
  })
})

describe('rebalance engine_trace — value preservation', () => {
  const { inputs, planning } = scenario()
  const breakdown = computeStockBreakdown(inputs, planning)
  const eff = buildEffectiveInputs(inputs, planning, breakdown)
  const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
  const rec = recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!

  it('produces the expected transfer rec', () => {
    expect(rec).toBeDefined()
    expect(rec.transfer_qty).toBe(60)        // clamp(10, shortfall 60, surplus 500)
    expect(rec.engine_trace).toBeDefined()
  })

  it('4-leaf effective leaves sum to the rec stock (dest and source)', () => {
    const t = rec.engine_trace!
    expect(t.dest_effective.on_hand).toBe(10)
    expect(t.dest_effective.scheduled_po_inbound).toBe(20)
    expect(t.dest_effective.effective_stock).toBe(rec.dest_current_stock)   // 30
    expect(t.source_effective.effective_stock).toBe(rec.source_current_stock) // 500
  })

  it('transfer_qty reconstructs from the persisted clamp inputs', () => {
    const t = rec.engine_trace!
    expect(Math.max(t.min_transfer_qty, Math.min(t.shortfall_qty, t.source_surplus))).toBe(rec.transfer_qty)
  })

  it('shortfall_qty and projected_doh reconstruct from their persisted leaves', () => {
    const t = rec.engine_trace!
    // projected_doh = (effective − avg_daily × lead_time) / avg_daily
    const reProj = (t.dest_effective.effective_stock - t.dest_avg_daily * t.projected_doh_lead_time) / t.dest_avg_daily
    expect(reProj).toBeCloseTo(t.projected_doh, 9)
    // shortfall_qty = ceil((norm_doh − projected_doh) × avg_daily)
    expect(Math.ceil((t.dest_norm_doh - t.projected_doh) * t.dest_avg_daily)).toBe(t.shortfall_qty)
  })

  it('projected_doh_lead_time is the dest-inbound LT used (here equals the only lane, 2d)', () => {
    expect(rec.engine_trace!.projected_doh_lead_time).toBe(2)
    expect(rec.engine_trace!.chosen_source_lead_time).toBe(2)
  })
})
