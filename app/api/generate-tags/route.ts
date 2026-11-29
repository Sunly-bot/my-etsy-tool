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
    const words = tag.split(' ');
    if (tag.startsWith('for ')) {
      dropped.push(original);
      continue;
    }
    // 同一个词重复出现（silver silver / vintage vintage tin）直接丢掉
    if (new Set(words).size !== words.length) {
      dropped.push(original);
      continue;
    }
    if (words.length === 1 && WEAK_SINGLE_WORDS.has(tag)) {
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

// 从候选池里挑 13 条：前 9 条优先含产品词的短语，后 4 条留给礼物/场合类，避免整组都是产品变体
function pickTags(pool: string[], anchors: string[] = []): string[] {
  const score = (tag: string) => {
    const hit = anchors.some((anchor) => (anchor ? tag.includes(anchor) : false)) ? 200 : 0;
    const multi = tag.split(' ').length >= 2 ? 100 : 0;
    return hit + multi + tag.length;
  };
  const ranked = [...pool].sort((a, b) => score(b) - score(a));
  const anchored = ranked.filter((tag) => anchors.some((anchor) => anchor && tag.includes(anchor)));
  const others = ranked.filter((tag) => !anchors.some((anchor) => anchor && tag.includes(anchor)));

  const picked: string[] = [];
  const counts = new Map<string, number>();

  const take = (list: string[], limit: number) => {
    for (const cap of [MAX_PER_FIRST_WORD, MAX_PER_FIRST_WORD + 1, CANDIDATE_COUNT]) {
      for (const tag of list) {
        if (picked.length >= limit) break;
        if (picked.includes(tag)) continue;
        const first = tag.split(' ')[0];
        const used = counts.get(first) ?? 0;
        if (used >= cap) continue;
        picked.push(tag);
        counts.set(first, used + 1);
      }
      if (picked.length >= limit) break;
    }
  };

  // 9 条产品向 + 4 条场合/礼物向，再兜底补满
  take(anchored, anchors.length ? Math.min(TAG_TARGET, 9) : TAG_TARGET);
  if (picked.length < TAG_TARGET) take(others, TAG_TARGET);
  if (picked.length < TAG_TARGET) take(ranked, TAG_TARGET);

  return picked.slice(0, TAG_TARGET);
}

const SLOT_KEYS = ['product', 'material', 'style', 'occasion', 'recipient', 'gift'] as const;
type SlotKey = (typeof SLOT_KEYS)[number];
type Keywords = Record<SlotKey, string[]>;

function emptyKeywords(): Keywords {
  return { product: [], material: [], style: [], occasion: [], recipient: [], gift: [] };
}

function normalizeItem(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 槽位里的单个词：不超过 3 个词、不超过 16 字符，避免拼出来的标签过长
function usableItem(item: string): boolean {
  const words = item.split(' ').filter(Boolean);
  return item.length >= 3 && item.length <= 16 && words.length <= 3;
}

// 场合只能是真实的购买场景，避免模型塞进形容词
const OCCASIONS = new Set([
    'birthday', 'anniversary', 'christmas', 'holiday', 'holidays', 'wedding', 'housewarming',
    'graduation', 'valentine', 'valentines', 'mother day', 'father day', 'baby shower',
    'engagement', 'retirement', 'thank you', 'get well', 'new home', 'bridesmaid',
    'teacher', 'promotion', 'new job', 'self care', 'everyday', 'daily use', 'gift giving',
]);

const PRONOUNS = new Set(['him', 'her', 'them', 'himself', 'herself', 'themselves', 'man', 'woman', 'men', 'women', 'male', 'female']);

// 按槽位检查词条是否可用，顺手把 recipient 补成 "for xxx"
function normalizeSlotItem(key: SlotKey, raw: string): string {
  let item = normalizeItem(raw);
  if (!item) return '';
  if (key === 'recipient') {
    if (!item.startsWith('for ')) item = `for ${item.replace(/^for\s+/, '')}`;
  }
  return item;
}

function validSlotItem(key: SlotKey, item: string): boolean {
  if (!usableItem(item)) return false;
  const words = item.split(' ');
  if (words.some((w) => PRONOUNS.has(w) && !(key === 'recipient' && words[0] === 'for'))) return false;

  switch (key) {
    case 'product':
      return !item.includes('gift') && !item.startsWith('for ') && !item.includes('scent');
    case 'material':
      return !item.includes('gift') && !item.startsWith('for ');
    case 'style':
      return !item.includes('gift') && !item.startsWith('for ') && !item.includes('scent');
    case 'occasion':
      return OCCASIONS.has(item.replace(/'s$/, '').replace(/\s+/g, ' '));
    case 'recipient':
      return /^for [a-z][a-z' ]*$/.test(item) && words.length <= 3;
    case 'gift':
      return item.includes('gift');
    default:
      return true;
  }
}

function parseKeywords(input: unknown): Keywords {
  const out = emptyKeywords();
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;

  for (const key of SLOT_KEYS) {
    const list = Array.isArray(src[key]) ? src[key] : [];
    const seen = new Set<string>();
    for (const raw of list) {
      const value = normalizeSlotItem(key, String(raw ?? ''));
      if (!value || !validSlotItem(key, value) || seen.has(value)) continue;
      seen.add(value);
      out[key].push(value);
      if (out[key].length >= 10) break;
    }
  }

  return out;
}

function mergeKeywords(a: Keywords, b: Keywords): Keywords {
  const out = emptyKeywords();
  for (const key of SLOT_KEYS) {
    const seen = new Set<string>();
    for (const item of [...a[key], ...b[key]]) {
      if (seen.has(item)) continue;
      seen.add(item);
      out[key].push(item);
    }
  }
  return out;
}

// 按固定模板拼标签：材质+产品、风格+产品、产品+场合、产品+礼物、产品+收礼人，最后是单词兜底
function composeTags(keywords: Keywords): string[] {
  const out: string[] = [];
  const push = (value: string) => {
    const tag = value.replace(/\s+/g, ' ').trim();
    if (tag && tag.split(' ').length <= 3) out.push(tag);
  };

  for (const product of keywords.product) {
    for (const material of keywords.material) push(`${material} ${product}`);
    for (const style of keywords.style) push(`${style} ${product}`);
    for (const recipient of keywords.recipient) push(`${product} ${recipient}`);
    push(product);
  }
  for (const occasion of keywords.occasion) {
    for (const gift of keywords.gift) push(`${occasion} ${gift}`);
    push(`${occasion} gift`);
  }
  for (const gift of keywords.gift) push(gift);
  for (const material of keywords.material) {
    if (material.split(' ').length === 2) push(material);
  }
  for (const style of keywords.style) {
    if (style.split(' ').length === 2) push(style);
  }

  return out;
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

    // 2b. 模型只产关键词槽位，标签由代码按语法模板拼装
    const slotInstruction = [
      'You are a senior Etsy SEO strategist building listing tags.',
      'Etsy allows 13 tags, each 20 characters at most. Do not write full tags; fill keyword slots and the tags are assembled from them.',
      '',
      'Output a single JSON object, no code fences, no commentary:',
      '{"keywords":{"product":[],"material":[],"style":[],"occasion":[],"recipient":[],"gift":[]}}',
      '',
      'Rules for every slot:',
      '- 6 to 8 items each, lowercase, American English, no punctuation.',
      '- Each item is 1 or 2 words, 14 characters at most. Never abbreviate, hyphenate or truncate a word.',
      '- Use words real shoppers type; never invent unnatural word pairs. Never put a pronoun (him, her, men, women) in product, material or style.',
      '- product: a noun phrase for what the item is, e.g. "pendant necklace", "soy candle", "candle tin".',
      '- material: what it is made of, e.g. "sterling silver", "soy wax", "beeswax".',
      '- style: an adjective or adjective phrase for the look, e.g. "vintage", "minimalist", "moon", "farmhouse".',
      '- occasion: one event noun only, e.g. "birthday", "anniversary", "housewarming", "christmas". No adjectives here.',
      '- recipient: always two or three words starting with "for", e.g. "for her", "for mom", "for women".',
      '- gift: always contains the word gift, e.g. "gift for her", "gift idea", "handmade gift".',
    ].join('\n');

    const systemPrompt =
      mode === 'audit'
        ? [
            'First audit the tags the seller currently uses. Judge length (20 character cap, vague one-word tags), repetition, buyer intent and coverage.',
            '',
            'Put the audit result and the keyword slots in one JSON object:',
            '{"verdict":"one sentence summary of the biggest problem","issues":[{"tag":"current tag","problem":"max 12 words"}],"notes":[{"tag":"planned tag","why":"max 10 words"}],"keywords":{"product":[],"material":[],"style":[],"occasion":[],"recipient":[],"gift":[]}}',
            '"issues" holds at most 6 items; "notes" holds 3 to 5 items.',
            '',
            slotInstruction,
          ].join('\n')
        : slotInstruction;

    const userPrompt =
      mode === 'audit'
        ? `Listing title: ${title}\nCategory: ${category || 'not specified'}\nCurrent tags: ${existingTags}`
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

    const content = await askModel(systemPrompt, userPrompt);
    const parsed = (parseJsonLoose(content) ?? {}) as {
      verdict?: unknown;
      issues?: unknown;
      notes?: unknown;
      keywords?: unknown;
    };

    let issues: TagIssue[] = [];
    let notes: TagNote[] = [];
    let verdict = '';

    if (mode === 'audit') {
      verdict = String(parsed.verdict ?? '').slice(0, 200);
      if (Array.isArray(parsed.issues)) {
        issues = parsed.issues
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
      if (Array.isArray(parsed.notes)) {
        notes = parsed.notes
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
    }

    const keywords = parseKeywords(parsed.keywords);
    let tags = pickTags(cleanPool(composeTags(keywords)).pool, keywords.product);

    // 3b. 组合出的标签不足 13 条时，补一轮槽位再来一次
    if (tags.length < TAG_TARGET) {
      const used = (Object.keys(keywords) as SlotKey[])
        .flatMap((key) => keywords[key])
        .slice(0, 24)
        .join(', ');
      const repairSystem = [
        slotInstruction,
        '',
        `Skip these words, they are already used or produced bad tags: ${used}`,
        'Add fresh items that fill the gaps, especially occasion, recipient and gift.',
      ].join('\n');

      const repairContent = await askModel(repairSystem, userPrompt);
      const parsedRepair = (parseJsonLoose(repairContent) ?? {}) as { keywords?: unknown };
      const merged = mergeKeywords(keywords, parseKeywords(parsedRepair.keywords ?? parsedRepair));
      tags = pickTags(cleanPool(composeTags(merged)).pool, merged.product);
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
