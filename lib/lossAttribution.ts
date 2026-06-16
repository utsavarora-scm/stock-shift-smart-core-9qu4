/**
 * Loss-attribution waterfall (PRD §7.4) — decision-centric taxonomy.
 * Pure, deterministic — same pattern as lib/fulfillment.ts.
 *
 * ADDITIVE model: a single shortfall node can contribute to multiple drivers simultaneously.
 *
 * Procurement decomposition (per node-SKU):
 *   schedule_pending  = min(shortfall, open_po_qty)          — what the existing PO covers
 *   buy_required      = max(0, shortfall − scheduled)        — remaining gap, only when national
 *                       stock is insufficient (buying more isn't wasteful)
 *
 * Transfer is independent of buy/schedule. It represents what the rebalancing engine can move
 * internally. The supply chain may still choose to buy if national surplus criteria isn't met.
 *
 * capacity_blocked and structural absorb any unaddressed residual (shortfall not covered by
 * schedule or buy) where no actionable transfer rec exists.
 *
 * Percentages are each driver's share of total shortfall and may sum to > 100% because
 * transfer_feasible can coexist with schedule_pending and buy_required.
 */

import type { NodeStateRow, RebalanceException } from './types'

export type LossDriverType =
  | 'transfer_feasible'
  | 'buy_required'
  | 'schedule_pending'
  | 'capacity_blocked'
  | 'structural'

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

export const DRIVER_LABELS: Record<LossDriverType, string> = {
  transfer_feasible: 'Transfer available — act now',
  buy_required: 'Buy required — raise PO for remaining gap',
  schedule_pending: 'Inbound pending — schedule appointment',
  capacity_blocked: 'Blocked — capacity / lane constraint',
  structural: 'Structural shortfall — no action path',
}

const DISPLAY_ORDER: LossDriverType[] = [
  'transfer_feasible',
  'schedule_pending',
  'buy_required',
  'capacity_blocked',
  'structural',
]

export function computeLossAttribution(
  nodeStates: NodeStateRow[],
  insights: RebalanceException[],
  recommendations: any[] = [],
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

  // Build lookup sets from insights and recommendations.
  const capacityBlockedKeys = new Set<string>()
  insights.forEach(ex => {
    const type = (ex.exception_type || ex.insight_type) as string
    const nodeRaw = ex.node || ''
    const dest = nodeRaw.includes('->') ? (nodeRaw.split('->')[1] ?? nodeRaw).trim() : nodeRaw
    const k = `${dest}__${ex.sku}`
    if (type === 'warehouse_capacity_blocked' || type === 'lane_unavailable') capacityBlockedKeys.add(k)
  })

  const recKeys = new Set<string>(recommendations.map((r: any) => `${r.dest_node}__${r.sku}`))

  const buckets: Record<LossDriverType, { qty: number; value: number; count: number }> = {
    transfer_feasible: { qty: 0, value: 0, count: 0 },
    buy_required: { qty: 0, value: 0, count: 0 },
    schedule_pending: { qty: 0, value: 0, count: 0 },
    capacity_blocked: { qty: 0, value: 0, count: 0 },
    structural: { qty: 0, value: 0, count: 0 },
  }

  missNodes.forEach(n => {
    const k = `${n.node_id}__${n.sku}`
    const shortfall = n.shortfall_qty || 0
    if (shortfall <= 0) return

    const openPoQty = n.open_po_qty || 0
    const hasRec = recKeys.has(k)
    const hasCapBlock = capacityBlockedKeys.has(k)
    // national_excess: national stock ≥ 2× national norm — suppress buy signal (buying would be wasteful).
    // Uses the same 2× threshold as the excess-band classifier, not the 1.5× action-planner threshold.
    const natExcess = Boolean(n.national_excess)
    const value = n.risk_value || 0

    // Procurement decomposition (complementary — sum ≤ shortfall per node):
    //   schedule covers what the existing inbound PO can deliver.
    //   remaining gap = shortfall − scheduled, addressed by transfer OR buy (or both).
    const schedQty = openPoQty > 0 ? Math.min(shortfall, openPoQty) : 0
    const remainingGap = Math.max(0, shortfall - schedQty)

    // Buy required: remaining gap when national stock is not in excess (buying isn't wasteful).
    const buyQty = !natExcess ? remainingGap : 0
    // Unaddressed: remaining gap when national IS in excess (can't buy; depends on transfer or structural).
    const unaddressed = natExcess ? remainingGap : 0

    // Transfer: independent rebalancing signal covering the same remaining gap.
    // Coexists with buy/schedule — supply chain may still buy if national surplus criteria isn't met.
    if (hasRec && remainingGap > 0) {
      buckets['transfer_feasible'].qty += remainingGap
      buckets['transfer_feasible'].value += value * (remainingGap / shortfall)
      buckets['transfer_feasible'].count++
    }

    // Schedule pending: existing inbound PO covers part/all of the shortfall.
    if (schedQty > 0) {
      buckets['schedule_pending'].qty += schedQty
      buckets['schedule_pending'].value += value * (schedQty / shortfall)
      buckets['schedule_pending'].count++
    }

    // Buy required: remaining gap after schedule, only when national stock is not in excess.
    if (buyQty > 0) {
      buckets['buy_required'].qty += buyQty
      buckets['buy_required'].value += value * (buyQty / shortfall)
      buckets['buy_required'].count++
    }

    // Unaddressed remainder (national IS in excess — can't buy, no rec, or cap block):
    if (unaddressed > 0) {
      if (hasCapBlock) {
        // Capacity constraint prevents receiving — the block must be lifted first.
        buckets['capacity_blocked'].qty += unaddressed
        buckets['capacity_blocked'].value += value * (unaddressed / shortfall)
        buckets['capacity_blocked'].count++
      } else if (!hasRec) {
        // National has excess but no rec was generated and no block — structural gap.
        buckets['structural'].qty += unaddressed
        buckets['structural'].value += value * (unaddressed / shortfall)
        buckets['structural'].count++
      }
      // If hasRec: the transfer rec covers this unaddressed portion — already counted above.
    }
  })

  const drivers: LossAttributionDriver[] = DISPLAY_ORDER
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
    coverage_note: 'Schedule = what the existing PO delivers; Buy = remaining gap when national stock is below 2× norm (excess at 2× suppresses buy). Transfer is an independent rebalancing signal and may coexist with buy/schedule — percentages can sum to > 100%.',
  }
}
