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
  norm_doh: { type: Number, default: 0 },
  avg_daily_demand: { type: Number, default: 0 },
  projected_doh: { type: Number, default: 0 },
  surplus_qty: { type: Number, default: 0 },
  shortfall_qty: { type: Number, default: 0 },
  availability_pct: { type: Number, default: 0 },
  asp: { type: Number },
  excess_value: { type: Number, default: 0 },
  risk_value: { type: Number, default: 0 },
  position: { type: String, enum: ['shortfall', 'healthy', 'excess'], default: 'healthy' },
})

export default async function getNodeStateModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.NodeState || mongoose.model('NodeState', NodeStateSchema)
  }
  return _model
}
