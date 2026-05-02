import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const ScheduleSchema = new mongoose.Schema({
  agent_id: { type: String, required: true },
  message: { type: String, required: true },
  cron_expression: { type: String, required: true },
  timezone: { type: String, default: 'UTC' },
  is_active: { type: Boolean, default: true },
  max_retries: { type: Number, default: 3 },
  retry_delay: { type: Number, default: 300 },
  last_run_at: { type: Date, default: null },
  next_run_at: { type: Date, default: null },
  created_at: { type: Date, default: Date.now },
})

export default async function getScheduleModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Schedule || mongoose.model('Schedule', ScheduleSchema)
  }
  return _model
}
