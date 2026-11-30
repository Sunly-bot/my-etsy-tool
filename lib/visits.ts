// 站点访问统计（自托管，不接第三方分析服务）
//
// 存储复用 Netlify Blobs REST：store = etsy-tag-visits
//   key = `${date}:${source}`  value = 当天该来源的访问次数
//
// source 优先取 utm_source，其次取 referer 的主机名，都没有就记 direct。
// 任何存储故障都静默失败——统计不能影响页面本身。

const STORAGE_TIMEOUT_MS = 3000;
const BLOBS_STORE = 'etsy-tag-visits';
let blobsDisabled = false;

export type SourceCount = { source: string; count: number };
export type DayCount = { date: string; total: number };
export type VisitStats = {
  ok: boolean;
  today: string;
  todayTotal: number;
  todaySources: SourceCount[];
  last7: DayCount[];
  last7Total: number;
};

function blobsReady(): boolean {
  return Boolean(process.env.NETLIFY_SITE_ID && process.env.NETLIFY_BLOBS_TOKEN) && !blobsDisabled;
}

function part(key: string): string {
  return encodeURIComponent(key);
}

function blobBase(): string {
  return `https://api.netlify.com/api/v1/blobs/${process.env.NETLIFY_SITE_ID}/${BLOBS_STORE}`;
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${process.env.NETLIFY_BLOBS_TOKEN}` };
}

function isFatal(err: unknown): boolean {
  return /missing|not configured|unauthorized|401|403|invalid/i.test(String((err as Error)?.message ?? err));
}

export function todayKey(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function normalizeSource(raw: string): string {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 24);
  return cleaned || 'direct';
}

async function blobRead(key: string): Promise<number> {
  const res = await fetch(`${blobBase()}/${part(key)}`, {
    headers: headers(),
    cache: 'no-store',
    signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
  });
  if (res.status === 404) return 0;
  if (!res.ok) throw new Error(`blobs-http-${res.status}`);
  const n = Number((await res.text()).trim());
  return Number.isFinite(n) ? n : 0;
}

async function blobWrite(key: string, value: number): Promise<void> {
  const res = await fetch(`${blobBase()}/${part(key)}`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'text/plain' },
    body: String(value),
    cache: 'no-store',
    signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`blobs-http-${res.status}`);
}

// 本地开发没有 Blobs 时，退到内存计数（进程重启即清零，只用于自测）
const memory = new Map<string, number>();

export async function recordVisit(rawSource: string): Promise<void> {
  const source = normalizeSource(rawSource);
  const key = `${todayKey()}:${source}`;

  if (!blobsReady()) {
    memory.set(key, (memory.get(key) ?? 0) + 1);
    return;
  }

  try {
    const next = (await blobRead(key)) + 1;
    await blobWrite(key, next);
  } catch (err) {
    if (isFatal(err)) blobsDisabled = true;
    memory.set(key, (memory.get(key) ?? 0) + 1);
  }
}

async function listKeys(): Promise<string[]> {
  if (!blobsReady()) return [];
  try {
    const res = await fetch(blobBase(), {
      headers: headers(),
      cache: 'no-store',
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`blobs-http-${res.status}`);
    const data = (await res.json()) as unknown;
    const rows = Array.isArray(data)
      ? data
      : Array.isArray((data as { blobs?: unknown })?.blobs)
        ? ((data as { blobs: unknown[] }).blobs as unknown[])
        : [];
    // 列表接口返回的 key 是 URL 编码过的，这里解回原文
    return rows
      .map((row) => {
        const key = typeof row === 'string' ? row : String((row as { key?: unknown })?.key ?? '');
        try {
          return decodeURIComponent(key);
        } catch {
          return key;
        }
      })
      .filter(Boolean);
  } catch (err) {
    if (isFatal(err)) blobsDisabled = true;
    return [];
  }
}

async function countFor(date: string): Promise<SourceCount[]> {
  const prefix = `${date}:`;
  const keys = (await listKeys()).filter((key) => key.startsWith(prefix));
  const rows: SourceCount[] = [];
  for (const key of keys.slice(0, 300)) {
    const source = key.slice(prefix.length);
    if (!source) continue;
    try {
      rows.push({ source, count: await blobRead(key) });
    } catch {
      // 单个键读失败不影响整体
    }
  }
  return rows.sort((a, b) => b.count - a.count);
}

function daysBack(n: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < n; i += 1) {
    const d = new Date(now.getTime() - i * 86400000);
    const pad = (x: number) => String(x).padStart(2, '0');
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  return out;
}

export async function getVisitStats(): Promise<VisitStats> {
  const dates = daysBack(7);
  const today = dates[0];
  const todaySources = await countFor(today);
  const todayTotal = todaySources.reduce((sum, row) => sum + row.count, 0);

  const last7: DayCount[] = [];
  for (const date of dates) {
    const rows = date === today ? todaySources : await countFor(date);
    last7.push({ date, total: rows.reduce((sum, row) => sum + row.count, 0) });
  }

  return {
    ok: blobsReady(),
    today,
    todayTotal,
    todaySources,
    last7,
    last7Total: last7.reduce((sum, row) => sum + row.total, 0),
  };
}
