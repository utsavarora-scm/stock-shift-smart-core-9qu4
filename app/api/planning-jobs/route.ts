import { NextRequest, NextResponse } from 'next/server'
import getPlanningJobModel from '@/models/PlanningJob'

async function handler(req: NextRequest) {
  try {
    const Model = await getPlanningJobModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      const data = await Model.find(filter).sort({ created_at: -1 })
      return NextResponse.json({ success: true, data, optimizer_configured: Boolean(process.env.OPTIMIZER_WORKER_URL) })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      const doc = await Model.create({
        ...body,
        worker_url_configured: Boolean(process.env.OPTIMIZER_WORKER_URL),
        status: process.env.OPTIMIZER_WORKER_URL ? 'queued' : 'local_fallback_required',
      })
      return NextResponse.json({ success: true, data: doc, optimizer_configured: Boolean(process.env.OPTIMIZER_WORKER_URL) })
    }

    if (req.method === 'PUT') {
      const body = await req.json()
      const { id, ...update } = body
      if (!id) return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 })
      const doc = await Model.findByIdAndUpdate(id, { ...update, updated_at: new Date() }, { returnDocument: 'after' })
      return NextResponse.json({ success: true, data: doc })
    }

    return NextResponse.json({ success: false, error: 'Method not allowed' }, { status: 405 })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

export const GET = handler
export const POST = handler
export const PUT = handler
