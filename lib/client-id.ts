// 解析「浏览器身份」，用于每日次数限制。
//
// 身份 = clientId cookie（服务端首次下发，持久 1 年）+ 客户端 IP。
// 这样可以做到「每个浏览器分别计数」：
//   - 同一浏览器：cookie 稳定 -> 稳定计数
//   - 不同浏览器：cookie 不同 -> 各算各的
// 注意：用户手动清除 cookie 会更换 clientId（会重新计数）。
// 如需更强约束，可改为账号体系或设备指纹。

import { NextResponse } from 'next/server';

export const CLIENT_COOKIE = 'etsy_client_id';

// 从请求中解析客户端 IP（兼容常见反代头）
export function getClientIp(req: Request): string {
  const h = req.headers;
  const xff = h.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return (
    h.get('x-real-ip') ||
    h.get('cf-connecting-ip') ||
    'unknown'
  );
}

// 简易随机 id（无需额外依赖）
function makeId(): string {
  return (
    Date.now().toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10)
  );
}

// 解析 cookie
function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
  });
  return out;
}

export type ClientIdentity = {
  clientKey: string; // 用于计数的 key
  clientId: string; // cookie 里的 id（或新建的）
  isNew: boolean; // 是否是本次新建的 cookie
  ip: string;
};

// 解析身份；若没有 cookie，会生成一个新的（调用方负责 Set-Cookie 写回）
export function getClientIdentity(req: Request): ClientIdentity {
  const cookies = parseCookies(req);
  const ip = getClientIp(req);
  let clientId = cookies[CLIENT_COOKIE];
  let isNew = false;
  if (!clientId) {
    clientId = makeId();
    isNew = true;
  }
  // key 组合 clientId + ip，避免同一人伪造任意 cookie 无限刷
  const clientKey = `${clientId}|${ip}`;
  return { clientKey, clientId, isNew, ip };
}

// 在响应上写入持久 cookie
export function attachClientCookie(
  res: NextResponse,
  clientId: string
): NextResponse {
  res.cookies.set(CLIENT_COOKIE, clientId, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365, // 1 年
  });
  return res;
}
