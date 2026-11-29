import { NextResponse } from 'next/server';
import OpenAI from 'openai';
import { precheck, commit, getQuota } from '@/lib/ratelimit';
import { getClientIdentity, attachClientCookie } from '@/lib/client-id';

// GET /api/generate-tags —— 查询当前浏览器今天的剩余次数
export async function GET(req: Request) {
  const id = getClientIdentity(req);
  const quota = await getQuota(id.clientKey);
  const res = NextResponse.json(quota);
  if (id.isNew) attachClientCookie(res, id.clientId);
  return res;
}

export async function POST(req: Request) {
  const id = getClientIdentity(req);

  // 1. 【核心】先做服务端次数预检（不依赖前端！）
  const pre = await precheck(id.clientKey);
  if (pre.limited) {
    const res = NextResponse.json(
      {
        limited: true,
        message: 'You have used all 10 free generations for today. Come back tomorrow.',
        quota: pre,
      },
      { status: 429 }
    );
    if (id.isNew) attachClientCookie(res, id.clientId);
    return res;
  }

  try {
    const { title, category } = await req.json();

    // 2. Initialize the AI client (Zhipu GLM)
    const openai = new OpenAI({
      baseURL: 'https://open.bigmodel.cn/api/paas/v4/',
      apiKey: process.env.OPENAI_API_KEY || '',
    });

    // 3. Call the AI to generate tags
    const completion = await openai.chat.completions.create({
      model: 'glm-4-flash',
      messages: [
        {
          role: 'system',
          content:
            'You are an expert Etsy tag strategist. Based on the product title and category provided, generate 13 high-quality English SEO search tags.\n\nRequirements:\n1. Each tag must be no longer than 20 characters.\n2. Return a pure JSON array only, with no extra explanation or code fences (do not use ```json).\n3. Make the tags specific, long-tail, and relevant to Etsy search.',
        },
        {
          role: 'user',
          content: `Product title: ${title}\nCategory: ${category}`,
        },
      ],
    });

    let content = completion.choices[0]?.message?.content || '[]';

    // 4. Strip code fences and parse the JSON array returned by the model
    content = content.replace(/```json/g, '').replace(/```/g, '');
    let tags = [];
    try {
      tags = JSON.parse(content);
    } catch {
      const matches = content.match(/"([^"]*)"/g);
      if (matches) {
        tags = matches.map((tag) => tag.replace(/"/g, ''));
      }
    }

    // 5. Consume a quota only after the AI returns successfully (failures don't count)
    const quota = await commit(id.clientKey);

    // 6. Return tags plus remaining quota for the frontend
    const res = NextResponse.json({ tags, quota });
    if (id.isNew) attachClientCookie(res, id.clientId);
    return res;
  } catch (error) {
    console.error(error);
    const res = NextResponse.json(
      { error: 'Failed to generate tags' },
      { status: 500 }
    );
    if (id.isNew) attachClientCookie(res, id.clientId);
    return res;
  }
}
