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

type TagIssue = { tag: string; problem: string };
type TagNote = { tag: string; why: string };

type Mode = 'generate' | 'audit';

type HistoryItem = {
  title: string;
  category: string;
  tags: string[];
};

// Etsy 标签单条最大字符数
const TAG_MAX_LEN = 20;
// 接近超限的预警阈值
const TAG_WARN_LEN = 18;

type Props = {
  /** 进入页面时预填的品类（品类落地页使用） */
  defaultCategory?: string;
  /** 品类页直接锁定品类，不允许修改 */
  lockCategory?: boolean;
  /** 卡片标题 */
  heading?: string;
};

export default function TagGenerator({
  defaultCategory = '',
  lockCategory = false,
  heading = 'Etsy Tag Generator',
}: Props) {
  const [mode, setMode] = useState<Mode>('generate');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(defaultCategory);
  const [existingTags, setExistingTags] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [issues, setIssues] = useState<TagIssue[]>([]);
  const [notes, setNotes] = useState<TagNote[]>([]);
  const [verdict, setVerdict] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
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

  const resetResult = () => {
    setTags([]);
    setIssues([]);
    setNotes([]);
    setVerdict('');
    setCopiedIndex(null);
    setExportMsg(null);
    setLimitMsg(null);
  };

  // 1. 主逻辑：生成 / 改稿
  const handleRun = async () => {
    if (!title) {
      alert('Please enter the product title.');
      return;
    }
    if (mode === 'generate' && !category) {
      alert('Please enter a category.');
      return;
    }
    if (mode === 'audit' && existingTags.trim().length === 0) {
      alert('Paste at least one of your current tags to audit.');
      return;
    }

    if (quota?.limited) {
      setLimitMsg('You have used all free generations for today. Come back tomorrow.');
      return;
    }

    setIsLoading(true);
    resetResult();

    try {
      const response = await fetch('/api/generate-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          title,
          category,
          tags: mode === 'audit' ? existingTags : '',
        }),
      });

      if (response.status === 429) {
        const err = await response.json().catch(() => ({}));
        if (err?.quota) setQuota(err.quota);
        setLimitMsg(err?.message || 'You have used all free generations for today. Come back tomorrow.');
        return;
      }

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        alert(err?.error || 'Generation failed. Please try again.');
        return;
      }

      const data = await response.json();
      if (data?.quota) setQuota(data.quota);

      const newTags: string[] = Array.isArray(data?.tags)
        ? data.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : [];

      if (newTags.length === 0) {
        alert('No valid tags were returned. Please try again.');
        return;
      }

      setTags(newTags);
      setIssues(Array.isArray(data?.issues) ? data.issues : []);
      setNotes(Array.isArray(data?.notes) ? data.notes : []);
      setVerdict(typeof data?.verdict === 'string' ? data.verdict : '');
      setHistory((prev) => [{ title, category, tags: newTags }, ...prev].slice(0, 5));
    } catch (error) {
      console.error(error);
      alert('Generation failed. Please check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  // 2. 复制单条
  const copyToClipboard = (text: string, index: number) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedIndex(index);
        setTimeout(() => setCopiedIndex(null), 1500);
      })
      .catch(() => alert('Copy failed. Please copy manually.'));
  };

  // 3. 复制全部
  const copyAll = () => {
    navigator.clipboard
      .writeText(tags.join(', '))
      .then(() => {
        setExportMsg('All tags copied!');
        setTimeout(() => setExportMsg(null), 1800);
      })
      .catch(() => alert('Copy failed. Please copy manually.'));
  };

  // 4. 导出
  const handleExport = (scope: 'current' | 'history', format: 'csv' | 'excel') => {
    const rows: ExportRow[] =
      scope === 'current'
        ? tags.length
          ? [{ title, category, tags }]
          : []
        : history;
    if (!rows.length) {
      alert('There is no data to export.');
      return;
    }
    if (format === 'csv') {
      exportCsv(rows);
    } else {
      exportExcel(rows);
    }
    setExportMsg(`Exported ${rows.length} record(s) as ${format === 'csv' ? 'CSV' : 'Excel'}`);
    setTimeout(() => setExportMsg(null), 2000);
  };

  const charCountClass = (len: number) => {
    if (len > TAG_MAX_LEN) return 'text-red-500 font-semibold';
    if (len >= TAG_WARN_LEN) return 'text-amber-500';
    return 'text-gray-400';
  };

  const overLimitTags = tags.filter((t) => t.length > TAG_MAX_LEN);
  const hasOverLimit = overLimitTags.length > 0;
  const disabled = isLoading || !!quota?.limited;

  return (
    <div className="w-full max-w-2xl bg-white p-6 sm:p-8 rounded-xl shadow-md text-left">
      <h2 className="text-xl font-bold mb-4 text-gray-800">{heading}</h2>

      {/* 模式切换 */}
      <div className="mb-5 flex rounded-lg bg-gray-100 p-1 text-sm">
        <button
          onClick={() => {
            setMode('generate');
            resetResult();
          }}
          className={`flex-1 rounded-md px-3 py-2 font-medium transition ${
            mode === 'generate'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          Generate from scratch
        </button>
        <button
          onClick={() => {
            setMode('audit');
            resetResult();
          }}
          className={`flex-1 rounded-md px-3 py-2 font-medium transition ${
            mode === 'audit'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          Audit my listing
        </button>
      </div>

      {/* 每日次数 */}
      {quota && (
        <div className="mb-4 flex items-center justify-between rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-sm">
          <span className="text-gray-600">Free generations remaining today</span>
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

      {limitMsg && (
        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-600">
          {limitMsg}
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            {mode === 'audit' ? 'Your listing title' : 'Product title'}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Handmade Silver Moon Pendant Necklace"
            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Category {mode === 'audit' && <span className="text-gray-400">(optional)</span>}
          </label>
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            disabled={lockCategory}
            placeholder="e.g. jewelry"
            className={`w-full px-4 py-2 border rounded-lg outline-none transition ${
              lockCategory
                ? 'bg-gray-50 border-gray-200 text-gray-500 cursor-not-allowed'
                : 'border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent'
            }`}
          />
        </div>

        {mode === 'audit' && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Your current tags
            </label>
            <textarea
              value={existingTags}
              onChange={(e) => setExistingTags(e.target.value)}
              rows={3}
              placeholder="Paste the tags from your listing, separated by commas"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition resize-y"
            />
            <p className="mt-1 text-xs text-gray-400">
              We flag over-length tags, near-duplicates and tags buyers never search for.
            </p>
          </div>
        )}

        <button
          onClick={handleRun}
          disabled={disabled}
          className={`w-full py-2.5 rounded-lg text-white font-medium transition duration-200 flex items-center justify-center gap-2 ${
            disabled ? 'bg-blue-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700'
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
              : mode === 'audit'
                ? 'Audit and rewrite my tags'
                : 'Generate tags'}
        </button>
      </div>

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

      {/* 改稿结果：总评 + 问题清单 */}
      {(verdict || issues.length > 0) && !isLoading && (
        <div className="mt-8">
          {verdict && (
            <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
              <span className="font-semibold">Verdict: </span>
              {verdict}
            </div>
          )}
          {issues.length > 0 && (
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-gray-800 mb-2">
                Problems found in your current tags
              </h3>
              <ul className="space-y-1.5">
                {issues.map((issue, i) => (
                  <li key={i} className="text-sm text-gray-600">
                    <span className="font-mono text-red-600 line-through">{issue.tag}</span>
                    <span className="text-gray-400 mx-1.5">→</span>
                    {issue.problem}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* 标签结果 */}
      {tags.length > 0 && !isLoading && (
        <div className="mt-6">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <h3 className="text-base font-semibold text-gray-800">
              {mode === 'audit' ? 'Rewritten tags (click to copy)' : 'Generated tags (click to copy)'}
            </h3>
            <button onClick={copyAll} className="text-sm text-blue-600 hover:text-blue-800 underline">
              Copy all
            </button>
          </div>

          {hasOverLimit && (
            <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-600">
              {overLimitTags.length} tag(s) exceed Etsy&apos;s 20-character limit. Please edit them before use.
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
                  <span className={`text-[10px] leading-none ${charCountClass(len)}`}>
                    {len}/{TAG_MAX_LEN}
                  </span>
                  {copiedIndex === index && (
                    <span className="absolute -top-6 left-1/2 transform -translate-x-1/2 bg-green-500 text-white text-xs px-2 py-0.5 rounded shadow-md whitespace-nowrap z-10">
                      Copied!
                    </span>
                  )}
                </span>
              );
            })}
          </div>

          {/* 改稿说明 */}
          {notes.length > 0 && (
            <div className="mt-4">
              <h4 className="text-sm font-semibold text-gray-800 mb-2">Why these choices</h4>
              <ul className="space-y-1">
                {notes.map((note, i) => (
                  <li key={i} className="text-sm text-gray-600">
                    <span className="font-medium text-gray-800">{note.tag}</span>
                    {note.why ? ` — ${note.why}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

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
              {exportMsg && <span className="text-sm text-green-600">{exportMsg}</span>}
            </div>
          </div>
        </div>
      )}

      {/* 历史记录 */}
      {history.length > 0 && !isLoading && (
        <div className="mt-8 pt-6 border-t border-gray-100">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <h3 className="text-base font-semibold text-gray-800">History ({history.length})</h3>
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
              <li key={i} className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
                <span className="font-medium text-gray-800">{item.title}</span>
                {item.category && <span className="text-gray-400 ml-2">({item.category})</span>}
                <span className="text-gray-400 ml-2">· {item.tags.length} tags</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
