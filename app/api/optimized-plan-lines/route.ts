import { NextRequest, NextResponse } from 'next/server'
import getOptimizedPlanLineModel from '@/models/OptimizedPlanLine'

async function handler(req: NextRequest) {
  try {
    const Model = await getOptimizedPlanLineModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const plan_id = searchParams.get('plan_id')
      const plan_line_uid = searchParams.get('plan_line_uid')
      const page = Math.max(1, Number(searchParams.get('page') || 1))
      const page_size = Math.min(500, Math.max(1, Number(searchParams.get('page_size') || 100)))
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      if (plan_id) filter.plan_id = plan_id
      if (plan_line_uid) filter.plan_line_uid = plan_line_uid
      const [data, total] = await Promise.all([
        Model.find(filter).skip((page - 1) * page_size).limit(page_size),
        Model.countDocuments(filter),
      ])
      return NextResponse.json({ success: true, data, total, page, page_size })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      const data = Array.isArray(body) ? await Model.create(body) : await Model.create(body)
      return NextResponse.json({ success: true, data })
    }

    if (req.method === 'PUT') {
      const body = await req.json()
      const { id, plan_line_uid, ...update } = body
      if (!id && !plan_line_uid) return NextResponse.json({ success: false, error: 'id or plan_line_uid is required' }, { status: 400 })
      const doc = id
        ? await Model.findByIdAndUpdate(id, update, { returnDocument: 'after' })
        : await Model.findOneAndUpdate({ plan_line_uid }, update, { returnDocument: 'after' })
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
