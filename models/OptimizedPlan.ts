import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const OptimizedPlanSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  scenario_id: { type: String, default: '' },
  status: { type: String, default: 'draft' },
  solver: { type: String, default: 'local_fallback' },
  objective: { type: String, default: 'net_benefit_then_capacity_utilization' },
  total_plan_lines: { type: Number, default: 0 },
  total_selected_qty: { type: Number, default: 0 },
  gmv_protected: { type: Number, default: 0 },
  margin_saved: { type: Number, default: 0 },
  action_cost: { type: Number, default: 0 },
  net_benefit: { type: Number, default: 0 },
  capacity_utilization_pct: { type: Number, default: 0 },
  constraint_summary: { type: mongoose.Schema.Types.Mixed, default: {} },
  created_at: { type: Date, default: Date.now },
})

export default async function getOptimizedPlanModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.OptimizedPlan || mongoose.model('OptimizedPlan', OptimizedPlanSchema)
  }
  return _model
}
