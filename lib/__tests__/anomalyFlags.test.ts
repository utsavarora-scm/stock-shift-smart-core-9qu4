/**
 * Step 3 (X-Ray 5B) — anomaly flags lit up on live run data.
 *
 * A censored-demand (node,sku) → its demand leaf carries a warn/block flag; a fat-finger forecast →
 * an outlier flag; the compact summary is stamped (persisted) onto the rec + NodeState and re-applied
 * to the demand leaf on reload (the override path) so it aggregates to the root.
 */

import { demandAnomalyFlags, stampDemandAnomalies } from '../anomalySummary'
import { buildForecastLeaf } from '../planningLeaves'
import { buildForecastOutlierContext } from '../forecastAnomalies'
import { computeStockBreakdown, buildEffectiveInputs, normalizeAdvancedInputs } from '../planningV2'
import { rebalance } from '../rebalancer'
import { computeFulfillment } from '../fulfillment'
import { buildPoDecisionTree } from '../poDecisionNode'
import { FLAGGED_CONFIDENCE_CAP } from '../metrics'
import type { ParsedInputs, AdvancedRawInputs } from '../types'

describe('demandAnomalyFlags + buildForecastLeaf — censored demand', () => {
  it('missing-SOH censored demand → block flag on the leaf (caps confidence)', () => {
    const flags = demandAnomalyFlags('N1', 'SKU-A', 5, 'missing_soh_window')
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({ kind: 'missing_window', severity: 'block' })

    const leaf = buildForecastLeaf('N1', 'SKU-A', { source_file: 'forecast.csv' }, 5, 'missing_soh_window')
    expect(leaf.trust.anomaly_flags.some(f => f.severity === 'block')).toBe(true)
    expect(leaf.trust.confidence).toBeLessThanOrEqual(FLAGGED_CONFIDENCE_CAP)
  })

  it('lost-sales censored demand → warn flag on the leaf', () => {
    const leaf = buildForecastLeaf('N1', 'SKU-A', { source_file: 'forecast.csv' }, 5, 'lost_sales_suspected')
    expect(leaf.trust.anomaly_flags.some(f => f.severity === 'warn')).toBe(true)
  })

  it('a clean leaf carries no anomaly flags', () => {
    expect(demandAnomalyFlags('N1', 'SKU-A', 5)).toHaveLength(0)
    const leaf = buildForecastLeaf('N1', 'SKU-A', { source_file: 'forecast.csv' }, 5)
    expect(leaf.trust.anomaly_flags).toHaveLength(0)
  })
})

/** Dest N1 forecast 40/day (fat finger) but trailing actuals only 10/day → 4× outlier. Source N2 ample. */
function fatFingerScenario() {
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
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-01', forecast_qty: '40' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-02', forecast_qty: '40' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-06-03', forecast_qty: '40' } as any,
      { node_id: 'N2', sku: 'SKU-A', date: '2026-06-01', forecast_qty: '10' } as any,
      { node_id: 'N2', sku: 'SKU-A', date: '2026-06-02', forecast_qty: '10' } as any,
      { node_id: 'N2', sku: 'SKU-A', date: '2026-06-03', forecast_qty: '10' } as any,
    ],
    leadTimes: [{ source_node_id: 'N2', dest_node_id: 'N1', lead_time_days: '2' } as any],
  }
  const raw: AdvancedRawInputs = {
    actuals: [
      { node_id: 'N1', sku: 'SKU-A', date: '2026-05-29', actual_qty: '10' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-05-30', actual_qty: '10' } as any,
      { node_id: 'N1', sku: 'SKU-A', date: '2026-05-31', actual_qty: '10' } as any,
    ],
  }
  return { inputs, planning: normalizeAdvancedInputs(raw) }
}

describe('fat-finger forecast → outlier flag', () => {
  const { inputs, planning } = fatFingerScenario()

  it('detectForecastOutlier (via demandAnomalyFlags) flags 4× the trailing actual', () => {
    const ctx = buildForecastOutlierContext(inputs, planning)
    const flags = demandAnomalyFlags('N1', 'SKU-A', 40, undefined, ctx)
    expect(flags.some(f => f.kind === 'outlier' && f.severity === 'warn')).toBe(true)
  })
})

describe('stampDemandAnomalies — persist on rec + NodeState, re-apply on reload', () => {
  const { inputs, planning } = fatFingerScenario()
  const breakdown = computeStockBreakdown(inputs, planning)
  const eff = buildEffectiveInputs(inputs, planning, breakdown)
  const { recommendations } = rebalance(eff, { stockBreakdown: breakdown })
  const { nodeStates } = computeFulfillment(eff, planning, recommendations, breakdown)

  stampDemandAnomalies(recommendations, nodeStates, inputs, planning)

  const rec = recommendations.find(r => r.dest_node === 'N1' && r.source_node === 'N2')!
  const ns = nodeStates.find(n => n.node_id === 'N1' && n.sku === 'SKU-A')!

  it('the rec carries the persisted outlier summary', () => {
    expect(rec.anomaly_flags?.some(f => f.kind === 'outlier')).toBe(true)
  })

  it('the NodeState carries the persisted outlier summary', () => {
    expect(ns.anomaly_flags?.some(f => f.kind === 'outlier')).toBe(true)
  })

  it('a clean source node gets no anomaly_flags field', () => {
    const srcNs = nodeStates.find(n => n.node_id === 'N2' && n.sku === 'SKU-A')
    // N2 is not under-stocked, so it may not be persisted at all; if it is, it must be clean.
    if (srcNs) expect(srcNs.anomaly_flags ?? []).toHaveLength(0)
  })

  it('reload path: tree built with the persisted flags carries them on the demand leaf and root', () => {
    const { root, nodes } = buildPoDecisionTree({ rec, destAnomalyFlags: rec.anomaly_flags })
    const demandLeaf = nodes['N1@SKU-A:avg_daily_demand']
    expect(demandLeaf.trust.anomaly_flags.some(f => f.kind === 'outlier')).toBe(true)
    expect(root.trust.anomaly_flags.some(f => f.kind === 'outlier')).toBe(true)   // aggregated up
    expect(root.value).toBe(rec.transfer_qty)                                     // still value-preserving
  })
})
