import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const OptimizedPlanLineSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  plan_id: { type: String, default: '' },
  plan_line_uid: { type: String, default: '' },
  candidate_uid: { type: String, default: '' },
  action_type: { type: String, default: '' },
  sku: { type: String, default: '' },
  source_node: { type: String, default: '' },
  dest_node: { type: String, default: '' },
  source_node_name: { type: String, default: '' },
  dest_node_name: { type: String, default: '' },
  selected_qty: { type: Number, default: 0 },
  arrival_date: { type: String, default: '' },
  status: {
    type: String,
    enum: ['pending_review', 'approved', 'rejected', 'released', 'in_transit', 'partially_received', 'received', 'cancelled', 'closed'],
    default: 'pending_review',
  },
  gmv_protected: { type: Number, default: 0 },
  margin_saved: { type: Number, default: 0 },
  action_cost: { type: Number, default: 0 },
  net_benefit: { type: Number, default: 0 },
  capacity_bucket: { type: String, default: '' },
  reason_codes: { type: [String], default: [] },
})

export default async function getOptimizedPlanLineModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.OptimizedPlanLine || mongoose.model('OptimizedPlanLine', OptimizedPlanLineSchema)
  }
  return _model
}
