import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const PlanningJobSchema = new mongoose.Schema({
  run_id: { type: String, default: '' },
  job_type: { type: String, default: 'optimizer' },
  status: { type: String, default: 'queued' },
  worker_url_configured: { type: Boolean, default: false },
  request_summary: { type: mongoose.Schema.Types.Mixed, default: {} },
  result_summary: { type: mongoose.Schema.Types.Mixed, default: {} },
  error: { type: String, default: '' },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
})

export default async function getPlanningJobModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.PlanningJob || mongoose.model('PlanningJob', PlanningJobSchema)
  }
  return _model
}
