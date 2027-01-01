import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Send,
  Search,
  Download,
  Trash2,
  ArrowDown,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import type { LogLevel, PublicServerSnapshot } from '../types.ts';
import { formatTimeClock } from '../utils/format.ts';

interface TerminalTabProps {
  snapshot: PublicServerSnapshot;
  onSendCommand: (command: string) => Promise<boolean>;
  onClearLogs: () => void;
}

const COMMAND_SUGGESTIONS = [
  'list',
  'help',
  'save-all',
  'time set day',
  'weather clear',
  'say ',
  'gamemode creative ',
  'gamemode survival ',
  'op ',
  'kick ',
  'whitelist list',
];

type LogFilter = 'all' | 'error' | 'command' | 'chat';

export function TerminalTab({ snapshot, onSendCommand, onClearLogs }: TerminalTabProps) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LogFilter>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.logs.filter((entry) => {
      if (filter === 'error' && entry.level !== 'error' && entry.level !== 'warn') return false;
      if (filter === 'command' && entry.level !== 'command') return false;
      if (filter === 'chat' && entry.level !== 'chat' && entry.level !== 'join') return false;
      if (q && !entry.message.toLowerCase().includes(q) && !entry.source.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [snapshot.logs, filter, search]);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cmd = input.trim();
    if (!cmd || sending) return;
    setSending(true);
    try {
      const ok = await onSendCommand(cmd);
      if (ok) {
        setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 30));
        setHistoryIdx(-1);
        setInput('');
        setAutoScroll(true);
      }
    } finally {
      setSending(false);
    }
  };

  const stepHistory = (dir: 'up' | 'down') => {
    if (history.length === 0) return;
    if (dir === 'up') {
      const next = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(next);
      setInput(history[next] || '');
    } else {
      const next = historyIdx - 1;
      if (next < 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        setHistoryIdx(next);
        setInput(history[next] || '');
      }
    }
  };

  const handleDownload = () => {
    const content = snapshot.logs
      .map((l) => `[${formatTimeClock(l.ts)}] [${l.source}/${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    const blob = new Blob([content || 'Belum ada log.'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `minedeck-log-${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const colorForLevel = (level: LogLevel): string => {
    switch (level) {
      case 'error':
        return 'text-red-400';
      case 'warn':
        return 'text-amber-400';
      case 'command':
        return 'text-emerald-400';
      case 'chat':
        return 'text-white';
      case 'join':
        return 'text-sky-400';
      case 'system':
        return 'text-teal-300';
      default:
        return 'text-slate-300';
    }
  };

  return (
    <div className="flex flex-col gap-4 h-[calc(100dvh-165px)] min-h-[480px] lg:h-[calc(100dvh-124px)]">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#121821] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'Semua' },
              { id: 'error', label: 'Warn/Error' },
              { id: 'command', label: 'Command' },
              { id: 'chat', label: 'Chat & Join' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari log..."
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Unduh file log"
            title="Unduh log"
            className="h-10 w-10 flex items-center justify-center rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClearLogs}
            aria-label="Bersihkan tampilan log"
            title="Bersihkan layar"
            className="h-10 w-10 flex items-center justify-center rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Console Output Viewport */}
      <div className="relative flex-1 min-h-0 rounded-2xl bg-[#070A0E] border border-slate-800 overflow-hidden flex flex-col">
        <div
          ref={scrollRef}
          onScroll={() => {
            const el = scrollRef.current;
            if (!el) return;
            const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            setAutoScroll(atBottom);
          }}
          className="flex-1 overflow-y-auto p-3.5 sm:p-4 font-mono text-[12px] sm:text-[13px] leading-relaxed space-y-1.5 select-text"
        >
          {filteredLogs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500 text-xs text-center px-6">
              {snapshot.logs.length === 0
                ? 'Layar terminal kosong. Nyalakan server atau kirim perintah untuk melihat keluaran.'
                : 'Tidak ada baris log yang cocok dengan pencarian Anda.'}
            </div>
          ) : (
            filteredLogs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2 sm:gap-3 break-words">
                <span className="text-slate-600 tabular-nums shrink-0 text-[11px] sm:text-xs pt-0.5">
                  {formatTimeClock(entry.ts)}
                </span>
                <span className="text-slate-500 shrink-0 text-[11px] sm:text-xs pt-0.5 hidden sm:inline">
                  [{entry.source}]
                </span>
                <span className={`min-w-0 flex-1 whitespace-pre-wrap ${colorForLevel(entry.level)}`}>
                  {entry.message}
                </span>
              </div>
            ))
          )}
        </div>

        {!autoScroll && (
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
            }}
            className="absolute bottom-3 right-3 h-9 px-3 rounded-lg bg-slate-800/95 hover:bg-slate-700 border border-slate-700 text-xs text-slate-100 flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>Ke Bawah</span>
          </button>
        )}
      </div>

      {/* Quick Suggestions Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mb-1">
        {COMMAND_SUGGESTIONS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            onClick={() => setInput(cmd)}
            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 font-mono text-[11px] text-slate-700 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            /{cmd}
          </button>
        ))}
      </div>

      {/* Command Input Bar */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="flex items-center gap-1 shrink-0 sm:hidden">
          <button
            type="button"
            onClick={() => stepHistory('up')}
            aria-label="Riwayat perintah sebelumnya"
            className="h-12 w-10 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-slate-500 flex items-center justify-center"
          >
            <ChevronUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => stepHistory('down')}
            aria-label="Riwayat perintah berikutnya"
            className="h-12 w-10 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 text-slate-500 flex items-center justify-center"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>

        <div className="relative flex-1">
          <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold absolute left-3.5 top-1/2 -translate-y-1/2 select-none">
            /
          </span>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepHistory('up');
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepHistory('down');
              }
            }}
            placeholder={
              snapshot.status === 'online'
                ? 'Ketik perintah Minecraft (contoh: say Halo semua)'
                : 'Nyalakan server untuk mengirim perintah...'
            }
            className="w-full h-12 pl-7 pr-4 rounded-xl bg-white dark:bg-[#121821] border border-slate-300 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
          />
        </div>
        <button
          type="submit"
          disabled={!input.trim() || sending}
          aria-label="Kirim perintah"
          className="h-12 px-4 sm:px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Kirim</span>
        </button>
      </form>
    </div>
  );
}
