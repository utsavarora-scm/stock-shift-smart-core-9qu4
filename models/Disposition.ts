import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

// Append-only audit event: one planner decision (approve/override/drop) on one recommendation.
// Mirrors DispositionRecord (lib/types.ts). system_value is the engine number passed through;
// recomputed_value is stored only when a caller (Step 5) supplies it — Step 4 performs NO recompute.
const DispositionSchema = new mongoose.Schema({
  run_id: { type: String, default: '' },
  recommendation_id: { type: String, required: true },
  sku: { type: String, default: '' },
  node: { type: String, default: '' },
  system_value: { type: Number, default: 0 },
  disposition: { type: String, enum: ['approved', 'overridden', 'dropped'], required: true },
  override_value: { type: Number },
  reason_code: { type: String, default: '' },
  note: { type: String, default: '' },
  input_corrections: { type: Array, default: [] },
  recomputed_value: { type: Number },
  disposed_by: { type: String, default: '' },
  disposed_at: { type: Date, default: Date.now },
})

export default async function getDispositionModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Disposition || mongoose.model('Disposition', DispositionSchema)
  }
  return _model
}
