import { NextRequest, NextResponse } from 'next/server';
import { authMiddleware } from 'lyzr-architect';
import getRecommendationModel from '@/models/Recommendation';

async function handler(req: NextRequest) {
  try {
    const Model = await getRecommendationModel();

    if (req.method === 'GET') {
      const { searchParams } = new URL(req.url);
      const run_id = searchParams.get('run_id');
      const filter: any = {};
      if (run_id) filter.run_id = run_id;
      const data = await Model.find(filter);
      return NextResponse.json({ success: true, data });
    }

    if (req.method === 'POST') {
      const body = await req.json();
      if (Array.isArray(body)) {
        const docs = await Model.create(body);
        return NextResponse.json({ success: true, data: docs });
      }
      const doc = await Model.create(body);
      return NextResponse.json({ success: true, data: doc });
    }

    if (req.method === 'PUT') {
      const body = await req.json();
      const { id, ...update } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
      }
      const doc = await Model.findByIdAndUpdate(id, update, { new: true });
      return NextResponse.json({ success: true, data: doc });
    }

    if (req.method === 'DELETE') {
      const { searchParams } = new URL(req.url);
      const id = searchParams.get('id');
      const run_id = searchParams.get('run_id');
      if (run_id) {
        await Model.deleteMany({ run_id });
        return NextResponse.json({ success: true, data: { deleted: true } });
      }
      if (!id) {
        return NextResponse.json({ success: false, error: 'id or run_id is required' }, { status: 400 });
      }
      await Model.findByIdAndDelete(id);
      return NextResponse.json({ success: true, data: { deleted: true } });
    }

    return NextResponse.json({ success: false, error: 'Method not allowed' }, { status: 405 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Server error' }, { status: 500 });
  }
}

const protectedHandler = authMiddleware(handler);
export const GET = protectedHandler;
export const POST = protectedHandler;
export const PUT = protectedHandler;
export const DELETE = protectedHandler;
