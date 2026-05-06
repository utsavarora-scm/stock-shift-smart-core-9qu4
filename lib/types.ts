export interface ClusterRow   { node_id: string; node_name: string; node_type: string; cluster_id: string; latitude?: string; longitude?: string }
export interface InventoryRow { node_id: string; sku: string; current_stock: string }
export interface NormRow      { node_id: string; sku: string; min_doh: string }
export interface ForecastRow  { node_id: string; sku: string; date: string; forecast_qty: string }
export interface LeadTimeRow  { source_node_id: string; dest_node_id: string; lead_time_days: string }

export interface ParsedInputs {
  clusters: ClusterRow[]
  inventory: InventoryRow[]
  norms: NormRow[]
  forecast: ForecastRow[]
  leadTimes: LeadTimeRow[]
}

export interface ScheduledPoRow {
  po_id: string
  node_id: string
  sku: string
  qty: string
  appointment_date: string
  vendor_id?: string
  status?: string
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
  scheduled_pos?: ScheduledPoRow[]
  in_transit_transfers?: InTransitTransferRow[]
  adjustment_assumptions?: AdjustmentAssumptionRow[]
  sku_economics?: SkuEconomicsRow[]
  warehouse_capacity?: WarehouseCapacityRow[]
  category_mix_constraints?: CategoryMixConstraintRow[]
  lane_overrides?: LaneOverrideRow[]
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

export interface NormalizedScheduledPo {
  po_id: string
  node_id: string
  sku: string
  qty: number
  appointment_date: string
  vendor_id?: string
  status: string
  expedite_eligible: boolean
  expedite_lead_days?: number
  expedite_cost_per_unit?: number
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
}

export interface NormalizedWarehouseCapacity {
  node_id: string
  date: string
  outbound_capacity_units?: number
  inbound_capacity_units?: number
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
  scheduled_pos: NormalizedScheduledPo[]
  in_transit_transfers: NormalizedInTransitTransfer[]
  adjustment_assumptions: NormalizedAdjustmentAssumption[]
  sku_economics: NormalizedSkuEconomics[]
  warehouse_capacity: NormalizedWarehouseCapacity[]
  category_mix_constraints: NormalizedCategoryMixConstraint[]
  lane_overrides: NormalizedLaneOverride[]
  validation_issues: ValidationIssue[]
}

export type RejectionReason =
  | 'below_norm_after_transfer'
  | 'no_lead_time'
  | 'no_surplus'
  | 'worse_lead_time'
  | 'smaller_surplus'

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
