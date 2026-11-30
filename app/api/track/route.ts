import { NextResponse } from 'next/server';
import { recordVisit } from '@/lib/visits';

// 前端每次新会话打一次点：记录来源（utm_source / referer 主机 / direct）
export async function POST(req: Request) {
  let raw = 'direct';
  try {
    const body = await req.json();
    raw = String(body?.source ?? 'direct');
  } catch {
    // 没有 body 也算一次直接访问
  }

  await recordVisit(raw);
  return NextResponse.json({ ok: true });
}

export async function GET() {
  return NextResponse.json({ ok: true, note: 'POST a source to record a visit' });
}
