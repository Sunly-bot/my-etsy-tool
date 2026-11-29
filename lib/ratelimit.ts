// Daily generation quota (10 free generations per browser per day).
//
// Storage backends (自动选择，按优先级):
// 1. Upstash Redis (REST API) —— 生产环境推荐。设置以下任意一组环境变量即可：
//      UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//      KV_REST_API_URL       + KV_REST_API_TOKEN        (Vercel KV / Marketplace Upstash 自动注入)
// 2. 本地文件 —— 本地开发 / 自建服务器（可写磁盘）使用：
//      <项目根>/data/usage-YYYY-MM-DD.json
// 3. 可写临时目录 —— Serverless 环境无 Redis 时的兜底（/tmp），实例重启会丢失计数。
//
// 任何存储故障都不会让接口 500：计数失败视为「未超限」，优先保证用户能用。
//
// key 采用 clientId（浏览器持久 cookie，服务端下发）+ 客户端 IP，
// 因此「每个浏览器」独立计数。仅当 AI 调用成功后 commit() 才扣次数。

export const DAILY_LIMIT = 10;

// 单次存储操作的最长等待时间：任何后端卡住都立刻退到下一个，保证接口不挂死
const STORAGE_TIMEOUT_MS = 3000;

function withTimeout<T>(p: Promise<T>, ms = STORAGE_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('storage-timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

type UsageFile = {
  date: string;
  counters: Record<string, number>;
};

export type QuotaInfo = {
  limit: number;
  used: number;
  remaining: number;
  limited: boolean;
  date: string;
};

export type ConsumeResult = {
  ok: boolean;
  info: QuotaInfo;
};

// ---------------------------------------------------------------- date bucket

function todayKey(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------------------------------------------------------------- Redis (REST)

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

async function redisCmd(cmd: (string | number)[]): Promise<unknown> {
  const cfg = redisConfig();
  if (!cfg) throw new Error('redis-not-configured');
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmd),
    cache: 'no-store',
    signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`redis-http-${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}

function redisKey(date: string, clientKey: string): string {
  return `etsy:tags:usage:${date}:${clientKey}`;
}

async function redisGet(date: string, clientKey: string): Promise<number> {
  const raw = await redisCmd(['GET', redisKey(date, clientKey)]);
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
}

async function redisIncr(date: string, clientKey: string): Promise<number> {
  const key = redisKey(date, clientKey);
  const n = Number(await redisCmd(['INCR', key]));
  if (n === 1) {
    // 当天首次写入，给个 2 天过期，避免键无限增长
    await redisCmd(['EXPIRE', key, 172800]);
  }
  return Number.isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------- Netlify Blobs

// Netlify 自带的键值存储：部署在 Netlify 上时无需任何第三方账号即可持久化计数，
// 跨函数实例共享（不像 /tmp 那样各算各的）。
//
// 需要两个环境变量（在 Netlify 站点设置里配置）：
//   NETLIFY_SITE_ID      —— 站点 ID
//   NETLIFY_BLOBS_TOKEN  —— Netlify 个人访问令牌（有 Blobs 读写权限）
function blobsEnabled(): boolean {
  if (!process.env.NETLIFY_SITE_ID || !process.env.NETLIFY_BLOBS_TOKEN) return false;
  if (blobsDisabled) return false;
  return true;
}

// 一旦确认不可用就本次进程内不再尝试，避免每个请求都白等超时
let blobsDisabled = false;

// 直接调用 Netlify Blobs 的 REST 接口，避免在函数里加载 SDK 造成的挂起
const BLOBS_STORE = 'etsy-tag-usage';

function blobsUrl(date: string, clientKey: string): string {
  const siteId = process.env.NETLIFY_SITE_ID as string;
  const key = encodeURIComponent(`${date}:${clientKey}`);
  return `https://api.netlify.com/api/v1/blobs/${siteId}/${BLOBS_STORE}/${key}`;
}

function blobsHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${process.env.NETLIFY_BLOBS_TOKEN}` };
}

async function blobsRead(date: string, clientKey: string): Promise<number> {
  try {
    const res = await fetch(blobsUrl(date, clientKey), {
      headers: blobsHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
    if (res.status === 404) return 0;
    if (!res.ok) throw new Error(`blobs-http-${res.status}`);
    const n = Number((await res.text()).trim());
    return Number.isFinite(n) ? n : 0;
  } catch (err) {
    if (blobsFatal(err)) blobsDisabled = true;
    throw err;
  }
}

async function blobsIncr(date: string, clientKey: string): Promise<number> {
  try {
    const cur = await blobsRead(date, clientKey);
    const next = cur + 1;
    const res = await fetch(blobsUrl(date, clientKey), {
      method: 'PUT',
      headers: { ...blobsHeaders(), 'Content-Type': 'text/plain' },
      body: String(next),
      cache: 'no-store',
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`blobs-http-${res.status}`);
    return next;
  } catch (err) {
    if (blobsFatal(err)) blobsDisabled = true;
    throw err;
  }
}

// 配置或权限类错误才需要永久关闭；偶发网络错误留给下一次请求重试
function blobsFatal(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /missing|not configured|unauthorized|401|403|invalid/i.test(msg);
}

// ---------------------------------------------------------------- File backend

function dataDir(): string {
  if (process.env.USAGE_DIR) return process.env.USAGE_DIR;
  // Serverless 只允许写 /tmp；自建服务器 / 本地开发用项目内 data/
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) return '/tmp/etsy-usage';
  return `${process.cwd()}/data`;
}

async function fileRead(date: string, clientKey: string): Promise<number> {
  const { promises: fs } = await import('fs');
  const path = await import('path');
  const file = path.join(dataDir(), `usage-${date}.json`);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as UsageFile;
    if (parsed && parsed.date === date && parsed.counters) {
      return parsed.counters[clientKey] ?? 0;
    }
  } catch {
    // 文件不存在或损坏都视为 0
  }
  return 0;
}

async function fileIncr(date: string, clientKey: string): Promise<number> {
  const { promises: fs } = await import('fs');
  const path = await import('path');
  const dir = dataDir();
  const file = path.join(dir, `usage-${date}.json`);
  let usage: UsageFile = { date, counters: {} };
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as UsageFile;
    if (parsed && parsed.date === date && parsed.counters) usage = parsed;
  } catch {
    // 视为空文件
  }
  const next = (usage.counters[clientKey] ?? 0) + 1;
  usage.counters[clientKey] = next;
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(usage), 'utf8');
  await fs.rename(tmp, file);
  return next;
}

// ---------------------------------------------------------------- unified ops

async function readCount(date: string, clientKey: string): Promise<number> {
  if (redisConfig()) {
    try {
      return await redisGet(date, clientKey);
    } catch {
      /* fall through to next backend */
    }
  }
  if (blobsEnabled()) {
    try {
      return await blobsRead(date, clientKey);
    } catch {
      /* fall through to file */
    }
  }
  try {
    return await fileRead(date, clientKey);
  } catch {
    return 0;
  }
}

async function incrCount(date: string, clientKey: string): Promise<number> {
  if (redisConfig()) {
    try {
      return await redisIncr(date, clientKey);
    } catch {
      /* fall through to next backend */
    }
  }
  if (blobsEnabled()) {
    try {
      return await blobsIncr(date, clientKey);
    } catch {
      /* fall through to file */
    }
  }
  try {
    return await fileIncr(date, clientKey);
  } catch {
    // 存储不可写：不阻塞服务，按本次请求成功计
    return (await readCount(date, clientKey).catch(() => 0)) + 1;
  }
}

function quotaOf(used: number, date: string): QuotaInfo {
  return {
    limit: DAILY_LIMIT,
    used,
    remaining: Math.max(0, DAILY_LIMIT - used),
    limited: used >= DAILY_LIMIT,
    date,
  };
}

// ---------------------------------------------------------------- public API

export async function getQuota(clientKey: string): Promise<QuotaInfo> {
  const date = todayKey();
  return quotaOf(await readCount(date, clientKey), date);
}

// 只读预检：不扣减，仅判断是否已超限
export async function precheck(clientKey: string): Promise<QuotaInfo> {
  return getQuota(clientKey);
}

// AI 调用成功后扣减一次
export async function commit(clientKey: string): Promise<QuotaInfo> {
  const date = todayKey();
  return quotaOf(await incrCount(date, clientKey), date);
}

// 原子扣减：已超限则 ok=false
export async function tryConsume(clientKey: string): Promise<ConsumeResult> {
  const date = todayKey();
  const used = await readCount(date, clientKey);
  if (used >= DAILY_LIMIT) {
    return { ok: false, info: quotaOf(used, date) };
  }
  return { ok: true, info: quotaOf(await incrCount(date, clientKey), date) };
}
