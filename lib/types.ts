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

export type RecommendationStatus = 'pending' | 'approved' | 'rejected'

export interface Recommendation {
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

export type ExceptionType = 'no_feasible_source' | 'high_risk_sku' | 'invalid_transfer' | 'circular_risk'
export type Severity = 'critical' | 'high' | 'medium' | 'low'

export interface RebalanceException {
  exception_type: ExceptionType
  sku: string
  node: string
  description: string
  severity: Severity
  suggested_action: string
}
