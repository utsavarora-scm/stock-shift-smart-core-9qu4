import { NextRequest, NextResponse } from 'next/server'
import getScheduleModel from '@/models/Schedule'
import {
  registerCronJob,
  unregisterCronJob,
  isCronJobActive,
} from '@/lib/cronRegistry'

// ---------------------------------------------------------------------------
// Helper: execute a schedule (call agent internally)
// ---------------------------------------------------------------------------
async function executeSchedule(schedule: any) {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3333'}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: schedule.message,
        agent_id: schedule.agent_id,
      }),
    })

    const Schedule = await getScheduleModel()
    await Schedule.findByIdAndUpdate(schedule._id.toString(), {
      last_run_at: new Date(),
    })

    return { success: response.ok, status: response.status }
  } catch (err: any) {
    console.error(`[Scheduler] Execution failed for ${schedule._id}:`, err.message)
    return { success: false, error: err.message }
  }
}

// ---------------------------------------------------------------------------
// GET — list | get
// ---------------------------------------------------------------------------
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const action = searchParams.get('action') || 'list'
    const scheduleId = searchParams.get('scheduleId')
    const agentId = searchParams.get('agentId')

    const Schedule = await getScheduleModel()

    switch (action) {
      case 'get': {
        if (!scheduleId) {
          return NextResponse.json({ success: false, error: 'scheduleId is required' }, { status: 400 })
        }
        const doc = await Schedule.findById(scheduleId)
        if (!doc) {
          return NextResponse.json({ success: false, error: 'Schedule not found' }, { status: 404 })
        }
        return NextResponse.json({
          success: true,
          schedule: { ...doc.toObject(), id: doc._id.toString() },
        })
      }

      case 'by-agent': {
        if (!agentId) {
          return NextResponse.json({ success: false, error: 'agentId is required' }, { status: 400 })
        }
        const docs = await Schedule.find({ agent_id: agentId })
        return NextResponse.json({
          success: true,
          schedules: docs.map((d) => ({ ...d.toObject(), id: d._id.toString() })),
        })
      }

      case 'list':
      default: {
        const filter: any = {}
        if (agentId) filter.agent_id = agentId
        if (searchParams.get('is_active')) filter.is_active = searchParams.get('is_active') === 'true'

        const skip = parseInt(searchParams.get('skip') || '0', 10)
        const limit = parseInt(searchParams.get('limit') || '50', 10)

        const docs = await Schedule.find(filter).skip(skip).limit(limit).sort({ created_at: -1 })
        const total = await Schedule.countDocuments(filter)

        return NextResponse.json({
          success: true,
          schedules: docs.map((d) => ({
            ...d.toObject(),
            id: d._id.toString(),
            is_running: isCronJobActive(d._id.toString()),
          })),
          total,
        })
      }
    }
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

// ---------------------------------------------------------------------------
// POST — create | pause | resume | trigger
// ---------------------------------------------------------------------------
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { action, scheduleId, ...params } = body

    const Schedule = await getScheduleModel()

    switch (action) {
      case 'trigger': {
        if (!scheduleId) {
          return NextResponse.json({ success: false, error: 'scheduleId is required' }, { status: 400 })
        }
        const doc = await Schedule.findById(scheduleId)
        if (!doc) {
          return NextResponse.json({ success: false, error: 'Schedule not found' }, { status: 404 })
        }
        const result = await executeSchedule(doc)
        return NextResponse.json({ success: result.success, ...result })
      }

      case 'pause': {
        if (!scheduleId) {
          return NextResponse.json({ success: false, error: 'scheduleId is required' }, { status: 400 })
        }
        unregisterCronJob(scheduleId)
        const updated = await Schedule.findByIdAndUpdate(
          scheduleId,
          { is_active: false },
          { returnDocument: 'after' }
        )
        return NextResponse.json({
          success: true,
          schedule: updated ? { ...updated.toObject(), id: updated._id.toString() } : null,
        })
      }

      case 'resume': {
        if (!scheduleId) {
          return NextResponse.json({ success: false, error: 'scheduleId is required' }, { status: 400 })
        }
        const doc = await Schedule.findById(scheduleId)
        if (!doc) {
          return NextResponse.json({ success: false, error: 'Schedule not found' }, { status: 404 })
        }
        registerCronJob(scheduleId, doc.cron_expression, () => executeSchedule(doc))
        const updated = await Schedule.findByIdAndUpdate(
          scheduleId,
          { is_active: true },
          { returnDocument: 'after' }
        )
        return NextResponse.json({
          success: true,
          schedule: updated ? { ...updated.toObject(), id: updated._id.toString() } : null,
        })
      }

      case 'create':
      default: {
        if (!params.agent_id || !params.cron_expression || !params.message) {
          return NextResponse.json(
            { success: false, error: 'agent_id, cron_expression, and message are required' },
            { status: 400 }
          )
        }

        const doc = await Schedule.create({
          agent_id: params.agent_id,
          message: params.message,
          cron_expression: params.cron_expression,
          timezone: params.timezone || 'UTC',
          is_active: params.is_active !== false,
          max_retries: params.max_retries ?? 3,
          retry_delay: params.retry_delay ?? 300,
        })

        if (doc.is_active) {
          const docObj = doc.toObject()
          registerCronJob(doc._id.toString(), doc.cron_expression, () => executeSchedule(docObj))
        }

        return NextResponse.json({
          success: true,
          schedule: { ...doc.toObject(), id: doc._id.toString() },
        })
      }
    }
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}

// ---------------------------------------------------------------------------
// DELETE — delete schedule
// ---------------------------------------------------------------------------
export async function DELETE(request: NextRequest) {
  try {
    const body = await request.json()
    const { scheduleId } = body

    if (!scheduleId) {
      return NextResponse.json({ success: false, error: 'scheduleId is required' }, { status: 400 })
    }

    unregisterCronJob(scheduleId)

    const Schedule = await getScheduleModel()
    await Schedule.findByIdAndDelete(scheduleId)

    return NextResponse.json({
      success: true,
      message: 'Schedule deleted successfully',
      scheduleId,
    })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 })
  }
}
