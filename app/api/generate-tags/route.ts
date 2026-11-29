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
const CANDIDATE_COUNT = 24;
const MAX_PER_FIRST_WORD = 3;

// 把模型给的候选池清一遍：去空白、丢超长、去近重复
function cleanPool(input: unknown): { pool: string[]; bad: string[]; dropped: string[] } {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const pool: string[] = [];
  const bad: string[] = [];
  const dropped: string[] = [];

  for (const item of raw) {
    const tag = String(item ?? '').trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    // 词序无关的指纹，避免 "silver gift for anniversary" / "silver anniversary gift" 这类近重复
    const signal = tag.toLowerCase().split(' ').sort().join(' ');
    if (seen.has(signal)) {
      dropped.push(tag);
      continue;
    }
    seen.add(signal);
    if (tag.length > TAG_MAX_LEN) {
      bad.push(tag);
      continue;
    }
    pool.push(tag.toLowerCase());
  }

  return { pool, bad, dropped };
}

// 从候选池里挑 13 条：优先更具体的多词短语，并限制同一首词最多出现 3 次
function pickTags(pool: string[]): string[] {
  const ranked = [...pool].sort((a, b) => {
    const wordsA = a.split(' ').length;
    const wordsB = b.split(' ').length;
    const scoreA = (wordsA >= 2 ? 100 : 0) + a.length;
    const scoreB = (wordsB >= 2 ? 100 : 0) + b.length;
    return scoreB - scoreA;
  });

  const picked: string[] = [];
  const counts = new Map<string, number>();

  for (const cap of [MAX_PER_FIRST_WORD, MAX_PER_FIRST_WORD + 1, CANDIDATE_COUNT]) {
    for (const tag of ranked) {
      if (picked.length >= TAG_TARGET) break;
      if (picked.includes(tag)) continue;
      const first = tag.split(' ')[0];
      const used = counts.get(first) ?? 0;
      if (used >= cap) continue;
      picked.push(tag);
      counts.set(first, used + 1);
    }
    if (picked.length >= TAG_TARGET) break;
  }

  return picked.slice(0, TAG_TARGET);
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
            'Then write candidate tags for the replacement set: give 24 candidates, we pick the best 13.',
            '',
            'Reply with a single JSON object only (no code fences, no commentary):',
            '{"verdict":"one sentence summary of the biggest problem","issues":[{"tag":"the current tag","problem":"max 12 words"}],"tags":["candidate1","candidate2","...24 items"],"notes":[{"tag":"one of your candidates","why":"max 10 words"}]}',
            '',
            'Rules for the candidates:',
            '1. 24 items, all lowercase, English.',
            '2. HARD LIMIT: every tag must be 20 characters or fewer, spaces included. Count each tag before you answer; a tag of 21 characters is worthless on Etsy.',
            '3. Never abbreviate, hyphenate or cut a word in half to fit. If a phrase is too long, pick a shorter phrase that means the same thing.',
            '4. Tags must read like something a shopper actually types: "moon pendant necklace", "gift for her", "soy candle tin". Do not invent abstract phrases like "silver ring occasion" or "ring elegant style".',
            '5. No duplicates and no near-duplicates.',
            '6. Cover different angles: product type, material, style, occasion, recipient, gift.',
            '7. "issues" holds at most 6 items - only the tags that actually have a problem.',
            '8. "notes" holds 3 to 5 items explaining your most important choices.',
          ].join('\n')
        : [
            'You are an expert Etsy tag strategist. Based on the product title and category provided, write 24 candidate English SEO tags; the best 13 will be picked.',
            '',
            'Requirements:',
            '1. HARD LIMIT: each tag must be 20 characters or fewer, spaces included. Count before answering.',
            '2. Never abbreviate or cut a word in half to fit; choose a shorter phrase instead.',
            '3. Tags must read like real shopper searches, lowercase, no duplicates.',
            '4. Cover different angles: product type, material, style, occasion and recipient.',
            '5. Return a pure JSON array of 24 strings only, with no extra explanation or code fences (do not use ```json).',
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
    let pool: string[] = [];
    let bad: string[] = [];

    if (mode === 'audit') {
      const obj = (parsed ?? {}) as {
        verdict?: unknown;
        issues?: unknown;
        tags?: unknown;
        notes?: unknown;
      };
      ({ pool, bad } = cleanPool(obj.tags));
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
      ({ pool, bad } = cleanPool(asArray ?? asObject?.tags ?? []));
    }

    let tags = pickTags(pool);

    // 3b. 清完之后不足 13 条时，补一次候选（合并进候选池再挑）
    if (tags.length < TAG_TARGET) {
      const problems: string[] = [];
      if (bad.length) {
        problems.push(`These exceed 20 characters and were rejected: ${bad.join(', ')}`);
      }
      problems.push(`Only ${pool.length} usable candidates survived (length or duplicates).`);
      const repairSystem = [
        `You write Etsy tag candidates. Answer with ${CANDIDATE_COUNT} tags, all lowercase, each 20 characters or fewer including spaces.`,
        'Count every tag before you answer. Never abbreviate or cut a word in half to fit; choose a shorter phrase instead.',
        'Every tag must read like a real shopper search phrase. No near-duplicates.',
        'Avoid the words and phrasings already used in this list, they were rejected or too repetitive:',
        pool.slice(0, 8).join(', '),
        `Reply with a pure JSON array of ${CANDIDATE_COUNT} strings only, no commentary, no code fences.`,
      ].join('\n');
      const repairUser = [
        `Listing title: ${title}`,
        `Category: ${category || 'not specified'}`,
        problems.join('\n'),
        'Write a fresh batch of candidates with the rules above.',
      ].join('\n');

      const repairContent = await askModel(repairSystem, repairUser);
      const repairParsed = parseJsonLoose(repairContent);
      const extra = cleanPool(
        Array.isArray(repairParsed)
          ? repairParsed
          : (repairParsed as { tags?: unknown } | null)?.tags
      );
      tags = pickTags([...pool, ...extra.pool]);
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
