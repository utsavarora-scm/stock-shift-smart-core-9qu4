import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const InsightSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  insight_type: { type: String, default: '' },
  exception_type: { type: String, default: '' },
  sku: { type: String, default: '' },
  node: { type: String, default: '' },
  description: { type: String, default: '' },
  severity: { type: String, default: '' },
  suggested_action: { type: String, default: '' },
  related_uid: { type: String, default: '' },
  source: { type: String, default: 'algorithm' },
  created_at: { type: Date, default: Date.now },
})

export default async function getInsightModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Insight || mongoose.model('Insight', InsightSchema)
  }
  return _model
}
