import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

// Per-(run,node,sku) snapshot (PRD §4.3). Only non-healthy positions are persisted
// (volume guard at 100K+ SKUs); zone/tier rollups live on the Run document.
const NodeStateSchema = new mongoose.Schema({
  run_id: { type: String, required: true, index: true },
  node_id: { type: String, default: '' },
  sku: { type: String, default: '' },
  node_name: { type: String, default: '' },
  cluster_id: { type: String, default: '' },
  zone: { type: String, default: '' },
  tier: { type: String, enum: ['deep', 'forward', ''], default: '' },
  parent_node_id: { type: String, default: '' },
  bu: { type: String, default: '' },
  vertical: { type: String, default: '' },
  category: { type: String, default: '' },
  seller_type: { type: String, default: '' },
  seller_id: { type: String, default: '' },
  current_stock: { type: Number, default: 0 },
  // X-Ray Chunk 1: 4-leaf decomposition of current_stock (+ open_po_qty) for the raise-PO drill-down.
  effective_stock_breakdown: { type: mongoose.Schema.Types.Mixed, default: null },
  // X-Ray Chunk 4: optional-source presence so absent inbound components read 'defaulted', not 'real'.
  sources_present: { type: mongoose.Schema.Types.Mixed, default: null },
  // X-Ray Step 3 (5B): persisted demand anomaly_flags (censored-demand + forecast outlier) for the marker.
  anomaly_flags: { type: [mongoose.Schema.Types.Mixed], default: [] },
  norm_doh: { type: Number, default: 0 },
  avg_daily_demand: { type: Number, default: 0 },
  projected_doh: { type: Number, default: 0 },
  surplus_qty: { type: Number, default: 0 },
  shortfall_qty: { type: Number, default: 0 },
  availability_pct: { type: Number, default: 0 },
  asp: { type: Number },
  excess_value: { type: Number, default: 0 },
  risk_value: { type: Number, default: 0 },
  position: { type: String, enum: ['below_ss', 'below_norm', 'healthy', 'excess'], default: 'healthy' },
  // Remediation fields (PRD remediation §1/§3)
  safety_stock_units: { type: Number, default: 0 },
  norm_units: { type: Number, default: 0 },
  national_cover_days: { type: Number, default: 0 },
  national_sufficient: { type: Boolean, default: false },
  viable_transfer: { type: Boolean, default: false },
  open_po_qty: { type: Number, default: 0 },
  recommended_action: { type: String, default: 'none' },
  action_rationale: { type: String, default: '' },
  action_qty: { type: Number, default: 0 },
  action_severity: { type: String, default: 'low' },
  requires_approval: { type: Boolean, default: false },
  bridge_qty: { type: Number, default: 0 },
  auto_execute_eligible: { type: Boolean, default: false },
  transfer_cost_per_unit: { type: Number, default: 0 },
  margin_per_unit: { type: Number, default: 0 },
  vendor_lead_days: { type: Number, default: 0 },
  transfer_lt: { type: Number, default: 0 },
})

export default async function getNodeStateModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.NodeState || mongoose.model('NodeState', NodeStateSchema)
  }
  return _model
}
