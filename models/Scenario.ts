import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const ScenarioSchema = new mongoose.Schema({
  base_run_id: { type: String, default: '' },
  scenario_run_id: { type: String, default: '' },
  name: { type: String, default: '' },
  scope_type: { type: String, default: 'global' },
  node_id: { type: String, default: '' },
  sku: { type: String, default: '' },
  category: { type: String, default: '' },
  demand_uplift_pct: { type: Number, default: 0 },
  delayed_po_days: { type: Number, default: 0 },
  lane_closure_source: { type: String, default: '' },
  lane_closure_dest: { type: String, default: '' },
  vendor_delay_days: { type: Number, default: 0 },
  target_doh_override: { type: Number, default: 0 },
  config: { type: mongoose.Schema.Types.Mixed, default: {} },
  created_at: { type: Date, default: Date.now },
})

export default async function getScenarioModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Scenario || mongoose.model('Scenario', ScenarioSchema)
  }
  return _model
}
