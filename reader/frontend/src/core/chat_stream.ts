import type { ChatCard, ChatMessage } from '../state';

/** DOM-agnostic chat transport, shared by the reader's sidebar chat (`components/chat.ts`)
 *  and the chat-first home (`views/chat_home.ts`). It owns the POST and SSE framing only;
 *  callers decide how to render each event. */

export interface ChatStreamOpen {
  corpus: string;
  key: string;
  collection?: string;
}

export interface ChatStreamEvent {
  type: 'tool' | 'tool_result' | 'text' | 'error' | 'context_manifest' | 'done';
  name?: string;
  summary?: string;
  text?: string;
  message?: string;
  open?: { urri: string; citation: string; edition?: string | null; fetched_at?: string | null } | null;
  workspace_notes_sent?: boolean;
  compacted_turns?: number;
  workspace_pins_sent?: number;
  fallback_provider?: string;
  budget_warning?: string;
  usage?: Record<string, unknown>;
  cards?: ChatCard[];
}

export interface ChatTurnOptions {
  title: number | string;
  messages: ChatMessage[];
  model: string;
  sectionId?: string | null;
  open?: ChatStreamOpen | null;
  threadId?: string | null;
  provider?: string | null;
  includeWorkspacePins?: boolean;
  signal?: AbortSignal;
}

export const TOOL_LABELS: Record<string, string> = {
  search_framework: 'Searching the frameworks…',
  search_cfr: 'Searching the CFR…',
  search_usc: 'Searching the U.S. Code…',
  search_fr: 'Searching the Federal Register…',
  search_plaw: 'Searching Public Laws…',
  search_agenda: 'Searching the Unified Agenda…',
  search_constitution: 'Searching the Constitution…',
  read_section: 'Reading a CFR section…',
  read_ref: 'Reading a provision…',
  read_provision: 'Reading a provision…',
  search_enforcement: 'Searching local enforcement records…',
};

export class ChatStreamError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ChatStreamError';
    this.status = status;
  }
}

function parseFrame(frame: string): ChatStreamEvent | null {
  const line = frame.trim();
  if (!line.startsWith('data: ')) return null;
  try {
    return JSON.parse(line.slice(6)) as ChatStreamEvent;
  } catch {
    return null;
  }
}

/** POST one turn to `/api/{title}/chat` and yield each parsed SSE event in order.
 *  Throws `ChatStreamError` (with the server's `detail`) when the response is not ok. */
export async function* streamChatTurn(opts: ChatTurnOptions): AsyncGenerator<ChatStreamEvent> {
  const res = await fetch(`/api/${opts.title}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: JSON.stringify({
      messages: opts.messages,
      section_id: opts.sectionId ?? null,
      open: opts.open ?? null,
      model: opts.model,
      ...(opts.provider ? { provider: opts.provider } : {}),
      ...(opts.threadId ? { thread_id: opts.threadId } : {}),
      ...(opts.includeWorkspacePins !== undefined ? { include_workspace_pins: opts.includeWorkspacePins } : {}),
    }),
  });
  if (!res.ok) {
    let detail = 'Request failed';
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      /* keep the generic detail */
    }
    throw new ChatStreamError(detail, res.status);
  }
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      for (const frame of buffer.split('\n\n')) {
        const ev = parseFrame(frame);
        if (ev) yield ev;
      }
      return;
    }
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const ev = parseFrame(frame);
      if (ev) yield ev;
    }
  }
}
