/**
 * Loss-attribution waterfall (PRD §7.4).
 * Pure, deterministic — same pattern as lib/fulfillment.ts.
 *
 * Decomposes shortfall (below_ss + below_norm) positions into named drivers using the persisted
 * nodeStates and insights from the same run. No LLM, no history required.
 *
 * Computable drivers (current inputs):
 *   no_feasible_source  — rebalancer found no eligible surplus source
 *   vendor_unavailable  — lane closed via lane_overrides (surfaced as lane_unavailable insight)
 *   capacity_block      — sending or receiving node at capacity (warehouse_capacity_blocked insight)
 *   po_delay            — open PO exists but shortfall persists (PO not yet scheduled/received)
 *   residual            — shortfall with no named driver in current data
 *
 * Deferred drivers (need execution_outcomes history):
 *   forecast_error, promise_engine_loss
 */

import type { NodeStateRow, RebalanceException } from './types'

export type LossDriverType =
  | 'no_feasible_source'
  | 'vendor_unavailable'
  | 'capacity_block'
  | 'po_delay'
  | 'residual'

export interface LossAttributionDriver {
  type: LossDriverType
  label: string
  qty_lost: number
  value_at_risk: number
  pct_of_miss: number
  affected_sku_nodes: number
}

export interface LossAttributionResult {
  total_miss_qty: number
  total_risk_value: number
  drivers: LossAttributionDriver[]
  coverage_note: string
}

const DRIVER_LABELS: Record<LossDriverType, string> = {
  no_feasible_source: 'No feasible source',
  vendor_unavailable: 'Lane closed / vendor unavailable',
  capacity_block: 'Capacity block',
  po_delay: 'PO pending / not scheduled',
  residual: 'Other / unattributed',
}

// Priority order for the waterfall: first matching driver wins per (node, sku).
const WATERFALL: LossDriverType[] = [
  'no_feasible_source',
  'vendor_unavailable',
  'capacity_block',
  'po_delay',
  'residual',
]

export function computeLossAttribution(
  nodeStates: NodeStateRow[],
  insights: RebalanceException[],
): LossAttributionResult {
  const missNodes = nodeStates.filter(n => n.position === 'below_ss' || n.position === 'below_norm')

  const totalMissQty = missNodes.reduce((s, n) => s + (n.shortfall_qty || 0), 0)
  const totalRiskValue = missNodes.reduce((s, n) => s + (n.risk_value || 0), 0)

  if (missNodes.length === 0) {
    return {
      total_miss_qty: 0,
      total_risk_value: 0,
      drivers: [],
      coverage_note: 'No shortfalls detected in this run.',
    }
  }

  // Build driver key-sets from persisted insights.
  // insight.node for no_feasible_source = dest_node_id
  // insight.node for capacity_block / lane_unavailable = "source->dest" — extract dest.
  const keysByDriver: Record<string, Set<string>> = {
    no_feasible_source: new Set(),
    vendor_unavailable: new Set(),
    capacity_block: new Set(),
  }

  insights.forEach(ex => {
    const type = (ex.exception_type || ex.insight_type) as string
    const nodeRaw = ex.node || ''
    const dest = nodeRaw.includes('->') ? (nodeRaw.split('->')[1] ?? nodeRaw).trim() : nodeRaw
    const k = `${dest}__${ex.sku}`
    if (type === 'no_feasible_source') keysByDriver.no_feasible_source.add(k)
    else if (type === 'lane_unavailable') keysByDriver.vendor_unavailable.add(k)
    else if (type === 'warehouse_capacity_blocked') keysByDriver.capacity_block.add(k)
  })

  // Accumulate per driver.
  const buckets: Record<LossDriverType, { qty: number; value: number; count: number }> = {
    no_feasible_source: { qty: 0, value: 0, count: 0 },
    vendor_unavailable: { qty: 0, value: 0, count: 0 },
    capacity_block: { qty: 0, value: 0, count: 0 },
    po_delay: { qty: 0, value: 0, count: 0 },
    residual: { qty: 0, value: 0, count: 0 },
  }

  missNodes.forEach(n => {
    const k = `${n.node_id}__${n.sku}`
    const qty = n.shortfall_qty || 0
    const value = n.risk_value || 0

    // Assign the first matching driver in priority order.
    let driver: LossDriverType = 'residual'
    for (const d of WATERFALL) {
      if (d === 'residual') break
      if (d === 'po_delay') {
        if ((n.open_po_qty || 0) > 0) { driver = 'po_delay'; break }
      } else if (keysByDriver[d]?.has(k)) {
        driver = d; break
      }
    }

    buckets[driver].qty += qty
    buckets[driver].value += value
    buckets[driver].count++
  })

  const drivers: LossAttributionDriver[] = WATERFALL
    .filter(d => buckets[d].count > 0)
    .map(type => ({
      type,
      label: DRIVER_LABELS[type],
      qty_lost: Math.round(buckets[type].qty * 100) / 100,
      value_at_risk: Math.round(buckets[type].value * 100) / 100,
      pct_of_miss: totalMissQty > 0 ? Math.round((buckets[type].qty / totalMissQty) * 1000) / 10 : 0,
      affected_sku_nodes: buckets[type].count,
    }))

  return {
    total_miss_qty: Math.round(totalMissQty * 100) / 100,
    total_risk_value: Math.round(totalRiskValue * 100) / 100,
    drivers,
    coverage_note:
      'Partial coverage: no-source, lane-closed, capacity-block, and PO-pending drivers. Forecast-error requires execution_outcomes history (Phase 1).',
  }
}
