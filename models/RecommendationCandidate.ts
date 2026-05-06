import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const RecommendationCandidateSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  shortfall_uid: { type: String, default: '' },
  alternative_group_uid: { type: String, default: '' },
  candidate_uid: { type: String, default: '' },
  action_type: { type: String, default: '' },
  sku: { type: String, default: '' },
  source_node: { type: String, default: '' },
  dest_node: { type: String, default: '' },
  source_node_name: { type: String, default: '' },
  dest_node_name: { type: String, default: '' },
  po_id: { type: String, default: '' },
  vendor_id: { type: String, default: '' },
  feasible_qty: { type: Number, default: 0 },
  selected_qty: { type: Number, default: 0 },
  arrival_date: { type: String, default: '' },
  protected_units: { type: Number, default: 0 },
  gmv_protected: { type: Number, default: 0 },
  margin_saved: { type: Number, default: 0 },
  action_cost: { type: Number, default: 0 },
  net_benefit: { type: Number, default: 0 },
  reason_codes: { type: [String], default: [] },
})

export default async function getRecommendationCandidateModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.RecommendationCandidate || mongoose.model('RecommendationCandidate', RecommendationCandidateSchema)
  }
  return _model
}
