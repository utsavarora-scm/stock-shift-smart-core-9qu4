/**
 * Step 1 (X-Ray 5B) — recompute guardrails for the two wedge numbers (the STOP gate).
 *
 * These are the live "correct a leaf and re-run" kernel behind the two-way audit (§7.7 / §8.3). They
 * reuse the EXACT engine formulas (orderUpToLevel / topUpQty / clampTransferQty / transferShortfallQty
 * from metrics.ts) — never a parallel derivation — and read every base value from the persisted
 * engine_trace (transfer) or ActionInput (buy). With corrections = [] the recomputed wedge is therefore
 * bit-identical to the engine number (action.qty / rec.transfer_qty) — the MANDATORY identity that
 * recompute.test.ts enforces. If that identity could not hold, the rest of 5B does not start.
 *
 * A correction overrides one leaf by its X-Ray leaf id ({node}@{sku}:{role} or config:{role}); the
 * chain is then re-folded from the (possibly overridden) leaves up to the wedge.
 */

import type { Recommendation } from './types'
import type { ActionInput } from './actionPlanner'
import { clampTransferQty, orderUpToLevel, topUpQty, transferShortfallQty } from './metrics'

/** A single leaf override: the leaf's X-Ray id + its corrected value. (Subset of InputCorrection.) */
export interface LeafCorrection {
  leaf_id: string
  new_value: number | string
}

/** Roles the transfer recompute folds back in (dest + source share role names; the id disambiguates). */
export const RECOMPUTABLE_TRANSFER_ROLES = new Set([
  'on_hand', 'in_transit', 'scheduled_po_inbound', 'returns',
  'avg_daily_demand', 'lead_time_days', 'norm_doh', 'min_transfer_qty',
])

/** Roles the buy-side recompute folds back in. */
export const RECOMPUTABLE_RAISE_PO_ROLES = new Set([
  'avg_daily_demand', 'norm_doh', 'review_freq_days', 'open_po_qty', 'effective_stock',
])

/** The role is the suffix after the final ':' (e.g. "LKO@SKU-1:avg_daily_demand" → "avg_daily_demand"). */
export function roleOf(leafId: string): string {
  const i = leafId.lastIndexOf(':')
  return i >= 0 ? leafId.slice(i + 1) : leafId
}

/** Whether a leaf can be corrected and re-run for a given wedge kind (drives the STEP-2 UI affordance). */
export function isRecomputableLeaf(kind: 'transfer' | 'buy', leafId: string): boolean {
  const set = kind === 'transfer' ? RECOMPUTABLE_TRANSFER_ROLES : RECOMPUTABLE_RAISE_PO_ROLES
  return set.has(roleOf(leafId))
}

function num(v: number | string): number {
  return typeof v === 'number' ? v : Number(v)
}

/**
 * Buy-side raise_po qty = topUpQty(orderUpToLevel(norm_doh, review, avg_daily), effective_stock,
 * open_po_qty). With corrections = [] this is exactly action.qty for a raise_po. Component-level
 * effective-stock leaves are not individually recomputed here (the scalar effective_stock is the
 * correctable buy-side stock leaf); the forecast/norm/review/open-PO leaves are.
 */
export function recomputeRaisePo(input: ActionInput, corrections: LeafCorrection[] = []): number {
  let { avgDailyDemand, normDoh, reviewFreqDays, openPoQty, effectiveStock } = input
  for (const c of corrections) {
    const v = num(c.new_value)
    switch (roleOf(c.leaf_id)) {
      case 'avg_daily_demand': avgDailyDemand = v; break
      case 'norm_doh': normDoh = v; break
      case 'review_freq_days': reviewFreqDays = v; break
      case 'open_po_qty': openPoQty = v; break
      case 'effective_stock': effectiveStock = v; break
      default: break // a leaf this kernel does not fold (e.g. an effective component) — left unchanged
    }
  }
  const S = orderUpToLevel(normDoh, reviewFreqDays, avgDailyDemand)
  return topUpQty(S, effectiveStock, openPoQty)
}

/**
 * Transfer wedge = clamp(min_transfer_qty, shortfall_qty, source_surplus), re-folded from the persisted
 * engine_trace leaves. With corrections = [] every intermediate reconstructs to the trace value
 * (proven by engineTrace/transferTree value-preservation), so the result is exactly rec.transfer_qty.
 * A trace-less (legacy) rec cannot be re-run → the value-preserving engine number is returned as-is.
 */
export function recomputeTransferWedge(rec: Recommendation, corrections: LeafCorrection[] = []): number {
  const t = rec.engine_trace
  if (!t) return rec.transfer_qty

  const destEntity = `${rec.dest_node}@${rec.sku}`
  const sourceEntity = `${rec.source_node}@${rec.sku}`

  // Base leaf values keyed by the SAME ids buildRealTransferTree emits.
  const base: Record<string, number> = {
    [`${destEntity}:on_hand`]: t.dest_effective.on_hand,
    [`${destEntity}:in_transit`]: t.dest_effective.in_transit,
    [`${destEntity}:scheduled_po_inbound`]: t.dest_effective.scheduled_po_inbound,
    [`${destEntity}:returns`]: t.dest_effective.returns,
    [`${destEntity}:avg_daily_demand`]: t.dest_avg_daily,
    [`${destEntity}:lead_time_days`]: t.projected_doh_lead_time,
    [`${destEntity}:norm_doh`]: t.dest_norm_doh,
    [`${sourceEntity}:on_hand`]: t.source_effective.on_hand,
    [`${sourceEntity}:in_transit`]: t.source_effective.in_transit,
    [`${sourceEntity}:scheduled_po_inbound`]: t.source_effective.scheduled_po_inbound,
    [`${sourceEntity}:returns`]: t.source_effective.returns,
    [`${sourceEntity}:avg_daily_demand`]: t.source_avg_daily,
    [`${sourceEntity}:norm_doh`]: t.source_norm_doh,
    'config:min_transfer_qty': t.min_transfer_qty,
  }
  for (const c of corrections) {
    if (Object.prototype.hasOwnProperty.call(base, c.leaf_id)) base[c.leaf_id] = num(c.new_value)
  }

  // Destination chain → shortfall_qty.
  const destEff = base[`${destEntity}:on_hand`] + base[`${destEntity}:in_transit`]
    + base[`${destEntity}:scheduled_po_inbound`] + base[`${destEntity}:returns`]
  const destAvg = base[`${destEntity}:avg_daily_demand`]
  const leadTime = base[`${destEntity}:lead_time_days`]
  const destNorm = base[`${destEntity}:norm_doh`]
  // projected_doh = (effective − avg_daily × lead_time) / avg_daily. No demand ⇒ no shortfall (also
  // guards a divide-by-zero if a planner corrects demand to 0).
  const projectedDoh = destAvg > 0 ? (destEff - destAvg * leadTime) / destAvg : Infinity
  const shortfall = destAvg > 0 ? transferShortfallQty(destNorm, projectedDoh, destAvg) : 0

  // Source chain → source_surplus.
  const srcEff = base[`${sourceEntity}:on_hand`] + base[`${sourceEntity}:in_transit`]
    + base[`${sourceEntity}:scheduled_po_inbound`] + base[`${sourceEntity}:returns`]
  const srcSurplus = srcEff - base[`${sourceEntity}:avg_daily_demand`] * base[`${sourceEntity}:norm_doh`]

  return clampTransferQty(base['config:min_transfer_qty'], shortfall, srcSurplus)
}
