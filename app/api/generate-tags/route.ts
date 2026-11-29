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
const CANDIDATE_COUNT = 16;
const MAX_PER_FIRST_WORD = 3;

// 没有检索价值的单词标签
const WEAK_SINGLE_WORDS = new Set(['gift', 'gifts', 'cute', 'cool', 'nice', 'pretty', 'handmade', 'new', 'item']);

// 把模型给的候选池清一遍：整形、丢超长、去近重复和无效单词标签
function cleanPool(input: unknown): { pool: string[]; bad: string[]; dropped: string[] } {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const pool: string[] = [];
  const bad: string[] = [];
  const dropped: string[] = [];

  for (const item of raw) {
    const original = String(item ?? '').trim().replace(/\s+/g, ' ');
    if (!original) continue;
    const tag = original.toLowerCase();
    if (tag.split(' ').length === 1 && WEAK_SINGLE_WORDS.has(tag)) {
      dropped.push(original);
      continue;
    }
    if (tag.length > TAG_MAX_LEN) {
      bad.push(original);
      continue;
    }

    // 词序无关的指纹，避免 "silver gift for anniversary" / "silver anniversary gift" 这类近重复
    const signal = tag.split(' ').sort().join(' ');
    if (seen.has(signal)) {
      dropped.push(original);
      continue;
    }
    seen.add(signal);
    pool.push(tag);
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
            'Then write candidate tags for the replacement set: give 16 candidates, we pick the best 13.',
            '',
            'Reply with a single JSON object only (no code fences, no commentary):',
            '{"verdict":"one sentence summary of the biggest problem","issues":[{"tag":"the current tag","problem":"max 12 words"}],"tags":["candidate1","candidate2","...16 items"],"notes":[{"tag":"one of your candidates","why":"max 10 words"}]}',
            '',
            'Rules for the candidates:',
            '1. 16 items, all lowercase, English.',
            '2. Every tag must be 20 characters or fewer, spaces included. Aim for 10-18 characters and count before answering; over-long tags are discarded.',
            '3. Never abbreviate, hyphenate or cut a word in half to fit. If a phrase is too long, pick a shorter phrase that means the same thing.',
            '4. Tags must read like something a shopper actually types: "moon pendant necklace", "gift for her", "soy candle tin". Do not invent abstract phrases like "silver ring occasion" or "ring elegant style".',
            '5. No duplicates and no near-duplicates. Vary the first word across candidates.',
            '6. Cover product type, material, style, occasion, recipient, gift.',
            '7. "issues" holds at most 6 items - only the tags that actually have a problem.',
            '8. "notes" holds 3 to 5 items explaining your most important choices.',
          ].join('\n')
        : [
            'You are an expert Etsy tag strategist. Based on the product title and category provided, write 24 candidate English SEO tags; the best 13 will be picked.',
            '',
            'Requirements:',
            '1. Each tag must be 20 characters or fewer, spaces included; aim for 10-18 characters.',
            '2. Never abbreviate or cut a word in half to fit; choose a shorter phrase instead.',
            '3. Tags must read like real shopper searches, lowercase, no duplicates.',
            '4. Cover different angles: product type, material, style, occasion and recipient.',
            '5. Return a pure JSON array of 24 strings only, with no extra explanation or code fences (do not use ```json).',
          ].join('\n');

    const userPrompt =
      mode === 'audit'
        ? `Listing title: ${title}\nCategory: ${category || 'not specified'}\nCurrent tags: ${existingTags}`
        : `Product title: ${title}\nCategory: ${category}`;

    // 3. 三路并行出候选：产品/材质、场合/收礼人、风格/同义词。合成一个池子后由代码挑 13 条
    const ANGLES = [
      'Focus on product type and material: what exactly is it, what is it made of, what form does it take.',
      'Focus on occasion, recipient and gift intent: who is it for, when is it given.',
      'Focus on style, aesthetic and synonyms: how a shopper describes the look in their own words.',
    ];

    const batchSystem = (angle: string) =>
      [
        `You write Etsy tag candidates for a listing. Return ${CANDIDATE_COUNT} tags: all lowercase, English.`,
        `Each tag must be 20 characters or fewer including spaces. Aim for 10-18 characters. Count the characters before you answer.`,
        'Never abbreviate, hyphenate or cut a word in half to fit; if a phrase is too long, use a shorter phrase with the same meaning.',
        'Every tag must read like something a shopper actually types, for example "moon pendant necklace", "gift for her", "soy candle tin". Never invent abstract phrases.',
        'No duplicates and no near-duplicates. Vary the first word; do not start every tag with the same word.',
        angle,
        `Reply with a pure JSON array of ${CANDIDATE_COUNT} strings only, no commentary, no code fences.`,
      ].join('\n');

    const batchUser =
      mode === 'audit'
        ? `Listing title: ${title}\nCategory: ${category || 'not specified'}\nCurrent tags: ${existingTags}\nRewrite tags that fix the problems in the current set.`
        : `Product title: ${title}\nCategory: ${category || 'not specified'}`;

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

    let issues: TagIssue[] = [];
    let notes: TagNote[] = [];
    let verdict = '';
    let pool: string[] = [];
    let bad: string[] = [];

    if (mode === 'audit') {
      // 改稿模式：第一路同时产出诊断结论，另外两路纯候选
      const [auditContent, ...extraBatches] = await Promise.all([
        askModel(systemPrompt, userPrompt),
        ...ANGLES.slice(1).map((angle) => askModel(batchSystem(angle), batchUser)),
      ]);

      const obj = (parseJsonLoose(auditContent) ?? {}) as {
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
      for (const content of extraBatches) {
        const parsedExtra = parseJsonLoose(content);
        pool.push(...cleanPool(parsedExtra).pool);
      }
    } else {
      const batches = await Promise.all(ANGLES.map((angle) => askModel(batchSystem(angle), batchUser)));
      for (const content of batches) {
        pool.push(...cleanPool(parseJsonLoose(content)).pool);
      }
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
