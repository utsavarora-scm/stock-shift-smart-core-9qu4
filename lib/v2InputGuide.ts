export interface CsvTemplate {
  name: string
  filename: string
  headers: string[]
  sampleRows: string[][]
}

export const V2_CSV_TEMPLATES: CsvTemplate[] = [
  {
    name: 'Purchase Orders',
    filename: 'purchase_orders.csv',
    headers: ['po_id', 'node_id', 'sku', 'qty', 'status', 'appointment_date', 'raised_date', 'vendor_id', 'expedite_eligible', 'expedite_lead_days', 'expedite_cost_per_unit'],
    sampleRows: [
      ['PO-1001', 'N05', 'SKU-A1001', '500', 'scheduled', '2026-05-10', '2026-05-01', 'VEND-01', 'true', '2', '12'],
      ['PO-1002', 'N08', 'SKU-B2050', '250', 'in_transit', '2026-05-12', '2026-05-02', '', '', '', ''],
      ['PO-1003', 'N03', 'SKU-A1001', '400', 'open', '', '2026-06-10', 'VEND-01', '', '', ''],
      ['PO-1004', 'N09', 'SKU-B2050', '150', 'received', '2026-04-28', '2026-04-15', 'VEND-02', '', '', ''],
    ],
  },
  {
    name: 'In-Transit Transfers',
    filename: 'in_transit_transfers.csv',
    headers: ['transfer_id', 'source_node_id', 'dest_node_id', 'sku', 'qty', 'expected_arrival_date', 'status', 'linked_plan_line_uid'],
    sampleRows: [
      ['TR-9001', 'N01', 'N05', 'SKU-A1001', '120', '2026-05-08', 'in_transit', ''],
      ['TR-9002', '', 'N08', 'SKU-B2050', '75', '2026-05-09', '', 'pln_abc123'],
    ],
  },
  {
    name: 'Adjustment Assumptions',
    filename: 'adjustment_assumptions.csv',
    headers: ['scope_type', 'node_id', 'sku', 'category', 'return_pct', 'cancellation_pct', 'return_qty', 'cancellation_qty', 'start_date', 'end_date'],
    sampleRows: [
      ['global', '', '', '', '2', '1', '', '', '', ''],
      ['node_sku', 'N05', 'SKU-A1001', '', '', '', '40', '15', '2026-05-06', '2026-05-12'],
    ],
  },
  {
    name: 'SKU Economics',
    filename: 'sku_economics.csv',
    headers: ['sku', 'category', 'asp', 'margin_pct', 'pack_size', 'moq', 'vendor_id', 'vendor_lead_days', 'vendor_cost_per_unit'],
    sampleRows: [
      ['SKU-A1001', 'electronics', '200', '18', '10', '100', 'VEND-01', '7', '145'],
      ['SKU-B2050', 'home', '120', '', '', '', 'VEND-02', '', ''],
    ],
  },
  {
    name: 'SKU Master',
    filename: 'sku_master.csv',
    headers: ['sku', 'bu', 'vertical', 'category', 'seller_type', 'seller_id', 'brand', 'description'],
    sampleRows: [
      ['SKU-A1001', 'Electronics', 'Mobiles', 'smartphones', 'FBF', 'SLR-001', 'Acme', 'Acme 5G Smartphone 128GB'],
      ['SKU-B2050', 'Home', 'Kitchen', 'cookware', 'Marketplace', 'SLR-114', 'HomeCo', 'Non-stick Frying Pan 24cm'],
    ],
  },
  {
    name: 'Safety Stock',
    filename: 'safety_stock.csv',
    headers: ['node_id', 'sku', 'safety_stock_days'],
    sampleRows: [
      ['N05', 'SKU-A1001', '3'],
      ['N08', 'SKU-B2050', '4'],
    ],
  },
  {
    name: 'Warehouse Capacity',
    filename: 'warehouse_capacity.csv',
    headers: ['node_id', 'date', 'outbound_capacity_units', 'inbound_capacity_units'],
    sampleRows: [
      ['N01', '2026-05-07', '10000', '8000'],
      ['N05', '2026-05-09', '', '5000'],
    ],
  },
  {
    name: 'Category Mix Constraints',
    filename: 'category_mix_constraints.csv',
    headers: ['node_id', 'period_type', 'period_start', 'category', 'direction', 'min_pct', 'max_pct', 'max_units'],
    sampleRows: [
      ['N01', 'daily', '2026-05-07', 'electronics', 'outbound', '', '30', '4000'],
      ['N05', 'weekly', '2026-05-06', 'home', 'inbound', '10', '45', ''],
    ],
  },
  {
    name: 'Lane Overrides',
    filename: 'lane_overrides.csv',
    headers: ['source_node_id', 'dest_node_id', 'cost_per_unit', 'lane_capacity_units', 'is_closed', 'lead_time_days_override'],
    sampleRows: [
      ['N01', 'N05', '6', '3000', 'false', '2'],
      ['N03', 'N12', '', '', 'true', ''],
    ],
  },
  {
    name: 'Execution Outcomes',
    filename: 'execution_outcomes.csv',
    headers: ['plan_line_uid', 'external_transfer_id', 'actual_dispatch_date', 'actual_arrival_date', 'executed_qty', 'received_qty', 'dest_stockout_flag', 'source_stockout_flag', 'excess_qty_after_7d', 'actual_gmv_protected', 'notes'],
    sampleRows: [
      ['pln_abc123', 'TR-9002', '2026-05-07', '2026-05-09', '75', '75', 'false', 'false', '5', '15000', 'Arrived on time'],
    ],
  },
  {
    name: 'Actuals',
    filename: 'actuals.csv',
    headers: ['node_id', 'sku', 'date', 'actual_qty'],
    sampleRows: [
      ['N001', 'SKU-A100', '2026-06-15', '92'],
      ['N002', 'SKU-A100', '2026-06-15', '70'],
    ],
  },
]

export const V2_INPUT_GUIDE = `# V2 Advanced Input Upload Guide

The five core CSVs remain mandatory: cluster definition, inventory snapshot, holding norms, demand forecast, and lead times. Every V2 file is optional. If an optional file is missing, the core rebalancer still works and the related advanced feature is skipped.

Blank numeric fields mean "unknown/not provided", not zero, except where this guide explicitly defines a default. Validation uses three levels:

- error: the row cannot be used.
- warning: the row is usable but a calculation is degraded.
- insight: a business issue should be visible to the planner.

## purchase_orders.csv

One unified PO ledger (replaces the old scheduled_pos.csv + open_pos.csv split). The **status** column — not which file a PO is in — decides how each PO is used, so every PO is counted in exactly one place:

- **open** (or created): NOT in effective stock. Feeds the buy signal as open_po_qty (the subtracted term) and lets the Action Center offer Schedule Appointment when an open PO would cover the norm.
- **scheduled** / **in_transit**: confirmed inbound → counted as effective stock (the "scheduled PO inbound" component).
- **received** (or closed / completed): already in on-hand → excluded from all recommendations, but retained in the ledger for analytics (lead-time variability, order frequency, MOQ/AOQ).
- **cancelled**: excluded.
- **expired**: an open PO that has lapsed → excluded from planning exactly like cancelled, but kept as a distinct status for vendor-reliability analytics. Set explicitly, or auto-derived from expiry_date (see below).

A single SKU×node may hold many POs across statuses at once — that is normal; one status per PO means no double-count.

Required columns when uploaded: po_id, node_id, sku, qty, status.

Optional columns: appointment_date, raised_date, expiry_date, vendor_id, expedite_eligible, expedite_lead_days, expedite_cost_per_unit.

Fallbacks:

- **Status is required.** A blank or unrecognized status REJECTS the row with a validation error (no silent default).
- **expiry_date** applies to **open** POs only: an open PO whose expiry_date is before the run date auto-expires (status → expired) and stops feeding open_po_qty / Schedule Appointment. scheduled / in_transit / received POs are never auto-expired. Blank expiry_date = no expiry.
- appointment_date is optional; it is used to time confirmed inbound against a recommendation's arrival date.
- Blank vendor_id still allows the PO to count, but vendor metadata cannot be linked.
- Blank expedite_eligible is treated as false. If false, expedite lead days and cost are ignored.
- If expedite_eligible is true but expedite_lead_days is blank, no expedite alternative is created and a data-quality insight is raised.
- If expedite_eligible is true but expedite_cost_per_unit is blank, the expedite option is feasible but net-benefit is unavailable.

## in_transit_transfers.csv

Required columns when uploaded: transfer_id, dest_node_id, sku, qty, expected_arrival_date.

Optional columns: source_node_id, status, linked_plan_line_uid.

Fallbacks:

- source_node_id is recommended but not required to count inbound supply at the destination.
- Blank status is treated as in_transit.
- linked_plan_line_uid is optional and is used only to credit execution back to a previously selected optimized plan line.
- Matching is exact by plan_line_uid across persisted optimized plan lines. There is no fuzzy match by SKU, quantity, or date.
- If linked_plan_line_uid cannot be matched, the transfer still counts as inbound supply, is marked unlinked/unmatched, and does not update recommendation outcome metrics.

## adjustment_assumptions.csv

Columns: scope_type, node_id, sku, category, return_pct, cancellation_pct, return_qty, cancellation_qty, start_date, end_date.

Allowed scope_type values: global, node, sku, category, node_sku, node_category. If scope_type is blank, the app derives it from the filled scope columns.

At least one scope and at least one adjustment value are needed for a useful row.

Fallbacks:

- return_pct adds expected sellable supply as a percentage of forecast demand.
- cancellation_pct reduces forecast demand as a percentage of forecast demand.
- return_qty adds absolute expected sellable supply.
- cancellation_qty reduces absolute demand.
- You do not need both percent and quantity.
- If both percent and quantity are provided for the same measure, quantity wins and the percent is ignored with a warning.
- Blank start_date and end_date apply across the full forecast horizon.

Scope precedence for multiple matching rows: node_sku > node_category > sku > category > node > global.

## sku_economics.csv

Required column when uploaded: sku.

Optional columns: category, asp, margin_pct, pack_size, moq, vendor_id, vendor_lead_days, vendor_cost_per_unit.

Fallbacks:

- Missing category means category mix constraints cannot apply to that SKU.
- Missing asp means GMV protected cannot be calculated; the app falls back to units protected.
- Missing margin_pct means margin saved and net benefit cannot be calculated unless a later global margin default is configured.
- Missing vendor_cost_per_unit means vendor replenishment cost is unknown.
- Blank pack_size defaults to 1.
- Blank moq defaults to 0.
- Blank vendor_lead_days disables vendor replenishment alternatives.

pack_size, moq, and vendor_lead_days do not compute transfer quantity. They apply only to vendor replenishment alternatives.

## sku_master.csv

Required column when uploaded: sku.

Optional columns: bu, vertical, category, seller_type, seller_id, brand, description.

This is the canonical source of SKU dimensions used for filtering and rollups across the command-center views (Briefing, Stockout Watch, Excess Radar). Filter hierarchy is BU > vertical > category, with seller_type / seller_id as independent dimensions.

Fallbacks:

- Missing category falls back to the category in sku_economics.csv.
- A SKU present in inventory/forecast but absent from sku_master is bucketed as "Unmapped" across all dimensions and excluded from value-weighted metrics. It is still shown — never silently dropped.

## safety_stock.csv

Required columns when uploaded: node_id, sku, safety_stock_days.

Safety stock is expressed in DAYS of cover; units = safety_stock_days × forecast demand. It sets the critical floor: effective stock below SS is a Critical (below-SS) action on the Action Center. Missing rows fall back to using the holding norm (min_doh) as the SS proxy until statistical safety stock is derived from demand/lead-time history.


## warehouse_capacity.csv

Required columns when uploaded: node_id, date, and at least one of outbound_capacity_units or inbound_capacity_units.

Fallbacks:

- Missing file means warehouse capacity is unconstrained.
- Blank outbound_capacity_units means outbound capacity is unconstrained for that node/date.
- Blank inbound_capacity_units means inbound capacity is unconstrained for that node/date.

## category_mix_constraints.csv

Required columns when uploaded: node_id, period_type, period_start, category, direction, and at least one of min_pct, max_pct, max_units.

direction values: outbound, inbound, both. Mix can be configured differently for outbound and inbound.

Fallbacks:

- min_pct is a minimum category share.
- max_pct is a maximum category share.
- max_units is an absolute unit cap.
- Percent and unit constraints may both be supplied; both apply.
- Missing file means no category mix constraint.

## lane_overrides.csv

Required columns when uploaded: source_node_id, dest_node_id, and at least one override field.

Optional override columns: cost_per_unit, lane_capacity_units, is_closed, lead_time_days_override.

Fallbacks:

- Missing cost_per_unit defaults to Rs. 4 per unit intra-cluster and Rs. 8 per unit inter-cluster.
- Missing lead_time_days_override uses the core lead_times.csv value.
- is_closed true blocks the lane.
- Missing file means all lanes from the core lead-time file are available.

## execution_outcomes.csv

Used after optimized plan approval and execution.

Required column when uploaded: plan_line_uid.

Optional columns: external_transfer_id, actual_dispatch_date, actual_arrival_date, executed_qty, received_qty, dest_stockout_flag, source_stockout_flag, excess_qty_after_7d, actual_gmv_protected, notes.

plan_line_uid links outcomes back to selected optimized plan lines. If it cannot be found, the row is accepted as an unmatched outcome but does not update plan-line execution metrics.

## actuals.csv

Realized demand (actual sales) per node, sku, and date. Optional — when provided, it unlocks the post-hoc Sales Fulfillment metric (actual demand met from the same zone/cluster) and the Forecast Accuracy screen (WMAPE and bias).

Required columns when uploaded: node_id, sku, date, actual_qty.

Fallbacks:

- Rows missing node_id, sku, date, or a numeric actual_qty are skipped with an error.
- WMAPE and bias are computed only over the (node, sku, date) window present in this file; forecast rows outside that window are ignored for accuracy.
- If the file is absent, all outcome metrics show an "awaiting actuals" state; inventory-position metrics (norm/safety-stock coverage) are unaffected.
`

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function templateToCsv(template: CsvTemplate): string {
  return [template.headers, ...template.sampleRows]
    .map(row => row.map(csvEscape).join(','))
    .join('\n')
}
