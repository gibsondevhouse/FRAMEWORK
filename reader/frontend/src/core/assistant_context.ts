import type { ChatMessage } from '../state';

// Pure context-window estimation and deterministic client-side history compaction.
// Shared between the reader's right-hand Assistant panel and the `#/chat` workspace.

export interface ContextBudgetEstimate {
  estimatedTokens: number;
  historyChars: number;
  openChars: number;
  pinsCount: number;
  turns: number;
  maxHistoryTurns: number;
  contextWindow: number | null;
  pct: number | null;
  willTrim: boolean;
}

const CITATION_RE = /\b(?:\d{1,2}\s+CFR\s+(?:§\s*)?[0-9]+\.[0-9A-Za-z-]+|\d{1,2}\s+U\.S\.C\.\s*(?:§\s*)?[0-9A-Za-z–-]+|Pub\.\s*L\.\s*\d+-\d+|\d+\s+FR\s+\d+|RIN\s+[0-9A-Za-z-]+)\b/gi;

/** Estimate input tokens (~4 chars per token) for the next Assistant turn. */
export function estimateContextBudget(opts: {
  messages: ReadonlyArray<Pick<ChatMessage, 'role' | 'content'>>;
  openChars?: number;
  maxContextChars?: number;
  maxHistoryTurns?: number;
  includeOpen?: boolean;
  includePins?: boolean;
  pinsCount?: number;
  contextWindow?: number | null;
}): ContextBudgetEstimate {
  const maxTurns = Math.max(2, Math.min(60, opts.maxHistoryTurns ?? 20));
  const maxChars = Math.max(10_000, Math.min(240_000, opts.maxContextChars ?? 120_000));
  const historyChars = opts.messages.reduce((sum, m) => sum + String(m.content || '').length, 0);
  const cappedHistoryChars = Math.min(historyChars, maxChars);
  const openChars = opts.includeOpen ? Math.min(opts.openChars ?? 0, maxChars) : 0;
  const pinsCount = opts.includePins ? Math.max(0, opts.pinsCount ?? 0) : 0;
  const pinsChars = pinsCount * 64;
  // ~2,800 chars baseline for system prompt and tool definitions.
  const totalChars = 2_800 + cappedHistoryChars + openChars + pinsChars;
  const estimatedTokens = Math.max(0, Math.ceil(totalChars / 4));
  const windowSize = opts.contextWindow && opts.contextWindow > 0 ? opts.contextWindow : null;
  const pct = windowSize ? Math.min(100, Math.round((estimatedTokens / windowSize) * 100)) : null;
  return {
    estimatedTokens,
    historyChars,
    openChars,
    pinsCount,
    turns: opts.messages.length,
    maxHistoryTurns: maxTurns,
    contextWindow: windowSize,
    pct,
    willTrim: opts.messages.length > maxTurns || historyChars > maxChars,
  };
}

export function formatTokenCount(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

/**
 * Compact older turns in a client message list into one concise summary pair while keeping
 * the newest `keepTurns` messages intact (aligned so kept history begins on a user turn).
 */
export function compactClientHistory(
  messages: ReadonlyArray<ChatMessage>,
  keepTurns = 4,
): { messages: ChatMessage[]; dropped: number } {
  const keep = Math.max(2, keepTurns);
  if (messages.length <= keep) return { messages: [...messages], dropped: 0 };

  let splitAt = messages.length - keep;
  while (splitAt < messages.length - 1 && messages[splitAt]?.role !== 'user') {
    splitAt += 1;
  }
  const older = messages.slice(0, splitAt);
  const recent = messages.slice(splitAt);
  if (older.length < 2) return { messages: [...messages], dropped: 0 };

  const topics: string[] = [];
  const cites: string[] = [];
  const seen = new Set<string>();
  for (const m of older) {
    const text = String(m.content || '');
    if (m.role === 'user') {
      const firstLine = text.replace(/\s+/g, ' ').trim().slice(0, 120);
      if (firstLine) topics.push(firstLine);
    }
    for (const match of text.matchAll(CITATION_RE)) {
      const normalized = match[0].replace(/\s+/g, ' ').trim();
      const key = normalized.toLowerCase();
      if (!seen.has(key) && cites.length < 20) {
        seen.add(key);
        cites.push(normalized);
      }
    }
  }

  const summaryLines = [`Earlier conversation summary (${older.length} compacted messages):`];
  if (topics.length) summaryLines.push(`Topics asked: ${topics.slice(-6).join('; ')}`);
  if (cites.length) summaryLines.push(`Citations discussed: ${cites.join(', ')}`);

  return {
    messages: [
      { role: 'user', content: summaryLines.join('\n') },
      { role: 'assistant', content: 'Understood. I will keep that earlier context and those citations in mind for the rest of this conversation.' },
      ...recent,
    ],
    dropped: older.length,
  };
}
