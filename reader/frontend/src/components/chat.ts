import { ChatMessage, state } from '../state';
import { on } from '../core/events';
import { OpenItem, openItemFromHash } from '../core/chat_context';
import { escapeHtml, icon, renderMarkdown, showToast } from '../dom';
import { anyFrameworkInstalled } from '../core/search_frameworks';
import { applyNav } from '../nav';
import { dom } from '../state_init';
import { legalNoticeHtml } from './legal_notice';

// --- Claude Chat Assistant ---
let chatAbort: AbortController | null = null;
let chatGenSeq = 0;

function abortActiveChat(): void {
  if (chatAbort) {
    try { chatAbort.abort(); } catch { /* ignore */ }
    chatAbort = null;
  }
  chatGenSeq++;
}

export function toggleChat(): void {
  if (!anyFrameworkInstalled(state.installedFrameworks)) return;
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
  dom.chatText.focus();
}

export function closeChat(): void {
  abortActiveChat();
  const hadFocus = dom.chat.contains(document.activeElement);
  dom.chat.hidden = true;
  dom.layout.classList.remove('chat-open');
  applyNav();
  dom.chatToggle.classList.remove('is-active');
  dom.chatToggle.setAttribute('aria-expanded', 'false');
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
    dom.chatContext.hidden = false;
    dom.contextLabel.textContent = `${state.currentSection.label} (Title ${state.currentTitle})`;
  } else if (open) {
    dom.chatContext.hidden = false;
    dom.contextLabel.textContent = open.label;
  } else {
    dom.chatContext.hidden = true;
  }
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
}

on('route:changed', () => updateChatContext());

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
  if (!anyFrameworkInstalled(state.installedFrameworks)) return;
  openChat();
  if (!state.chatConfig.configured || state.chatConfig.error || state.isGenerating) return;
  dom.chatText.value = prompt;
  dom.chatText.style.height = 'auto';
  dom.chatText.style.height = Math.min(dom.chatText.scrollHeight, 120) + 'px';
  if (submit) submitChat();
  else dom.chatText.focus();
}

export function renderChatWelcome(): void {
  if (!state.chatConfig.configured) {
    dom.chatMessages.innerHTML = `
      <div class="setup-card">
        <h3>Connect Claude</h3>
        <p>Reading and search work without it. To ask questions and summarize sections, add an Anthropic API key:</p>
        <ol>
          <li>Create a key at <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a></li>
          <li>Save it to <code>reader/.env</code> using the built-in key editor (no restart required).</li>
        </ol>
        <div class="setup-card-actions">
          <button type="button" class="btn btn-sm btn-accent" data-open-env="anthropic_api_key">${icon('key')} Enter Anthropic Key</button>
          <a class="btn btn-sm" href="#/help">${icon('help')} Setup Guide</a>
        </div>
      </div>
    `;
    return;
  }

  if (state.chatConfig.error) {
    dom.chatMessages.innerHTML = `
      <div class="setup-card">
        <h3>Claude isn’t available</h3>
        <p class="setup-error">${escapeHtml(state.chatConfig.error)}</p>
        <p>Reading and search still work in the meantime.</p>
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
  const cfrTitle = state.installedTitles.some(t => t.title === state.currentTitle) ? state.currentTitle : null;
  if (open) {
    prompts = [
      'Explain this in plain English.',
      'Which regulations or statutes connect to this?',
      'What are the key dates and obligations here?',
    ];
  } else if (!state.currentSection) {
    prompts = (cfrTitle ? HOME_PROMPTS[cfrTitle] : null) || [
      'What does this title cover, at a high level?',
      'What are the most important definitions in this title?',
      'Find the penalty and enforcement provisions in this title.',
    ];
  }

  const titleList = state.installedTitles.map(t => 'Title ' + t.title).join(', ');
  const cfrNote = titleList ? `the CFR (${escapeHtml(titleList)})` : 'the CFR (none installed)';
  const heading = state.currentSection ? escapeHtml(state.currentSection.label)
    : open ? escapeHtml(open.label)
      : cfrTitle ? 'Title ' + cfrTitle : 'federal law';
  dom.chatMessages.innerHTML = `
    <div class="chat-empty">
      <h3>Ask Claude about ${heading}</h3>
      <p>Claude searches and reads every installed federal framework: the Constitution, the U.S. Code, Public Laws, ${cfrNote}, the Federal Register and the Unified Agenda. Select any passage to ask about it.</p>
      <div class="suggestions">
        ${prompts.map(p => `<button type="button" data-prompt="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
      </div>
    </div>
  `;

  dom.chatMessages.querySelectorAll<HTMLButtonElement>('.suggestions button').forEach(b => {
    b.addEventListener('click', () => {
      dom.chatText.value = b.dataset.prompt || '';
      submitChat();
    });
  });
}

export const TOOL_LABELS: Record<string, string> = {
  search_regulations: 'Searching the regulations…',
  read_section: 'Reading a section…',
  list_part: 'Looking through a part…',
  search_federal: 'Searching federal law…',
  read_provision: 'Reading a provision…',
  search_enforcement: 'Searching local enforcement records…',
};

interface ChatStreamEvent {
  type: 'tool' | 'tool_result' | 'text' | 'error' | 'context_manifest';
  name?: string;
  summary?: string;
  text?: string;
  message?: string;
  open?: { urri: string; citation: string; edition?: string | null; fetched_at?: string | null } | null;
  workspace_notes_sent?: boolean;
}

export async function submitChat(): Promise<void> {
  const text = dom.chatText.value.trim();
  if (!text || state.isGenerating) return;

  if (!state.chatConfig.configured) {
    openChat();
    return;
  }
  if (!(dom.modelSelect.value || state.chatConfig.default)) {
    showToast(state.chatConfig.error || 'Claude isn’t available right now.', 5000);
    return;
  }

  dom.chatText.value = '';
  dom.chatText.style.height = 'auto';

  state.chatHistory.push({ role: 'user', content: text });
  appendChatMessage('user', text);

  const assistantMsgEl = appendChatMessage('assistant', '');
  state.isGenerating = true;
  dom.chatSend.disabled = true;

  const model = dom.modelSelect.value || state.chatConfig.default;
  const includeContext = dom.contextToggle.checked;
  const sectionId = includeContext && state.currentSection ? state.currentSection.id : null;
  const openItem = includeContext ? currentOpenItem() : null;
  const open = openItem
    ? { corpus: openItem.corpus, key: openItem.key, ...(openItem.collection ? { collection: openItem.collection } : {}) }
    : null;
  let replyText = '';
  let renderRaf = 0;
  let contentDiv: HTMLDivElement | null = null;

  abortActiveChat();
  chatAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const seq = chatGenSeq;

  const flushMarkdown = () => {
    renderRaf = 0;
    if (seq !== chatGenSeq || !assistantMsgEl.isConnected) return;
    if (!contentDiv) {
      contentDiv = document.createElement('div');
      contentDiv.className = 'md';
      assistantMsgEl.appendChild(contentDiv);
    }
    contentDiv.innerHTML = renderMarkdown(replyText);
    dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  };
  const scheduleMarkdown = () => {
    if (!renderRaf) renderRaf = requestAnimationFrame(flushMarkdown);
  };

  try {
    const res = await fetch('/api/' + state.currentTitle + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: chatAbort?.signal,
      body: JSON.stringify({
        messages: state.chatHistory,
        section_id: sectionId,
        open,
        model,
      }),
    });

    if (!res.ok) {
      const err = (await res.json()) as { detail?: string };
      assistantMsgEl.innerHTML = `<div class="msg-error">${escapeHtml(err.detail || 'Request failed')}</div>`;
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffer = '';
    let toolsEl: HTMLDivElement | null = null;

    const handleEvent = (line: string) => {
      if (!line.startsWith('data: ')) return;
      const ev = JSON.parse(line.slice(6)) as ChatStreamEvent;
      if (ev.type === 'context_manifest') {
        const audit = document.createElement('details');
        audit.className = 'chat-audit';
        const open = ev.open;
        const body = open
          ? `${escapeHtml(open.citation)} · edition ${escapeHtml(open.edition || 'unknown')}${open.fetched_at ? ` · downloaded ${escapeHtml(open.fetched_at.slice(0, 10))}` : ''}`
          : 'No section or document was included as context for this turn.';
        audit.innerHTML = `<summary>What was sent · workspace notes excluded</summary><div class="chat-audit-body">${body}${legalNoticeHtml('chat-legal')}</div>`;
        assistantMsgEl.prepend(audit);
      } else if (ev.type === 'tool') {
        if (!toolsEl) {
          toolsEl = document.createElement('div');
          toolsEl.className = 'tool-activity';
          assistantMsgEl.prepend(toolsEl);
        }
        const chip = document.createElement('span');
        chip.className = 'tool-chip running';
        chip.id = `tool-${Date.now()}`;
        chip.textContent = (ev.name && TOOL_LABELS[ev.name]) || `Using ${ev.name || 'tool'}…`;
        toolsEl.appendChild(chip);
      } else if (ev.type === 'tool_result') {
        if (toolsEl && toolsEl.lastElementChild) {
          toolsEl.lastElementChild.className = 'tool-chip';
          toolsEl.lastElementChild.textContent = ev.summary || `Finished ${ev.name || 'tool'}`;
        }
      } else if (ev.type === 'text') {
        replyText += ev.text || '';
        scheduleMarkdown();
      } else if (ev.type === 'error') {
        const errDiv = document.createElement('div');
        errDiv.className = 'msg-error';
        errDiv.textContent = ev.message || 'Chat error';
        assistantMsgEl.appendChild(errDiv);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (seq !== chatGenSeq) break;
      if (done) {
        buffer += decoder.decode();
        for (const line of buffer.split('\n\n')) {
          if (line.trim()) handleEvent(line.trim());
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handleEvent(line);
    }
    if (renderRaf) {
      cancelAnimationFrame(renderRaf);
      flushMarkdown();
    }
  } catch (err) {
    if (renderRaf) cancelAnimationFrame(renderRaf);
    if (err instanceof Error && err.name === 'AbortError') return;
    const msg = err instanceof Error ? err.message : 'Unexpected error';
    assistantMsgEl.innerHTML = `<div class="msg-error">Chat error: ${escapeHtml(msg)}</div>`;
  } finally {
    if (seq === chatGenSeq) {
      if (replyText) state.chatHistory.push({ role: 'assistant', content: replyText });
      else state.chatHistory.pop();
    }
    chatAbort = null;
    state.isGenerating = false;
    dom.chatSend.disabled = dom.chatText.value.trim().length === 0;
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
  dom.chatText.style.height = 'auto';
  dom.chatText.style.height = Math.min(dom.chatText.scrollHeight, 180) + 'px';
  dom.chatSend.disabled = dom.chatText.value.trim().length === 0;
});

dom.chatText?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submitChat();
  }
});

dom.chatForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  submitChat();
});

dom.chatNew?.addEventListener('click', () => {
  abortActiveChat();
  state.chatHistory = [];
  renderChatWelcome();
});

dom.chatToggle?.addEventListener('click', toggleChat);
dom.chatClose?.addEventListener('click', closeChat);

// The not-legal-advice disclaimer lives in the panel header (local mode included) and is
// repeated in each turn's context audit.
if (typeof document !== 'undefined') {
  const chatHead = document.querySelector('#chat .chat-head');
  if (chatHead) {
    const note = document.createElement('p');
    note.className = 'chat-legal';
    note.innerHTML = legalNoticeHtml('chat-legal');
    chatHead.after(note);
  }
}

on('models:updated', () => {
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
});
