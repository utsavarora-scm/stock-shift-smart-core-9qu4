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
  transfer_shortfall_qty: {
    name: 'Shortfall Qty',
    formula_human: 'ceil((norm_doh − projected_doh) × avg_daily)',
    philosophy: 'The rebalancer transfer shortfall: units needed to lift projected (post-lead-time) cover back to the norm. Distinct from the buy-side shortfall (norm_units − stock), which ignores the lead-time projection.',
    assumptions: ['projected_doh already nets out the inbound lead time'],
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
    name: 'Order-Up-To Level',
    formula_human: 'min((norm_days + review_freq_days) × avg_daily, 2 × norm_units)',
    philosophy: 'Periodic-review replenishment target; capped at excess ceiling (2×norm) so a top-up never itself becomes excess.',
    assumptions: ['review_freq_days defaults to 7 when not configured'],
  },
  raise_po_qty: {
    name: 'Raise PO Qty',
    formula_human: 'max(0, order_up_to_level − effective_stock − open_po_qty)',
    philosophy: 'Net purchase toward the order-up-to level, net of an open PO already on the books — avoids double-ordering.',
    assumptions: ['open_po_qty = POs with status open (confirmed inbound already sits in effective_stock)'],
  },
  transfer_qty: {
    name: 'Transfer Qty',
    formula_human: 'clamp(min_transfer_qty, shortfall_qty, source_surplus)',
    philosophy: 'Move only what the destination is short, never more than the chosen source can spare without itself falling below norm.',
    assumptions: ['source surplus measured post-transfer; chosen by lead time then surplus'],
  },
}
