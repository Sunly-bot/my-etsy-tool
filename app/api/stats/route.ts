import { NextResponse } from 'next/server';
import { getVisitStats } from '@/lib/visits';

// 只读统计接口：需要 STATS_KEY，且和 URL 里的 key 一致
// GET /api/stats?key=<STATS_KEY>
export async function GET(req: Request) {
  const expected = process.env.STATS_KEY || '';
  const provided = new URL(req.url).searchParams.get('key') || '';

  if (!expected) {
    return NextResponse.json({ error: 'Stats are not configured.' }, { status: 503 });
  }
  if (provided !== expected) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const stats = await getVisitStats();
  return NextResponse.json(stats, { headers: { 'Cache-Control': 'no-store' } });
}
