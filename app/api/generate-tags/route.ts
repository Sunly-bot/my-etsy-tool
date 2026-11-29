import { NextResponse } from 'next/server';
import OpenAI from 'openai';
import { precheck, commit, getQuota } from '@/lib/ratelimit';
import { getClientIdentity, attachClientCookie } from '@/lib/client-id';

type TagNote = { tag: string; why?: string };
type TagIssue = { tag: string; problem: string };

// GET /api/generate-tags —— 查询当前浏览器今天的剩余次数
export async function GET(req: Request) {
  const id = getClientIdentity(req);
  const quota = await getQuota(id.clientKey);
  const res = NextResponse.json(quota);
  if (id.isNew) attachClientCookie(res, id.clientId);
  return res;
}

// 去掉模型偶尔包上的 ```json 代码块，再解析
function parseJsonLoose(content: string): unknown {
  const cleaned = content.replace(/```json/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]);
      } catch {
        // 继续尝试数组
      }
    }
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        return JSON.parse(arrMatch[0]);
      } catch {
        // 两种都失败
      }
    }
    return null;
  }
}

const TAG_MAX_LEN = 20;
const TAG_TARGET = 13;

// 规范化标签：去空白、去空值、去重复（忽略大小写与词序），并标记超长项
function coerceTags(input: unknown): { tags: string[]; bad: string[] } {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  const bad: string[] = [];

  for (const item of raw) {
    const tag = String(item ?? '').trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    // 词序无关的指纹，避免 "silver gift for anniversary" / "silver anniversary gift" 这类近重复
    const signal = tag.toLowerCase().split(' ').sort().join(' ');
    if (seen.has(signal)) continue;
    seen.add(signal);
    if (tag.length > TAG_MAX_LEN) {
      bad.push(tag);
      continue;
    }
    tags.push(tag);
    if (tags.length >= TAG_TARGET) break;
  }

  return { tags, bad };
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
    const body = await req.json();
    const mode: 'generate' | 'audit' = body?.mode === 'audit' ? 'audit' : 'generate';
    const title = String(body?.title ?? '').trim().slice(0, 160);
    const category = String(body?.category ?? '').trim().slice(0, 60);
    const existingTags = String(body?.tags ?? '').trim().slice(0, 600);

    if (!title) {
      const res = NextResponse.json(
        { error: 'A product title is required.' },
        { status: 400 }
      );
      if (id.isNew) attachClientCookie(res, id.clientId);
      return res;
    }
    if (mode === 'audit' && existingTags.length === 0) {
      const res = NextResponse.json(
        { error: 'Paste at least one current tag to audit.' },
        { status: 400 }
      );
      if (id.isNew) attachClientCookie(res, id.clientId);
      return res;
    }

    // 2. Initialize the AI client (Zhipu GLM)
    const openai = new OpenAI({
      baseURL: 'https://open.bigmodel.cn/api/paas/v4/',
      apiKey: process.env.OPENAI_API_KEY || '',
    });

    const systemPrompt =
      mode === 'audit'
        ? [
            'You are a senior Etsy SEO consultant auditing a seller\'s existing tags.',
            'The seller gives you one listing title and the tags they currently use.',
            '',
            'Judge every current tag on these criteria:',
            '- Length: Etsy caps each tag at 20 characters. Flag anything longer, and anything suspiciously short or vague ("gift", "cute").',
            '- Repetition: tags that are near-duplicates of each other waste slots.',
            '- Buyer intent: tags should be phrases shoppers actually type, not internal descriptions.',
            '- Coverage: does the set cover material, style, occasion, recipient, and gift intent?',
            '',
            'Then write a replacement set of exactly 13 tags.',
            '',
            'Reply with a single JSON object only (no code fences, no commentary):',
            '{"verdict":"one sentence summary of the biggest problem","issues":[{"tag":"the current tag","problem":"max 12 words"}],"tags":["tag1","tag2","...13 items"],"notes":[{"tag":"one of your new tags","why":"max 10 words"}]}',
            '',
            'Rules for the replacement tags:',
            '1. Exactly 13 items, all lowercase, English.',
            '2. HARD LIMIT: every tag must be 20 characters or fewer, spaces included. Count each tag before you answer; a tag of 21 characters is worthless on Etsy.',
            '3. Never abbreviate, hyphenate or cut a word in half to fit. If a phrase is too long, pick a shorter phrase that means the same thing.',
            '4. Tags must read like something a shopper actually types: "moon pendant necklace", "gift for her", "soy candle tin". Do not invent abstract phrases like "silver ring occasion" or "ring elegant style".',
            '5. No duplicates and no near-duplicates; no more than 3 tags may start with the same first word.',
            '6. Cover different angles: product type, material, style, occasion, recipient, gift.',
            '7. "issues" holds at most 6 items - only the tags that actually have a problem.',
            '8. "notes" holds 3 to 5 items explaining your most important choices.',
          ].join('\n')
        : [
            'You are an expert Etsy tag strategist. Based on the product title and category provided, generate 13 high-quality English SEO search tags.',
            '',
            'Requirements:',
            '1. HARD LIMIT: each tag must be 20 characters or fewer, spaces included. Count before answering.',
            '2. Never abbreviate or cut a word in half to fit; choose a shorter phrase instead.',
            '3. Tags must read like real shopper searches, lowercase, no duplicates.',
            '4. No more than 3 tags may start with the same first word; vary product type, material, style, occasion and recipient.',
            '5. Return a pure JSON array only, with no extra explanation or code fences (do not use ```json).',
          ].join('\n');

    const userPrompt =
      mode === 'audit'
        ? `Listing title: ${title}\nCategory: ${category || 'not specified'}\nCurrent tags: ${existingTags}`
        : `Product title: ${title}\nCategory: ${category}`;

    // 3. Call the AI
    const askModel = async (sys: string, user: string) => {
      const completion = await openai.chat.completions.create({
        model: 'glm-4-flash',
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: user },
        ],
      });
      return completion.choices[0]?.message?.content || '';
    };

    const content = await askModel(systemPrompt, userPrompt);
    const parsed = parseJsonLoose(content);

    let issues: TagIssue[] = [];
    let notes: TagNote[] = [];
    let verdict = '';
    let tags: string[] = [];
    let bad: string[] = [];

    if (mode === 'audit') {
      const obj = (parsed ?? {}) as {
        verdict?: unknown;
        issues?: unknown;
        tags?: unknown;
        notes?: unknown;
      };
      ({ tags, bad } = coerceTags(obj.tags));
      verdict = String(obj.verdict ?? '').slice(0, 200);
      if (Array.isArray(obj.issues)) {
        issues = obj.issues
          .map((i) => {
            const row = (i ?? {}) as { tag?: unknown; problem?: unknown };
            return {
              tag: String(row.tag ?? '').trim(),
              problem: String(row.problem ?? '').trim(),
            };
          })
          .filter((i) => i.tag.length > 0)
          .slice(0, 6);
      }
      if (Array.isArray(obj.notes)) {
        notes = obj.notes
          .map((n) => {
            const row = (n ?? {}) as { tag?: unknown; why?: unknown };
            return {
              tag: String(row.tag ?? '').trim(),
              why: String(row.why ?? '').trim(),
            };
          })
          .filter((n) => n.tag.length > 0)
          .slice(0, 5);
      }
    } else {
      // 生成模式：模型可能返回数组，也可能返回 { tags: [...] }
      const asArray = Array.isArray(parsed) ? parsed : null;
      const asObject = parsed && !Array.isArray(parsed) ? (parsed as { tags?: unknown }) : null;
      ({ tags, bad } = coerceTags(asArray ?? asObject?.tags ?? []));
    }

    // 3b. 标签不足 13 条（超长或重复被剔除）时，做一次定向返修
    if (tags.length < TAG_TARGET) {
      const problems: string[] = [];
      if (bad.length) {
        problems.push(`These exceed 20 characters and were rejected: ${bad.join(', ')}`);
      }
      if (tags.length < TAG_TARGET) {
        problems.push(`Only ${tags.length} usable tags survived (duplicates or length).`);
      }
      const repairSystem = [
        'You fix Etsy tag sets. Answer with exactly 13 tags, all lowercase, each 20 characters or fewer including spaces.',
        'Count every tag before you answer. Never abbreviate or cut a word in half to fit; choose a shorter phrase instead.',
        'Every tag must read like a real shopper search phrase. No near-duplicates, no more than 3 tags starting with the same word.',
        'Reply with a pure JSON array of 13 strings only, no commentary, no code fences.',
      ].join('\n');
      const repairUser = [
        `Listing title: ${title}`,
        `Category: ${category || 'not specified'}`,
        problems.join('\n'),
        'Rewrite the whole set from scratch with the rules above. Do not reuse broken or truncated tags.',
      ].join('\n');

      const repairContent = await askModel(repairSystem, repairUser);
      const repairParsed = parseJsonLoose(repairContent);
      const repaired = coerceTags(
        Array.isArray(repairParsed)
          ? repairParsed
          : (repairParsed as { tags?: unknown } | null)?.tags
      );
      tags = repaired.tags.length > tags.length ? repaired.tags : tags;
    }

    if (tags.length === 0) {
      const res = NextResponse.json(
        { error: 'The AI returned no usable tags. Please try again.' },
        { status: 502 }
      );
      if (id.isNew) attachClientCookie(res, id.clientId);
      return res;
    }

    // 4. Consume a quota only after the AI returns successfully (failures don't count)
    const quota = await commit(id.clientKey);

    // 5. Return tags plus remaining quota for the frontend
    const res = NextResponse.json({ mode, tags, issues, notes, verdict, quota });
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
