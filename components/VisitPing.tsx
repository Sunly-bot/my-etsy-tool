'use client';

import { useEffect } from 'react';

// 每个浏览会话打一次点，不阻塞渲染、失败也不影响页面
export default function VisitPing() {
  useEffect(() => {
    try {
      if (sessionStorage.getItem('visit-ping') === '1') return;
      sessionStorage.setItem('visit-ping', '1');

      const params = new URLSearchParams(window.location.search);
      const utm = params.get('utm_source');
      const referer = document.referrer ? new URL(document.referrer).hostname : '';
      const source = utm || referer || 'direct';

      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // sessionStorage 被禁用时静默跳过
    }
  }, []);

  return null;
}
