import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const RunSchema = new mongoose.Schema({
  run_timestamp: { type: Date, default: Date.now },
  input_file_summary: { type: String, default: '' },
  total_recommendations: { type: Number, default: 0 },
  total_exceptions: { type: Number, default: 0 },
  total_insights: { type: Number, default: 0 },
  total_candidates: { type: Number, default: 0 },
  total_plan_lines: { type: Number, default: 0 },
  status: { type: String, default: 'pending' },
  run_version: { type: String, default: 'v1' },
  base_run_id: { type: String, default: '' },
  scenario_id: { type: String, default: '' },
  input_manifest: { type: mongoose.Schema.Types.Mixed, default: {} },
  feature_flags: { type: mongoose.Schema.Types.Mixed, default: {} },
  objective_config: { type: mongoose.Schema.Types.Mixed, default: {} },
  optimizer_status: { type: String, default: '' },
  gmv_protected: { type: Number, default: 0 },
  margin_saved: { type: Number, default: 0 },
  transfer_cost: { type: Number, default: 0 },
  net_benefit: { type: Number, default: 0 },
  // Command-center aggregates (PRD §4.6) — let the Briefing load from the last run offline.
  cluster_fulfillment_pct: { type: Number, default: 0 },
  zonal_fulfillment_pct: { type: Number, default: 0 },
  availability_pct: { type: Number, default: 0 },
  total_excess_value: { type: Number, default: 0 },
  total_risk_value: { type: Number, default: 0 },
  total_nodestates: { type: Number, default: 0 },
  hierarchy_derived: { type: Boolean, default: false },
  zone_rollups: { type: mongoose.Schema.Types.Mixed, default: {} },
  prev_run_id: { type: String, default: '' },
})

export default async function getRunModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Run || mongoose.model('Run', RunSchema)
  }
  return _model
}
