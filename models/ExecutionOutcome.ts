import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const ExecutionOutcomeSchema = new mongoose.Schema({
  run_id: { type: String, default: '' },
  plan_line_uid: { type: String, required: true },
  external_transfer_id: { type: String, default: '' },
  actual_dispatch_date: { type: String, default: '' },
  actual_arrival_date: { type: String, default: '' },
  executed_qty: { type: Number, default: 0 },
  received_qty: { type: Number, default: 0 },
  dest_stockout_flag: { type: Boolean, default: false },
  source_stockout_flag: { type: Boolean, default: false },
  excess_qty_after_7d: { type: Number, default: 0 },
  actual_gmv_protected: { type: Number, default: 0 },
  notes: { type: String, default: '' },
  match_status: { type: String, default: '' },
  uploaded_at: { type: Date, default: Date.now },
})

export default async function getExecutionOutcomeModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.ExecutionOutcome || mongoose.model('ExecutionOutcome', ExecutionOutcomeSchema)
  }
  return _model
}
