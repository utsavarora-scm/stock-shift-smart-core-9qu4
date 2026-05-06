import { NextRequest, NextResponse } from 'next/server'
import getExecutionOutcomeModel from '@/models/ExecutionOutcome'
import getOptimizedPlanLineModel from '@/models/OptimizedPlanLine'

async function enrichOutcome(row: any) {
  const LineModel = await getOptimizedPlanLineModel()
  const line = row.plan_line_uid ? await LineModel.findOne({ plan_line_uid: row.plan_line_uid }) : null
  return {
    ...row,
    run_id: row.run_id || line?.run_id || '',
    match_status: line ? 'matched' : 'unmatched',
  }
}

async function handler(req: NextRequest) {
  try {
    const Model = await getExecutionOutcomeModel()

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url)
      const run_id = searchParams.get('run_id')
      const plan_line_uid = searchParams.get('plan_line_uid')
      const filter: any = {}
      if (run_id) filter.run_id = run_id
      if (plan_line_uid) filter.plan_line_uid = plan_line_uid
      const data = await Model.find(filter).sort({ uploaded_at: -1 })
      return NextResponse.json({ success: true, data })
    }

    if (req.method === 'POST') {
      const body = await req.json()
      if (Array.isArray(body)) {
        const enriched = await Promise.all(body.map(enrichOutcome))
        const docs = await Model.create(enriched)
        return NextResponse.json({ success: true, data: docs })
      }
      const doc = await Model.create(await enrichOutcome(body))
      return NextResponse.json({ success: true, data: doc })
    }

    return NextResponse.json({ success: false, error: 'Method not allowed' }, { status: 405 })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

export const GET = handler
export const POST = handler
