import { NextRequest, NextResponse } from 'next/server'
import getDispositionModel from '@/models/Disposition'

// Append-only write-path for planner dispositions (§7.7 learning-loop capture half).
// Thin persistence: callers build records via buildDispositionRecord (lib/overrideCapture.ts) before
// POSTing — that is the validation seam. No PUT/DELETE: the audit trail is immutable.
async function handler(req: NextRequest) {
  try {
    const Model = await getDispositionModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const recommendation_id = searchParams.get('recommendation_id')
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      if (recommendation_id) filter.recommendation_id = recommendation_id
      const data = await Model.find(filter).sort({ disposed_at: -1 })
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

    return NextResponse.json({ success: false, error: 'Method not allowed' }, { status: 405 })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

export const GET = handler
export const POST = handler
