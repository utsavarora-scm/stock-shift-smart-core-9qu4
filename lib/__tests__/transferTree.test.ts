/**
 * Chunk 2 — PART A: transfer-tree real drill-down, value-preservation.
 *
 * The tree mirrors the rebalancer chain that produced transfer_qty and reads EVERY intermediate from
 * the persisted engine_trace, so each node's `value` is the exact number rebalance() used — never a
 * second derivation. These tests are the value-preservation guardrail for every new intermediate.
 */

import { computeStockBreakdown, buildEffectiveInputs, normalizeAdvancedInputs } from '../planningV2'
import { rebalance } from '../rebalancer'
import { buildPoDecisionTree } from '../poDecisionNode'
import type { ParsedInputs, AdvancedRawInputs } from '../types'

/** Dest N1 short (on-hand 10 + scheduled-PO 20 = 30 effective, daily 10, norm 7, LT 2);
 *  source N2 ample surplus (500). Lane N2→N1. rebalance yields one transfer rec N2→N1. */
function scenario(): { inputs: ParsedInputs; planning: ReturnType<typeof normalizeAdvancedInputs> } {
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
    purchase_orders: [
      { po_id: 'PO-1', node_id: 'N1', sku: 'SKU-A', qty: '20', status: 'scheduled', appointment_date: '2026-06-02' } as any,
    ],
  }
  return { inputs, planning: normalizeAdvancedInputs(raw) }
}

describe('transfer tree — value-preservation off engine_trace (Chunk 2)', () => {
  const { inputs, planning } = scenario()
  const breakdown = computeStockBreakdown(inputs, planning)
  const eff = buildEffectiveInputs(inputs, planning, breakdown)
  const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
  const rec = recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!
  const t = rec.engine_trace!
  const { root, nodes } = buildPoDecisionTree({ rec })

  const destEntity = 'N1@SKU-A'
  const srcEntity = 'N2@SKU-A'
  const byId = (id: string) => { const n = nodes[id]; expect(n).toBeDefined(); return n }
  const v = (id: string) => byId(id).value as number
  const EFF_ROLES = ['on_hand', 'in_transit', 'scheduled_po_inbound', 'returns'] as const

  it('a real engine_trace drives the real (not flat) tree', () => {
    expect(rec.engine_trace).toBeDefined()
    expect(root.id).toBe(`${destEntity}:transfer_qty`)
  })

  it('root transfer_qty === rec.transfer_qty (engine output, passed through)', () => {
    expect(root.value).toBe(rec.transfer_qty)        // 60
  })

  it('every intermediate node.value === the engine_trace value', () => {
    expect(v('config:min_transfer_qty')).toBe(t.min_transfer_qty)
    expect(v(`${destEntity}:shortfall_qty`)).toBe(t.shortfall_qty)
    expect(v(`${destEntity}:projected_doh`)).toBe(t.projected_doh)
    expect(v(`${destEntity}:norm_doh`)).toBe(t.dest_norm_doh)
    expect(v(`${destEntity}:avg_daily_demand`)).toBe(t.dest_avg_daily)
    expect(v(`${destEntity}:lead_time_days`)).toBe(t.projected_doh_lead_time)
    expect(v(`${srcEntity}:source_surplus`)).toBe(t.source_surplus)
    expect(v(`${srcEntity}:avg_daily_demand`)).toBe(t.source_avg_daily)
    expect(v(`${srcEntity}:norm_doh`)).toBe(t.source_norm_doh)
  })

  it('root clamp reconstructs from its three child node values', () => {
    const clamped = Math.max(v('config:min_transfer_qty'), Math.min(v(`${destEntity}:shortfall_qty`), v(`${srcEntity}:source_surplus`)))
    expect(clamped).toBe(root.value)
  })

  it('dest effective_stock === trace effective and rec stock; its 4 leaves sum to it', () => {
    const effNode = byId(`${destEntity}:effective_stock`)
    expect(effNode.value).toBe(t.dest_effective.effective_stock)
    expect(effNode.value).toBe(rec.dest_current_stock)                       // 30
    const sum = EFF_ROLES.reduce((s, role) => s + v(`${destEntity}:${role}`), 0)
    expect(sum).toBe(t.dest_effective.effective_stock)
  })

  it('source effective_stock === trace effective and rec stock; its 4 leaves sum to it', () => {
    const effNode = byId(`${srcEntity}:effective_stock`)
    expect(effNode.value).toBe(t.source_effective.effective_stock)
    expect(effNode.value).toBe(rec.source_current_stock)                     // 500
    const sum = EFF_ROLES.reduce((s, role) => s + v(`${srcEntity}:${role}`), 0)
    expect(sum).toBe(t.source_effective.effective_stock)
  })

  it('shortfall_qty reconstructs from projected_doh, norm_doh, avg_daily (rebalancer formula)', () => {
    expect(Math.ceil((v(`${destEntity}:norm_doh`) - v(`${destEntity}:projected_doh`)) * v(`${destEntity}:avg_daily_demand`)))
      .toBe(v(`${destEntity}:shortfall_qty`))
  })

  it('projected_doh reconstructs from dest effective, avg_daily, lead_time', () => {
    const effv = v(`${destEntity}:effective_stock`)
    const avg = v(`${destEntity}:avg_daily_demand`)
    const lt = v(`${destEntity}:lead_time_days`)
    expect((effv - avg * lt) / avg).toBeCloseTo(v(`${destEntity}:projected_doh`), 9)
  })

  it('source_surplus reconstructs from source effective, avg_daily, norm_doh', () => {
    expect(v(`${srcEntity}:effective_stock`) - v(`${srcEntity}:avg_daily_demand`) * v(`${srcEntity}:norm_doh`))
      .toBe(v(`${srcEntity}:source_surplus`))
  })

  it('Destination/Source labels disambiguate the on-hand + effective leaves', () => {
    expect(byId(`${destEntity}:effective_stock`).label).toBe('Destination Effective Stock')
    expect(byId(`${srcEntity}:effective_stock`).label).toBe('Source Effective Stock')
    expect(byId(`${destEntity}:on_hand`).label).toBe('Destination On Hand')
    expect(byId(`${srcEntity}:on_hand`).label).toBe('Source On Hand')
  })

  it('lead-time leaf is honestly real (not "0 days, real") and ≥ 1 for an emitted rec', () => {
    const lt = byId(`${destEntity}:lead_time_days`)
    expect(lt.provenance?.is_default).toBeFalsy()
    expect(lt.trust.completeness).toBe('real')
    expect(lt.value as number).toBeGreaterThanOrEqual(1)
  })

  it('every input ref resolves (the recursion the panel performs)', () => {
    for (const n of Object.values(nodes)) {
      for (const ref of n.inputs ?? []) expect(nodes[ref.node_id]).toBeDefined()
    }
  })
})
