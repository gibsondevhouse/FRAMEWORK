import { ChatMessage, ChatSource, ChatUsage, state } from '../state';
import { on } from '../core/events';
import { OpenItem, openItemFromHash } from '../core/chat_context';
import { ChatStreamEvent, parseSseChunk } from './chat_sse';
import { createStreamView, StreamView } from './chat_stream';
import { formatModelOptionLabel, LOCAL_AI_MODEL_LS_KEY, refreshModelsConfig } from './env_modal';
import { copyText, escapeHtml, icon, lsGet, lsSet, renderMarkdown, showToast } from '../dom';
import { applyNav } from '../nav';
import { dom } from '../state_init';

// --- Local AI Chat Assistant ---
let chatAbort: AbortController | null = null;
let chatGenSeq = 0;
let chatStoppedByUser = false;
let chatClearTimer: ReturnType<typeof setTimeout> | null = null;
let chatLiveRaf = 0;
let activeStreamView: StreamView | null = null;
const chatNewDefaultHtml = dom.chatNew?.innerHTML || '';

state.chatShowThinking = lsGet('chatShowThinking') === '1';

function resizeChatInput(): void {
  if (!dom.chatText) return;
  dom.chatText.style.height = 'auto';
  dom.chatText.style.height = Math.min(dom.chatText.scrollHeight, 180) + 'px';
}

function disarmChatClear(): void {
  if (chatClearTimer !== null) {
    clearTimeout(chatClearTimer);
    chatClearTimer = null;
  }
  state.chatClearArmed = false;
  if (dom.chatNew) {
    dom.chatNew.classList.remove('is-armed');
    if (chatNewDefaultHtml) dom.chatNew.innerHTML = chatNewDefaultHtml;
    dom.chatNew.title = 'New conversation';
    dom.chatNew.setAttribute('aria-label', 'New conversation');
  }
}

function getChatStopBtn(): HTMLButtonElement | null {
  return document.getElementById('chat-stop') as HTMLButtonElement | null;
}

function announceChat(msg: string): void {
  const live = document.getElementById('chat-live');
  if (!live) return;
  if (chatLiveRaf) {
    cancelAnimationFrame(chatLiveRaf);
    chatLiveRaf = 0;
  }
  live.textContent = '';
  if (msg) {
    chatLiveRaf = requestAnimationFrame(() => {
      chatLiveRaf = 0;
      live.textContent = msg;
    });
  }
}

function syncHeaderStatus(): void {
  const cfg = state.chatConfig;
  const provLabel = cfg.provider === 'openai' ? 'Local server' : 'Ollama';
  const endpoint = cfg.base_url || 'http://127.0.0.1:11434';
  const ready = Boolean(cfg.configured && cfg.models.length > 0 && !cfg.error);

  let dotCls = 'is-uninstalled';
  let statusText = 'Local AI offline';
  let chatState = 'offline';
  if (state.isGenerating && ready) {
    dotCls = 'is-synced';
    statusText = `Generating with ${provLabel} (${endpoint})`;
    chatState = 'generating';
  } else if (ready) {
    dotCls = 'is-synced';
    statusText = `Connected via ${provLabel} (${endpoint})`;
    chatState = 'ready';
  } else if (cfg.reachable) {
    dotCls = 'is-stale';
    statusText = `Reachable, no models at ${provLabel} (${endpoint})`;
    chatState = 'offline';
  } else {
    statusText = `Offline (${endpoint})`;
    chatState = 'offline';
  }

  if (dom.chat) dom.chat.dataset.chatState = chatState;
  if (dom.chatStatus) {
    dom.chatStatus.title = statusText;
    dom.chatStatus.setAttribute('aria-label', statusText);
    const dot = dom.chatStatus.querySelector('.stat-dot');
    if (dot) dot.className = `stat-dot ${dotCls}`;
    const sr = dom.chatStatus.querySelector('.sr-only');
    if (sr) sr.textContent = statusText;
  }
}

function syncThinkingToggle(): void {
  if (!dom.chatThinking) return;
  const activeId = dom.modelSelect?.value || lsGet(LOCAL_AI_MODEL_LS_KEY) || state.chatConfig.default || '';
  const meta = state.chatConfig.models.find(m => m.id === activeId);
  const canThink = Boolean(meta?.supports_thinking);
  dom.chatThinking.hidden = !canThink;
  dom.chatThinking.setAttribute('aria-pressed', state.chatShowThinking ? 'true' : 'false');
  dom.chatThinking.classList.toggle('is-active', state.chatShowThinking);
}

function syncSendState(): void {
  if (!dom.chatSend || !dom.chatText) return;
  const stopBtn = getChatStopBtn();
  const generating = state.isGenerating;
  dom.chatSend.hidden = generating;
  dom.chatSend.disabled = generating || dom.chatText.value.trim().length === 0;
  if (stopBtn) {
    stopBtn.hidden = !generating;
    stopBtn.disabled = false;
  }
  if (dom.chatNew) {
    dom.chatNew.disabled = generating;
  }
  if (dom.modelSelect) {
    dom.modelSelect.disabled = generating;
  }
  if (dom.chatInputHint) {
    dom.chatInputHint.textContent = generating
      ? 'Responding… Esc to stop'
      : 'Enter to send · Shift+Enter for a new line';
  }
  dom.chat?.classList.toggle('is-generating', generating);
  syncHeaderStatus();
}

function syncChatPlaceholder(): void {
  if (!dom.chatText) return;
  const ready = Boolean(state.chatConfig.configured && !state.chatConfig.error);
  if (!ready) {
    dom.chatText.placeholder = 'Set up a local model to ask questions…';
  } else if (state.currentSection) {
    dom.chatText.placeholder = 'Ask about this section…';
  } else if (currentOpenItem()) {
    dom.chatText.placeholder = 'Ask about this document…';
  } else {
    dom.chatText.placeholder = 'Ask about federal law…';
  }
}

function abortActiveChat(preservePartial = false): void {
  chatStoppedByUser = preservePartial;
  if (chatAbort) {
    try { chatAbort.abort(); } catch { /* ignore */ }
    chatAbort = null;
  }
  if (!preservePartial) chatGenSeq++;
}

export function stopActiveChat(): void {
  if (!state.isGenerating) return;
  abortActiveChat(true);
}

export function toggleChat(): void {
  if (dom.chatToggle?.disabled) return;
  if (dom.chat.hidden) {
    openChat();
  } else {
    closeChat();
  }
}

export function openChat(): void {
  dom.chat.hidden = false;
  dom.layout.classList.add('chat-open');
  applyNav();
  dom.chatToggle.classList.add('is-active');
  dom.chatToggle.setAttribute('aria-expanded', 'true');
  if (state.chatHistory.length === 0) {
    renderChatWelcome();
  }
  syncChatPlaceholder();
  syncThinkingToggle();
  syncSendState();
  dom.chatText.focus();
}

export function closeChat(): void {
  disarmChatClear();
  if (state.isGenerating) {
    showToast('Response stopped');
    announceChat('Response stopped');
  }
  abortActiveChat(false);
  const hadFocus = dom.chat.contains(document.activeElement);
  dom.chat.hidden = true;
  dom.layout.classList.remove('chat-open');
  applyNav();
  dom.chatToggle.classList.remove('is-active');
  dom.chatToggle.setAttribute('aria-expanded', 'false');
  syncSendState();
  if (hadFocus) dom.chatToggle.focus();
}

/** The non-CFR unit on screen (U.S.C., Constitution, law, FR document, Agenda rule), if any. */
function currentOpenItem(): OpenItem | null {
  if (state.currentSection) return null;
  return openItemFromHash(location.hash);
}

export function updateChatContext(): void {
  const open = currentOpenItem();
  if (state.currentSection) {
    const label = `${state.currentSection.label} (Title ${state.currentTitle})`;
    dom.chatContext.hidden = false;
    dom.contextLabel.textContent = label;
    dom.contextLabel.title = label;
  } else if (open) {
    dom.chatContext.hidden = false;
    dom.contextLabel.textContent = open.label;
    dom.contextLabel.title = open.label;
  } else {
    dom.chatContext.hidden = true;
    dom.contextLabel.removeAttribute('title');
  }
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
}

on('route:changed', () => {
  disarmChatClear();
  updateChatContext();
});

export const HOME_PROMPTS: Record<number, string[]> = {
  29: [
    'How do overtime exemptions work under Part 541?',
    'What are OSHA’s main hazard communication rules?',
    'What are employer responsibilities under FMLA?',
  ],
  40: [
    'What makes a waste “hazardous” under RCRA?',
    'When does a facility need a Title V operating permit?',
    'What has to be reported after a chemical spill, and to whom?',
  ],
  49: [
    'What are the placarding rules for hazmat shipments?',
    'Who needs a CDL, and what disqualifies a driver?',
    'Which carriers are subject to the FMCSA safety regulations?',
  ],
};

export function launchChatPrompt(prompt: string, { submit = true }: { submit?: boolean } = {}): void {
  if (dom.chatToggle?.disabled) return;
  openChat();
  if (!state.chatConfig.configured || state.chatConfig.error || state.isGenerating) return;
  dom.chatText.value = prompt;
  resizeChatInput();
  syncSendState();
  if (submit) submitChat();
  else dom.chatText.focus();
}

export function renderChatWelcome(): void {
  syncChatPlaceholder();
  if (!state.chatConfig.configured || state.chatConfig.error) {
    const endpoint = state.chatConfig.base_url || 'http://127.0.0.1:11434';
    const errText = state.chatConfig.error || 'No local AI model is currently connected.';
    const hint = state.chatConfig.hint || 'Start Ollama (ollama serve) or configure a local /v1 server in Settings.';
    const dotClass = state.chatConfig.reachable ? 'is-stale' : 'is-uninstalled';
    const statusLabel = state.chatConfig.reachable ? 'No models' : 'Offline';
    dom.chatMessages.innerHTML = `
      <div class="setup-card">
        <div class="setup-card-head">
          <h3>Connect Local AI</h3>
          <span class="chat-badge"><span class="stat-dot ${dotClass}" aria-hidden="true"></span>${escapeHtml(statusLabel)}</span>
        </div>
        <p>This release runs Ask AI only against a model on your own computer or private LAN (no question, excerpt, or answer leaves this machine; opt-in OpenRouter support is planned).</p>
        <p class="setup-error" role="alert">${escapeHtml(errText)}</p>
        <p class="setup-endpoint">Endpoint: <code>${escapeHtml(endpoint)}</code></p>
        <p>${escapeHtml(hint)}</p>
        <div class="setup-card-actions">
          <button type="button" class="btn btn-sm btn-accent" data-chat-act="refresh-models">${icon('refresh')} Check connection</button>
          <button type="button" class="btn btn-sm" data-open-env="local_ai_url">${icon('key')} Set up local AI</button>
          <a class="btn btn-sm" href="#/help">${icon('help')} Setup Guide</a>
        </div>
      </div>
    `;
    return;
  }

  let prompts = [
    'What are the key requirements in this section?',
    'Who is exempt and who is covered?',
    'Draft an audit and compliance checklist for this rule.',
  ];

  const open = currentOpenItem();
  if (open) {
    prompts = [
      'Explain this in plain English.',
      'Which regulations or statutes connect to this?',
      'What are the key dates and obligations here?',
    ];
  } else if (state.noTitles) {
    prompts = [
      'Search installed federal frameworks for due process.',
      'Summarize key statutory provisions in the installed U.S. Code.',
      'What rules or notices are in the Federal Register archive?',
    ];
  } else if (!state.currentSection) {
    prompts = HOME_PROMPTS[state.currentTitle] || [
      'What does this title cover, at a high level?',
      'What are the most important definitions in this title?',
      'Find the penalty and enforcement provisions in this title.',
    ];
  }

  const activeId = dom.modelSelect.value || lsGet(LOCAL_AI_MODEL_LS_KEY) || state.chatConfig.default || '';
  const activeMeta = state.chatConfig.models.find(m => m.id === activeId);
  const provLabel = state.chatConfig.provider === 'openai' ? 'Local server' : 'Ollama';
  const isAutoSearch = activeMeta?.supports_tools === false;
  const modeNote = isAutoSearch ? ' · Auto-search' : '';
  const badgeText = `${provLabel} · ${activeId || 'local'}${modeNote}`;
  const badgeTitle = isAutoSearch
    ? 'The app finds and reads the best matches before the model answers.'
    : badgeText;
  const isHomeRoute = state.activeRoute === '/' || state.activeRoute === '';
  const scopeTitle = state.currentSection ? escapeHtml(state.currentSection.label)
    : open ? escapeHtml(open.label)
    : (state.noTitles || isHomeRoute) ? 'federal law'
    : `Title ${state.currentTitle}`;
  const titleList = state.installedTitles.map(t => 'Title ' + t.title).join(', ');
  const cfrClause = titleList ? `, the CFR (${escapeHtml(titleList)})` : '';

  dom.chatMessages.innerHTML = `
    <div class="chat-empty">
      <div class="chat-runtime-bar">
        <span class="chat-badge" title="${escapeHtml(badgeTitle)}"><span class="stat-dot is-synced" aria-hidden="true"></span><span class="chat-badge-text">${escapeHtml(badgeText)}</span></span>
        <button type="button" class="btn btn-sm" data-chat-act="refresh-models" title="Refresh local models" aria-label="Refresh local models">${icon('refresh')} Refresh models</button>
      </div>
      <h3>Ask AI about ${scopeTitle}</h3>
      <p>Local AI searches and reads every installed federal framework: the Constitution, the U.S. Code, Public Laws${cfrClause}, the Federal Register and the Unified Agenda. Select any passage to ask about it.</p>
      <div class="suggestions">
        ${prompts.map(p => `<button type="button" data-prompt="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
      </div>
    </div>
  `;
}

export const TOOL_LABELS: Record<string, string> = {
  search_federal: 'Searching federal frameworks…',
  read_provision: 'Reading provision…',
  search_enforcement: 'Searching local enforcement cache…',
  search_regulations: 'Searching CFR regulations…',
  read_section: 'Reading CFR section…',
  list_part: 'Listing CFR part contents…',
};

function xrefClassForSource(s: ChatSource): string {
  if (s.framework === 'usc') return 'xref xref-usc';
  if (s.framework === 'fr') return 'xref xref-fr';
  return 'xref';
}

function linkifyVerifiedCitations(root: HTMLElement, sources: ChatSource[]): void {
  if (!sources.length) return;
  const patterns: Array<{ needle: string; source: ChatSource }> = [];
  for (const s of sources) {
    if (!s.route || !s.citation) continue;
    patterns.push({ needle: s.citation, source: s });
    const noSec = s.citation.replace(/\s*§\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (noSec && noSec !== s.citation) {
      patterns.push({ needle: noSec, source: s });
    }
  }
  if (!patterns.length) return;
  patterns.sort((a, b) => b.needle.length - a.needle.length);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const parent = cur.parentElement;
    if (!parent || parent.closest('a, code, pre, script, style')) continue;
    if (cur.nodeValue && cur.nodeValue.trim()) textNodes.push(cur as Text);
  }

  for (const node of textNodes) {
    const text = node.nodeValue || '';
    const matches: Array<{ start: number; end: number; source: ChatSource }> = [];
    for (const { needle, source } of patterns) {
      let idx = text.indexOf(needle);
      while (idx !== -1) {
        const end = idx + needle.length;
        const overlaps = matches.some(m => idx < m.end && end > m.start);
        if (!overlaps) matches.push({ start: idx, end, source });
        idx = text.indexOf(needle, end);
      }
    }
    if (!matches.length) continue;
    matches.sort((a, b) => a.start - b.start);

    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const m of matches) {
      if (m.start > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.start)));
      const a = document.createElement('a');
      a.className = xrefClassForSource(m.source);
      a.href = `#${m.source.route!.replace(/^#/, '')}`;
      if (m.source.heading) a.title = m.source.heading;
      a.textContent = text.slice(m.start, m.end);
      frag.appendChild(a);
      pos = m.end;
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    node.parentNode?.replaceChild(frag, node);
  }
}

function renderSourcesRead(assistantMsgEl: HTMLElement, sources: ChatSource[]): void {
  if (!sources.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'chat-sources';
  const label = document.createElement('span');
  label.className = 'chat-sources-label';
  label.textContent = 'Sources read';
  wrap.appendChild(label);

  const list = document.createElement('ul');
  list.className = 'chat-sources-list';
  for (const s of sources) {
    const li = document.createElement('li');
    if (s.route) {
      const a = document.createElement('a');
      a.className = xrefClassForSource(s);
      a.href = `#${s.route.replace(/^#/, '')}`;
      a.textContent = s.citation;
      li.appendChild(a);
    } else {
      const span = document.createElement('span');
      span.textContent = s.citation;
      li.appendChild(span);
    }
    if (s.heading) {
      const head = document.createElement('span');
      head.className = 'chat-source-heading';
      head.textContent = ` — ${s.heading}`;
      li.appendChild(head);
    }
    list.appendChild(li);
  }
  wrap.appendChild(list);
  assistantMsgEl.appendChild(wrap);
}

function formatUsageStats(usage: ChatUsage | undefined, isAutoSearch = false): string {
  const bits: string[] = [];
  if (isAutoSearch) bits.push('Auto-search');
  if (usage?.duration_ms && usage.duration_ms > 0) bits.push(`${(usage.duration_ms / 1000).toFixed(1)}s`);
  if (usage?.output_tokens && usage.output_tokens > 0) bits.push(`${usage.output_tokens.toLocaleString()} tokens`);
  return bits.join(' · ');
}

function renderMsgFooter(
  assistantMsgEl: HTMLElement,
  opts: { replyText: string; usage?: ChatUsage; isError?: boolean; isCutoff?: boolean; isAutoSearch?: boolean; userIndex: number },
): void {
  assistantMsgEl.querySelector('.chat-msg-footer')?.remove();
  assistantMsgEl.dataset.userIndex = String(opts.userIndex);
  assistantMsgEl.dataset.replyText = opts.replyText;

  const footer = document.createElement('div');
  footer.className = 'chat-msg-footer';

  const actions = document.createElement('div');
  actions.className = 'chat-msg-actions';
  const addAct = (act: string, label: string) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-act-btn';
    btn.dataset.chatAct = act;
    btn.textContent = label;
    actions.appendChild(btn);
  };
  if (opts.replyText) addAct('copy', 'Copy');
  if (opts.isError) addAct('retry', 'Retry');
  else if (opts.replyText) addAct('regenerate', 'Regenerate');
  if (opts.isCutoff) addAct('continue', 'Continue');

  footer.appendChild(actions);

  const statsText = formatUsageStats(opts.usage, Boolean(opts.isAutoSearch));
  if (statsText) {
    const stats = document.createElement('span');
    stats.className = 'chat-msg-stats';
    stats.textContent = statsText;
    if (opts.usage?.tokens_per_sec && opts.usage.tokens_per_sec > 0) {
      stats.title = `${opts.usage.tokens_per_sec} tok/s`;
    } else if (opts.isAutoSearch) {
      stats.title = 'The app finds and reads the best matches before the model answers.';
    }
    footer.appendChild(stats);
  }
  assistantMsgEl.appendChild(footer);
}

export async function submitChat(): Promise<void> {
  const text = dom.chatText.value.trim();
  if (!text || state.isGenerating) return;

  if (!state.chatConfig.configured || state.chatConfig.error) {
    if (dom.chat.hidden) openChat();
    showToast(state.chatConfig.error || 'Connect a local AI model first.', 4500);
    dom.chatMessages.querySelector<HTMLButtonElement>('[data-chat-act="refresh-models"]')?.focus();
    return;
  }
  if (!(dom.modelSelect.value || state.chatConfig.default)) {
    showToast(state.chatConfig.error || 'No local AI model is available right now.', 5000);
    return;
  }

  disarmChatClear();
  dom.chatText.value = '';
  resizeChatInput();

  const userMsgIdx = state.chatHistory.length;
  state.chatHistory.push({ role: 'user', content: text });
  const userMsgEl = appendChatMessage('user', text);
  userMsgEl.dataset.userIndex = String(userMsgIdx);

  const assistantMsgEl = appendChatMessage('assistant', '');
  assistantMsgEl.classList.add('is-streaming');
  assistantMsgEl.setAttribute('aria-busy', 'true');
  assistantMsgEl.dataset.userIndex = String(userMsgIdx);

  abortActiveChat(false);
  state.isGenerating = true;
  syncSendState();

  const model = dom.modelSelect.value || lsGet(LOCAL_AI_MODEL_LS_KEY) || state.chatConfig.default;
  const activeMeta = state.chatConfig.models.find(m => m.id === model);
  const isAutoSearch = activeMeta?.supports_tools === false;
  const includeContext = dom.contextToggle.checked;
  const sectionId = includeContext && state.currentSection ? state.currentSection.id : null;
  const openItem = includeContext ? currentOpenItem() : null;
  const open = openItem
    ? { corpus: openItem.corpus, key: openItem.key, ...(openItem.collection ? { collection: openItem.collection } : {}) }
    : null;
  let doneSources: ChatSource[] = [];
  let doneUsage: ChatUsage | undefined;
  let doneStopReason: string | undefined;
  let hadError = false;

  chatAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const seq = chatGenSeq;
  const streamView = createStreamView(assistantMsgEl, {
    scrollEl: dom.chatMessages,
    jumpEl: dom.chatJump,
    toolLabels: TOOL_LABELS,
    onStageAnnounce: announceChat,
  });
  activeStreamView = streamView;
  streamView.forceStick();
  streamView.startWaiting();

  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: chatAbort?.signal,
      body: JSON.stringify({
        messages: state.chatHistory,
        title: state.noTitles ? null : state.currentTitle,
        section_id: sectionId,
        open,
        model,
        thinking: state.chatShowThinking,
      }),
    });

    if (!res.ok) {
      const err = (await res.json()) as { detail?: string };
      const msg = err.detail || 'Request failed';
      hadError = true;
      streamView.showHttpError(msg);
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done || seq !== chatGenSeq) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer);
      buffer = parsed.rest;

      for (const ev of parsed.events) {
        if (ev.type === 'thinking') {
          streamView.addThinking(ev.text || '');
        } else if (ev.type === 'tool') {
          streamView.startTool(ev.name || 'tool');
        } else if (ev.type === 'tool_result') {
          streamView.finishTool(ev.name || '', ev.summary || '');
        } else if (ev.type === 'text') {
          streamView.addText(ev.text || '');
        } else if (ev.type === 'error') {
          hadError = true;
          streamView.appendMidStreamError(ev.message || 'Chat error');
        } else if (ev.type === 'done') {
          doneSources = Array.isArray(ev.sources) ? ev.sources : [];
          doneUsage = ev.usage;
          doneStopReason = ev.stop_reason;
        }
      }
    }
    if (buffer.trim()) {
      const tail = parseSseChunk(buffer + '\n\n');
      for (const ev of tail.events) {
        if (ev.type === 'text') streamView.addText(ev.text || '');
        else if (ev.type === 'done') {
          doneSources = Array.isArray(ev.sources) ? ev.sources : [];
          doneUsage = ev.usage;
          doneStopReason = ev.stop_reason;
        }
      }
    }
    streamView.flushMarkdown();
    if (streamView.replyText && doneSources.length) {
      linkifyVerifiedCitations(streamView.contentEl, doneSources);
    }
    if (doneSources.length) {
      renderSourcesRead(assistantMsgEl, doneSources);
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (chatStoppedByUser && seq === chatGenSeq) {
        streamView.flushMarkdown();
        if (!streamView.replyText) {
          streamView.showStopped();
        }
        announceChat('Response stopped.');
      }
      return;
    }
    hadError = true;
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    streamView.appendMidStreamError(`Chat error: ${msg}`);
  } finally {
    const replyText = streamView.replyText;
    const stoppedByUser = chatStoppedByUser;
    streamView.finalize(hadError, stoppedByUser);
    streamView.destroy();
    if (activeStreamView === streamView) activeStreamView = null;
    assistantMsgEl.removeAttribute('aria-busy');
    assistantMsgEl.classList.remove('is-streaming');
    if (seq === chatGenSeq) {
      const isCutoff = doneStopReason === 'max_tokens' || replyText.includes('Reply cut off at length limit.');
      if (replyText) {
        state.chatHistory.push({ role: 'assistant', content: replyText });
        if (!stoppedByUser && !hadError) announceChat('Response ready.');
      } else if (!hadError) {
        state.chatHistory.pop();
      }
      if (replyText || hadError) {
        renderMsgFooter(assistantMsgEl, {
          replyText,
          usage: doneUsage,
          isError: hadError,
          isCutoff,
          isAutoSearch,
          userIndex: userMsgIdx,
        });
      }
    }
    chatAbort = null;
    chatStoppedByUser = false;
    state.isGenerating = false;
    syncSendState();
  }
}

export function appendChatMessage(role: ChatMessage['role'], content: string): HTMLDivElement {
  const empty = dom.chatMessages.querySelector('.chat-empty, .setup-card');
  if (empty) empty.remove();

  const msg = document.createElement('div');
  msg.className = `msg msg-${role}`;
  if (role === 'user') {
    msg.textContent = content;
  } else if (content) {
    msg.innerHTML = `<div class="md">${renderMarkdown(content)}</div>`;
  }
  dom.chatMessages.appendChild(msg);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  return msg;
}

dom.chatText?.addEventListener('input', () => {
  resizeChatInput();
  syncSendState();
});

dom.chatText?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submitChat();
  }
});

dom.chat?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (state.isGenerating) {
    e.preventDefault();
    e.stopPropagation();
    stopActiveChat();
  } else if (!(e.target instanceof HTMLSelectElement)) {
    e.preventDefault();
    e.stopPropagation();
    closeChat();
  }
});

dom.chatForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  submitChat();
});

dom.chatForm?.addEventListener('click', (e) => {
  const t = e.target as Element | null;
  if (t?.closest('#chat-stop')) {
    stopActiveChat();
  }
});

dom.chatJump?.addEventListener('click', () => {
  activeStreamView?.jumpToBottom();
});

dom.chatThinking?.addEventListener('click', () => {
  state.chatShowThinking = !state.chatShowThinking;
  lsSet('chatShowThinking', state.chatShowThinking ? '1' : '0');
  syncThinkingToggle();
});

dom.chatNew?.addEventListener('click', () => {
  if (state.isGenerating) return;
  if (state.chatHistory.length > 0 && !state.chatClearArmed) {
    state.chatClearArmed = true;
    dom.chatNew.classList.add('is-armed');
    dom.chatNew.textContent = 'Clear';
    dom.chatNew.title = 'Click again to clear this chat';
    dom.chatNew.setAttribute('aria-label', 'Click again to clear this chat');
    showToast('Click New conversation again to clear this chat.', 4000);
    chatClearTimer = setTimeout(disarmChatClear, 4000);
    return;
  }
  disarmChatClear();
  abortActiveChat(false);
  state.isGenerating = false;
  state.chatHistory = [];
  renderChatWelcome();
  syncSendState();
  announceChat('Conversation cleared.');
  showToast('Conversation cleared.');
  dom.chatText?.focus();
});

dom.modelSelect?.addEventListener('change', () => {
  if (dom.modelSelect.value) lsSet(LOCAL_AI_MODEL_LS_KEY, dom.modelSelect.value);
  const selectedMeta = state.chatConfig.models.find(m => m.id === dom.modelSelect.value);
  if (selectedMeta) {
    const cap = selectedMeta.supports_tools === false ? 'Auto-search' : 'Tool-capable';
    const think = selectedMeta.supports_thinking ? ' · Thinking' : '';
    dom.modelSelect.title = `${formatModelOptionLabel(selectedMeta)} · ${cap}${think}`;
  }
  syncThinkingToggle();
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
  syncSendState();
});

dom.chatToggle?.addEventListener('click', toggleChat);
dom.chatClose?.addEventListener('click', closeChat);

dom.chatMessages?.addEventListener('click', async (e) => {
  const t = e.target as Element | null;
  const promptBtn = t?.closest<HTMLButtonElement>('.suggestions button[data-prompt]');
  if (promptBtn) {
    dom.chatText.value = promptBtn.dataset.prompt || '';
    submitChat();
    return;
  }
  const actBtn = t?.closest<HTMLButtonElement>('[data-chat-act]');
  if (!actBtn) return;
  const act = actBtn.dataset.chatAct;

  if (act === 'copy') {
    const msgEl = actBtn.closest<HTMLElement>('.msg-assistant');
    const reply = msgEl?.dataset.replyText || '';
    if (reply) {
      await copyText(reply);
      actBtn.textContent = 'Copied';
      setTimeout(() => { if (actBtn.isConnected) actBtn.textContent = 'Copy'; }, 1500);
    }
    return;
  }
  if (act === 'continue') {
    if (state.isGenerating) return;
    dom.chatText.value = 'Continue from where you left off.';
    submitChat();
    return;
  }
  if (act === 'regenerate' || act === 'retry') {
    if (state.isGenerating) return;
    const msgEl = actBtn.closest<HTMLElement>('.msg-assistant');
    const idx = Number(msgEl?.dataset.userIndex ?? '-1');
    const prompt = idx >= 0 ? state.chatHistory[idx]?.content : '';
    if (!prompt) return;
    state.chatHistory = state.chatHistory.slice(0, idx);
    const userEl = dom.chatMessages.querySelector<HTMLElement>(`.msg-user[data-user-index="${idx}"]`);
    let node: Element | null = userEl || msgEl;
    while (node) {
      const next = node.nextElementSibling;
      node.remove();
      node = next;
    }
    dom.chatText.value = prompt;
    submitChat();
    return;
  }
  if (act === 'refresh-models') {
    actBtn.disabled = true;
    actBtn.classList.add('is-busy');
    actBtn.setAttribute('aria-busy', 'true');
    try {
      await refreshModelsConfig(true);
    } finally {
      actBtn.disabled = false;
      actBtn.classList.remove('is-busy');
      actBtn.removeAttribute('aria-busy');
    }
    const statusMsg = state.chatConfig.configured
      ? `Connected to ${state.chatConfig.provider || 'local'} (${state.chatConfig.models.length} models)`
      : (state.chatConfig.error || 'No local AI server detected');
    showToast(statusMsg);
    announceChat(statusMsg);
  }
});

on('models:updated', () => {
  syncChatPlaceholder();
  syncThinkingToggle();
  syncSendState();
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
});
