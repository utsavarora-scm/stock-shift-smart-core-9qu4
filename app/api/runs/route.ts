import { NextRequest, NextResponse } from 'next/server'
import getRunModel from '@/models/Run'

async function handler(req: NextRequest) {
  try {
    const Model = await getRunModel()

    if (req.method === 'GET') {
      const data = await Model.find({}).sort({ run_timestamp: -1 })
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
      if (!id) {
        return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 })
      }
      const doc = await Model.findByIdAndUpdate(id, update, { returnDocument: 'after' })
      return NextResponse.json({ success: true, data: doc })
    }

    if (req.method === 'DELETE') {
      const { searchParams } = new URL(req.url)
      const id = searchParams.get('id')
      if (!id) {
        return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 })
      }
      await Model.findByIdAndDelete(id)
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
