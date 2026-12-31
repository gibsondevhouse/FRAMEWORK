import { DownloadsSubTab, state, TransferJob } from '../state';
import { fetchLibraryJobs, getJSON } from '../api/client';
import { pollJobs, pollJobsIfActive, setJobs } from '../api/jobs';
import { DOCK_STEPS, dockModel } from '../components/transfer_dock';
import { onView } from '../core/view_dispatch';
import { escapeHtml, icon, plural, showToast } from '../dom';
import { dom } from '../state_init';
import { timeAgo } from '../usage';

// Settings -> Downloads (#/settings/downloads).
// Full view of the background transfer queue: live active download telemetry with intentional
// cancel, the searchable waiting queue with per-item remove and clear-all, and recent history
// with Open links and Retry for failed/cancelled CFR title downloads.

export function jobFrameworkLabel(j: Pick<TransferJob, 'kind' | 'title'>): string {
  if (j.kind.startsWith('usc-')) return 'U.S. Code';
  if (j.kind.startsWith('fr-')) return 'Federal Register';
  if (j.kind.startsWith('constitution-')) return 'U.S. Constitution';
  if (j.kind.startsWith('plaw-')) return 'Public Laws';
  if (j.kind.startsWith('agenda-')) return 'Unified Agenda';
  if (j.kind === 'figures-sync') return 'Code of Federal Regulations';
  return 'Code of Federal Regulations';
}

export function jobOperationLabel(j: Pick<TransferJob, 'kind'>): string {
  if (j.kind === 'figures-sync') return 'Offline figures cache';
  if (j.kind === 'update' || j.kind.endsWith('-update')) return 'Edition update';
  if (j.kind === 'part') return 'Part download';
  if (j.kind === 'section') return 'Section download';
  return 'Full framework';
}

export function jobOpenHref(j: Pick<TransferJob, 'kind' | 'title' | 'target'>): string {
  if (j.kind === 'figures-sync') return '#/settings/sources';
  if (j.kind.startsWith('usc-')) {
    const n = j.target?.usc_title || (j.title > 1000 ? j.title - 1000 : 0);
    return n > 0 ? `#/usc/${n}/` : '#/library/usc';
  }
  if (j.kind.startsWith('constitution-')) return '#/constitution';
  if (j.kind.startsWith('plaw-')) return '#/library/plaw';
  if (j.kind.startsWith('agenda-')) return '#/news?cat=agenda';
  if (j.kind.startsWith('fr-')) return '#/news';
  if (j.kind === 'section' && j.target?.id) {
    return `#/title/${j.title}/section/${encodeURIComponent(j.target.id)}`;
  }
  if (j.kind === 'part' && j.target?.id) {
    return `#/title/${j.title}/part/${encodeURIComponent(j.target.id)}`;
  }
  return `#/title/${j.title}/`;
}

function recentStateLabel(s: TransferJob['state']): { cls: string; text: string } {
  if (s === 'done') return { cls: 'is-done', text: 'Completed' };
  if (s === 'error') return { cls: 'is-error', text: 'Failed' };
  return { cls: 'is-cancelled', text: 'Cancelled' };
}

function queueRowsHtml(queued: TransferJob[]): string {
  if (!queued.length) {
    return '<p class="dr-note dl-empty">No downloads waiting in the queue. Choose titles in <a class="dr-inline-link" href="#/library">Library</a> or frameworks in <a class="dr-inline-link" href="#/settings/sources">Library &amp; storage</a>.</p>';
  }
  const q = state.downloadsFilter.trim().toLowerCase();
  const indexed = queued.map((job, i) => ({ job, pos: i + 1 }));
  const filtered = q
    ? indexed.filter(({ job }) => `${job.label} ${jobFrameworkLabel(job)} ${jobOperationLabel(job)}`.toLowerCase().includes(q))
    : indexed;
  if (!filtered.length) {
    return `<p class="dr-note dl-empty">No queued downloads match “${escapeHtml(state.downloadsFilter.trim())}”.</p>`;
  }
  return `<div class="dl-list">${filtered.map(({ job, pos }) => `<div class="dl-row" data-dl-job="${job.id}">
      <span class="dl-ord">#${pos}</span>
      <div class="dl-row-copy">
        <span class="dl-row-title">${escapeHtml(job.label)}</span>
        <span class="dl-row-meta">${escapeHtml(jobFrameworkLabel(job))} — ${escapeHtml(jobOperationLabel(job))}</span>
      </div>
      <button type="button" class="btn btn-sm" data-dl-cancel="${job.id}">Remove</button>
    </div>`).join('')}</div>`;
}

function recentRowsHtml(recent: TransferJob[]): string {
  if (!recent.length) {
    return '<p class="dr-note dl-empty">No recent transfers in this session yet.</p>';
  }
  return `<div class="dl-list">${recent.map((r) => {
    const st = recentStateLabel(r.state);
    const when = r.finished_at ? timeAgo(r.finished_at * 1000) : '';
    const meta = [jobFrameworkLabel(r), jobOperationLabel(r), when].filter(Boolean).join(' — ');
    const canRetryCfr = (r.state === 'error' || r.state === 'cancelled') && r.kind === 'title' && r.title >= 1 && r.title <= 50;
    const actionHtml = r.state === 'done'
      ? `<a class="btn btn-sm" href="${escapeHtml(jobOpenHref(r))}">Open</a>`
      : canRetryCfr
        ? `<button type="button" class="btn btn-sm" data-dl-retry-cfr="${r.title}">Retry</button>`
        : '';
    return `<div class="dl-row is-recent" data-dl-job="${r.id}">
      <span class="dl-state ${st.cls}">${escapeHtml(st.text)}</span>
      <div class="dl-row-copy">
        <span class="dl-row-title">${escapeHtml(r.label)}</span>
        <span class="dl-row-meta">${escapeHtml(meta)}</span>
        ${r.state === 'error' && r.error ? `<span class="dl-row-err">${escapeHtml(r.error)}</span>` : ''}
      </div>
      ${actionHtml}
    </div>`;
  }).join('')}</div>`;
}

function activeTransferHtml(current: TransferJob): string {
  const m = dockModel(current);
  const pctText = m.pct == null ? '' : `${m.pct}%`;
  const cancelling = Boolean(current.cancelling);
  const locked = current.phase === 'Installing';
  const steps = DOCK_STEPS.map((_, i) => `<span class="${i < m.step ? 'is-done' : i === m.step ? 'is-now' : ''}"></span>`).join('');
  return `<section class="dl-active" aria-label="Active download">
      <div class="dl-active-head">
        <div class="dl-active-copy">
          <span class="stat-dot is-busy" aria-hidden="true"></span>
          <span class="dl-active-title">${escapeHtml(current.label)}</span>
          <span class="dl-active-fw">${escapeHtml(jobFrameworkLabel(current))}</span>
        </div>
        <div class="dl-active-acts">
          <span class="dl-active-pct" data-dl-f="pct">${pctText}</span>
          <button type="button" class="btn btn-sm" data-dl-cancel="${current.id}"${cancelling || locked ? ' disabled' : ''}>${cancelling ? 'Cancelling…' : locked ? 'Installing…' : 'Cancel download'}</button>
        </div>
      </div>
      <div class="dl-active-phase">
        <span data-dl-f="phase">${escapeHtml(cancelling ? 'Cancelling…' : m.label)}</span>
        ${m.step >= 0 ? `<span class="dock-steps" role="img" aria-label="Step ${m.step + 1} of ${DOCK_STEPS.length}">${steps}</span>` : ''}
      </div>
      <div class="dock-track"><span class="dock-fill${m.pct == null ? ' is-indeterminate' : ''}" data-dl-f="fill" style="transform:scaleX(${m.pct == null ? 0.35 : m.pct / 100})"></span></div>
      <div class="dl-active-tele"><span data-dl-f="left">${escapeHtml(m.left)}</span><span data-dl-f="right">${escapeHtml(m.right)}</span></div>
    </section>`;
}

let lastStructSig = '';

function computeStructSig(): string {
  const { current, queued, recent } = state.jobs;
  const m = dockModel(current);
  return [
    current?.id ?? '',
    current?.cancelling ? '1' : '0',
    current?.phase ?? '',
    m.step,
    m.pct == null ? 'ind' : 'det',
    queued.map(q => q.id).join('.'),
    recent.map(r => `${r.id}:${r.state}`).join('.'),
    state.downloadsSubTab,
  ].join('|');
}

export function settingsDownloadsHtml(): string {
  const { current, queued, recent } = state.jobs;
  const sub: DownloadsSubTab = state.downloadsSubTab === 'recent' ? 'recent' : 'queued';
  const doneCount = recent.filter(r => r.state === 'done').length;
  const statusLine = current
    ? 'Active download in progress'
    : queued.length
      ? 'Waiting to start'
      : 'All transfers complete';
  lastStructSig = computeStructSig();

  const panelHtml = sub === 'queued'
    ? `${queued.length > 6 ? `<div class="dl-filter-bar"><div class="model-search-wrap">${icon('search')}<input id="dl-queue-filter" class="key-input model-search-input" type="search" value="${escapeHtml(state.downloadsFilter)}" placeholder="Filter ${queued.length} queued downloads…" autocomplete="off" spellcheck="false" aria-label="Filter queued downloads"></div></div>` : ''}
      <div id="dl-queue-results">${queueRowsHtml(queued)}</div>`
    : recentRowsHtml(recent);

  return `<div class="downloads-page" id="downloads-root">
      <div class="usage-head">
        <div class="usage-head-left">
          <h2 class="usage-section-title">Transfer queue</h2>
          <span class="usage-since">${statusLine}</span>
        </div>
        <div class="usage-head-acts">
          ${queued.length ? `<button type="button" class="btn btn-sm" data-dl-act="clear-queue">Clear queue (${queued.length})</button>` : ''}
          <a class="btn btn-sm" href="#/library">${icon('book')} Open Library</a>
        </div>
      </div>

      <div class="usage-kpis" aria-label="Transfer summary">
        <div class="usage-kpi">
          <span class="usage-kpi-label">Downloading now</span>
          <span class="usage-kpi-val">${current ? '1' : '0'}</span>
        </div>
        <div class="usage-kpi">
          <span class="usage-kpi-label">Waiting in queue</span>
          <span class="usage-kpi-val">${queued.length.toLocaleString()}</span>
        </div>
        <div class="usage-kpi">
          <span class="usage-kpi-label">Completed recently</span>
          <span class="usage-kpi-val">${doneCount.toLocaleString()}</span>
        </div>
      </div>

      ${current ? activeTransferHtml(current) : ''}

      <section class="usage-sub-section" aria-label="Queue and history">
        <div class="usage-subtabs" role="tablist" aria-label="Download views">
          <button type="button" role="tab" class="usage-subtab${sub === 'queued' ? ' is-active' : ''}" data-dl-subtab="queued" aria-selected="${sub === 'queued'}">In queue (${queued.length})</button>
          <button type="button" role="tab" class="usage-subtab${sub === 'recent' ? ' is-active' : ''}" data-dl-subtab="recent" aria-selected="${sub === 'recent'}">Recent (${recent.length})</button>
        </div>
        <div class="dl-panel">${panelHtml}</div>
      </section>
    </div>`;
}

function rerenderDownloads(): void {
  const root = document.getElementById('downloads-root');
  if (!root) return;
  const active = document.activeElement as HTMLInputElement | null;
  const keepFilter = active?.id === 'dl-queue-filter'
    ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
    : null;
  const top = dom.main?.scrollTop ?? 0;
  root.outerHTML = settingsDownloadsHtml();
  if (dom.main) dom.main.scrollTop = top;
  if (keepFilter) {
    const next = document.getElementById('dl-queue-filter') as HTMLInputElement | null;
    if (next) {
      next.value = keepFilter.value;
      next.focus();
      if (keepFilter.start != null && keepFilter.end != null && next.setSelectionRange) {
        try { next.setSelectionRange(keepFilter.start, keepFilter.end); } catch { /* ignore */ }
      }
    }
  }
}

export function syncSettingsDownloadsInPlace(): void {
  const root = document.getElementById('downloads-root');
  if (!root) return;
  const sig = computeStructSig();
  if (sig !== lastStructSig) {
    rerenderDownloads();
    return;
  }
  const current = state.jobs.current;
  if (!current) return;
  const m = dockModel(current);
  const set = (f: string, v: string) => {
    const n = root.querySelector(`[data-dl-f="${f}"]`);
    if (n && n.textContent !== v) n.textContent = v;
  };
  set('pct', m.pct == null ? '' : `${m.pct}%`);
  set('left', m.left);
  set('right', m.right);
  const fill = root.querySelector<HTMLElement>('[data-dl-f="fill"]');
  if (fill && m.pct != null) fill.style.transform = `scaleX(${m.pct / 100})`;
}

export async function loadSettingsDownloads(): Promise<void> {
  try {
    const snap = await fetchLibraryJobs();
    setJobs(snap);
    pollJobsIfActive();
  } catch { /* keep current jobs snapshot */ }
}

onView('click', (e) => {
  const t = e.target as Element | null;
  if (!t?.closest('#downloads-root')) return;

  const sub = t.closest<HTMLButtonElement>('[data-dl-subtab]');
  if (sub?.dataset.dlSubtab) {
    state.downloadsSubTab = sub.dataset.dlSubtab === 'recent' ? 'recent' : 'queued';
    rerenderDownloads();
    return;
  }

  const cancelBtn = t.closest<HTMLButtonElement>('[data-dl-cancel]');
  if (cancelBtn?.dataset.dlCancel) {
    cancelBtn.disabled = true;
    void getJSON(`/api/library/jobs/${encodeURIComponent(cancelBtn.dataset.dlCancel)}/cancel`, { method: 'POST' })
      .then(() => pollJobs())
      .catch((err: unknown) => {
        cancelBtn.disabled = false;
        showToast(err instanceof Error ? err.message : 'Could not cancel download.', 5000);
      });
    return;
  }

  const clearBtn = t.closest<HTMLButtonElement>('[data-dl-act="clear-queue"]');
  if (clearBtn) {
    clearBtn.disabled = true;
    void getJSON<{ cancelled?: Array<{ id: number }>; count?: number }>('/api/library/jobs/clear', { method: 'POST' })
      .then((res) => {
        for (const j of res.cancelled || []) state.jobsSeenActive.delete(j.id);
        if (res.count) showToast(`Cleared ${plural(res.count, 'queued download')}`);
        return pollJobs();
      })
      .catch((err: unknown) => {
        clearBtn.disabled = false;
        showToast(err instanceof Error ? err.message : 'Could not clear queue.', 5000);
      });
    return;
  }

  const retryBtn = t.closest<HTMLButtonElement>('[data-dl-retry-cfr]');
  if (retryBtn?.dataset.dlRetryCfr) {
    const titleNum = Number(retryBtn.dataset.dlRetryCfr);
    retryBtn.disabled = true;
    void getJSON<{ queued?: Array<{ id: number }> }>('/api/library/batch-download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titles: [titleNum] }),
    }).then((res) => {
      for (const j of res.queued || []) state.jobsSeenActive.add(j.id);
      return pollJobs();
    }).catch((err: unknown) => {
      retryBtn.disabled = false;
      showToast(err instanceof Error ? err.message : 'Could not retry download.', 5000);
    });
  }
});

onView('input', (e) => {
  const inp = e.target as HTMLInputElement | null;
  if (!inp || inp.id !== 'dl-queue-filter') return;
  state.downloadsFilter = inp.value;
  const results = document.getElementById('dl-queue-results');
  if (results) results.innerHTML = queueRowsHtml(state.jobs.queued);
});
