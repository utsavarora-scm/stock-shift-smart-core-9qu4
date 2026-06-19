import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const RecommendationSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  sku: { type: String, default: '' },
  source_node: { type: String, default: '' },
  dest_node: { type: String, default: '' },
  source_node_name: { type: String, default: '' },
  dest_node_name: { type: String, default: '' },
  source_cluster_id: { type: String, default: '' },
  dest_cluster_id: { type: String, default: '' },
  // '' kept in enum for backward-compat with documents created before transfer_type was added.
  transfer_type: { type: String, enum: ['intra-cluster', 'inter-cluster', ''], default: '' },
  transfer_qty: { type: Number, default: 0 },
  dispatch_date: { type: String, default: '' },
  arrival_date: { type: String, default: '' },
  priority_score: { type: Number, default: 0 },
  reasoning: { type: String, default: '' },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'pending_review', 'released', 'in_transit', 'partially_received', 'received', 'cancelled', 'closed'],
    default: 'pending',
  },
  rank: { type: Number, default: 0 },
  dest_projected_doh_before: { type: Number, default: 0 },
  dest_projected_doh_after: { type: Number, default: 0 },
  source_doh_after_transfer: { type: Number, default: 0 },
  source_current_stock: { type: Number, default: 0 },
  dest_current_stock: { type: Number, default: 0 },
  source_forecast_qty: { type: Number, default: 0 },
  dest_forecast_qty: { type: Number, default: 0 },
  rejected_sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
  shortfall_uid: { type: String, default: '' },
  candidate_uid: { type: String, default: '' },
  alternative_group_uid: { type: String, default: '' },
  plan_line_uid: { type: String, default: '' },
  protected_units: { type: Number, default: 0 },
  transfer_cost: { type: Number, default: 0 },
  action_cost: { type: Number, default: 0 },
  gmv_protected: { type: Number, default: 0 },
  margin_saved: { type: Number, default: 0 },
  net_benefit: { type: Number, default: 0 },
  lane_cost_per_unit: { type: Number, default: 0 },
  candidate_actions: { type: [mongoose.Schema.Types.Mixed], default: [] },
  insight_types: { type: [String], default: [] },
  shortfall_severity: { type: Number, default: 0 },
  demand_velocity: { type: Number, default: 0 },
  lt_penalty: { type: Number, default: 0 },
  // Geographic coords — left undefined when no coord could be resolved for the node.
  source_lat: { type: Number },
  source_lng: { type: Number },
  dest_lat: { type: Number },
  dest_lng: { type: Number },
  // SKU dimensions denormalized from sku_master (PRD §4.4); 'Unmapped' when absent.
  bu: { type: String, default: '' },
  vertical: { type: String, default: '' },
  category: { type: String, default: '' },
  seller_type: { type: String, default: '' },
  seller_id: { type: String, default: '' },
  source_zone: { type: String, default: '' },
  dest_zone: { type: String, default: '' },
  source_tier: { type: String, default: '' },
  dest_tier: { type: String, default: '' },
  // Decision-quality foundation (PRD §7.5).
  decision_brief: { type: mongoose.Schema.Types.Mixed, default: null },
  confidence: { type: Number, default: 0 },
  // X-Ray engine trace (Chunk 1): exact intermediates for the value-preserving transfer drill-down.
  engine_trace: { type: mongoose.Schema.Types.Mixed, default: null },
  // X-Ray Step 3 (5B): persisted demand anomaly_flags (censored-demand + forecast outlier) for the marker.
  anomaly_flags: { type: [mongoose.Schema.Types.Mixed], default: [] },
  // Dormant autonomy seeds (PRD §7.8) — stored, not yet acted on.
  reversibility: { type: String, default: '' },
  value: { type: Number, default: 0 },
  auto_execute_eligible: { type: Boolean, default: false },
  // Learning loop (PRD §7.7): structured reason captured when planner approves or drops.
  disposition_reason: { type: String, default: '' },
  disposition_note: { type: String, default: '' },
})

export default async function getRecommendationModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Recommendation || mongoose.model('Recommendation', RecommendationSchema)
  }
  return _model
}
