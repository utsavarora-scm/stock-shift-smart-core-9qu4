export interface FormulaRegistryEntry {
  name: string
  formula_human: string
  philosophy: string
  assumptions: string[]
}

export const FORMULA_REGISTRY: Record<string, FormulaRegistryEntry> = {
  projected_doh: {
    name: 'Projected Days on Hand',
    formula_human: '(stock − avg_daily × lead_time) / avg_daily',
    philosophy: 'Cover remaining after waiting out the replenishment lead time — the real DOH a planner faces, not the instantaneous snapshot.',
    assumptions: ['lead_time ≥ 1 day minimum'],
  },
  doh: {
    name: 'Days on Hand',
    formula_human: 'stock / avg_daily',
    philosophy: 'Instantaneous cover ignoring lag — for excess detection, not replenishment decisions.',
    assumptions: [],
  },
  norm_units: {
    name: 'Norm Units',
    formula_human: 'norm_doh × avg_daily',
    philosophy: 'Target stock level (ROP = norm). Norm already bakes in a safety buffer; SS is a separate, stricter floor.',
    assumptions: ['norm_doh ≥ 0'],
  },
  shortfall_qty: {
    name: 'Shortfall Qty',
    formula_human: 'max(0, norm_units − stock)',
    philosophy: 'Units below the norm target that must be covered by a transfer or PO.',
    assumptions: [],
  },
  surplus_qty: {
    name: 'Surplus Qty',
    formula_human: 'stock − norm_units',
    philosophy: 'Stock above norm; negative = shortfall. Both visible here (uncapped) — uncapped surplus is not compensation.',
    assumptions: [],
  },
  effective_stock: {
    name: 'Effective Stock',
    formula_human: 'on_hand + in_transit + scheduled_po_inbound + returns',
    philosophy: 'The supply a planner can actually count on — on-hand plus confirmed inbound (in-transit transfers + scheduled/in-transit POs) plus the returns adjustment. Open POs are NOT confirmed and are excluded (they feed the buy signal instead).',
    assumptions: ['scheduled_po_inbound = POs with status ∈ {scheduled, in_transit}', 'open POs excluded — counted once, in open_po_qty'],
  },
  source_surplus: {
    name: 'Source Surplus',
    formula_human: 'source_effective_stock − source_avg_daily × source_norm_doh',
    philosophy: 'How much the chosen source can spare without itself dropping below its own norm cover — the ceiling on what a transfer may pull.',
    assumptions: ['measured on effective stock', 'negative = no surplus (source rejected upstream)'],
  },
  availability_pct: {
    name: 'Availability %',
    formula_human: 'min(100, stock / norm_units × 100)',
    philosophy: 'Capped at SKU level before rollup so over-coverage in one SKU cannot mask shortfall in another.',
    assumptions: ['target > 0; returns 100 when target ≤ 0'],
  },
  order_up_to_level: {
    name: 'Order-Up-To Level S',
    formula_human: 'min((norm_days + review_freq_days) × avg_daily, 2 × norm_units)',
    philosophy: 'Periodic-review replenishment target; capped at excess ceiling (2×norm) so a top-up never itself becomes excess.',
    assumptions: ['review_freq_days defaults to 7 when not configured'],
  },
  top_up_qty: {
    name: 'Top-Up Qty',
    formula_human: 'max(0, S − effective_stock − open_po_qty)',
    philosophy: 'Net purchase toward S, net of an open PO — avoids double-ordering.',
    assumptions: [],
  },
  transfer_qty: {
    name: 'Transfer Qty',
    formula_human: 'clamp(min_transfer_qty, shortfall_qty, source_surplus)',
    philosophy: 'Move only what the destination is short, never more than the chosen source can spare without itself falling below norm.',
    assumptions: ['source surplus measured post-transfer; chosen by lead time then surplus'],
  },
}
