import type { ChatCard, ChatModelOption, ChatThreadMessage, ChatThreadSummary, DigestResponse, ResearchResult, ResearchStatus } from '../state';
import { state } from '../state';
import { fetchTitleModels, getJSON } from '../api/client';
import { streamChatTurn } from '../core/chat_stream';
import { TOOL_LABELS } from '../core/chat_stream';
import { fetchDigest, markFeedSeen } from '../core/follows';
import { hideMainTabs } from '../components/reader_tabs';
import { setViewHead } from '../components/view_head';
import { escapeHtml, icon, renderMarkdown } from '../dom';
import { cardsFromMeta, resultCardsHtml } from '../components/result_cards';
import { EXTERNAL_WEB_LABEL, externalWebResultHtml } from '../components/external_web';
import { findModel, modelOptionLabel, modelSourceLabel, toolCapableModels } from '../core/models';
import { dom } from '../state_init';

/** Chat-first home (`#/chat`; the hosted subscriber landing): threads in `chats.sqlite3` on
 *  the left, the conversation in the middle, the composer at the bottom. The streaming
 *  transport is `core/chat_stream.ts` (shared with the reader sidebar chat). */

interface ThreadListResponse {
  threads: ChatThreadSummary[];
  count: number;
}

interface ThreadDetail extends ChatThreadSummary {
  messages: Array<{ id?: number; role: 'user' | 'assistant'; content: string; created_at?: string;
    meta?: Record<string, unknown> }>;
}

const SUGGESTIONS = [
  'What changed in the latest Federal Register?',
  'Explain 29 CFR 1910.134 in plain language.',
  'Which U.S.C. sections cite 29 CFR 1910?',
  'Summarize the newest Unified Agenda entries.',
];

function chatTitle(): number {
  if (state.currentTitle) return state.currentTitle;
  const first = state.installedTitles[0];
  return first ? first.title : 29;
}

function activeThread(): ChatThreadSummary | null {
  const shell = state.chatShell;
  return shell.threads.find(t => t.id === shell.activeId) ?? null;
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string };
    return body.detail || fallback;
  } catch {
    return fallback;
  }
}

async function createThread(title = 'New thread'): Promise<ChatThreadSummary | null> {
  try {
    const res = await fetch('/api/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    if (!res.ok) {
      state.chatShell.error = await parseError(res, 'Could not create a thread.');
      return null;
    }
    return (await res.json()) as ChatThreadSummary;
  } catch {
    state.chatShell.error = 'Could not create a thread.';
    return null;
  }
}

async function patchThread(id: string, body: Record<string, unknown>): Promise<ChatThreadSummary | null> {
  try {
    const res = await fetch(`/api/threads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      state.chatShell.error = await parseError(res, 'Could not update the thread.');
      return null;
    }
    return (await res.json()) as ChatThreadSummary;
  } catch {
    state.chatShell.error = 'Could not update the thread.';
    return null;
  }
}

async function removeThread(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/threads/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      state.chatShell.error = await parseError(res, 'Could not delete the thread.');
      return false;
    }
    return true;
  } catch {
    state.chatShell.error = 'Could not delete the thread.';
    return false;
  }
}

function paintThreads(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.ch-threads');
  if (!box) return;
  const shell = state.chatShell;
  if (!shell.threads.length) {
    box.innerHTML = '<div class="ch-rail-empty">No conversations yet. Ask a question to start one.</div>';
    return;
  }
  box.innerHTML = shell.threads.map((t) => {
    const active = t.id === shell.activeId;
    return `<div class="ch-thread-row${active ? ' is-active' : ''}">
      <button type="button" class="ch-thread" data-ch="open" data-id="${escapeHtml(t.id)}"${active ? ' aria-current="true"' : ''}>
        <span class="ch-thread-title">${escapeHtml(t.title)}</span>
        <span class="ch-thread-meta">${t.message_count} ${t.message_count === 1 ? 'turn' : 'turns'}${t.updated_at ? ` · ${escapeHtml(fmtDate(t.updated_at))}` : ''}</span>
      </button>
      <button type="button" class="ch-thread-pin${t.pinned ? ' is-pinned' : ''}" data-ch="pin" data-id="${escapeHtml(t.id)}"
        aria-label="${t.pinned ? 'Unpin thread' : 'Pin thread'}" title="${t.pinned ? 'Unpin' : 'Pin'}">${icon(t.pinned ? 'bookmarkFilled' : 'bookmark')}</button>
    </div>`;
  }).join('');
}

function paintHeader(root: HTMLElement): void {
  const thread = activeThread();
  const input = root.querySelector<HTMLInputElement>('.ch-title-input');
  if (input) {
    input.value = thread ? thread.title : 'New thread';
    input.disabled = !thread;
    input.setAttribute('aria-label', 'Thread title');
  }
  const pin = root.querySelector<HTMLButtonElement>('[data-ch="pin-active"]');
  if (pin) {
    pin.hidden = !thread;
    pin.classList.toggle('is-pinned', Boolean(thread?.pinned));
    pin.title = thread?.pinned ? 'Unpin thread' : 'Pin thread';
    pin.setAttribute('aria-label', pin.title);
  }
  const del = root.querySelector<HTMLButtonElement>('[data-ch="delete"]');
  if (del) del.hidden = !thread;
  const exp = root.querySelector<HTMLAnchorElement>('.ch-export');
  if (exp) {
    exp.hidden = !thread;
    if (thread) exp.href = `/api/threads/${encodeURIComponent(thread.id)}/export?format=md`;
  }
  const picker = root.querySelector<HTMLSelectElement>('.ch-model');
  const badge = root.querySelector<HTMLElement>('.ch-model-badge');
  const models = shellModels();
  if (picker) {
    if (models.length && state.chatShell.configured) {
      picker.innerHTML = models.map(m => `<option value="${escapeHtml(m.id)}"${m.id === state.chatShell.model ? ' selected' : ''}>${escapeHtml(modelOptionLabel(m))}</option>`).join('');
      picker.hidden = false;
      const current = findModel(models, state.chatShell.model) || models[0];
      if (badge && current) {
        badge.hidden = false;
        badge.textContent = `${current.provider_label || current.provider || ''} · ${modelSourceLabel(current)}`;
        badge.className = `ch-model-badge is-${current.key_source === 'byok' ? 'byok' : 'platform'}`;
      }
    } else {
      picker.innerHTML = '';
      picker.hidden = true;
      if (badge) {
        badge.hidden = true;
        badge.textContent = '';
      }
    }
  }
}

function shellModels(): ChatModelOption[] {
  return state.chatShell.models || [];
}

function paintMessages(root: HTMLElement): void {
  const shell = state.chatShell;
  const box = root.querySelector<HTMLElement>('.ch-messages');
  if (!box) return;
  if (!shell.messages.length) {
    box.innerHTML = `<div class="ch-empty">
      <h2>Ask the federal frameworks</h2>
      <p>Every answer is grounded in the installed corpora — the Constitution, U.S. Code, CFR, Federal Register, Public Laws and the Unified Agenda — with citations back to the source. Conversations are saved to your account.</p>
      <div class="ch-suggestions">
        ${SUGGESTIONS.map(p => `<button type="button" class="ch-suggestion" data-ch="suggest" data-prompt="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
      </div>
    </div>`;
    return;
  }
  box.innerHTML = shell.messages.map((m) => {
    if (m.role === 'user') {
      return `<div class="ch-msg is-user">${escapeHtml(m.content)}</div>`;
    }
    const cards = cardsFromMeta(m.meta);
    const body = m.content
      ? `<div class="md">${renderMarkdown(m.content)}</div>`
      : (cards.length ? '' : '<div class="ch-thinking">Thinking…</div>');
    return `<div class="ch-msg is-assistant">${body}${resultCardsHtml(cards)}</div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function paintComposer(root: HTMLElement): void {
  const shell = state.chatShell;
  const input = root.querySelector<HTMLTextAreaElement>('.ch-input');
  const send = root.querySelector<HTMLButtonElement>('.ch-send');
  const stop = root.querySelector<HTMLButtonElement>('[data-ch="stop"]');
  if (input) {
    input.disabled = !shell.configured || shell.streaming;
    if (input.value !== shell.draft && document.activeElement !== input) input.value = shell.draft;
  }
  if (send) {
    send.disabled = shell.streaming || !shell.configured || !shell.defaultModel || !shell.draft.trim();
    send.textContent = shell.streaming ? 'Sending…' : 'Send';
  }
  if (stop) stop.hidden = !shell.streaming;
  const configNote = root.querySelector<HTMLElement>('.ch-config-note');
  if (configNote) configNote.hidden = shell.configured && Boolean(shell.defaultModel);
  const notice = root.querySelector<HTMLElement>('.ch-notice');
  if (notice) {
    notice.hidden = !shell.notice;
    if (shell.notice) notice.textContent = shell.notice;
  }
  const errBox = root.querySelector<HTMLElement>('.ch-error');
  if (errBox) {
    errBox.hidden = !shell.error;
    errBox.textContent = shell.error || '';
  }
}

function paint(root: HTMLElement): void {
  paintThreads(root);
  paintHeader(root);
  paintMessages(root);
  paintResearch(root);
  paintComposer(root);
}

function paintResearch(root: HTMLElement): void {
  const shell = state.chatShell;
  const panel = root.querySelector<HTMLElement>('[data-ch-web]');
  if (!panel) return;
  const status = shell.research;
  if (!status || !status.enabled || !status.configured) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }
  panel.hidden = false;
  const mode = shell.researchMode;
  const quota = status.remaining === null || status.remaining === undefined
    ? 'Unlimited daily searches'
    : `${status.remaining} of ${status.daily_limit} searches left today`;
  const busy = shell.researchBusy;
  const disabled = busy ? ' disabled' : '';
  panel.innerHTML = `<div class="ch-web-head">
      <span class="ch-web-title">External web research</span>
      <span class="ch-web-quota">${escapeHtml(quota)}</span>
      <span class="web-banner ch-web-banner">${escapeHtml(EXTERNAL_WEB_LABEL)}</span>
    </div>
    <div class="ch-web-modes" role="group" aria-label="Web research mode">
      <button type="button" class="ch-web-mode${mode === 'web' ? ' is-active' : ''}" data-ch="web-mode" data-mode="web" aria-pressed="${mode === 'web'}">Search the web</button>
      <button type="button" class="ch-web-mode${mode === 'url' ? ' is-active' : ''}" data-ch="web-mode" data-mode="url" aria-pressed="${mode === 'url'}">Summarize URL</button>
    </div>
    ${mode === 'web'
      ? `<form class="ch-web-form" data-ch-form="web">
          <input class="ch-web-input" type="text" name="query" maxlength="1000" autocomplete="off" placeholder="Search the web — opt-in, outside FRAMEWORK corpus…" aria-label="Web search query" value="${escapeHtml(shell.researchQuery)}">
          <button type="submit" class="btn btn-sm ch-web-submit"${disabled}>${busy ? 'Searching…' : 'Search the web'}</button>
        </form>`
      : `<form class="ch-web-form" data-ch-form="url">
          <input class="ch-web-input" type="url" name="url" maxlength="2048" autocomplete="off" placeholder="https://public.example.gov/page" aria-label="Public URL to summarize" value="${escapeHtml(shell.researchUrl)}">
          <input class="ch-web-input ch-web-question" type="text" name="question" maxlength="500" autocomplete="off" placeholder="Optional focus question" aria-label="Focus question" value="${escapeHtml(shell.researchQuestion)}">
          <button type="submit" class="btn btn-sm ch-web-submit"${disabled}>${busy ? 'Summarizing…' : 'Summarize URL'}</button>
        </form>`}
    <p class="ch-web-error" role="alert"${shell.researchError ? '' : ' hidden'}>${escapeHtml(shell.researchError || '')}</p>
    <div class="ch-web-result" data-ch-web-result>${shell.researchResult ? externalWebResultHtml(shell.researchResult) : ''}</div>`;
}

async function refreshResearchStatus(root: HTMLElement): Promise<void> {
  const seq = state.routeSeq;
  const shell = state.chatShell;
  try {
    const status = await getJSON<ResearchStatus>('/api/research/status', { signal: state.routeAbort?.signal });
    if (seq !== state.routeSeq || state.chatShell !== shell) return;
    shell.research = status.enabled && status.configured ? status : null;
  } catch {
    /* keep the previous status */
  }
  paintResearch(root);
}

async function runWebResearch(root: HTMLElement, mode: 'web' | 'url'): Promise<void> {
  const shell = state.chatShell;
  if (shell.researchBusy) return;
  const status = shell.research;
  if (!status || !status.enabled || !status.configured) return;
  const seq = state.routeSeq;
  let url = '';
  let body: Record<string, unknown>;
  if (mode === 'web') {
    const query = shell.researchQuery.trim();
    if (!query) {
      shell.researchError = 'Enter a question to search the web for.';
      paintResearch(root);
      return;
    }
    body = { query };
  } else {
    url = shell.researchUrl.trim();
    if (!url) {
      shell.researchError = 'Enter a public http(s) URL to summarize.';
      paintResearch(root);
      return;
    }
    const question = shell.researchQuestion.trim();
    body = question ? { url, question } : { url };
  }
  shell.researchBusy = true;
  shell.researchError = null;
  paintResearch(root);
  try {
    const res = await fetch(`/api/research/${mode === 'web' ? 'web' : 'summarize'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: state.routeAbort?.signal,
    });
    if (!res.ok) {
      shell.researchError = await parseError(res, 'Web research failed.');
      shell.researchResult = null;
    } else {
      shell.researchResult = await res.json() as ResearchResult;
      shell.researchError = null;
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === 'AbortError')) {
      shell.researchError = err instanceof Error ? err.message : 'Web research failed.';
      shell.researchResult = null;
    }
  } finally {
    if (seq === state.routeSeq && state.chatShell === shell) {
      shell.researchBusy = false;
      void refreshResearchStatus(root);
      paintResearch(root);
    }
  }
}

function schedulePaint(root: HTMLElement): void {
  const shell = state.chatShell;
  if (shell.frame) return;
  shell.frame = requestAnimationFrame(() => {
    shell.frame = 0;
    paintMessages(root);
    paintComposer(root);
  });
}

async function refreshThreads(root: HTMLElement): Promise<void> {
  const seq = state.routeSeq;
  const shell = state.chatShell;
  try {
    const list = await getJSON<ThreadListResponse>('/api/threads', { signal: state.routeAbort?.signal });
    if (seq !== state.routeSeq || state.chatShell !== shell) return;
    shell.threads = list.threads || [];
    if (shell.activeId && !shell.threads.some(t => t.id === shell.activeId)) {
      shell.activeId = shell.threads[0]?.id ?? null;
    }
    paintThreads(root);
    paintHeader(root);
  } catch {
    /* a failed refresh keeps the threads already on screen */
  }
}

async function openThread(root: HTMLElement, id: string): Promise<void> {
  const shell = state.chatShell;
  if (shell.streaming) shell.abort?.abort();
  const seq = state.routeSeq;
  shell.activeId = id;
  shell.error = null;
  paintThreads(root);
  paintHeader(root);
  try {
    const detail = await getJSON<ThreadDetail>(`/api/threads/${encodeURIComponent(id)}`, {
      signal: state.routeAbort?.signal,
    });
    if (seq !== state.routeSeq || shell.activeId !== id) return;
    shell.messages = detail.messages.map(m => ({
      id: m.id, role: m.role, content: m.content, created_at: m.created_at, meta: m.meta,
    }));
    const summary: ChatThreadSummary = {
      id: detail.id, title: detail.title, kind: detail.kind, pinned: detail.pinned,
      context: detail.context, created_at: detail.created_at, updated_at: detail.updated_at,
      message_count: detail.message_count,
    };
    shell.threads = shell.threads.map(t => (t.id === id ? summary : t));
    paintThreads(root);
    paintHeader(root);
    paintMessages(root);
    paintComposer(root);
  } catch (err) {
    if (seq !== state.routeSeq) return;
    shell.error = err instanceof Error ? err.message : 'Could not open the thread.';
    paintComposer(root);
  }
}

async function sendMessage(root: HTMLElement): Promise<void> {
  const shell = state.chatShell;
  const text = shell.draft.trim();
  if (!text || shell.streaming) return;
  if (!shell.configured || !shell.defaultModel) {
    shell.error = 'The assistant is not configured on this server yet.';
    paintComposer(root);
    return;
  }
  const chosen = findModel(shell.models, shell.model) || findModel(shell.models, shell.defaultModel);
  const model = chosen ? chosen.id : shell.defaultModel;
  const provider = chosen?.provider || shell.provider || null;
  shell.error = null;
  let thread = activeThread();
  if (!thread) {
    const created = await createThread(text.slice(0, 80));
    if (!created) {
      paintComposer(root);
      return;
    }
    shell.threads.unshift(created);
    shell.activeId = created.id;
    shell.messages = [];
    thread = created;
  }
  const threadId = thread.id;
  shell.draft = '';
  const input = root.querySelector<HTMLTextAreaElement>('.ch-input');
  if (input) {
    input.value = '';
    input.style.height = 'auto';
  }
  const history = shell.messages
    .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }))
    .filter(m => m.content.trim());
  history.push({ role: 'user', content: text });
  const userMsg: ChatThreadMessage = { role: 'user', content: text };
  const assistantMsg: ChatThreadMessage = { role: 'assistant', content: '' };
  shell.messages.push(userMsg, assistantMsg);
  shell.streaming = true;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  shell.abort = controller;
  paintHeader(root);
  paintMessages(root);
  paintComposer(root);
  let reply = '';
  const turnCards: ChatCard[] = [];
  try {
    for await (const ev of streamChatTurn({
      title: chatTitle(),
      messages: history,
      model,
      ...(provider ? { provider } : {}),
      threadId,
      signal: controller?.signal,
    })) {
      if (state.chatShell !== shell) break;
      if (state.activeRoute !== '/chat' && state.activeRoute !== '/chat/') break;
      if (ev.type === 'text') {
        reply += ev.text || '';
        assistantMsg.content = reply;
        schedulePaint(root);
      } else if (ev.type === 'tool') {
        shell.notice = (ev.name && TOOL_LABELS[ev.name]) || `Using ${ev.name || 'tool'}…`;
        schedulePaint(root);
      } else if (ev.type === 'tool_result') {
        shell.notice = ev.summary || null;
        if (ev.cards && ev.cards.length) {
          turnCards.push(...ev.cards);
          assistantMsg.meta = { cards: [...turnCards] };
        }
        schedulePaint(root);
      } else if (ev.type === 'error') {
        shell.error = ev.message || 'Chat error';
        paintComposer(root);
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === 'AbortError')) {
      shell.error = err instanceof Error ? err.message : 'Chat error';
    }
  } finally {
    shell.streaming = false;
    shell.abort = null;
    shell.notice = null;
    if (!reply.trim() && !turnCards.length) {
      const idx = shell.messages.indexOf(assistantMsg);
      if (idx >= 0) shell.messages.splice(idx, 1);
    }
    if (shell.frame) {
      cancelAnimationFrame(shell.frame);
      shell.frame = 0;
    }
    paintHeader(root);
    paintMessages(root);
    paintComposer(root);
    void refreshThreads(root);
  }
}

function bind(root: HTMLElement): void {
  root.addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement | null;
    const form = target?.closest<HTMLFormElement>('form[data-ch-form]');
    if (!form || !target) return;
    const shell = state.chatShell;
    if (target.name === 'query') shell.researchQuery = target.value;
    else if (target.name === 'url') shell.researchUrl = target.value;
    else if (target.name === 'question') shell.researchQuestion = target.value;
  });
  root.addEventListener('submit', (e) => {
    const form = (e.target as Element | null)?.closest<HTMLFormElement>('form[data-ch-form]');
    if (!form) return;
    e.preventDefault();
    void runWebResearch(root, form.dataset.chForm === 'url' ? 'url' : 'web');
  });
  root.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement | null;
    if (!sel || !sel.matches('.ch-model')) return;
    const shell = state.chatShell;
    const chosen = findModel(shellModels(), sel.value);
    shell.model = chosen ? chosen.id : null;
    shell.provider = chosen?.provider || null;
    paintHeader(root);
  });
  root.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-ch]');
    if (!btn || !root.contains(btn)) return;
    const act = btn.dataset.ch;
    const shell = state.chatShell;
    if (act === 'web-mode') {
      shell.researchMode = btn.dataset.mode === 'url' ? 'url' : 'web';
      shell.researchError = null;
      paintResearch(root);
    } else if (act === 'new') {
      if (shell.streaming) shell.abort?.abort();
      shell.activeId = null;
      shell.messages = [];
      shell.error = null;
      shell.draft = '';
      paint(root);
      root.querySelector<HTMLTextAreaElement>('.ch-input')?.focus();
    } else if (act === 'open') {
      const id = btn.dataset.id;
      if (id && id !== shell.activeId) void openThread(root, id);
    } else if (act === 'suggest') {
      shell.draft = btn.dataset.prompt || '';
      const input = root.querySelector<HTMLTextAreaElement>('.ch-input');
      if (input) {
        input.value = shell.draft;
        input.focus();
      }
      paintComposer(root);
    } else if (act === 'stop') {
      shell.abort?.abort();
    } else if (act === 'pin') {
      const id = btn.dataset.id;
      const thread = shell.threads.find(t => t.id === id);
      if (!thread) return;
      void patchThread(thread.id, { pinned: !thread.pinned }).then((updated) => {
        if (!updated) return;
        shell.threads = shell.threads
          .map(t => (t.id === updated.id ? updated : t))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned));
        paintThreads(root);
        paintHeader(root);
      });
    } else if (act === 'pin-active') {
      const thread = activeThread();
      if (!thread) return;
      void patchThread(thread.id, { pinned: !thread.pinned }).then((updated) => {
        if (!updated) return;
        shell.threads = shell.threads
          .map(t => (t.id === updated.id ? updated : t))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned));
        paintThreads(root);
        paintHeader(root);
      });
    } else if (act === 'mark-seen') {
      if (btn instanceof HTMLButtonElement) btn.disabled = true;
      void markFeedSeen('all').then(() => refreshDigest(root)).catch(() => paintDigest(root));
    } else if (act === 'delete') {
      const thread = activeThread();
      if (!thread) return;
      void removeThread(thread.id).then((ok) => {
        if (!ok) {
          paintComposer(root);
          return;
        }
        shell.threads = shell.threads.filter(t => t.id !== thread.id);
        if (shell.activeId === thread.id) {
          shell.activeId = shell.threads[0]?.id ?? null;
          shell.messages = [];
          if (shell.activeId) void openThread(root, shell.activeId);
        }
        paint(root);
      });
    }
  });

  root.addEventListener('submit', (e) => {
    const form = e.target as HTMLElement | null;
    if (form && form.matches?.('form.ch-composer')) {
      e.preventDefault();
      void sendMessage(root);
    }
  });

  root.addEventListener('input', (e) => {
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLTextAreaElement && target.classList.contains('ch-input')) {
      state.chatShell.draft = target.value;
      target.style.height = 'auto';
      target.style.height = `${Math.min(target.scrollHeight, 180)}px`;
      paintComposer(root);
    }
  });

  root.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (e.key === 'Enter' && !e.shiftKey && target instanceof HTMLTextAreaElement
      && target.classList.contains('ch-input')) {
      e.preventDefault();
      void sendMessage(root);
    } else if (e.key === 'Enter' && target instanceof HTMLInputElement && target.classList.contains('ch-title-input')) {
      target.blur();
    }
  });

  root.addEventListener('change', (e) => {
    const target = e.target as HTMLElement | null;
    if (!(target instanceof HTMLInputElement) || !target.classList.contains('ch-title-input')) return;
    const thread = activeThread();
    const title = target.value.trim();
    if (!thread || !title || title === thread.title) {
      target.value = thread ? thread.title : 'New thread';
      return;
    }
    void patchThread(thread.id, { title }).then((updated) => {
      if (!updated) {
        paintHeader(root);
        return;
      }
      state.chatShell.threads = state.chatShell.threads.map(t => (t.id === updated.id ? updated : t));
      paintThreads(root);
      paintHeader(root);
    });
  });
}

function digestRoute(route: string): string {
  return route.startsWith('#/') ? route : '#';
}

function digestHtml(d: DigestResponse | null): string {
  const head = '<strong>Daily Follows Digest</strong>';
  if (!d) return `${head}<div class="ch-digest-note">Loading digest…</div>`;
  if (!d.follows_count) {
    return `${head}<div class="ch-digest-note">Follow whole titles — 29 CFR, a U.S.C. title or the Constitution — from their pages or Library cards to see their changes here. <a href="#/library">Open Library</a></div>`;
  }
  const items = d.days.flatMap(day => day.parts.flatMap(part => part.items)).slice(0, 4);
  const meta = `${d.follows_count} ${d.follows_count === 1 ? 'title' : 'titles'} followed — ${d.unread ? `${d.unread} unread` : 'all read'}`;
  const list = items.length
    ? `<ul class="ch-digest-list">${items.map(it => `<li><a href="${escapeHtml(digestRoute(it.route))}">${escapeHtml(it.summary)}</a></li>`).join('')}</ul>`
    : '<div class="ch-digest-note">No changes in the last 24 hours.</div>';
  const acts = `<div class="ch-digest-acts"><a href="#/feed">Open feed</a>${d.unread ? '<button type="button" class="ch-digest-btn" data-ch="mark-seen">Mark all read</button>' : ''}</div>`;
  return `${head}<div class="ch-digest-meta">${escapeHtml(meta)}</div>${list}${acts}`;
}

function paintDigest(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('[data-ch-digest]');
  if (box) box.innerHTML = digestHtml(state.chatShell.digest);
}

async function refreshDigest(root: HTMLElement): Promise<void> {
  const seq = state.routeSeq;
  try {
    const digest = await fetchDigest(state.routeAbort?.signal);
    if (seq !== state.routeSeq) return;
    state.chatShell.digest = digest;
  } catch {
    if (seq !== state.routeSeq) return;
    state.chatShell.digest = null;
  }
  paintDigest(root);
}

export async function renderChatHome(): Promise<void> {
  const seq = state.routeSeq;
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  document.title = 'Assistant — FRAMEWORK';
  const shell = state.chatShell;
  shell.error = null;
  shell.notice = null;
  shell.research = null;
  shell.researchBusy = false;
  shell.researchError = null;
  shell.researchResult = null;

  dom.view.innerHTML = `<div class="ch-shell">
    <aside class="ch-rail">
      <div class="ch-rail-head">
        <span class="ch-rail-label">Threads</span>
        <button type="button" class="btn btn-sm" data-ch="new">${icon('plus')} New</button>
      </div>
      <div class="ch-threads" role="list" aria-label="Threads"><div class="loading">Loading threads…</div></div>
      <div class="ch-digest"><div data-ch-digest><strong>Daily Follows Digest</strong><div class="ch-digest-note">Loading digest…</div></div></div>
    </aside>
    <section class="ch-main" aria-label="Assistant conversation">
      <header class="ch-head">
        <input class="ch-title-input" type="text" maxlength="200" placeholder="New thread">
        <div class="ch-head-actions">
          <select class="ch-model" aria-label="Assistant model" title="Assistant model" hidden></select>
          <span class="ch-model-badge" hidden></span>
          <button type="button" class="ch-icon-btn" data-ch="pin-active" aria-label="Pin thread" title="Pin" hidden>${icon('bookmark')}</button>
          <a class="ch-icon-btn ch-export" href="#" download title="Export thread as Markdown" aria-label="Export thread" hidden>${icon('download')}</a>
          <button type="button" class="ch-icon-btn is-danger" data-ch="delete" aria-label="Delete thread" title="Delete thread" hidden>${icon('close')}</button>
        </div>
      </header>
      <div class="ch-messages" aria-live="polite"><div class="loading">Loading…</div></div>
      <section class="ch-web" data-ch-web aria-label="External web research" hidden></section>
      <p class="ch-config-note" hidden>The assistant is not configured on this server yet, so threads cannot generate answers. You can still browse your saved threads.</p>
      <p class="ch-notice" role="status" hidden></p>
      <p class="ch-error" role="alert" hidden></p>
      <form class="ch-composer">
        <textarea class="ch-input" rows="1" placeholder="Ask about the federal frameworks…" aria-label="Message"></textarea>
        <button type="button" class="btn btn-sm" data-ch="stop" hidden>Stop</button>
        <button type="submit" class="ch-send">Send</button>
      </form>
      <div class="ch-footnote">Not legal advice. Answers are built from the installed federal corpora with citations back to the source.</div>
    </section>
  </div>`;

  const root = dom.view.querySelector<HTMLElement>('.ch-shell');
  if (!root) return;
  bind(root);
  paintDigest(root);
  void refreshDigest(root);

  try {
    const [list, cfg, researchStatus] = await Promise.all([
      getJSON<ThreadListResponse>('/api/threads', { signal: state.routeAbort?.signal }),
      fetchTitleModels(chatTitle(), { signal: state.routeAbort?.signal }).catch(() => null),
      getJSON<ResearchStatus>('/api/research/status', { signal: state.routeAbort?.signal }).catch(() => null),
    ]);
    if (seq !== state.routeSeq) return;
    shell.research = researchStatus && researchStatus.enabled && researchStatus.configured
      ? researchStatus : null;
    shell.threads = list.threads || [];
    shell.models = toolCapableModels(cfg?.models || []);
    if (cfg?.controller) state.assistantSettings = cfg.controller;
    shell.configured = Boolean(cfg?.configured);
    shell.defaultModel = cfg?.default || null;
    const chosenModel = findModel(shell.models, shell.model)
      || findModel(shell.models, shell.defaultModel) || shell.models[0] || null;
    shell.model = chosenModel ? chosenModel.id : null;
    shell.provider = chosenModel?.provider || null;
    if (!shell.activeId || !shell.threads.some(t => t.id === shell.activeId)) {
      shell.activeId = shell.threads[0]?.id ?? null;
      shell.messages = [];
    }
    if (shell.activeId) {
      const detail = await getJSON<ThreadDetail>(`/api/threads/${encodeURIComponent(shell.activeId)}`, {
        signal: state.routeAbort?.signal,
      });
      if (seq !== state.routeSeq) return;
      shell.messages = detail.messages.map(m => ({
        id: m.id, role: m.role, content: m.content, created_at: m.created_at, meta: m.meta,
      }));
      const summary: ChatThreadSummary = {
        id: detail.id, title: detail.title, kind: detail.kind, pinned: detail.pinned,
        context: detail.context, created_at: detail.created_at, updated_at: detail.updated_at,
        message_count: detail.message_count,
      };
      shell.threads = shell.threads.map(t => (t.id === summary.id ? summary : t));
    }
    shell.loaded = true;
    paint(root);
  } catch (err) {
    if (seq !== state.routeSeq) return;
    shell.error = err instanceof Error ? err.message : 'Could not load threads.';
    paint(root);
    const box = root.querySelector<HTMLElement>('.ch-messages');
    if (box) box.innerHTML = '';
  }
}
