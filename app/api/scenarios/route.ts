import { NextRequest, NextResponse } from 'next/server'
import getScenarioModel from '@/models/Scenario'

async function handler(req: NextRequest) {
  try {
    const Model = await getScenarioModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const base_run_id = searchParams.get('base_run_id')
      const filter: any = {}
      if (base_run_id) filter.base_run_id = base_run_id
      const data = await Model.find(filter).sort({ created_at: -1 })
      return NextResponse.json({ success: true, data })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      const doc = await Model.create(body)
      return NextResponse.json({ success: true, data: doc })
    }

    if (req.method === 'PUT') {
      const body = await req.json()
      const { id, ...update } = body
      if (!id) return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 })
      const doc = await Model.findByIdAndUpdate(id, update, { returnDocument: 'after' })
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
