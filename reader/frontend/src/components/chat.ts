import { AssistantSettings, ChatCard, ChatMessage, state } from '../state';
import { getJSON } from '../api/client';
import { on } from '../core/events';
import { ChatStreamEvent, TOOL_LABELS, streamChatTurn } from '../core/chat_stream';
import { compactClientHistory, estimateContextBudget, formatTokenCount } from '../core/assistant_context';
import { loadProjects } from '../core/projects_store';
import { selectedModel, syncBadgeFor, toolCapableModels } from '../core/models';
import { openModelPickerModal } from './model_modal';
import { resultCardsHtml } from './result_cards';
export { TOOL_LABELS };
import { OpenItem, openItemFromHash } from '../core/chat_context';
import { escapeHtml, icon, renderMarkdown, showToast } from '../dom';
import { anyFrameworkInstalled, HOME_PROMPTS } from '../core/search_frameworks';
export { HOME_PROMPTS };
import { applyNav } from '../nav';
import { dom } from '../state_init';
import { legalNoticeHtml } from './legal_notice';

// --- Assistant Panel (provider-neutral: Ollama Cloud, OpenRouter, optional fallback) ---
let chatAbort: AbortController | null = null;
let chatGenSeq = 0;

function abortActiveChat(): void {
  if (chatAbort) {
    try { chatAbort.abort(); } catch { /* ignore */ }
    chatAbort = null;
  }
  chatGenSeq++;
}

function controllerDefaults(): AssistantSettings {
  return state.assistantSettings || state.chatConfig.controller || {
    provider_priority: 'ollama_first',
    default_model: '',
    auto_fallback: true,
    max_tool_rounds: 10,
    max_output_tokens: 8000,
    max_context_chars: 120000,
    max_history_turns: 20,
    overflow_strategy: 'compact',
    include_open_document: true,
    include_workspace_pins: false,
    daily_token_cap: 0,
    monthly_token_cap: 0,
    cap_mode: 'soft',
  };
}

function totalPinnedSections(): number {
  let n = 0;
  for (const ws of loadProjects()) {
    n += Array.isArray(ws.sections) ? ws.sections.length : 0;
  }
  return n;
}

export function updateContextMeter(): void {
  const meter = document.getElementById('chat-context-meter');
  const compactBtn = document.getElementById('chat-compact-btn') as HTMLButtonElement | null;
  const pinsToggle = document.getElementById('workspace-pins-toggle') as HTMLInputElement | null;
  const openWrap = document.getElementById('chat-open-wrap');
  const ctrl = controllerDefaults();
  const chosen = selectedModel(toolCapableModels(state.chatConfig.models),
    dom.modelSelect?.value || state.chatConfig.default);
  const openChars = state.currentSection ? Math.min(8_000, ctrl.max_context_chars) : 0;
  const est = estimateContextBudget({
    messages: state.chatHistory,
    openChars,
    maxContextChars: ctrl.max_context_chars,
    maxHistoryTurns: ctrl.max_history_turns,
    includeOpen: Boolean(dom.contextToggle?.checked && openWrap && !openWrap.hidden),
    includePins: Boolean(pinsToggle?.checked),
    pinsCount: totalPinnedSections(),
    contextWindow: chosen?.context_window ?? null,
  });
  if (meter) {
    const pctPart = est.pct !== null ? ` (${est.pct}%)` : '';
    meter.textContent = `~${formatTokenCount(est.estimatedTokens)} tok${pctPart}`;
    meter.classList.toggle('is-warn', Boolean(est.willTrim || (est.pct !== null && est.pct >= 75)));
    meter.title = est.willTrim
      ? `History exceeds ${ctrl.max_history_turns} turns or context budget; older turns will use ${ctrl.overflow_strategy === 'compact' ? 'compaction' : 'sliding window'}.`
      : 'Estimated input tokens for the next turn';
  }
  if (compactBtn) compactBtn.hidden = state.chatHistory.length < 4 || state.isGenerating;
}

async function saveQuickController(patch: Partial<AssistantSettings>): Promise<void> {
  try {
    const res = await getJSON<{ settings: AssistantSettings }>('/api/assistant/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    state.assistantSettings = res.settings;
    renderControllerTray();
    updateContextMeter();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not save assistant settings', 4000);
  }
}

export function renderControllerTray(): void {
  const tray = document.getElementById('chat-controller');
  const btn = document.getElementById('chat-controller-btn');
  if (!tray) return;
  tray.hidden = !state.chatControllerOpen;
  if (btn) btn.setAttribute('aria-expanded', String(state.chatControllerOpen));
  if (!state.chatControllerOpen) return;

  const ctrl = controllerDefaults();
  const todayTokens = state.assistantUsage?.today?.total_tokens ?? null;
  tray.innerHTML = `
    <div class="chat-ctrl-grid">
      <div class="chat-ctrl-field">
        <label for="chat-ctrl-priority">Provider priority</label>
        <select id="chat-ctrl-priority" data-ctrl-field="provider_priority">
          <option value="ollama_first"${ctrl.provider_priority === 'ollama_first' ? ' selected' : ''}>Ollama Cloud first</option>
          <option value="openrouter_first"${ctrl.provider_priority === 'openrouter_first' ? ' selected' : ''}>OpenRouter first</option>
        </select>
      </div>
      <div class="chat-ctrl-field">
        <label for="chat-ctrl-overflow">Long-chat context</label>
        <select id="chat-ctrl-overflow" data-ctrl-field="overflow_strategy">
          <option value="compact"${ctrl.overflow_strategy === 'compact' ? ' selected' : ''}>Compact older turns</option>
          <option value="sliding_window"${ctrl.overflow_strategy === 'sliding_window' ? ' selected' : ''}>Sliding window</option>
        </select>
      </div>
      <div class="chat-ctrl-field">
        <label for="chat-ctrl-turns">Turns kept</label>
        <select id="chat-ctrl-turns" data-ctrl-field="max_history_turns">
          ${[6, 12, 20, 30, 50].map(n => `<option value="${n}"${ctrl.max_history_turns === n ? ' selected' : ''}>${n} messages</option>`).join('')}
        </select>
      </div>
      <div class="chat-ctrl-field">
        <label for="chat-ctrl-rounds">Max research steps</label>
        <select id="chat-ctrl-rounds" data-ctrl-field="max_tool_rounds">
          ${[3, 6, 10, 15, 20].map(n => `<option value="${n}"${ctrl.max_tool_rounds === n ? ' selected' : ''}>${n} steps</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="chat-ctrl-foot">
      <span>${todayTokens !== null ? `Today: ${formatTokenCount(todayTokens)} tok` : `Fallback: ${ctrl.auto_fallback ? 'On' : 'Off'}`}</span>
      <span><a href="#/settings/usage">Usage</a> · <a href="#/settings">Full settings</a></span>
    </div>`;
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
  const pinsToggle = document.getElementById('workspace-pins-toggle') as HTMLInputElement | null;
  if (pinsToggle && state.assistantSettings) pinsToggle.checked = state.assistantSettings.include_workspace_pins;
  if (state.chatHistory.length === 0) {
    renderChatWelcome();
  }
  updateContextMeter();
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
  const openWrap = document.getElementById('chat-open-wrap');
  if (state.currentSection) {
    if (openWrap) openWrap.hidden = false;
    dom.contextLabel.textContent = `${state.currentSection.label} (Title ${state.currentTitle})`;
  } else if (open) {
    if (openWrap) openWrap.hidden = false;
    dom.contextLabel.textContent = open.label;
  } else {
    if (openWrap) openWrap.hidden = true;
  }
  updateContextMeter();
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
}

on('route:changed', () => updateChatContext());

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
        <h3>Connect an assistant provider</h3>
        <p>Reading and search work without it. To ask questions and summarize sections, add an Ollama Cloud or OpenRouter API key:</p>
        <ol>
          <li>Create a key at <a href="https://ollama.com/settings/keys" target="_blank" rel="noopener noreferrer">ollama.com/settings/keys</a> or <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">openrouter.ai/keys</a></li>
          <li>Save it in <strong>Settings &rarr; Keys &amp; connections</strong> (no restart required).</li>
        </ol>
        <div class="setup-card-actions">
          <a class="btn btn-sm btn-accent" href="#/settings/keys">${icon('key')} Open Keys &amp; connections</a>
          <button type="button" class="btn btn-sm" data-open-env="ollama_api_key">Quick key editor</button>
        </div>
      </div>
    `;
    return;
  }

  if (state.chatConfig.error) {
    dom.chatMessages.innerHTML = `
      <div class="setup-card">
        <h3>Assistant isn’t available</h3>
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

  const cfrCount = state.installedTitles.length;
  const cfrNote = cfrCount > 5
    ? `${cfrCount} CFR titles`
    : cfrCount > 0
      ? `the CFR (${escapeHtml(state.installedTitles.map(t => 'Title ' + t.title).join(', '))})`
      : 'the CFR (none installed)';
  const heading = state.currentSection ? escapeHtml(state.currentSection.label)
    : open ? escapeHtml(open.label)
      : cfrTitle ? 'Title ' + cfrTitle : 'federal law';
  dom.chatMessages.innerHTML = `
    <div class="chat-empty">
      <h3>Ask about ${heading}</h3>
      <p>The assistant searches and reads every installed federal framework: the Constitution, the U.S. Code, Public Laws, ${cfrNote}, the Federal Register and the Unified Agenda. Select any passage to ask about it.</p>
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

export async function submitChat(): Promise<void> {
  const text = dom.chatText.value.trim();
  if (!text || state.isGenerating) return;

  if (!state.chatConfig.configured) {
    openChat();
    return;
  }
  const chosen = selectedModel(toolCapableModels(state.chatConfig.models),
    dom.modelSelect.value || state.chatConfig.default);
  if (!chosen) {
    showToast(state.chatConfig.error || 'The assistant isn’t available right now.', 5000);
    return;
  }

  dom.chatText.value = '';
  dom.chatText.style.height = 'auto';

  state.chatHistory.push({ role: 'user', content: text });
  appendChatMessage('user', text);

  const assistantMsgEl = appendChatMessage('assistant', '');
  state.isGenerating = true;
  dom.chatSend.disabled = true;
  updateContextMeter();

  const model = chosen.id;
  const provider = chosen.provider || null;
  const includeContext = dom.contextToggle.checked;
  const pinsToggle = document.getElementById('workspace-pins-toggle') as HTMLInputElement | null;
  const includeWorkspacePins = Boolean(pinsToggle?.checked);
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

  let toolsEl: HTMLDivElement | null = null;
  let cardsHost: HTMLDivElement | null = null;
  const turnCards: ChatCard[] = [];

  const handleEvent = (ev: ChatStreamEvent) => {
    if (ev.type === 'context_manifest') {
      const existing = assistantMsgEl.querySelector('.chat-audit');
      if (existing) existing.remove();
      const audit = document.createElement('details');
      audit.className = 'chat-audit';
      const openEv = ev.open;
      const parts: string[] = [
        openEv
          ? `${escapeHtml(openEv.citation)} — edition ${escapeHtml(openEv.edition || 'unknown')}${openEv.fetched_at ? ` — downloaded ${escapeHtml(openEv.fetched_at.slice(0, 10))}` : ''}`
          : 'No open section or document included.',
      ];
      if (ev.workspace_pins_sent) parts.push(`${ev.workspace_pins_sent} pinned citation${ev.workspace_pins_sent === 1 ? '' : 's'} included`);
      if (ev.compacted_turns) parts.push(`${ev.compacted_turns} older message${ev.compacted_turns === 1 ? '' : 's'} compacted`);
      if (ev.fallback_provider) parts.push(`Switched automatically to ${escapeHtml(ev.fallback_provider)}`);
      const warnHtml = ev.budget_warning ? `<div class="chat-warn">${escapeHtml(ev.budget_warning)}</div>` : '';
      audit.innerHTML = `<summary>What was sent — workspace notes excluded</summary><div class="chat-audit-body">${parts.join(' · ')}${warnHtml}${legalNoticeHtml('chat-legal')}</div>`;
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
      if (ev.cards && ev.cards.length) {
        turnCards.push(...ev.cards);
        if (!cardsHost) {
          cardsHost = document.createElement('div');
          cardsHost.className = 'rc-host';
          assistantMsgEl.appendChild(cardsHost);
        }
        cardsHost.innerHTML = resultCardsHtml(turnCards);
        dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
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

  try {
    for await (const ev of streamChatTurn({
      title: state.currentTitle,
      messages: state.chatHistory,
      model,
      sectionId,
      open,
      includeWorkspacePins,
      ...(provider ? { provider } : {}),
      signal: chatAbort?.signal,
    })) {
      if (seq !== chatGenSeq) break;
      handleEvent(ev);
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
    updateContextMeter();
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
  updateContextMeter();
});

dom.chatToggle?.addEventListener('click', toggleChat);
dom.chatClose?.addEventListener('click', closeChat);

if (typeof document !== 'undefined') {
  const ctrlBtn = document.getElementById('chat-controller-btn');
  const tray = document.getElementById('chat-controller');
  const compactBtn = document.getElementById('chat-compact-btn');
  const pinsToggle = document.getElementById('workspace-pins-toggle');

  ctrlBtn?.addEventListener('click', () => {
    state.chatControllerOpen = !state.chatControllerOpen;
    renderControllerTray();
  });

  tray?.addEventListener('change', (ev) => {
    const sel = (ev.target as Element | null)?.closest<HTMLSelectElement>('[data-ctrl-field]');
    if (!sel?.dataset.ctrlField) return;
    const field = sel.dataset.ctrlField;
    if (field === 'provider_priority' || field === 'overflow_strategy') {
      void saveQuickController({ [field]: sel.value } as Partial<AssistantSettings>);
    } else if (field === 'max_history_turns' || field === 'max_tool_rounds') {
      void saveQuickController({ [field]: Number(sel.value) } as Partial<AssistantSettings>);
    }
  });

  compactBtn?.addEventListener('click', () => {
    const res = compactClientHistory(state.chatHistory, 4);
    if (!res.dropped) {
      showToast('Conversation is already compact.');
      return;
    }
    state.chatHistory = res.messages;
    dom.chatMessages.innerHTML = '';
    for (const m of state.chatHistory) appendChatMessage(m.role, m.content);
    updateContextMeter();
    showToast(`Compacted ${res.dropped} older messages into a citation summary.`);
  });

  dom.contextToggle?.addEventListener('change', updateContextMeter);
  pinsToggle?.addEventListener('change', updateContextMeter);

  const chatHead = document.querySelector('#chat .chat-head');
  if (chatHead) {
    const note = document.createElement('p');
    note.className = 'chat-legal';
    note.innerHTML = legalNoticeHtml('chat-legal');
    const afterTarget = tray || chatHead;
    afterTarget.after(note);
  }
}

function syncChatModelTrigger(): void {
  const trigger = document.getElementById('chat-model-trigger') as HTMLButtonElement | null;
  const labelEl = document.getElementById('chat-model-trigger-label');
  if (!trigger || !labelEl) return;
  const models = toolCapableModels(state.chatConfig.models);
  if (!state.chatConfig.configured || models.length === 0) {
    trigger.hidden = true;
    labelEl.textContent = '';
    return;
  }
  const chosen = selectedModel(models, dom.modelSelect?.value || state.chatConfig.default);
  labelEl.textContent = chosen ? chosen.name : (state.chatConfig.default || 'Model');
  trigger.title = chosen ? `Model: ${chosen.name} — click to switch` : 'Select assistant model';
  trigger.hidden = false;
}

function syncChatModelBadge(): void {
  syncBadgeFor(dom.modelSelect, document.getElementById('model-source-badge'));
  syncChatModelTrigger();
}

if (typeof document !== 'undefined') {
  const modelTrigger = document.getElementById('chat-model-trigger');
  modelTrigger?.addEventListener('click', () => {
    openModelPickerModal(
      (modelId) => {
        if (!dom.modelSelect) return;
        const nextId = modelId || state.chatConfig.default || '';
        dom.modelSelect.value = nextId;
        dom.modelSelect.dispatchEvent(new Event('change'));
      },
      modelTrigger,
      {
        getSelectedId: () => dom.modelSelect?.value || state.chatConfig.default || '',
        title: 'Switch assistant model',
        subtitle: 'Choose a model for this panel, star favorites, or return to Automatic.',
      },
    );
  });
}

if (dom.modelSelect) {
  dom.modelSelect.addEventListener('change', () => {
    syncChatModelBadge();
    updateContextMeter();
  });
  syncChatModelBadge();
}

on('models:updated', () => {
  syncChatModelBadge();
  updateContextMeter();
  if (state.chatControllerOpen) renderControllerTray();
  if (!dom.chat.hidden && state.chatHistory.length === 0 && !state.isGenerating) renderChatWelcome();
});
