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
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  rank: { type: Number, default: 0 },
  dest_projected_doh_before: { type: Number, default: 0 },
  dest_projected_doh_after: { type: Number, default: 0 },
  source_doh_after_transfer: { type: Number, default: 0 },
  source_current_stock: { type: Number, default: 0 },
  dest_current_stock: { type: Number, default: 0 },
  source_forecast_qty: { type: Number, default: 0 },
  dest_forecast_qty: { type: Number, default: 0 },
  rejected_sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
  shortfall_severity: { type: Number, default: 0 },
  demand_velocity: { type: Number, default: 0 },
  lt_penalty: { type: Number, default: 0 },
  // Geographic coords — left undefined when no coord could be resolved for the node.
  source_lat: { type: Number },
  source_lng: { type: Number },
  dest_lat: { type: Number },
  dest_lng: { type: Number },
})

export default async function getRecommendationModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Recommendation || mongoose.model('Recommendation', RecommendationSchema)
  }
  return _model
}
