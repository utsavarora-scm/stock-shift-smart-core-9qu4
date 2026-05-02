import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'

let _model: any = null

const RunSchema = new mongoose.Schema({
  run_timestamp: { type: Date, default: Date.now },
  input_file_summary: { type: String, default: '' },
  total_recommendations: { type: Number, default: 0 },
  total_exceptions: { type: Number, default: 0 },
  status: { type: String, default: 'pending' },
})

export default async function getRunModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Run || mongoose.model('Run', RunSchema)
  }
  return _model
}
