import { NextRequest, NextResponse } from 'next/server'
import getInsightModel from '@/models/Insight'

async function handler(req: NextRequest) {
  try {
    const Model = await getInsightModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      const data = await Model.find(filter)
      return NextResponse.json({ success: true, data })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      const docs = Array.isArray(body) ? await Model.create(body) : await Model.create(body)
      return NextResponse.json({ success: true, data: docs })
    }

    if (req.method === 'DELETE') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      if (!run_id) return NextResponse.json({ success: false, error: 'run_id is required' }, { status: 400 })
      await Model.deleteMany({ run_id })
      return NextResponse.json({ success: true, data: { deleted: true } })
    }

    return NextResponse.json({ success: false, error: 'Method not allowed' }, { status: 405 })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

export const GET = handler
export const POST = handler
export const DELETE = handler
