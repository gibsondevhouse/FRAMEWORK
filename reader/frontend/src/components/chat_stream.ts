import { plural, renderMarkdown } from '../dom';

export interface StreamViewOptions {
  scrollEl: HTMLElement;
  jumpEl: HTMLButtonElement | null;
  toolLabels: Record<string, string>;
  onStageAnnounce: (msg: string) => void;
}

interface ToolStep {
  name: string;
  label: string;
  state: 'running' | 'done' | 'stopped';
  summary: string;
}

export interface StreamView {
  readonly contentEl: HTMLDivElement;
  readonly replyText: string;
  startWaiting(): void;
  addThinking(chunk: string): void;
  startTool(name: string): void;
  finishTool(name: string, summary: string): void;
  addText(chunk: string): void;
  flushMarkdown(): void;
  showHttpError(message: string): void;
  appendMidStreamError(message: string): void;
  showStopped(): void;
  finalize(hadError: boolean, stoppedByUser: boolean): void;
  forceStick(): void;
  jumpToBottom(): void;
  destroy(): void;
}

export function createStreamView(assistantEl: HTMLElement, opts: StreamViewOptions): StreamView {
  const wrap = document.createElement('div');
  wrap.className = 'msg-stream';

  const statusEl = document.createElement('div');
  statusEl.className = 'msg-status';
  statusEl.setAttribute('aria-hidden', 'true');
  const statusSpinner = document.createElement('span');
  statusSpinner.className = 'msg-spinner';
  const statusText = document.createElement('span');
  statusText.className = 'msg-status-text';
  statusText.textContent = 'Thinking…';
  statusEl.append(statusSpinner, statusText);

  const thinkingEl = document.createElement('details');
  thinkingEl.className = 'msg-thinking';
  thinkingEl.hidden = true;
  const thinkingSummary = document.createElement('summary');
  thinkingSummary.className = 'msg-thinking-summary';
  thinkingSummary.textContent = 'Thinking…';
  const thinkingBody = document.createElement('div');
  thinkingBody.className = 'msg-thinking-body';
  thinkingEl.append(thinkingSummary, thinkingBody);

  const toolsEl = document.createElement('details');
  toolsEl.className = 'msg-tools';
  toolsEl.hidden = true;
  const toolsSummary = document.createElement('summary');
  toolsSummary.className = 'msg-tools-summary';
  const toolsList = document.createElement('ol');
  toolsList.className = 'msg-tools-list';
  toolsEl.append(toolsSummary, toolsList);

  const mdEl = document.createElement('div');
  mdEl.className = 'md';
  mdEl.hidden = true;

  wrap.append(statusEl, thinkingEl, toolsEl, mdEl);
  assistantEl.appendChild(wrap);

  let stick = true;
  let hasNonWsAnswer = false;
  let hasThinking = false;
  let thinkingStartedAt = 0;
  let thinkingFinalized = false;
  let thinkingUserToggled = false;
  let toolsUserToggled = false;
  let suppressToggleTrack = false;
  let loadTimer: ReturnType<typeof setTimeout> | null = null;
  let renderRaf = 0;
  let reply = '';
  let lastRenderedReply = '';
  let lastAnnouncedStage = '';
  const steps: ToolStep[] = [];
  const stepEls: HTMLLIElement[] = [];

  thinkingEl.addEventListener('toggle', () => {
    if (!suppressToggleTrack) thinkingUserToggled = true;
  });
  toolsEl.addEventListener('toggle', () => {
    if (!suppressToggleTrack) toolsUserToggled = true;
  });

  const isNearBottom = (el: HTMLElement, threshold = 64): boolean =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;

  const onScroll = () => {
    stick = isNearBottom(opts.scrollEl, 64);
    if (stick && opts.jumpEl) opts.jumpEl.hidden = true;
  };
  opts.scrollEl.addEventListener('scroll', onScroll, { passive: true });

  const scrollNow = (smooth = false) => {
    const noMotion = document.documentElement.dataset.motion === 'none' || document.documentElement.dataset.motion === 'less';
    if (smooth && !noMotion) {
      opts.scrollEl.scrollTo({ top: opts.scrollEl.scrollHeight, behavior: 'smooth' });
    } else {
      opts.scrollEl.scrollTop = opts.scrollEl.scrollHeight;
    }
  };

  const onContentUpdated = () => {
    if (stick) {
      scrollNow(false);
      if (opts.jumpEl) opts.jumpEl.hidden = true;
    } else if (opts.jumpEl) {
      opts.jumpEl.hidden = false;
    }
  };

  const announceStage = (key: string, msg: string) => {
    if (key === lastAnnouncedStage) return;
    lastAnnouncedStage = key;
    opts.onStageAnnounce(msg);
  };

  const clearLoadTimer = () => {
    if (loadTimer !== null) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
  };

  const hideStatus = () => {
    statusEl.hidden = true;
  };

  const setDetailsOpen = (el: HTMLDetailsElement, open: boolean) => {
    suppressToggleTrack = true;
    el.open = open;
    suppressToggleTrack = false;
  };

  const finalizeThinkingSummary = () => {
    if (!hasThinking || thinkingFinalized) return;
    thinkingFinalized = true;
    const elapsedSec = Math.max(0.1, (performance.now() - thinkingStartedAt) / 1000);
    const label = elapsedSec < 10 ? `Thought for ${elapsedSec.toFixed(1)}s` : `Thought for ${Math.round(elapsedSec)}s`;
    thinkingSummary.textContent = label;
    if (!thinkingUserToggled) setDetailsOpen(thinkingEl, false);
  };

  const renderToolsSummary = () => {
    const running = [...steps].reverse().find(s => s.state === 'running');
    if (running) {
      toolsSummary.textContent = '';
      const sp = document.createElement('span');
      sp.className = 'msg-spinner';
      sp.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('span');
      txt.textContent = running.label;
      toolsSummary.append(sp, txt);
      if (!toolsUserToggled) setDetailsOpen(toolsEl, true);
      return;
    }
    toolsSummary.textContent = plural(steps.length, 'research step');
    if ((hasNonWsAnswer || steps.every(s => s.state !== 'running')) && !toolsUserToggled && hasNonWsAnswer) {
      setDetailsOpen(toolsEl, false);
    }
  };

  const syncStepEl = (idx: number) => {
    const step = steps[idx];
    const li = stepEls[idx];
    if (!step || !li) return;
    li.className = `msg-tool-step is-${step.state}`;
    li.textContent = step.state === 'running' ? step.label : (step.summary || step.label);
  };

  const flushMarkdown = () => {
    renderRaf = 0;
    if (!assistantEl.isConnected) return;
    if (reply === lastRenderedReply) return;
    lastRenderedReply = reply;
    mdEl.hidden = false;
    mdEl.innerHTML = renderMarkdown(reply);
    onContentUpdated();
  };

  const scheduleMarkdown = () => {
    if (!renderRaf) renderRaf = requestAnimationFrame(flushMarkdown);
  };

  return {
    get contentEl() {
      return mdEl;
    },
    get replyText() {
      return reply;
    },
    startWaiting() {
      statusEl.hidden = false;
      statusText.textContent = 'Thinking…';
      announceStage('wait', 'Generating response…');
      clearLoadTimer();
      loadTimer = setTimeout(() => {
        if (!hasThinking && !hasNonWsAnswer && steps.length === 0 && assistantEl.isConnected) {
          statusText.textContent = 'Loading model into memory…';
          announceStage('loading', 'Loading model into memory…');
        }
      }, 8000);
    },
    addThinking(chunk: string) {
      if (!chunk) return;
      clearLoadTimer();
      hideStatus();
      if (!hasThinking) {
        hasThinking = true;
        thinkingStartedAt = performance.now();
        thinkingEl.hidden = false;
        thinkingSummary.textContent = 'Thinking…';
        if (!thinkingUserToggled) setDetailsOpen(thinkingEl, true);
        announceStage('thinking', 'Model is thinking…');
      }
      const near = isNearBottom(thinkingBody, 32);
      thinkingBody.appendChild(document.createTextNode(chunk));
      if (near) thinkingBody.scrollTop = thinkingBody.scrollHeight;
      onContentUpdated();
    },
    startTool(name: string) {
      clearLoadTimer();
      const label = opts.toolLabels[name] || `Using ${name || 'tool'}…`;
      if (!hasThinking && !hasNonWsAnswer) {
        statusEl.hidden = false;
        statusText.textContent = label;
      }
      announceStage(`tool:${name}`, label);
      toolsEl.hidden = false;
      const step: ToolStep = { name, label, state: 'running', summary: '' };
      steps.push(step);
      const li = document.createElement('li');
      stepEls.push(li);
      toolsList.appendChild(li);
      syncStepEl(steps.length - 1);
      renderToolsSummary();
      onContentUpdated();
    },
    finishTool(name: string, summary: string) {
      const idx = [...steps].reverse().findIndex(s => s.state === 'running' && (!name || s.name === name));
      const realIdx = idx === -1 ? steps.length - 1 : steps.length - 1 - idx;
      if (realIdx >= 0 && steps[realIdx]) {
        steps[realIdx].state = 'done';
        steps[realIdx].summary = summary || `Finished ${steps[realIdx].name || 'tool'}`;
        syncStepEl(realIdx);
      }
      renderToolsSummary();
      onContentUpdated();
    },
    addText(chunk: string) {
      if (!chunk) return;
      reply += chunk;
      if (!hasNonWsAnswer && chunk.trim()) {
        hasNonWsAnswer = true;
        clearLoadTimer();
        hideStatus();
        finalizeThinkingSummary();
        if (steps.length > 0 && !toolsUserToggled) setDetailsOpen(toolsEl, false);
        announceStage('answering', 'Streaming answer…');
      }
      scheduleMarkdown();
    },
    flushMarkdown,
    showHttpError(message: string) {
      clearLoadTimer();
      hideStatus();
      thinkingEl.hidden = true;
      toolsEl.hidden = true;
      mdEl.hidden = true;
      const errDiv = document.createElement('div');
      errDiv.className = 'msg-error';
      errDiv.setAttribute('role', 'alert');
      errDiv.textContent = message;
      wrap.appendChild(errDiv);
      onContentUpdated();
    },
    appendMidStreamError(message: string) {
      clearLoadTimer();
      hideStatus();
      const errDiv = document.createElement('div');
      errDiv.className = 'msg-error';
      errDiv.setAttribute('role', 'alert');
      errDiv.textContent = message;
      wrap.appendChild(errDiv);
      onContentUpdated();
    },
    showStopped() {
      clearLoadTimer();
      hideStatus();
      const stoppedDiv = document.createElement('div');
      stoppedDiv.className = 'msg-stopped';
      stoppedDiv.textContent = 'Generation stopped.';
      wrap.appendChild(stoppedDiv);
      onContentUpdated();
    },
    finalize(hadError: boolean, stoppedByUser: boolean) {
      clearLoadTimer();
      if (renderRaf) {
        cancelAnimationFrame(renderRaf);
        flushMarkdown();
      }
      hideStatus();
      finalizeThinkingSummary();
      for (let i = 0; i < steps.length; i++) {
        if (steps[i].state === 'running') {
          steps[i].state = 'stopped';
          syncStepEl(i);
        }
      }
      if (steps.length > 0) {
        toolsSummary.textContent = plural(steps.length, 'research step');
        if (!toolsUserToggled) setDetailsOpen(toolsEl, false);
      }
      if (opts.jumpEl) opts.jumpEl.hidden = true;
      if (!reply && !hadError && !stoppedByUser) {
        assistantEl.remove();
      }
    },
    forceStick() {
      stick = true;
      if (opts.jumpEl) opts.jumpEl.hidden = true;
      scrollNow(false);
    },
    jumpToBottom() {
      stick = true;
      if (opts.jumpEl) opts.jumpEl.hidden = true;
      scrollNow(true);
    },
    destroy() {
      clearLoadTimer();
      if (renderRaf) {
        cancelAnimationFrame(renderRaf);
        renderRaf = 0;
      }
      opts.scrollEl.removeEventListener('scroll', onScroll);
      if (opts.jumpEl) opts.jumpEl.hidden = true;
    },
  };
}
