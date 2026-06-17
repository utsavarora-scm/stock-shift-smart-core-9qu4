/**
 * Step 4 — override reason-code taxonomy (X-Ray Vision §7.7 learning-loop capture half).
 *
 * When a planner overrides or drops a PO/transfer recommendation, WHY they did it is captured as a
 * structured code from this table — not free text. Where a code corresponds to correcting a specific
 * Step-3 ValueNode leaf, `leaf_role` ties the override back to that leaf's trust signal (so adherence
 * analysis can later say "planners override `avg_daily_demand` X% of the time").
 *
 * `leaf_role` is documentary: the actual corrected leaf id travels per-correction on InputCorrection.
 * Roles map to the leaves built in lib/poDecisionNode.ts. Some judgment codes have no leaf.
 *
 * This module has NO engine/types imports — it is a leaf dependency (lib/types.ts imports the type
 * from here, one-way) so the capture path stays free of rebalancer/metrics code.
 */

export type OverrideReasonCode =
  | 'forecast_too_high'
  | 'forecast_too_low'
  | 'on_hand_inaccurate'
  | 'lead_time_wrong'
  | 'safety_stock_wrong'
  | 'on_order_mismatch'
  | 'business_judgment'
  | 'capacity_constraint'
  | 'downstream_signal'
  | 'other'

export interface OverrideReasonDef {
  code: OverrideReasonCode
  label: string
  description: string
  /** Step-3 ValueNode leaf role this code corrects, when one exists (else the code is pure judgment). */
  leaf_role?: string
}

export const OVERRIDE_REASON_CODES: Record<OverrideReasonCode, OverrideReasonDef> = {
  forecast_too_high: {
    code: 'forecast_too_high',
    label: 'Forecast too high',
    description: 'The demand forecast overstates true demand — the recommendation is oversized.',
    leaf_role: 'avg_daily_demand',
  },
  forecast_too_low: {
    code: 'forecast_too_low',
    label: 'Forecast too low',
    description: 'The demand forecast understates true demand — the recommendation is undersized or missed.',
    leaf_role: 'avg_daily_demand',
  },
  on_hand_inaccurate: {
    code: 'on_hand_inaccurate',
    label: 'On-hand inaccurate',
    description: 'The on-hand stock figure does not match reality (also applies to source on-hand / effective stock).',
    leaf_role: 'dest_on_hand',
  },
  lead_time_wrong: {
    code: 'lead_time_wrong',
    label: 'Lead time wrong',
    description: 'The lead time used for the chosen source is inaccurate.',
    leaf_role: 'lead_time_days',
  },
  safety_stock_wrong: {
    code: 'safety_stock_wrong',
    label: 'Safety stock wrong',
    description: 'The holding norm / safety stock target is wrong. No dedicated SS leaf exists in the PO tree yet — judgment on the norm input.',
  },
  on_order_mismatch: {
    code: 'on_order_mismatch',
    label: 'On-order mismatch',
    description: 'Open PO / in-transit quantity does not match what is actually on order.',
    leaf_role: 'open_po_qty',
  },
  business_judgment: {
    code: 'business_judgment',
    label: 'Business judgment',
    description: 'Planner overrides on business judgment not reducible to a single corrected input.',
  },
  capacity_constraint: {
    code: 'capacity_constraint',
    label: 'Capacity constraint',
    description: 'A warehouse / lane / handling capacity constraint not modelled by the engine blocks the action.',
  },
  downstream_signal: {
    code: 'downstream_signal',
    label: 'Downstream signal',
    description: 'A downstream / external signal (promo, supply, channel) the engine cannot see changes the call.',
  },
  other: {
    code: 'other',
    label: 'Other',
    description: 'None of the above — see the free-text note.',
  },
}

export function isOverrideReasonCode(x: unknown): x is OverrideReasonCode {
  return typeof x === 'string' && Object.prototype.hasOwnProperty.call(OVERRIDE_REASON_CODES, x)
}
