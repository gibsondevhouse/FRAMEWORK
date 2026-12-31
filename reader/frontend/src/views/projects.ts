import { ActionProjectItem, ReaderTabEntry, state } from '../state';
import { on } from '../core/events';
import { onView } from '../core/view_dispatch';
import {
  PROJECTS_KEY, PROJECT_HUES, validProject, loadProjects, saveProjects, nowIso,
  createProject, addTabGroupToWorkspace, updateProject, projectHue, projDot, secKey,
  parseSecKey, projectsWith, togglePin, currentSectionRef, clipToWorkspace, downloadJson, exportProjects,
  mergeWorkspaceRecords, normalizeWorkspace, rememberDeleted, workspaceTierToRefTier,
  WorkspaceRecord, WorkspaceSectionRef,
  USC_TIER, CONST_TIER, PLAW_TIER,
} from '../core/projects_store';
import { launchChatPrompt, updateChatContext } from '../components/chat';
import { clearTreeSelection } from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import { enterView, escapeHtml, icon, isMac, plural, showToast } from '../dom';
import { announce, routeTarget } from '../nav';
import { dom } from '../state_init';
import { timeAgo } from '../usage';
import { SEP, emptyStateHtml, fmtDate, joinSep, shortDate } from '../components/ui';
import { refTierForCorpus, TIER_META, TIER_ORDER } from '../components/corpora';
import { buildTabGroupSnapshot, formatTabLabel, restoreTabGroup } from '../components/reader_tabs';
import { openSplitPane } from '../components/split_pane';
import { fetchFrByCfrPart, FrPartDocSummary, resolveCitation, ResolveCandidate, ResolveResult } from '../api/client';
import { anyFrameworkInstalled } from '../core/search_frameworks';
import { CONST_LIB_HREF, constCached, constHref } from '../core/constitution';
import { cfrSectionHref, frDocumentHref, uscSectionHref } from '../core/routes';
import { uscCite } from '../core/usc_label';

export {
  PROJECTS_KEY, PROJECT_HUES, validProject, loadProjects, saveProjects, nowIso,
  createProject, addTabGroupToWorkspace, updateProject, projectHue, projDot, secKey,
  parseSecKey, projectsWith, togglePin, currentSectionRef, clipToWorkspace, downloadJson, exportProjects,
};

const armedTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

const projectRouteId = (): string | null => {
  const m = /\/projects\/([^/?]+)/.exec(state.activeRoute || '');
  return m ? decodeURIComponent(m[1]!) : null;
};

export const importInput = document.getElementById('projects-import') as HTMLInputElement;

importInput.addEventListener('change', async () => {
  const file = importInput.files && importInput.files[0];
  importInput.value = '';
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text()) as unknown;
    const rawArr = Array.isArray(raw) ? raw : ((raw as { projects?: unknown[] })?.projects || []);
    const incoming = rawArr.filter(validProject).map(normalizeWorkspace);
    if (!incoming.length) throw new Error('No workspaces in that file');
    flushProjectEdits();
    const list = loadProjects();
    for (const p of incoming) {
      const i = list.findIndex(x => x.id === p.id);
      if (i < 0) list.push(p);
      // Strictly newer wins (`>`, never `>=`); equal timestamps keep what is here, and the
      // merge is field-by-field: sections union by (tier, title, id), clips by id.
      else if ((p.updated_at || '') > (list[i]!.updated_at || '')) list[i] = mergeWorkspaceRecords(list[i]!, p);
    }
    saveProjects(list);
    showToast(`Imported ${plural(incoming.length, 'workspace')}`);
  } catch (err) {
    showToast(`Couldn’t import: ${err instanceof Error ? err.message : 'Invalid file'}`, 5000);
  }
});

export function startNewWorkspace(): void {
  const p = createProject('Untitled workspace');
  window.location.hash = `#/projects/${encodeURIComponent(p.id)}`;
  requestAnimationFrame(() => setTimeout(() => {
    const n = dom.view.querySelector<HTMLInputElement>('.proj-name');
    if (n) { n.focus(); n.select(); }
  }, 60));
}

function sectionRefFromRoute(
  route: string,
  citation: string,
  meta?: { edition?: string | null; fetched_at?: string | null; url?: string | null; part?: string | null; label?: string | null },
): WorkspaceSectionRef | null {
  const cfr = /^#\/title\/(\d+)\/section\/([^?#]+)/.exec(route);
  if (cfr) {
    const title = Number(cfr[1]);
    const id = decodeURIComponent(cfr[2]!);
    return {
      title,
      id,
      label: meta?.label || citation || `§ ${id}`,
      part: meta?.part || id.split('.')[0] || '',
      tier: 'federal-reg',
      jurisdiction: 'US',
      edition: meta?.edition ?? null,
      fetched_at: meta?.fetched_at ?? null,
      source_status: 'installed',
      ecfr_url: meta?.url ?? null,
    };
  }
  const usc = /^#\/usc\/(\d+)\/section\/([^?#]+)/.exec(route);
  if (usc) {
    const title = Number(usc[1]);
    const id = decodeURIComponent(usc[2]!);
    return {
      title,
      id,
      label: (meta?.label || citation || `§ ${id}`).replace(/\.\s*$/, ''),
      tier: USC_TIER,
      jurisdiction: 'US',
      edition: meta?.edition ?? null,
      fetched_at: meta?.fetched_at ?? null,
      source_status: 'installed',
    };
  }
  const cons = /^#\/constitution\/([^?#]+)/.exec(route);
  if (cons) {
    const id = decodeURIComponent(cons[1]!);
    return {
      title: 0,
      id,
      label: meta?.label || citation || id,
      tier: CONST_TIER,
      jurisdiction: 'US',
      edition: meta?.edition ?? null,
      fetched_at: meta?.fetched_at ?? null,
      source_status: 'installed',
    };
  }
  return null;
}

function pinResolvedRef(projectId: string | null, ref: WorkspaceSectionRef): boolean {
  let added = false;
  updateProject(projectId, (p) => {
    const exists = p.sections.some(s => s.title === ref.title && s.id === ref.id && (s.tier || 'federal-reg') === (ref.tier || 'federal-reg'));
    if (!exists) {
      p.sections.push({ ...ref, pinned_at: nowIso(), note: '' });
      added = true;
    }
  });
  showToast(added ? `Pinned ${ref.label}` : `${ref.label} is already pinned`);
  return added;
}

function setPinFeedback(page: Element | null, html: string, tone: 'info' | 'warn' | 'err' = 'info'): void {
  const fb = page?.querySelector<HTMLElement>('.proj-pin-feedback');
  if (!fb) return;
  if (!html) { fb.hidden = true; fb.innerHTML = ''; fb.className = 'proj-pin-feedback'; return; }
  fb.hidden = false;
  fb.className = `proj-pin-feedback is-${tone}`;
  fb.innerHTML = html;
}

function renderResolveCandidates(candidates: ResolveCandidate[]): string {
  const items = candidates.slice(0, 6).filter(c => c.route).map(c => `
    <button type="button" class="proj-pin-cand"
      data-proj-act="pin-candidate"
      data-route="${escapeHtml(c.route || '')}"
      data-cite="${escapeHtml(c.citation || '')}"
      data-label="${escapeHtml(c.label || '')}"
      data-part="${escapeHtml(c.part || '')}">
      <span class="proj-pin-cand-cite">${escapeHtml(c.citation || c.label || c.route || '')}</span>
      <span class="proj-pin-cand-act">Pin</span>
    </button>
  `).join('');
  return items ? `<div class="proj-pin-cands">${items}</div>` : '';
}

async function quickPinFromInput(page: HTMLElement | null): Promise<void> {
  const inp = page?.querySelector<HTMLInputElement>('#proj-pin-input');
  const btn = page?.querySelector<HTMLButtonElement>('[data-proj-act="pin-quick"]');
  const q = inp?.value.trim() || '';
  if (!q) { inp?.focus(); return; }
  const id = projectRouteId();
  const seq = state.routeSeq;
  if (btn) { btn.disabled = true; btn.textContent = 'Resolving…'; }
  setPinFeedback(page, '');
  let res: ResolveResult | null = null;
  try {
    res = await resolveCitation(q, null, { signal: state.routeAbort?.signal });
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = 'Pin'; }
  }
  if (seq !== state.routeSeq || routeTarget() !== 'projects') return;
  if (!res) {
    setPinFeedback(page, 'Couldn’t resolve that citation right now. Try again in a moment.', 'err');
    return;
  }
  if (res.outcome === 'resolved' && res.route) {
    const ref = sectionRefFromRoute(res.route, res.citation || q, {
      edition: res.edition, fetched_at: res.fetched_at, url: res.url,
    });
    if (ref) {
      pinResolvedRef(id, ref);
      return;
    }
    setPinFeedback(page, `Resolved to <a href="${escapeHtml(res.route)}">${escapeHtml(res.citation || q)}</a>, which can’t be pinned directly here.`, 'info');
    return;
  }
  if (res.outcome === 'ambiguous' && res.candidates?.length) {
    const html = renderResolveCandidates(res.candidates);
    setPinFeedback(page, html ? `<span>Multiple matches — pick one to pin:</span>${html}` : 'Multiple matches found. Include the title number (e.g. 29 CFR 1910.120).', 'info');
    return;
  }
  if (res.outcome === 'not_installed') {
    setPinFeedback(page, `${escapeHtml(res.citation || q)} isn’t installed yet. <a href="#/library">Open Library</a> to download it.`, 'warn');
    return;
  }
  setPinFeedback(page, `No exact citation match for “${escapeHtml(q)}”. Try a format like <code>29 CFR 1910.120</code>, <code>42 U.S.C. 7401</code>, or <code>Art. I § 8</code>, or <a href="#/search?q=${encodeURIComponent(q)}">search full text</a>.`, 'warn');
}

function buildWorkspaceCitationsText(p: WorkspaceRecord): string {
  const lines: string[] = [p.name];
  if (p.description?.trim()) lines.push(p.description.trim());
  lines.push('');
  if (!p.sections.length) {
    lines.push('No pinned sections.');
  } else {
    for (const s of p.sections) {
      const isConst = s.tier === CONST_TIER;
      const isUsc = s.tier === USC_TIER;
      const isPlaw = s.tier === PLAW_TIER;
      const prefix = isConst ? 'U.S. Const.' : isUsc ? `${s.title} U.S.C.` : isPlaw ? '' : `${s.title} C.F.R.`;
      const ed = s.edition ? ` [edition ${s.edition}]` : '';
      const citeLabel = isPlaw ? (s.label || s.id) : `${prefix} ${s.label || '§ ' + s.id}`;
      lines.push(`- ${citeLabel}${s.heading ? ` — ${s.heading}` : ''}${ed}`);
      if (s.note?.trim()) lines.push(`  Note: ${s.note.trim()}`);
      for (const c of (s.clips || [])) {
        if (c.excerpt?.trim()) lines.push(`  > "${c.excerpt.trim()}" (${c.cite}${c.edition ? `, ed. ${c.edition}` : ''})`);
      }
    }
  }
  if (p.projects?.length) {
    lines.push('', 'Action projects:');
    for (const t of p.projects) {
      lines.push(`- [${TASK_STATUS_LABEL[t.status] || 'Open'}] ${t.title}`);
    }
  }
  return lines.join('\n');
}

function openAllPinnedInTabs(p: WorkspaceRecord): void {
  const installed = new Set(state.installedTitles.map(t => t.title));
  const installedUsc = new Set((state.installedUscTitles || []).map(t => t.title));
  const constInstalled = constCached()?.installed !== false;
  const plawInstalled = Boolean(state.installedFrameworks?.plaw);
  const mainTabs: ReaderTabEntry[] = [];
  for (const s of p.sections) {
    const isConst = s.tier === CONST_TIER;
    const isUsc = s.tier === USC_TIER;
    const isPlaw = s.tier === PLAW_TIER;
    const have = isConst ? constInstalled : isUsc ? installedUsc.has(s.title) : isPlaw ? plawInstalled : installed.has(s.title);
    if (!have) continue;
    const href = isConst ? constHref(s.id) : isUsc ? uscSectionHref(s.title, s.id) : isPlaw ? `#/law/${encodeURIComponent(s.id)}` : cfrSectionHref(s.title, s.id);
    mainTabs.push({
      id: `ws_${Date.now().toString(36)}_${mainTabs.length}`,
      kind: 'section',
      href,
      label: s.label || `§ ${s.id}`,
      heading: s.heading || '',
      title: s.title,
      sectionId: s.id,
      partId: s.part || undefined,
      tier: refTierForCorpus(s.tier || 'federal-reg'),
    });
  }
  if (!mainTabs.length) {
    showToast('No installed pinned sections to open');
    return;
  }
  restoreTabGroup({
    id: `ws_open_${Date.now().toString(36)}`,
    name: p.name,
    saved_at: nowIso(),
    mainTabs,
    activeMainIdx: 0,
    splitTabs: [],
    activeSplitIdx: 0,
    splitWide: false,
  });
}

function launchWorkspaceChat(p: WorkspaceRecord): void {
  const authList = p.sections.map(s => {
    const prefix = s.tier === CONST_TIER ? 'U.S. Const.' : s.tier === USC_TIER ? `${s.title} U.S.C.` : `${s.title} C.F.R.`;
    return `${prefix} ${s.label || '§ ' + s.id}${s.heading ? ` (${s.heading})` : ''}`;
  });
  const parts = [`I am working in the federal-law workspace "${p.name}".`];
  if (p.description?.trim()) parts.push(p.description.trim());
  if (authList.length) parts.push(`Pinned authorities: ${authList.join('; ')}.`);
  const openTasks = (p.projects || []).filter(t => t.status !== 'done').map(t => t.title);
  if (openTasks.length) parts.push(`Open deliverables: ${openTasks.join('; ')}.`);
  parts.push('Help me analyze how these authorities relate and highlight any compliance or effective-date questions to check.');
  launchChatPrompt(parts.join(' '), { submit: false });
}

export function onProjectAction(btn: HTMLElement): void {
  const act = btn.dataset.projAct;
  if (act === 'export') { flushProjectEdits(); exportProjects(loadProjects()); }
  else if (act === 'import') importInput.click();
  else if (act === 'new') startNewWorkspace();
  else if (act === 'pin-quick') {
    void quickPinFromInput(btn.closest<HTMLElement>('.proj-detail'));
  } else if (act === 'pin-candidate') {
    const ref = sectionRefFromRoute(btn.dataset.route || '', btn.dataset.cite || '', {
      label: btn.dataset.label || null,
      part: btn.dataset.part || null,
    });
    if (ref) pinResolvedRef(projectRouteId(), ref);
  } else if (act === 'open-all') {
    const p = loadProjects().find(x => x.id === projectRouteId());
    if (p) openAllPinnedInTabs(p);
  } else if (act === 'copy-citations') {
    const p = loadProjects().find(x => x.id === projectRouteId());
    if (!p) return;
    const text = buildWorkspaceCitationsText(p);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => showToast('Copied workspace citations'),
        () => showToast('Couldn’t copy to clipboard'),
      );
    } else {
      showToast('Clipboard isn’t available in this browser');
    }
  } else if (act === 'ask-workspace') {
    const p = loadProjects().find(x => x.id === projectRouteId());
    if (p) launchWorkspaceChat(p);
  } else if (act === 'open-split') {
    const sec = parseSecKey(btn.dataset.sec || '');
    const refTier = workspaceTierToRefTier(sec.tier);
    if (sec.id && (sec.title > 0 || refTier === 'const' || refTier === 'plaw')) {
      void openSplitPane({ kind: 'section', tier: refTier, title: sec.title, sectionId: sec.id, label: btn.dataset.label || '', heading: btn.dataset.heading || '' });
    }
  } else if (act === 'export-one') {
    flushProjectEdits();
    const p = loadProjects().find(x => x.id === btn.dataset.id);
    if (p) exportProjects([p], `${p.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'workspace'}.json`);
  } else if (act === 'delete' || act === 'unpin' || act === 'tabgroup-delete') {
    if (!btn.classList.contains('is-armed')) {
      const label = btn.textContent || 'Remove';
      btn.classList.add('is-armed');
      btn.textContent = act === 'delete' ? 'Delete workspace?' : 'Remove?';
      announce(act === 'delete' ? 'Press again to delete workspace' : 'Press again to confirm removal');
      const prevT = armedTimers.get(btn);
      if (prevT) clearTimeout(prevT);
      armedTimers.set(btn, setTimeout(() => { btn.classList.remove('is-armed'); btn.textContent = label; }, 4000));
      return;
    }
    if (act === 'delete') {
      const list = loadProjects().filter(x => x.id !== btn.dataset.id);
      window.location.hash = '#/projects';
      if (btn.dataset.id) rememberDeleted(btn.dataset.id);   // the server merge needs the tombstone
      saveProjects(list);
      showToast('Workspace deleted');
    } else if (act === 'unpin') {
      const sec = parseSecKey(btn.dataset.sec || '');
      updateProject(projectRouteId(), (p) => {
        p.sections = p.sections.filter(s =>
          !(s.title === sec.title && s.id === sec.id && (s.tier || 'federal-reg') === sec.tier));
      });
    } else if (act === 'tabgroup-delete') {
      const gid = btn.dataset.groupId;
      updateProject(projectRouteId(), (p) => {
        p.tab_groups = (p.tab_groups || []).filter(g => g.id !== gid);
      });
    }
  } else if (act === 'case-open') {
    const nr = btn.dataset.caseNr;
    if (nr) window.location.hash = `#/news/inspection/${encodeURIComponent(nr)}`;
  } else if (act === 'case-remove') {
    const nr = btn.dataset.caseNr;
    updateProject(projectRouteId(), (p) => {
      p.cases = (p.cases || []).filter(c => String(c.activity_nr) !== nr);
    });
  } else if (act === 'tabgroup-restore') {
    const p = loadProjects().find(x => x.id === projectRouteId());
    const grp = p?.tab_groups?.find(g => g.id === btn.dataset.groupId);
    if (grp) restoreTabGroup(grp);
  } else if (act === 'tabgroup-save-active') {
    if (!state.mainTabs.length && !state.splitTabs.length) {
      showToast('No open reader tabs to save');
      return;
    }
    addTabGroupToWorkspace(projectRouteId(), buildTabGroupSnapshot());
  } else if (act === 'task-cycle') {
    const taskId = btn.dataset.taskId;
    const order: ActionProjectItem['status'][] = ['open', 'in_progress', 'done'];
    updateProject(projectRouteId(), (p) => {
      const item = (p.projects || []).find(x => x.id === taskId);
      if (item) item.status = order[(order.indexOf(item.status) + 1) % order.length]!;
    });
  } else if (act === 'task-remove') {
    const taskId = btn.dataset.taskId;
    updateProject(projectRouteId(), (p) => {
      p.projects = (p.projects || []).filter(x => x.id !== taskId);
    });
  } else if (act === 'task-add') {
    const page = btn.closest('.proj-detail');
    const inp = page?.querySelector<HTMLInputElement>('#proj-task-input');
    const linkSel = page?.querySelector<HTMLSelectElement>('#proj-task-link');
    const title = inp?.value.trim() || '';
    const linked = linkSel?.value ? [linkSel.value] : undefined;
    if (!title) { inp?.focus(); return; }
    updateProject(projectRouteId(), (p) => {
      if (!Array.isArray(p.projects)) p.projects = [];
      p.projects.unshift({
        id: `act_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        title,
        status: 'open',
        ...(linked ? { linked_sections: linked } : {}),
        created_at: nowIso(),
      });
    });
    showToast('Action project added');
  }
}

dom.sidebar.addEventListener('click', (e) => {
  const b = (e.target as Element | null)?.closest<HTMLElement>('[data-proj-act]');
  if (b) onProjectAction(b);
});

onView('click', (e) => {
  const b = (e.target as Element | null)?.closest<HTMLElement>('[data-proj-act]');
  if (b && dom.view.querySelector('.proj-page, .hm')) onProjectAction(b);
});

const TASK_STATUS_LABEL: Record<string, string> = { open: 'Open', in_progress: 'In progress', done: 'Done' };

function metaSpans(items: string[]): string {
  return items.filter(Boolean).map(item => `<span>${item}</span>`).join('');
}

function sectionHrefForRef(s: WorkspaceSectionRef): string {
  if (s.tier === CONST_TIER) return constHref(s.id);
  if (s.tier === USC_TIER) return uscSectionHref(s.title, s.id);
  if (s.tier === PLAW_TIER) return `#/law/${encodeURIComponent(s.id)}`;
  return cfrSectionHref(s.title, s.id);
}

function renderTaskLinks(task: ActionProjectItem, secMap: Map<string, WorkspaceSectionRef>): string {
  const keys = Array.isArray(task.linked_sections) ? task.linked_sections : [];
  const chips = keys.map(k => {
    const ref = secMap.get(k);
    if (!ref) return '';
    const href = sectionHrefForRef(ref);
    const label = ref.tier === CONST_TIER || ref.tier === PLAW_TIER ? ref.label : ref.tier === USC_TIER ? `${ref.title} U.S.C. ${ref.label}` : `${ref.title} CFR ${ref.label}`;
    return `<a class="proj-task-ref" href="${href}">${escapeHtml(label)}</a>`;
  }).filter(Boolean).join('');
  return chips ? `<span class="proj-task-refs">${chips}</span>` : '';
}

function renderWorkspaceTasksHtml(p: WorkspaceRecord): string {
  const tasks = p.projects || [];
  const doneCount = tasks.filter(t => t.status === 'done').length;
  const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
  const secMap = new Map<string, WorkspaceSectionRef>(p.sections.map(s => [secKey(s.title, s.id, s.tier), s]));
  const linkOpts = p.sections.map(s => {
    const label = s.tier === CONST_TIER || s.tier === PLAW_TIER ? s.label : s.tier === USC_TIER ? `${s.title} U.S.C. ${s.label}` : `${s.title} CFR ${s.label}`;
    return `<option value="${escapeHtml(secKey(s.title, s.id, s.tier))}">${escapeHtml(label)}</option>`;
  }).join('');
  const rows = tasks.map(t => `
    <div class="proj-task-row is-${escapeHtml(t.status || 'open')}">
      <button type="button" class="proj-task-status" data-proj-act="task-cycle" data-task-id="${escapeHtml(t.id)}" title="Click to advance status">${escapeHtml(TASK_STATUS_LABEL[t.status] || 'Open')}</button>
      <div class="proj-task-body">
        <span class="proj-task-title">${escapeHtml(t.title)}</span>
        ${renderTaskLinks(t, secMap)}
      </div>
      <button type="button" class="icon-btn proj-task-del" data-proj-act="task-remove" data-task-id="${escapeHtml(t.id)}" aria-label="Remove action project">${icon('close')}</button>
    </div>
  `).join('');
  return `
    <section class="lib-desk proj-actions-sec" aria-label="Action projects">
      <header class="lib-desk-header">
        <h2 class="lib-desk-name">Action projects</h2>
        <span class="lib-desk-count">${tasks.length ? `${doneCount} / ${tasks.length} done` : '0'}</span>
      </header>
      ${tasks.length ? `<div class="proj-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Action projects completed"><span style="transform: scaleX(${doneCount / tasks.length})"></span></div>` : ''}
      <div class="proj-task-add">
        <input type="text" class="ui-input proj-task-input" id="proj-task-input" placeholder="Add a deliverable…" aria-label="New action project title" autocomplete="off">
        <button type="button" class="btn btn-sm" data-proj-act="task-add">${icon('plus')} Add</button>
      </div>
      ${linkOpts ? `<div class="proj-task-link-row"><label class="proj-task-link-label" for="proj-task-link">Link</label><select id="proj-task-link" class="set-select proj-task-link"><option value="">None</option>${linkOpts}</select></div>` : ''}
      ${rows ? `<div class="proj-task-list">${rows}</div>` : '<p class="proj-quiet-empty">Track checklists and deliverables tied to the authorities above.</p>'}
    </section>`;
}

function renderWorkspaceCasesHtml(p: WorkspaceRecord): string {
  const cases = p.cases || [];
  if (!cases.length) return '';
  const rows = cases.map(c => `
    <article class="proj-case-row">
      <a class="story-name proj-case-link" href="#/news/inspection/${encodeURIComponent(String(c.activity_nr))}">Inspection ${escapeHtml(String(c.activity_nr))} — ${escapeHtml(c.estab_name || '')}</a>
      <span class="proj-item-meta">
        ${c.location ? `<span class="proj-item-date">${escapeHtml(c.location)}</span>` : ''}
        ${typeof c.penalty_usd === 'number' ? `<span class="proj-item-date">Penalty $${escapeHtml(String(c.penalty_usd))}</span>` : ''}
        <button type="button" class="lib-act" data-proj-act="case-open" data-case-nr="${escapeHtml(String(c.activity_nr))}">Open</button>
        <button type="button" class="lib-act is-danger" data-proj-act="case-remove" data-case-nr="${escapeHtml(String(c.activity_nr))}">Remove</button>
      </span>
    </article>`).join('');
  return `
    <section class="lib-desk proj-actions-sec" aria-label="Clipped inspections">
      <header class="lib-desk-header">
        <h2 class="lib-desk-name">Clipped inspections</h2>
        <span class="lib-desk-count">${cases.length}</span>
      </header>
      <div class="proj-case-list">${rows}</div>
    </section>`;
}

function cfrPartsForWorkspace(p: WorkspaceRecord): Array<{ title: number; part: string }> {
  const seen = new Set<string>();
  const out: Array<{ title: number; part: string }> = [];
  for (const s of p.sections) {
    if ((s.tier || 'federal-reg') !== 'federal-reg') continue;
    const part = (s.part || s.id.split('.')[0] || '').trim();
    if (!s.title || !part) continue;
    const key = `${s.title}|${part}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title: s.title, part });
    if (out.length >= 3) break;
  }
  return out;
}

async function loadWorkspaceFrPulse(p: WorkspaceRecord, container: HTMLElement, seq: number): Promise<void> {
  const pairs = cfrPartsForWorkspace(p);
  if (!pairs.length) return;
  const responses = await Promise.all(
    pairs.map(pair => fetchFrByCfrPart(pair.title, pair.part, 4, { signal: state.routeAbort?.signal })),
  );
  if (seq !== state.routeSeq || !container.isConnected) return;
  const valid = responses.filter(Boolean);
  if (!valid.length) {
    container.innerHTML = '<div class="proj-empty is-inline"><p>Couldn’t load Federal Register activity right now.</p></div>';
    return;
  }
  if (valid.every(r => !r!.installed)) {
    container.innerHTML = '<div class="proj-empty is-inline"><p>Federal Register isn’t installed yet. <a href="#/news">Open Newsroom</a> to build it for live rulemaking updates on pinned parts.</p></div>';
    return;
  }
  const byDoc = new Map<string, FrPartDocSummary>();
  for (const r of valid) {
    for (const d of (r?.results || [])) {
      if (d.document_number && !byDoc.has(d.document_number)) byDoc.set(d.document_number, d);
    }
  }
  const docs = [...byDoc.values()]
    .sort((a, b) => (b.publication_date || '').localeCompare(a.publication_date || ''))
    .slice(0, 5);
  const countEl = container.closest('.proj-fr-sec')?.querySelector('.lib-desk-count');
  if (countEl) countEl.textContent = plural(docs.length, 'filing');
  if (!docs.length) {
    container.innerHTML = '<div class="proj-empty is-inline"><p>No Federal Register filings match the pinned CFR parts yet.</p></div>';
    return;
  }
  container.innerHTML = `<div class="proj-fr-list">${docs.map(d => {
    const pub = d.publication_date ? shortDate(d.publication_date) : '';
    const eff = d.effective_on ? `Effective ${shortDate(d.effective_on)}` : d.comments_close_on ? `Comments close ${shortDate(d.comments_close_on)}` : '';
    return `<article class="proj-fr-row">
      <div class="proj-fr-meta proj-meta-row">
        ${d.type ? `<span class="proj-fr-type">${escapeHtml(d.type)}</span>` : ''}
        ${pub ? `<span>${escapeHtml(pub)}</span>` : ''}
        ${eff ? `<span>${escapeHtml(eff)}</span>` : ''}
      </div>
      <h3 class="proj-fr-title"><a href="${frDocumentHref(d.document_number)}">${escapeHtml(d.title || d.document_number)}</a></h3>
    </article>`;
  }).join('')}</div>`;
}

function renderInstalledJumpLinks(): string {
  const links: string[] = [];
  if (constCached()?.installed !== false) {
    links.push(`<a class="proj-jump-link" href="${CONST_LIB_HREF}">U.S. Constitution</a>`);
  }
  for (const t of (state.installedUscTitles || []).slice(0, 3)) {
    links.push(`<a class="proj-jump-link" href="#/library/usc/${t.title}">${escapeHtml(uscCite(t.title))}</a>`);
  }
  for (const t of (state.installedTitles || []).slice(0, 3)) {
    links.push(`<a class="proj-jump-link" href="#/library/${t.title}">${t.title} C.F.R.</a>`);
  }
  return links.length ? `<div class="proj-jump-row"><span class="proj-jump-label">Browse installed</span>${links.join('')}</div>` : '';
}

function renderWorkspaceTabGroupsHtml(p: WorkspaceRecord): string {
  const groups = p.tab_groups || [];
  const activeCount = state.mainTabs.length + state.splitTabs.length;
  const rows = groups.map(g => {
    const mainPills = (g.mainTabs || []).map(t => `<span class="proj-tabgroup-pill" data-ref-tier="${t.tier || 'cfr'}"><span class="tier-pip" aria-hidden="true"></span>${escapeHtml(formatTabLabel(t))}</span>`).join('');
    const splitPills = (g.splitTabs || []).map(s => `<span class="proj-tabgroup-pill is-split" data-ref-tier="${s.title !== (g.mainTabs?.[0]?.title) ? 'cross' : 'cfr'}"><span class="tier-pip" aria-hidden="true"></span>${escapeHtml(s.label || formatTabLabel(s))}</span>`).join('');
    const total = (g.mainTabs?.length || 0) + (g.splitTabs?.length || 0);
    return `
      <article class="proj-tabgroup has-tier-bar" data-ref-tier="cfr">
        <div class="proj-tabgroup-head">
          <div class="proj-tabgroup-meta">
            <h3 class="proj-tabgroup-name">${escapeHtml(g.name)}</h3>
            <span class="proj-tabgroup-time proj-meta-row">${metaSpans([plural(total, 'tab'), `Saved ${escapeHtml(timeAgo(Date.parse(g.saved_at) || Date.now()))}`])}</span>
          </div>
          <div class="proj-tabgroup-acts">
            <button type="button" class="btn btn-sm btn-accent" data-proj-act="tabgroup-restore" data-group-id="${escapeHtml(g.id)}">Open tabs</button>
            <button type="button" class="lib-act is-danger" data-proj-act="tabgroup-delete" data-group-id="${escapeHtml(g.id)}">Remove</button>
          </div>
        </div>
        ${mainPills ? `<div class="proj-tabgroup-row"><span class="proj-tabgroup-lane">Main</span><div class="proj-tabgroup-pills">${mainPills}</div></div>` : ''}
        ${splitPills ? `<div class="proj-tabgroup-row"><span class="proj-tabgroup-lane">Side-by-side</span><div class="proj-tabgroup-pills">${splitPills}</div></div>` : ''}
      </article>`;
  }).join('');

  return `
    <section class="lib-desk proj-tabgroups-sec" aria-label="Saved tab groups">
      <header class="lib-desk-header">
        <h2 class="lib-desk-name">Saved tab groups</h2>
        <span class="lib-desk-count">${groups.length ? String(groups.length) : '0'}</span>
        ${activeCount > 0 ? `<button type="button" class="lib-act" data-proj-act="tabgroup-save-active">Save active (${activeCount})</button>` : ''}
      </header>
      ${rows ? `<div class="proj-tabgroup-list">${rows}</div>` : '<p class="proj-quiet-empty">Open sections in reader tabs or side-by-side panes, then save them from the tab bar to reopen this desk later.</p>'}
    </section>`;
}

export function titlesOf(p: WorkspaceRecord): string {
  const cfrTs = [...new Set(p.sections.filter(s => (s.tier || 'federal-reg') === 'federal-reg').map(s => s.title))].sort((a, b) => a - b);
  const uscTs = [...new Set(p.sections.filter(s => s.tier === USC_TIER).map(s => s.title))].sort((a, b) => a - b);
  const parts: string[] = [];
  if (cfrTs.length) parts.push(`${cfrTs.length === 1 ? 'Title' : 'Titles'} ${cfrTs.join(', ')} CFR`);
  if (uscTs.length) parts.push(uscTs.map(uscCite).join(', '));
  if (p.sections.some(s => s.tier === CONST_TIER)) parts.push('Constitution');
  if (p.sections.some(s => s.tier === PLAW_TIER)) parts.push('Public Laws');
  return parts.join(', ');
}

/** The versioned clips on a pinned section, each with its citation, full quote, footnotes and
 *  edition provenance badge. */
export function renderSectionClips(s: WorkspaceSectionRef): string {
  const clips = Array.isArray(s.clips) ? s.clips : [];
  if (!clips.length) return '';
  const rows = clips.map(c => `
    <figure class="proj-clip">
      <figcaption class="proj-clip-cite">${escapeHtml(c.cite)}</figcaption>
      ${c.excerpt ? `<blockquote class="proj-clip-quote">${escapeHtml(c.excerpt)}</blockquote>` : ''}
      ${c.footnotes && c.footnotes.length ? `<div class="proj-clip-footnotes">${c.footnotes.map(f => `<p>${escapeHtml(f)}</p>`).join('')}</div>` : ''}
      ${c.edition ? `<div class="proj-clip-prov">Clipped from edition ${escapeHtml(c.edition)}${c.fetched_at ? ` (downloaded ${escapeHtml(c.fetched_at.slice(0, 10))})` : ''}</div>` : ''}
    </figure>`).join('');
  return `<div class="proj-clips">${rows}</div>`;
}

export function renderProjects(id: string | null): void {
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  const list = loadProjects();
  const sections = list.reduce((a, p) => a + p.sections.length, 0);
  const fresh = !dom.view.querySelector(`.proj-page[data-id="${id || ''}"]`);
  if (!id) {
    document.title = 'Workspaces — FRAMEWORK';
    const cards = list.map(p => {
      const topTier = refTierForCorpus(p.sections[0]?.tier || 'federal-reg');
      const taskCount = (p.projects || []).length;
      const grpCount = (p.tab_groups || []).length;
      return `<article class="lib-story proj-card has-tier-bar" data-ref-tier="${topTier}">
        <div class="story-top"><span class="story-kicker">${projDot(p)}Workspace${SEP}Updated ${escapeHtml(timeAgo(Date.parse(p.updated_at) || Date.now()))}</span></div>
        <h3 class="story-name"><a href="#/projects/${encodeURIComponent(p.id)}">${escapeHtml(p.name)}</a></h3>
        ${p.description ? `<p class="story-dek">${escapeHtml(p.description)}</p>` : ''}
        ${p.tags && p.tags.length ? `<div class="proj-tags">${p.tags.map(t => `<span class="proj-tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
        <div class="story-foot"><span class="story-date">${joinSep([plural(p.sections.length, 'section'), taskCount ? plural(taskCount, 'project') : '', grpCount ? plural(grpCount, 'tab group') : '', escapeHtml(titlesOf(p))])}</span></div>
      </article>`;
    }).join('');
    const mod = isMac ? '⌘' : 'Ctrl ';
    dom.view.innerHTML = `<div class="lib lib-front proj-page" data-id="">
      <div class="lib-head">
        <div class="lib-head-text"><h1 class="doc-title">Workspaces</h1>
          <p class="lib-sub">${joinSep(['Subject-based workspaces of pinned sections and projects', plural(list.length, 'workspace'), plural(sections, 'section')])}</p></div>
        <button type="button" class="btn" data-proj-act="new">${icon('plus')} New workspace</button>
      </div>
      ${list.length ? `<div class="lib-desk"><header class="lib-desk-header"><h2 class="lib-desk-name">All workspaces</h2><span class="lib-desk-count">${plural(list.length, 'workspace')}</span></header>
        <div class="lib-stories">${cards}</div></div>`
        : `<div class="proj-empty"><div class="dr-empty-title">Start a workspace</div>
            <p>Collect the sections a compliance program, audit, or permit review turns on, with a note on each. Open any section and press <strong>Pin</strong> or <kbd>${mod}D</kbd>, or start an empty workspace here.</p>
            <span class="proj-empty-acts"><button type="button" class="btn btn-accent" data-proj-act="new">${icon('plus')} New workspace</button><button type="button" class="btn" data-proj-act="import">Import file</button></span></div>`}
    </div>`;
    if (fresh) enterView();
    return;
  }
  const p = list.find(x => x.id === id);
  if (!p) {
    document.title = 'Workspaces — FRAMEWORK';
    dom.view.innerHTML = emptyStateHtml({
      title: 'No such workspace',
      body: 'It may have been deleted, or it lives in another browser.',
      actionsHtml: '<a class="btn" href="#/projects">All workspaces</a>',
      cls: 'proj-page',
    });
    return;
  }
  document.title = `${p.name} — Workspaces — FRAMEWORK`;
  const installed = new Set(state.installedTitles.map(t => t.title));
  const installedUsc = new Set((state.installedUscTitles || []).map(t => t.title));
  const constInstalled = constCached()?.installed !== false;
  const plawInstalled = Boolean(state.installedFrameworks?.plaw);
  const groupedHtml = TIER_ORDER.map(tier => {
    const tierSecs = p.sections.filter(s => (s.tier || 'federal-reg') === tier);
    if (!tierSecs.length) return '';
    const tMeta = TIER_META[tier] || TIER_META['federal-reg']!;
    const rTier = tMeta.refTier;
    const rows = tierSecs.map(s => {
      const isUsc = s.tier === USC_TIER;
      const isConst = s.tier === CONST_TIER;
      const isPlaw = s.tier === PLAW_TIER;
      const href = isConst ? constHref(s.id)
        : isUsc ? uscSectionHref(s.title, s.id)
          : isPlaw ? `#/law/${encodeURIComponent(s.id)}`
            : cfrSectionHref(s.title, s.id);
      const have = isConst ? constInstalled : isUsc ? installedUsc.has(s.title) : isPlaw ? plawInstalled : installed.has(s.title);
      const libHref = isConst ? CONST_LIB_HREF : isUsc ? `#/library/usc/${s.title}` : isPlaw ? '#/library/plaw' : `#/library/${s.title}`;
      const where = isConst ? 'U.S. Constitution' : isPlaw ? `${s.title}th Congress` : `Title ${s.title}`;
      const edLabel = s.edition ? `Edition ${escapeHtml(s.edition)}` : '';
      const sk = secKey(s.title, s.id, s.tier);
      return `<article class="proj-item" data-ref-tier="${rTier}">
        <div class="proj-item-top">
          <span class="proj-item-cite proj-meta-row"><span class="ref-badge">${escapeHtml(tMeta.tag)}</span><span>${where}</span>${s.part ? `<span>Part ${escapeHtml(s.part)}</span>` : ''}${edLabel ? `<span class="proj-item-ed">${edLabel}</span>` : ''}</span>
          <span class="proj-item-meta">
            <span class="proj-item-date">Pinned ${escapeHtml(shortDate((s.pinned_at || '').slice(0, 10)))}</span>
            ${have && !isConst && !isUsc && !isPlaw ? `<button type="button" class="lib-act proj-item-split" data-proj-act="open-split" data-sec="${escapeHtml(sk)}" data-label="${escapeHtml(s.label || '§ ' + s.id)}" data-heading="${escapeHtml(s.heading || '')}">Compare</button>` : ''}
            <button type="button" class="lib-act is-danger proj-item-del" data-proj-act="unpin" data-sec="${escapeHtml(sk)}">Remove</button>
          </span>
        </div>
        <h3 class="story-name">${have ? `<a href="${href}">${escapeHtml(s.label || '§ ' + s.id)} ${escapeHtml(s.heading || '')}</a>`
          : `${escapeHtml(s.label || '§ ' + s.id)} ${escapeHtml(s.heading || '')}`}</h3>
        ${have ? '' : `<p class="proj-missing">${isConst ? 'The Constitution' : isUsc ? uscCite(s.title) : isPlaw ? 'Public Laws' : `Title ${s.title}`} isn’t installed. <a href="${libHref}">Download it</a> to read this section.</p>`}
        <textarea class="proj-note" rows="1" data-sec="${escapeHtml(sk)}" placeholder="Add a note…" aria-label="Note on ${escapeHtml(s.label || s.id)}">${escapeHtml(s.note || '')}</textarea>
        ${renderSectionClips(s)}
      </article>`;
    }).join('');
    return `<div class="proj-tier-group" data-ref-tier="${rTier}">
      <div class="proj-tier-head"><span class="tier-pip" aria-hidden="true"></span><span>${escapeHtml(tMeta.label)}</span><span class="proj-tier-count">${tierSecs.length}</span></div>
      ${rows}
    </div>`;
  }).join('');
  const mod = isMac ? '⌘' : 'Ctrl ';
  const scopeLabel = titlesOf(p);
  const activeTabCount = state.mainTabs.length + state.splitTabs.length;
  const hasInstalled = p.sections.some(s => (s.tier === CONST_TIER ? constInstalled : s.tier === USC_TIER ? installedUsc.has(s.title) : s.tier === PLAW_TIER ? plawInstalled : installed.has(s.title)));
  const canChat = anyFrameworkInstalled(state.installedFrameworks);
  const frPairs = cfrPartsForWorkspace(p);
  const frSectionHtml = frPairs.length ? `
    <section class="lib-desk proj-fr-sec" aria-label="Federal Register activity">
      <header class="lib-desk-header">
        <h2 class="lib-desk-name">Federal Register activity</h2>
        <span class="lib-desk-count">Checking…</span>
        <a class="lib-act" href="#/news">Open Newsroom</a>
      </header>
      <div class="proj-fr-body"><div class="proj-empty is-inline"><p>Loading recent rulemaking for pinned CFR parts…</p></div></div>
    </section>` : '';
  const actionsBarHtml = (p.sections.length > 0 || activeTabCount > 0) ? `
    <div class="proj-actions-bar" role="toolbar" aria-label="Workspace actions">
      ${hasInstalled ? `<button type="button" class="btn btn-sm" data-proj-act="open-all">${icon('book')} Open all pinned</button>` : ''}
      ${p.sections.length ? `<button type="button" class="btn btn-sm" data-proj-act="copy-citations">${icon('copy')} Copy citations</button>` : ''}
      ${p.sections.length && canChat ? `<button type="button" class="btn btn-sm" data-proj-act="ask-workspace">${icon('sparkle')} Analyze with Claude</button>` : ''}
      ${activeTabCount > 0 ? `<button type="button" class="btn btn-sm" data-proj-act="tabgroup-save-active">${icon('plus')} Save active tabs (${activeTabCount})</button>` : ''}
    </div>` : '';
  dom.view.innerHTML = `<div class="lib proj-page proj-detail" data-id="${escapeHtml(p.id)}">
    <div class="proj-head">
      <span class="proj-dot-lg" style="--hue: var(${projectHue(p)})" aria-hidden="true"></span>
      <input class="proj-name" value="${escapeHtml(p.name)}" maxlength="80" aria-label="Workspace name" spellcheck="false">
      <span class="proj-head-acts">
        <button type="button" class="lib-act" data-proj-act="export-one" data-id="${escapeHtml(p.id)}">Export</button>
        <button type="button" class="lib-act is-danger proj-head-del" data-proj-act="delete" data-id="${escapeHtml(p.id)}">Delete</button>
      </span>
    </div>
    <textarea class="proj-desc" rows="1" placeholder="Add a short description…" aria-label="Description">${escapeHtml(p.description || '')}</textarea>
    <div class="proj-meta-bar">
      <div class="proj-meta-row proj-meta-facts">
        <span>${plural(p.sections.length, 'section')}${scopeLabel ? ` in ${escapeHtml(scopeLabel)}` : ''}</span>
        <span>Created ${escapeHtml(fmtDate((p.created_at || '').slice(0, 10)))}</span>
        <span>Updated <span data-f="updated">${escapeHtml(timeAgo(Date.parse(p.updated_at) || Date.now()))}</span></span>
      </div>
      <input id="proj-tags-input" class="proj-tags-input" value="${escapeHtml((p.tags || []).join(', '))}" placeholder="+ Add tags" aria-label="Tags">
    </div>
    ${actionsBarHtml}
    <section class="lib-desk proj-ledger-sec" aria-label="Pinned sections">
      <header class="lib-desk-header">
        <h2 class="lib-desk-name">Pinned sections</h2>
        <span class="lib-desk-count">${p.sections.length ? String(p.sections.length) : '0'}</span>
        <a class="lib-act" href="#/library">Browse library</a>
      </header>
      <div class="proj-pin-bar">
        <input type="text" class="ui-input proj-pin-input" id="proj-pin-input" placeholder="Pin a citation — e.g. 29 CFR 1910.120, 42 U.S.C. 7401, Art. I § 8" aria-label="Pin federal authority by citation" autocomplete="off">
        <button type="button" class="btn btn-sm btn-accent" data-proj-act="pin-quick">${icon('bookmark')} Pin</button>
      </div>
      <div class="proj-pin-feedback" role="status" aria-live="polite" hidden></div>
      ${groupedHtml || `<div class="proj-quiet-block"><p class="proj-quiet-empty">No federal authorities pinned yet. Paste a citation above, or press <kbd>${mod}D</kbd> while reading any section.</p>${renderInstalledJumpLinks()}</div>`}
    </section>
    <div class="proj-shelf">
      ${renderWorkspaceTabGroupsHtml(p)}
      ${renderWorkspaceTasksHtml(p)}
      ${renderWorkspaceCasesHtml(p)}
    </div>
    ${frSectionHtml}
  </div>`;
  for (const t of dom.view.querySelectorAll<HTMLElement>('.proj-desc, .proj-note')) autosize(t);
  const frBody = dom.view.querySelector<HTMLElement>('.proj-fr-body');
  if (frBody && frPairs.length) void loadWorkspaceFrPulse(p, frBody, state.routeSeq);
  if (fresh) enterView();
}

export function autosize(t: HTMLElement): void {
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight}px`;
}

state.projEditT = null;

function commitProjectEdits(page: HTMLElement): void {
  const id = page.dataset.id;
  if (!id) return;
  const name = page.querySelector<HTMLInputElement>('.proj-name');
  const desc = page.querySelector<HTMLTextAreaElement>('.proj-desc');
  const tags = page.querySelector<HTMLInputElement>('.proj-tags-input');
  const notes = Array.from(page.querySelectorAll<HTMLTextAreaElement>('.proj-note'));
  const changed = updateProject(id, (p) => {
    if (name && name.value.trim() !== p.name) p.name = name.value.trim() || 'Untitled workspace';
    if (desc && desc.value !== (p.description || '')) p.description = desc.value;
    if (tags) {
      const next = tags.value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 12);
      if (next.join('\u0000') !== (p.tags || []).join('\u0000')) p.tags = next;
    }
    for (const n of notes) {
      const sec = parseSecKey(n.dataset.sec || '');
      const s = p.sections.find(x =>
        x.title === sec.title && x.id === sec.id && (x.tier || 'federal-reg') === sec.tier);
      if (s && s.note !== n.value) s.note = n.value;
    }
  }, { quiet: true });
  if (changed) {
    const upd = page.querySelector('[data-f="updated"]');
    if (upd) upd.textContent = 'just now';
    if (name) document.title = `${name.value.trim() || 'Untitled workspace'} — Workspaces — FRAMEWORK`;
  }
}

/** Commit any debounced workspace edits right now (navigation, export, blur). */
export function flushProjectEdits(): void {
  if (state.projEditT) { clearTimeout(state.projEditT); state.projEditT = null; }
  const page = dom.view.querySelector<HTMLElement>('.proj-detail');
  if (page) commitProjectEdits(page);
}

window.addEventListener('hashchange', () => flushProjectEdits());

onView('focusout', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && t.closest('.proj-detail') && t.matches('.proj-name, .proj-desc, .proj-tags-input, .proj-note')) {
    flushProjectEdits();
  }
});

onView('input', (e) => {
  const page = (e.target as Element | null)?.closest<HTMLElement>('.proj-detail');
  if (!page) return;
  const t = e.target as HTMLInputElement | HTMLTextAreaElement;
  if (t.matches('textarea')) autosize(t);
  if (state.projEditT) clearTimeout(state.projEditT);
  state.projEditT = setTimeout(() => { state.projEditT = null; commitProjectEdits(page); }, 300);
});

onView('keydown', (e) => {
  const ke = e as KeyboardEvent;
  const target = ke.target as HTMLElement | null;
  if (ke.key === 'Enter' && target?.id === 'proj-pin-input') {
    ke.preventDefault();
    void quickPinFromInput(target.closest<HTMLElement>('.proj-detail'));
    return;
  }
  if (ke.key === 'Enter' && target?.id === 'proj-task-input') {
    ke.preventDefault();
    const btn = target.closest('.proj-task-add')?.querySelector<HTMLElement>('[data-proj-act="task-add"]');
    if (btn) onProjectAction(btn);
    return;
  }
  if (ke.key === 'Enter' && target?.matches('.proj-name, .proj-tags-input')) { ke.preventDefault(); target.blur(); }
});

on('projects:changed', ({ quiet }) => {
  if (!quiet && routeTarget() === 'projects') renderProjects(projectRouteId());
});
