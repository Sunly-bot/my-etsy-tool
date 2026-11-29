// 生成次数限制（每日 10 次 / 每个浏览器）
//
// 设计说明：
// - 计数以「日期分桶」持久化到文件（data/usage-YYYY-MM-DD.json），
//   每天自然重置；服务重启后计数不丢失。
// - key 采用 clientId（浏览器持久 cookie，首次访问由服务端下发）+ 客户端 IP。
//   这样「每个浏览器」独立计数；清 cookie 会更换 clientId（见 readme 说明）。
// - 只有在真正调用 AI 之前通过 tryConsume() 计数成功后才会扣减，
//   避免请求失败也占额度（也可以改成先扣后调，按需调整）。

import { promises as fs } from 'fs';
import path from 'path';

export const DAILY_LIMIT = 10;

// 计数文件目录（放在项目根下 data/）
const DATA_DIR = path.join(process.cwd(), 'data');

type UsageFile = {
  date: string;
  counters: Record<string, number>;
};

// 用「日期」得到文件名，实现每天自然重置
function todayKey(): string {
  // 按服务器本地时区计算自然日
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fileFor(date: string): string {
  return path.join(DATA_DIR, `usage-${date}.json`);
}

async function readUsage(date: string): Promise<UsageFile> {
  try {
    const raw = await fs.readFile(fileFor(date), 'utf8');
    const parsed = JSON.parse(raw) as UsageFile;
    if (parsed && parsed.date === date && parsed.counters) return parsed;
  } catch {
    // 文件不存在或损坏都视为空
  }
  return { date, counters: {} };
}

async function writeUsage(usage: UsageFile): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  // 先写临时文件再改名，尽量避免并发写坏
  const target = fileFor(usage.date);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(usage), 'utf8');
  await fs.rename(tmp, target);
}

export type QuotaInfo = {
  limit: number;
  used: number;
  remaining: number;
  limited: boolean; // 是否已达上限
  date: string;
};

// 只读查询：用于 GET 状态、也用于 POST 预检
export async function getQuota(clientKey: string): Promise<QuotaInfo> {
  const date = todayKey();
  const usage = await readUsage(date);
  const used = usage.counters[clientKey] ?? 0;
  const remaining = Math.max(0, DAILY_LIMIT - used);
  return { limit: DAILY_LIMIT, used, remaining, limited: used >= DAILY_LIMIT, date };
}

export type ConsumeResult = {
  ok: boolean;
  info: QuotaInfo;
};

// 只读预检：不扣减，仅判断是否已超限（用于「先检查、成功后扣减」流程）
export async function precheck(clientKey: string): Promise<QuotaInfo> {
  return getQuota(clientKey);
}

// 成功后扣减：写入 used+1。用于确认 AI 调用成功后再计数，
// 避免因 AI 调用失败而白白消耗用户的每日额度。
export async function commit(clientKey: string): Promise<QuotaInfo> {
  const date = todayKey();
  const usage = await readUsage(date);
  const used = usage.counters[clientKey] ?? 0;
  usage.counters[clientKey] = used + 1;
  await writeUsage(usage);
  const newUsed = used + 1;
  return {
    limit: DAILY_LIMIT,
    used: newUsed,
    remaining: Math.max(0, DAILY_LIMIT - newUsed),
    limited: newUsed >= DAILY_LIMIT,
    date,
  };
}

// 原子扣减：成功时 used+1 并落盘；已超限则 ok=false
export async function tryConsume(clientKey: string): Promise<ConsumeResult> {
  const date = todayKey();
  const usage = await readUsage(date);
  const used = usage.counters[clientKey] ?? 0;
  if (used >= DAILY_LIMIT) {
    return {
      ok: false,
      info: { limit: DAILY_LIMIT, used, remaining: 0, limited: true, date },
    };
  }
  usage.counters[clientKey] = used + 1;
  await writeUsage(usage);
  const newUsed = used + 1;
  return {
    ok: true,
    info: {
      limit: DAILY_LIMIT,
      used: newUsed,
      remaining: Math.max(0, DAILY_LIMIT - newUsed),
      limited: newUsed >= DAILY_LIMIT,
      date,
    },
  };
}
