'use client';

import { useState, useEffect } from 'react';
import { exportCsv, exportExcel, type ExportRow } from '@/lib/export';

type Quota = {
  limit: number;
  used: number;
  remaining: number;
  limited: boolean;
  date: string;
};

// Etsy 标签单条最大字符数
const TAG_MAX_LEN = 20;
// 接近超限的预警阈值（18/20 开始提示）
const TAG_WARN_LEN = 18;

type HistoryItem = {
  title: string;
  category: string;
  tags: string[];
};

export default function TagGenerator() {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  // 用于控制“已复制”提示的显示
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  // 导出成功/选中提示
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  // 每日次数限制状态（来自后端）
  const [quota, setQuota] = useState<Quota | null>(null);
  // 超限提示文案
  const [limitMsg, setLimitMsg] = useState<string | null>(null);

  // 0. 进入页面时拉取一次剩余次数（后端为准）
  const fetchQuota = async () => {
    try {
      const res = await fetch('/api/generate-tags', { method: 'GET' });
      if (res.ok) {
        const data: Quota = await res.json();
        setQuota(data);
        if (data.limited) {
          setLimitMsg('You have used all free generations for today. Come back tomorrow.');
        }
      }
    } catch {
      // 拉取失败不阻塞页面，生成时会再校验
    }
  };

  useEffect(() => {
    fetchQuota();
  }, []);

  // 1. 生成标签的主逻辑函数
  const handleGenerate = async () => {
    if (!title || !category) {
      alert('Please enter both a title and a category.');
      return;
    }

    // 前端预检：已超限则直接拦下（后端仍会二次校验，前端只是体验）
    if (quota?.limited) {
      setLimitMsg('You have used all free generations for today. Come back tomorrow.');
      return;
    }

    setIsLoading(true);
    setTags([]); // 清空旧标签
    setCopiedIndex(null); // 隐藏复制提示
    setExportMsg(null);
    setLimitMsg(null);

    try {
      const response = await fetch('/api/generate-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, category }),
      });

      // 【核心】后端返回 429 表示今天次数已用完
      if (response.status === 429) {
        const err = await response.json().catch(() => ({}));
        if (err?.quota) setQuota(err.quota);
        setLimitMsg(err?.message || 'You have used all free generations for today. Come back tomorrow.');
        return;
      }

      if (!response.ok) {
        throw new Error('Network request failed');
      }

      const data = await response.json();

      // 更新剩余次数
      if (data?.quota) setQuota(data.quota);

      // 【核心】兼容后端返回的多种数据结构
      let newTags: string[] = [];
      if (Array.isArray(data)) {
        newTags = data;
      } else if (data.tags && Array.isArray(data.tags)) {
        newTags = data.tags;
      } else {
        alert('No valid tags were generated. Please try again.');
        return;
      }

      // 去掉 AI 偶尔带回的多余空格
      newTags = newTags.map((t) => String(t).trim()).filter(Boolean);

      setTags(newTags);
      // 添加到历史记录（最多保留5条）
      setHistory((prev) =>
        [{ title, category, tags: newTags }, ...prev].slice(0, 5)
      );
    } catch (error) {
      console.error(error);
      alert('Generation failed. Please check that the service is running.');
    } finally {
      setIsLoading(false);
    }
  };

  // 2. 一键复制逻辑函数
  const copyToClipboard = (text: string, index: number) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedIndex(index); // 显示当前被复制的标签
        // 1.5秒后自动隐藏提示
        setTimeout(() => setCopiedIndex(null), 1500);
      })
      .catch(() => {
        alert('Copy failed. Please copy manually.');
      });
  };

  // 3. 一键复制全部标签（逗号分隔），方便直接粘进 Etsy
  const copyAll = () => {
    navigator.clipboard
      .writeText(tags.join(', '))
      .then(() => {
        setExportMsg('All tags copied!');
        setTimeout(() => setExportMsg(null), 1800);
      })
      .catch(() => alert('Copy failed. Please copy manually.'));
  };

  // 4. 导出逻辑：当前结果
  const buildCurrentRows = (): ExportRow[] => {
    if (!tags.length) return [];
    return [{ title, category, tags }];
  };

  // 5. 导出逻辑：全部历史记录
  const buildHistoryRows = (): ExportRow[] => history;

  const handleExport = (scope: 'current' | 'history', format: 'csv' | 'excel') => {
    const rows = scope === 'current' ? buildCurrentRows() : buildHistoryRows();
    if (!rows.length) {
      alert('There is no data to export.');
      return;
    }
    if (format === 'csv') {
      exportCsv(rows);
    } else {
      exportExcel(rows);
    }
    setExportMsg(
      `Exported ${rows.length} record(s) as ${format === 'csv' ? 'CSV' : 'Excel'}`
    );
    setTimeout(() => setExportMsg(null), 2000);
  };

  // 字符数样式：>=18 橙色预警，>20 红色超限
  const charCountClass = (len: number) => {
    if (len > TAG_MAX_LEN) return 'text-red-500 font-semibold';
    if (len >= TAG_WARN_LEN) return 'text-amber-500';
    return 'text-gray-400';
  };

  // 是否有超限标签
  const overLimitTags = tags.filter((t) => t.length > TAG_MAX_LEN);
  const hasOverLimit = overLimitTags.length > 0;

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white p-8 rounded-xl shadow-md">
        <h1 className="text-2xl font-bold mb-6 text-gray-800">Etsy Tag Generator</h1>

        {/* 每日次数展示 */}
        {quota && (
          <div className="mb-4 flex items-center justify-between rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-sm">
            <span className="text-gray-600">
              Free generations remaining today
            </span>
            <span
              className={
                quota.remaining <= 0
                  ? 'font-semibold text-red-500'
                  : quota.remaining <= 3
                    ? 'font-semibold text-amber-500'
                    : 'font-semibold text-gray-800'
              }
            >
              {quota.remaining} / {quota.limit}
            </span>
          </div>
        )}

        {/* 超限提示：明天再来 */}
        {limitMsg && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-600">
            {limitMsg}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Product title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Handmade Silver Ring"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Category
            </label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. wallets"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition"
            />
          </div>

          <button
            onClick={handleGenerate}
            disabled={isLoading || !!quota?.limited}
            className={`w-full py-2.5 rounded-lg text-white font-medium transition duration-200 flex items-center justify-center gap-2 ${
              isLoading || quota?.limited
                ? 'bg-blue-400 cursor-not-allowed'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {isLoading && (
              <span
                className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"
                aria-hidden="true"
              />
            )}
            {isLoading
              ? 'Analyzing SEO potential with AI...'
              : quota?.limited
                ? 'Daily limit reached. Come back tomorrow'
                : 'Generate tags'}
          </button>
        </div>

        {/* AI 加载动画 */}
        {isLoading && (
          <div className="mt-6 flex flex-col items-center justify-center py-6 text-center">
            <span
              className="h-10 w-10 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600"
              aria-hidden="true"
            />
            <p className="mt-4 text-sm text-gray-500">
              AI is analyzing SEO potential... this usually takes a few seconds.
            </p>
          </div>
        )}

        {/* 生成的标签区域 */}
        {tags.length > 0 && !isLoading && (
          <div className="mt-8">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <h2 className="text-lg font-semibold text-gray-800">
                Generated tags (click to copy)
              </h2>
              <button
                onClick={copyAll}
                className="text-sm text-blue-600 hover:text-blue-800 underline"
              >
                Copy all
              </button>
            </div>

            {/* 字数超限总体预警 */}
            {hasOverLimit && (
              <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-600">
                {overLimitTags.length} tag(s) exceed Etsy's 20-character limit. Please edit them before use.
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {tags.map((tag, index) => {
                const len = tag.length;
                const over = len > TAG_MAX_LEN;
                return (
                  <span
                    key={index}
                    onClick={() => copyToClipboard(tag, index)}
                    className={`inline-flex items-center gap-1.5 text-sm px-3 py-1 rounded-full cursor-pointer transition-colors select-none relative border ${
                      over
                        ? 'bg-red-50 hover:bg-red-100 text-red-700 border-red-300'
                        : 'bg-gray-200 hover:bg-gray-300 text-gray-800 border-transparent'
                    }`}
                    title={over ? 'Exceeds the 20-character limit' : 'Click to copy'}
                  >
                    {tag}
                    <span
                      className={`text-[10px] leading-none ${charCountClass(len)}`}
                    >
                      {len}/{TAG_MAX_LEN}
                    </span>
                    {/* 复制成功提示 */}
                    {copiedIndex === index && (
                      <span className="absolute -top-6 left-1/2 transform -translate-x-1/2 bg-green-500 text-white text-xs px-2 py-0.5 rounded shadow-md whitespace-nowrap z-10">
                        Copied!
                      </span>
                    )}
                  </span>
                );
              })}
            </div>

            {/* 导出按钮组 */}
            <div className="mt-6 pt-4 border-t border-gray-100">
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  onClick={() => handleExport('current', 'csv')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 transition"
                >
                  Download CSV
                </button>
                <button
                  onClick={() => handleExport('current', 'excel')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-green-300 text-green-700 hover:bg-green-50 transition"
                >
                  Download Excel
                </button>
                {exportMsg && (
                  <span className="text-sm text-green-600">{exportMsg}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 历史记录 + 批量导出 */}
        {history.length > 0 && !isLoading && (
          <div className="mt-8 pt-6 border-t border-gray-100">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <h2 className="text-lg font-semibold text-gray-800">
                History ({history.length})
              </h2>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => handleExport('history', 'csv')}
                  className="text-sm text-blue-600 hover:text-blue-800 underline"
                >
                  Export history CSV
                </button>
                <button
                  onClick={() => handleExport('history', 'excel')}
                  className="text-sm text-green-600 hover:text-green-800 underline"
                >
                  Export history Excel
                </button>
              </div>
            </div>
            <ul className="space-y-2">
              {history.map((item, i) => (
                <li
                  key={i}
                  className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700"
                >
                  <span className="font-medium text-gray-800">{item.title}</span>
                  <span className="text-gray-400 ml-2">({item.category})</span>
                  <span className="text-gray-400 ml-2">
                    · {item.tags.length} tags
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <footer className="mt-8 flex items-center justify-center gap-4 text-xs text-gray-400">
        <a href="/privacy" className="hover:text-gray-600 underline">
          Privacy Policy
        </a>
        <a href="/terms" className="hover:text-gray-600 underline">
          Terms of Service
        </a>
      </footer>
    </div>
  );
}
