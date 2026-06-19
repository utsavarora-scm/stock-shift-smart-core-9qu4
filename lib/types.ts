import type { OverrideReasonCode } from './overrideReasons'

export interface ClusterRow   { node_id: string; node_name: string; node_type: string; cluster_id: string; latitude?: string; longitude?: string; zone?: string; tier?: string; parent_node_id?: string }
export interface InventoryRow { node_id: string; sku: string; current_stock: string; _row?: number }
export interface NormRow      { node_id: string; sku: string; min_doh: string }
export interface ForecastRow  { node_id: string; sku: string; date: string; forecast_qty: string; _row?: number }
export interface LeadTimeRow  { source_node_id: string; dest_node_id: string; lead_time_days: string }
/** Realized demand (actual sales) per (node, sku, date) — optional advanced input enabling post-hoc fulfillment + WMAPE/bias. */
export interface ActualsRow   { node_id: string; sku: string; date: string; actual_qty: string }

// ── Provenance + X-Ray types ──────────────────────────────────────────────────

/** Per-field provenance captured at ingest. row is 1-based (header = 1, first data = 2). */
export interface InputProvenance {
  source_file: string
  row?: number
  uploaded_at?: string  // ISO; undefined until the UI step threads it through
  edited_by?: string
  is_default?: boolean  // true = system-generated default, not a value from the CSV
}

/** Per-file metadata supplied at upload time; keyed by filename. */
export interface InputManifest {
  files: Record<string, { uploaded_at: string; edited_by?: string }>
}

export interface AnomalyFlag {
  kind: 'outlier' | 'stale' | 'missing_window' | 'default_used' | 'unit_mismatch' | 'config_suspect'
  severity: 'info' | 'warn' | 'block'
  detail: string
}

export interface ValueNodeRef {
  role: string      // e.g. "avg_daily_demand", "lead_time_days"
  node_id: string   // references another ValueNode's id
}

export interface ValueNodeTrust {
  freshness: 'fresh' | 'aging' | 'stale' | 'unknown'
  completeness: 'real' | 'derived' | 'defaulted' | 'unmapped'
  anomaly_flags: AnomalyFlag[]
  confidence: number  // 0–1, always set via capConfidenceByFlags()
}

/**
 * Every displayed value becomes a ValueNode. Three kinds:
 *   Internal  — formula_id + inputs[] (computed; no provenance)
 *   Leaf      — provenance + trust (raw input terminal; no formula_id, no inputs[])
 *   Decision  — internal + alternatives[] + decision_path (the DecisionBrief as a node)
 *
 * id format: "${nodeId}@${sku}:${metricName}"  e.g. "LKO@SKU-123:projected_doh"
 * Config constants (no node/sku): "config:review_freq_days"
 */
export interface ValueNode {
  id: string
  label: string
  value: number | string
  unit?: string

  // Internal nodes
  formula_id?: string
  formula_human?: string
  formula_ref?: string   // key into FORMULA_REGISTRY
  thresholds?: Record<string, number>
  inputs?: ValueNodeRef[]

  // Leaf nodes
  provenance?: InputProvenance

  // Decision nodes
  alternatives?: Array<{
    action_type: string; feasible_qty: number; action_cost?: number
    net_benefit?: number; arrival_date?: string
  }>
  decision_path?: string[]
  counterfactual?: {
    if_no_action: { description: string; severity: string }
    sensitivity?: Array<{ input: string; delta: string; effect: string }>
  }

  trust: ValueNodeTrust
}

// ── Override / disposition capture (Step 4 — §7.7 learning-loop capture half) ───

/**
 * A single corrected input behind an override. `leaf_id` references a Step-3 ValueNode leaf
 * (`${node}@${sku}:${role}`, e.g. "LKO@SKU-123:avg_daily_demand") — the thing nothing captures today.
 */
export interface InputCorrection {
  leaf_id: string
  role: string
  old_value: number | string
  new_value: number | string
  source?: string
}

export type DispositionKind = 'approved' | 'overridden' | 'dropped'

/**
 * One planner decision on one recommendation. Append-only audit event (Disposition model).
 * system_value is the engine number (rec.transfer_qty) and is never derived here; recomputed_value is
 * stored ONLY if the caller passes it (Step 5 computes it — Step 4 performs NO recompute).
 */
export interface DispositionRecord {
  run_id: string
  recommendation_id: string
  sku: string
  node?: string
  system_value: number
  disposition: DispositionKind
  override_value?: number
  reason_code?: OverrideReasonCode
  note?: string
  input_corrections?: InputCorrection[]
  recomputed_value?: number
  disposed_by?: string
  disposed_at: string
}

export interface ParsedInputs {
  clusters: ClusterRow[]
  inventory: InventoryRow[]
  norms: NormRow[]
  forecast: ForecastRow[]
  leadTimes: LeadTimeRow[]
}

/**
 * Unified purchase-order ledger row (replaces the old scheduled_pos.csv + open_pos.csv split).
 * STATUS — not the file — decides the bucket, so a PO is counted in exactly one place:
 *   open       → NOT in effective stock; feeds open_po_qty (the subtracted buy-signal term)
 *   scheduled  → confirmed inbound, IN effective stock
 *   in_transit → confirmed inbound, IN effective stock
 *   received   → already in on-hand; excluded from all recommendations (retained for analytics)
 *   cancelled  → excluded
 * One SKU×node may hold many POs across statuses simultaneously — that is normal.
 */
export interface PurchaseOrderRow {
  po_id: string
  node_id: string
  sku: string
  qty: string
  status: string
  vendor_id?: string
  raised_date?: string
  appointment_date?: string
  /** Date an OPEN PO lapses. An open PO past this (vs the run date) auto-expires (Step 0c). */
  expiry_date?: string
  expedite_eligible?: string
  expedite_lead_days?: string
  expedite_cost_per_unit?: string
}

export interface InTransitTransferRow {
  transfer_id: string
  source_node_id?: string
  dest_node_id: string
  sku: string
  qty: string
  expected_arrival_date: string
  status?: string
  linked_plan_line_uid?: string
}

export interface AdjustmentAssumptionRow {
  scope_type?: AdjustmentScopeType | string
  node_id?: string
  sku?: string
  category?: string
  return_pct?: string
  cancellation_pct?: string
  return_qty?: string
  cancellation_qty?: string
  start_date?: string
  end_date?: string
}

export interface SkuEconomicsRow {
  sku: string
  category?: string
  asp?: string
  margin_pct?: string
  pack_size?: string
  moq?: string
  vendor_id?: string
  vendor_lead_days?: string
  vendor_cost_per_unit?: string
}

export interface WarehouseCapacityRow {
  node_id: string
  date: string
  outbound_capacity_units?: string
  inbound_capacity_units?: string
}

export interface SkuMasterRow {
  sku: string
  bu?: string
  vertical?: string
  category?: string
  seller_type?: string
  seller_id?: string
  brand?: string
  description?: string
}

export interface SafetyStockRow {
  node_id: string
  sku: string
  safety_stock_days?: string
}

export interface CategoryMixConstraintRow {
  node_id: string
  period_type: 'daily' | 'weekly' | string
  period_start: string
  category: string
  direction: 'outbound' | 'inbound' | 'both' | string
  min_pct?: string
  max_pct?: string
  max_units?: string
}

export interface LaneOverrideRow {
  source_node_id: string
  dest_node_id: string
  cost_per_unit?: string
  lane_capacity_units?: string
  is_closed?: string
  lead_time_days_override?: string
}

export interface AdvancedRawInputs {
  purchase_orders?: PurchaseOrderRow[]
  in_transit_transfers?: InTransitTransferRow[]
  adjustment_assumptions?: AdjustmentAssumptionRow[]
  sku_economics?: SkuEconomicsRow[]
  warehouse_capacity?: WarehouseCapacityRow[]
  category_mix_constraints?: CategoryMixConstraintRow[]
  lane_overrides?: LaneOverrideRow[]
  sku_master?: SkuMasterRow[]
  safety_stock?: SafetyStockRow[]
  actuals?: ActualsRow[]
}

export type ValidationLevel = 'error' | 'warning' | 'insight'

export interface ValidationIssue {
  level: ValidationLevel
  file: string
  row?: number
  field?: string
  message: string
}

export type AdjustmentScopeType = 'global' | 'node' | 'sku' | 'category' | 'node_sku' | 'node_category'

/**
 * Canonical PO status after normalization. Blank/unrecognized input is rejected at ingest.
 * 'expired' is an OPEN PO past its expiry_date (or an explicit expired row) — excluded from planning
 * exactly like 'cancelled', but kept DISTINCT for vendor-reliability analytics (see policy-po-treatment.md).
 */
export type PurchaseOrderStatus = 'open' | 'scheduled' | 'in_transit' | 'received' | 'cancelled' | 'expired'

export interface NormalizedPurchaseOrder {
  po_id: string
  node_id: string
  sku: string
  qty: number
  status: PurchaseOrderStatus
  vendor_id?: string
  raised_date?: string
  appointment_date?: string
  /** Normalized YYYY-MM-DD; drives auto-expiry of OPEN POs at consumption (Step 0c). */
  expiry_date?: string
  expedite_eligible: boolean
  expedite_lead_days?: number
  expedite_cost_per_unit?: number
  _prov?: InputProvenance
}

export interface NormalizedInTransitTransfer {
  transfer_id: string
  source_node_id?: string
  dest_node_id: string
  sku: string
  qty: number
  expected_arrival_date: string
  status: string
  linked_plan_line_uid?: string
  link_status?: 'matched' | 'unmatched' | 'unlinked'
  _prov?: InputProvenance
}

export interface NormalizedAdjustmentAssumption {
  scope_type: AdjustmentScopeType
  node_id?: string
  sku?: string
  category?: string
  return_pct?: number
  cancellation_pct?: number
  return_qty?: number
  cancellation_qty?: number
  start_date?: string
  end_date?: string
  _prov?: InputProvenance
}

export interface NormalizedSkuEconomics {
  sku: string
  category?: string
  asp?: number
  margin_pct?: number
  pack_size: number
  moq: number
  vendor_id?: string
  vendor_lead_days?: number
  vendor_cost_per_unit?: number
  _prov?: InputProvenance
}

export interface NormalizedWarehouseCapacity {
  node_id: string
  date: string
  outbound_capacity_units?: number
  inbound_capacity_units?: number
}

export type NetworkTier = 'deep' | 'forward'

export interface NormalizedSafetyStock {
  node_id: string
  sku: string
  safety_stock_days: number
  _prov?: InputProvenance
}

export interface NormalizedActual {
  node_id: string
  sku: string
  date: string
  actual_qty: number
  _prov?: InputProvenance
}

export interface NormalizedSkuMaster {
  sku: string
  bu?: string
  vertical?: string
  category?: string
  seller_type?: string
  seller_id?: string
  brand?: string
  description?: string
  _prov?: InputProvenance
}

/** SKU dimensions denormalized onto recommendations and node-state rows. */
export interface SkuDimensions {
  bu?: string
  vertical?: string
  category?: string
  seller_type?: string
  seller_id?: string
}

export interface NormalizedCategoryMixConstraint {
  node_id: string
  period_type: 'daily' | 'weekly'
  period_start: string
  category: string
  direction: 'outbound' | 'inbound' | 'both'
  min_pct?: number
  max_pct?: number
  max_units?: number
}

export interface NormalizedLaneOverride {
  source_node_id: string
  dest_node_id: string
  cost_per_unit?: number
  lane_capacity_units?: number
  is_closed?: boolean
  lead_time_days_override?: number
}

export interface PlanningInputV2 {
  purchase_orders: NormalizedPurchaseOrder[]
  in_transit_transfers: NormalizedInTransitTransfer[]
  adjustment_assumptions: NormalizedAdjustmentAssumption[]
  sku_economics: NormalizedSkuEconomics[]
  warehouse_capacity: NormalizedWarehouseCapacity[]
  category_mix_constraints: NormalizedCategoryMixConstraint[]
  lane_overrides: NormalizedLaneOverride[]
  sku_master: NormalizedSkuMaster[]
  safety_stock: NormalizedSafetyStock[]
  /** Realized demand per (node, sku, date) — empty when actuals.csv is absent. */
  actuals: NormalizedActual[]
  /** SKU-nodes whose demand signal is censored/untrustworthy (lost-sales or missing-SOH). */
  data_quality_flags: DataQualityFlag[]
  validation_issues: ValidationIssue[]
}

export type DataQualityFlagType = 'lost_sales_suspected' | 'missing_soh_window' | 'zero_demand_with_stock'

export interface DataQualityFlag {
  flag_type: DataQualityFlagType
  node_id: string
  sku: string
  detail: string
}

export type RejectionReason =
  | 'below_norm_after_transfer'
  | 'no_lead_time'
  | 'no_surplus'
  | 'worse_lead_time'
  | 'smaller_surplus'
  | 'cluster_restricted'

export interface SourceCandidate {
  node_id: string
  node_name: string
  cluster_id: string
  current_stock: number
  surplus: number
  lead_time_days: number | null
  rejection_reason: RejectionReason
}

export type TransferType = 'intra-cluster' | 'inter-cluster'

export type RecommendationStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'pending_review'
  | 'released'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'cancelled'
  | 'closed'

export type CandidateActionType = 'transfer' | 'expedite_po' | 'vendor_replenishment' | 'do_nothing'

export interface RecommendationCandidate {
  run_id?: string
  shortfall_uid: string
  alternative_group_uid: string
  candidate_uid: string
  action_type: CandidateActionType
  sku: string
  source_node?: string
  dest_node: string
  source_node_name?: string
  dest_node_name?: string
  po_id?: string
  vendor_id?: string
  feasible_qty: number
  selected_qty?: number
  arrival_date?: string
  protected_units: number
  gmv_protected?: number
  margin_saved?: number
  action_cost?: number
  net_benefit?: number
  reason_codes: string[]
}

/**
 * Effective-stock decomposition for ONE (node, sku) (X-Ray Chunk 1). The first four components
 * sum to effective_stock — the basis for every transfer/raise-PO calc. open_po_qty is NOT part of
 * effective_stock; it is the separate subtracted term in the raise-PO formula. Produced by
 * computeStockBreakdown() so the engine and the drill-down read the SAME numbers.
 */
export interface StockBreakdown {
  on_hand: number              // inventory.csv
  in_transit: number           // in_transit_transfers.csv
  scheduled_po_inbound: number // purchase_orders.csv, status ∈ {scheduled, in_transit}
  returns: number              // adjustment_assumptions.csv
  open_po_qty: number          // purchase_orders.csv, status = open (separate; NOT in effective_stock)
}

/** StockBreakdown plus the derived effective_stock total, persisted on the engine trace / node state. */
export interface EffectiveStockTrace extends StockBreakdown {
  effective_stock: number      // on_hand + in_transit + scheduled_po_inbound + returns
}

/**
 * Which OPTIONAL effective-stock source files were present in the run. A 0 component is honest as
 * 'real' only when its file was uploaded; absent → the X-Ray leaf reads 'defaulted' (0 by absence),
 * not a fabricated 'real'. on_hand (inventory) is a required core file, so it is always present.
 */
export interface SourcePresence {
  in_transit: boolean           // in_transit_transfers.csv
  scheduled_po_inbound: boolean // purchase_orders.csv
  returns: boolean              // adjustment_assumptions.csv
}

/**
 * The EXACT engine intermediates behind a transfer recommendation (X-Ray Chunk 1), captured in
 * rebalance() at the moment the rec is produced so the drill-down is value-preserving and never
 * re-derives a number. shortfall_qty/source_surplus are the actual clamp inputs;
 * projected_doh_lead_time is the dest-inbound lead time used in projected_doh (≠ chosen_source_lead_time).
 */
export interface EngineTrace {
  shortfall_qty: number
  dest_avg_daily: number
  dest_norm_doh: number
  source_surplus: number
  source_avg_daily: number
  source_norm_doh: number
  projected_doh: number
  projected_doh_lead_time: number
  min_transfer_qty: number
  chosen_source_lead_time: number
  dest_effective: EffectiveStockTrace
  source_effective: EffectiveStockTrace
  /** Optional-source file presence for honest effective-stock component leaves; absent ⇒ treat as present. */
  sources_present?: SourcePresence
}

export interface Recommendation {
  _id?: string
  run_id?: string
  rank: number
  sku: string
  source_node: string
  dest_node: string
  source_node_name: string
  dest_node_name: string
  source_cluster_id: string
  dest_cluster_id: string
  transfer_type: TransferType
  transfer_qty: number
  dispatch_date: string
  arrival_date: string
  priority_score: number
  dest_projected_doh_before: number
  dest_projected_doh_after: number
  source_doh_after_transfer: number
  source_current_stock: number
  dest_current_stock: number
  source_forecast_qty: number
  dest_forecast_qty: number
  rejected_sources: SourceCandidate[]
  reasoning: string
  status: RecommendationStatus
  shortfall_uid?: string
  candidate_uid?: string
  alternative_group_uid?: string
  plan_line_uid?: string
  protected_units?: number
  transfer_cost?: number
  gmv_protected?: number
  margin_saved?: number
  net_benefit?: number
  action_cost?: number
  lane_cost_per_unit?: number
  candidate_actions?: RecommendationCandidate[]
  insight_types?: string[]
  // Component scores stored at generation time so what-if re-weighting is exact.
  shortfall_severity?: number
  demand_velocity?: number
  lt_penalty?: number
  // Optional geographic coordinates for the network flow map.
  // Resolved from cluster CSV first, then a city-name lookup; missing when neither matches.
  source_lat?: number
  source_lng?: number
  dest_lat?: number
  dest_lng?: number
  // SKU dimensions denormalized from sku_master at generation time (PRD §4.4). 'Unmapped' when absent.
  bu?: string
  vertical?: string
  category?: string
  seller_type?: string
  seller_id?: string
  // Network hierarchy denormalized from cluster_definition.
  source_zone?: string
  dest_zone?: string
  source_tier?: NetworkTier
  dest_tier?: NetworkTier
  // Decision-quality foundation (PRD §7.5). Attached at generation time.
  decision_brief?: DecisionBrief
  confidence?: number
  // X-Ray engine trace (Chunk 1): the EXACT intermediates rebalance() used, for a value-preserving drill-down.
  engine_trace?: EngineTrace
  // X-Ray Step 3 (5B): demand-leaf anomaly flags (censored-demand + forecast outlier) for the DEST
  // (node,sku), computed once at generation and persisted so the marker survives reload.
  anomaly_flags?: AnomalyFlag[]
  // Dormant autonomy seeds (PRD §7.8) — populated, not yet acted on.
  reversibility?: 'reversible' | 'partially_reversible' | 'irreversible'
  value?: number
  auto_execute_eligible?: boolean
  // Learning loop (PRD §7.7) — legacy free-text capture on the rec doc (models/Recommendation.ts).
  // Structured capture lives on DispositionRecord below; these are reconciled here for the model↔interface drift.
  disposition_reason?: string
  disposition_note?: string
}

/** Why-this/why-not trace attached to every recommendation (PRD §7.5). */
export interface DecisionBrief {
  // Minimal slice of inputs actually used — NOT a full dump (keeps the rec doc small).
  inputs_snapshot: {
    dest_node: string
    sku: string
    current_stock: number
    avg_daily_demand: number
    norm_doh: number
    projected_doh: number
    shortfall_qty: number
    chosen_source?: string
    chosen_source_surplus?: number
    chosen_source_lead_time?: number
  }
  chosen_action: string
  alternatives: Array<{ action_type: string; feasible_qty: number; action_cost?: number; net_benefit?: number; arrival_date?: string }>
  drivers: string[]
  /** Heuristic proxy for the binding constraint: the rejection reason that bound the choice. */
  binding_constraint: string
  /** For no_feasible_source: per-source rejection detail (the most actionable brief). */
  rejected_sources?: Array<{ node_id: string; node_name: string; rejection_reason: string }>
  confidence: number
  confidence_factors: {
    shortfall_severity: number
    source_surplus_margin: number
    lead_time_slack: number
    data_completeness: number
    capped_by_flag?: string
  }
}

export type NodePosition = 'below_ss' | 'below_norm' | 'healthy' | 'excess'

// 'raise_po' unifies the former order_topup (below-norm/below-ss purchase) and po_review (healthy-band
// optional top-up): one action, qty = raise_po_qty = max(0, order_up_to_level − effective_stock − open_po_qty).
// schedule_appointment stays distinct (pull in an existing open PO, not a fresh order).
export type ActionType = 'schedule_appointment' | 'transfer' | 'raise_po' | 'bridge_transfer_plus_po' | 'redeploy' | 'liquidate' | 'none'

/** Per-(run,node,sku) snapshot persisted so Briefing/Excess work from the last run (PRD §4.3). */
export interface NodeStateRow {
  run_id?: string
  node_id: string
  sku: string
  node_name: string
  cluster_id: string
  zone?: string
  tier?: NetworkTier
  parent_node_id?: string
  bu?: string
  vertical?: string
  category?: string
  seller_type?: string
  seller_id?: string
  current_stock: number // EFFECTIVE stock: on-hand + scheduled inbound + initiated transfer-in
  // X-Ray Chunk 1: the 4-leaf decomposition of current_stock (sums to effective_stock) + open_po_qty.
  effective_stock_breakdown?: EffectiveStockTrace
  // X-Ray Chunk 4: optional-source presence for honest buy-side effective-stock component leaves.
  sources_present?: SourcePresence
  // X-Ray Step 3 (5B): demand-leaf anomaly flags (censored-demand + forecast outlier) for this
  // (node,sku), computed once at generation and persisted so the marker survives reload.
  anomaly_flags?: AnomalyFlag[]
  norm_doh: number
  avg_daily_demand: number
  projected_doh: number
  surplus_qty: number
  shortfall_qty: number
  availability_pct: number
  asp?: number
  excess_value: number
  risk_value: number
  position: NodePosition
  // Remediation fields (PRD remediation §1/§3)
  safety_stock_units: number
  norm_units: number
  national_cover_days: number
  national_sufficient: boolean  // national ≥ 1.5× norm — used by action planner (prefer transfer over buy)
  national_excess: boolean      // national ≥ 2× norm — used by loss attribution to suppress buy signal
  viable_transfer: boolean // network surplus exists for this SKU — single source of truth (§7b fix #3)
  open_po_qty: number
  recommended_action: ActionType
  action_rationale: string
  action_qty: number
  action_severity: 'critical' | 'high' | 'medium' | 'low'
  requires_approval: boolean // escalate gate (PRD §7b-A) — true for below_ss / critical
  bridge_qty: number         // bridge transfer units when vendor LT > transfer LT (PRD §7b-B)
  auto_execute_eligible: boolean
  // Economic / lead-time signals so the Action Center can recompute the action live (PRD §7b-B/C)
  transfer_cost_per_unit: number
  margin_per_unit: number
  vendor_lead_days: number
  transfer_lt: number
}

/** Output of the fulfillment simulation (PRD §4.5). */
export interface FulfillmentResult {
  cluster_fulfillment_pct: number
  zonal_fulfillment_pct: number
  availability_pct: number
  per_cluster: Array<{ cluster_id: string; zone?: string; demand: number; cluster_filled: number; zone_filled: number; cluster_fulfillment_pct: number; zonal_fulfillment_pct: number }>
  per_zone: Array<{ zone: string; demand: number; zone_filled: number; zonal_fulfillment_pct: number }>
  // Zone × tier availability rollup for the Briefing heatmap.
  zone_tier_availability: Array<{ zone: string; tier: NetworkTier; availability_pct: number; node_count: number }>
  // Inventory-position coverage (PRD §7.9): stock vs norm (ROP) and vs safety stock, uncapped.
  zonal_norm_coverage_pct: number
  cluster_norm_coverage_pct: number
  zonal_ss_coverage_pct: number
  cluster_ss_coverage_pct: number
  per_zone_coverage: CoverageRow[]
  per_cluster_coverage: CoverageRow[]
  hierarchy_derived: boolean
}

/** Per-group inventory-position coverage (zone or cluster scope). */
export interface CoverageRow {
  key: string
  zone?: string
  stock: number
  norm_units: number
  ss_units: number
  norm_coverage_pct: number
  ss_coverage_pct: number
  node_count: number
}

/** Post-hoc fulfillment computed from realized (actual) demand through the zone/cluster waterfall. */
export interface SalesFulfillmentResult {
  cluster_fulfillment_pct: number
  zonal_fulfillment_pct: number
  per_cluster: Array<{ cluster_id: string; zone?: string; demand: number; cluster_filled: number; zone_filled: number; cluster_fulfillment_pct: number; zonal_fulfillment_pct: number }>
  per_zone: Array<{ zone: string; demand: number; zone_filled: number; zonal_fulfillment_pct: number }>
  total_actual_demand: number
}

/** One forecast-vs-actual accuracy row at a chosen grain (zone / category / sku). */
export interface AccuracyBreakdownRow {
  key: string
  forecast_qty: number
  actual_qty: number
  /** Net signed error: actual_qty − forecast_qty. Small when aggregate totals are close, even if daily errors cancel. */
  net_error: number
  /** Sum of |actual_t − forecast_t| across all node-date pairs — used as WMAPE numerator. Can be large even when net_error ≈ 0 due to daily cancellation. */
  abs_error: number
  wmape_pct: number
  bias_pct: number
}

/** Forecast-accuracy result (PRD §7.2/§7.7): network WMAPE/bias + drill-downs. */
export interface ForecastAccuracyResult {
  wmape_pct: number
  bias_pct: number
  total_forecast_qty: number
  total_actual_qty: number
  matched_node_sku_count: number
  date_window: { start?: string; end?: string }
  by_zone: AccuracyBreakdownRow[]
  by_category: AccuracyBreakdownRow[]
  by_sku: AccuracyBreakdownRow[]
}

export type InsightType =
  | 'no_feasible_source'
  | 'high_risk_sku'
  | 'invalid_transfer'
  | 'circular_risk'
  | 'source_at_risk_after_transfer'
  | 'excessive_transfer_cost'
  | 'lead_time_too_late'
  | 'inbound_po_arriving_soon'
  | 'demand_spike_anomaly'
  | 'stale_forecast'
  | 'bad_master_data'
  | 'lane_unavailable'
  | 'warehouse_capacity_blocked'
  | 'unmatched_plan_line_uid'
  | 'missing_economics'

export type ExceptionType = InsightType
export type Severity = 'critical' | 'high' | 'medium' | 'low'

export interface RebalanceException {
  run_id?: string
  exception_type: ExceptionType
  insight_type?: InsightType
  sku: string
  node: string
  description: string
  severity: Severity
  suggested_action: string
  related_uid?: string
  source?: 'algorithm' | 'agent' | 'data_quality' | 'optimizer'
}

export interface ScenarioConfig {
  _id?: string
  base_run_id?: string
  name: string
  demand_uplift_pct?: number
  delayed_po_days?: number
  lane_closure_source?: string
  lane_closure_dest?: string
  vendor_delay_days?: number
  target_doh_override?: number
  scope_type?: AdjustmentScopeType | 'global'
  node_id?: string
  sku?: string
  category?: string
  created_at?: string
}

export interface OptimizedPlanLine {
  _id?: string
  run_id: string
  plan_id?: string
  plan_line_uid: string
  candidate_uid?: string
  action_type: CandidateActionType
  sku: string
  source_node?: string
  dest_node: string
  source_node_name?: string
  dest_node_name?: string
  selected_qty: number
  arrival_date?: string
  status: RecommendationStatus
  gmv_protected?: number
  margin_saved?: number
  action_cost?: number
  net_benefit?: number
  capacity_bucket?: string
  reason_codes?: string[]
}

export interface ExecutionOutcome {
  _id?: string
  run_id?: string
  plan_line_uid: string
  external_transfer_id?: string
  actual_dispatch_date?: string
  actual_arrival_date?: string
  executed_qty?: number
  received_qty?: number
  dest_stockout_flag?: boolean
  source_stockout_flag?: boolean
  excess_qty_after_7d?: number
  actual_gmv_protected?: number
  notes?: string
}
