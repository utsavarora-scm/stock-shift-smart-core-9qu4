import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const ExceptionSchema = new mongoose.Schema({
  run_id: { type: String, required: true },
  exception_type: { type: String, default: '' },
  insight_type: { type: String, default: '' },
  sku: { type: String, default: '' },
  node: { type: String, default: '' },
  description: { type: String, default: '' },
  severity: { type: String, default: '' },
  suggested_action: { type: String, default: '' },
  related_uid: { type: String, default: '' },
  source: { type: String, default: 'algorithm' },
})

export default async function getExceptionModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Exception || mongoose.model('Exception', ExceptionSchema)
  }
  return _model
}
