import { NextRequest, NextResponse } from 'next/server'
import getNodeStateModel from '@/models/NodeState'

async function handler(req: NextRequest) {
  try {
    const Model = await getNodeStateModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const position = searchParams.get('position')
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      if (position) filter.position = position
      const data = await Model.find(filter)
      return NextResponse.json({ success: true, data })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      if (Array.isArray(body)) {
        const docs = await Model.create(body)
        return NextResponse.json({ success: true, data: docs })
      }
      const doc = await Model.create(body)
      return NextResponse.json({ success: true, data: doc })
    }

    if (req.method === 'DELETE') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      if (!run_id) {
        return NextResponse.json({ success: false, error: 'run_id is required' }, { status: 400 })
      }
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
export const PUT = handler
export const DELETE = handler
