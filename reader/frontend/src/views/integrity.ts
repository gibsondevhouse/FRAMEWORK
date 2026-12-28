import { getJSON } from '../api/client';
import { pollJobs } from '../api/jobs';
import { state, VerificationSection } from '../state';
import { on } from '../core/events';
import { onView } from '../core/view_dispatch';
import { escapeHtml, icon, IconName, plural, safeHttpUrl, showToast, skeletonHtml } from '../dom';
import { helpTipBtn, segmentedHtml } from '../components/ui';
import {
  assessIntegrityTarget,
  groupIntegrity,
  IntegrityGroup,
  IntegrityReport,
  IntegrityStatus,
  IntegrityTarget,
  mergeCorpusIntegrityReport,
  provenanceRows,
  readerHrefForTarget,
  RemediationSpec,
  shortHash,
  TargetAssessment,
  TargetHealth,
} from '../core/integrity';

// --- Settings → Verification (#/settings/integrity, FT-07) ---
// Actionable two-column `.pref-shell` triage & repair workbench:
// distinguishes real actionable problems (corrupt/incomplete stores, newer official editions)
// from internal parser/cache diagnostics, scopes verification per framework, and pairs every
// actionable item (and bulk Fix all) with one-click queue actions synced to #/settings/downloads.

function frameworkIcon(corpus: string): IconName {
  if (corpus === 'fr' || corpus === 'agenda') return 'news';
  if (corpus === 'plaw' || corpus === 'constitution') return 'layers';
  return 'book';
}

function titleNamesFor(corpus: string): Map<number, string> {
  const m = new Map<number, string>();
  if (corpus === 'cfr') {
    for (const t of state.installedTitles) m.set(t.title, t.name || '');
  } else if (corpus === 'usc') {
    for (const t of state.installedUscTitles) m.set(t.title, t.title_name || '');
  }
  return m;
}

function isJobActiveFor(jobTitleKey: number): boolean {
  const { current, queued } = state.jobs;
  if (current && current.title === jobTitleKey) return true;
  return queued.some(q => q.title === jobTitleKey);
}

function healthWord(health: TargetHealth): { cls: string; text: string } {
  if (health === 'repair') return { cls: 'int-st-fail', text: 'Repair' };
  if (health === 'update') return { cls: 'int-st-update', text: 'Update' };
  if (health === 'offline_unreachable') return { cls: 'int-st-warn', text: 'Offline' };
  return { cls: 'int-st-ok', text: 'Verified' };
}

function checkStatusWord(s: IntegrityStatus): { cls: string; text: string } {
  if (s === 'FAIL') return { cls: 'int-st-fail', text: 'Problem' };
  if (s === 'WARN') return { cls: 'int-st-warn', text: 'Check' };
  if (s === 'OK') return { cls: 'int-st-ok', text: 'OK' };
  return { cls: '', text: 'Note' };
}

function worstHealth(list: TargetAssessment[]): TargetHealth {
  if (list.some(a => a.health === 'repair')) return 'repair';
  if (list.some(a => a.health === 'update')) return 'update';
  if (list.some(a => a.health === 'offline_unreachable')) return 'offline_unreachable';
  return 'healthy';
}

function assessedGroup(g: IntegrityGroup): {
  group: IntegrityGroup;
  assessments: TargetAssessment[];
  byTarget: Map<string, IntegrityTarget>;
  health: TargetHealth;
  repairCount: number;
  updateCount: number;
  healthyCount: number;
} {
  const names = titleNamesFor(g.corpus);
  const byTarget = new Map(g.targets.map(t => [t.target, t]));
  const assessments = g.targets
    .map(t => assessIntegrityTarget(g.corpus, g.label, t, names))
    .sort((a, b) => {
      const rank: Record<TargetHealth, number> = { repair: 3, update: 2, offline_unreachable: 1, healthy: 0 };
      const diff = rank[b.health] - rank[a.health];
      if (diff !== 0) return diff;
      if (a.titleNum != null && b.titleNum != null) return a.titleNum - b.titleNum;
      return a.displayLabel.localeCompare(b.displayLabel);
    });
  return {
    group: g,
    assessments,
    byTarget,
    health: worstHealth(assessments),
    repairCount: assessments.filter(a => a.health === 'repair').length,
    updateCount: assessments.filter(a => a.health === 'update').length,
    healthyCount: assessments.filter(a => a.health === 'healthy' || a.health === 'offline_unreachable').length,
  };
}

function fixRegistryFrom(report: IntegrityReport | null): Map<string, RemediationSpec> {
  const map = new Map<string, RemediationSpec>();
  if (!report) return map;
  for (const g of groupIntegrity(report).filter(x => x.installed)) {
    const info = assessedGroup(g);
    for (const a of info.assessments) {
      if (a.fix) map.set(a.fix.key, a.fix);
      if (a.forceRebuild && !map.has(`force:${a.forceRebuild.key}`)) {
        map.set(`force:${a.forceRebuild.key}`, a.forceRebuild);
      }
    }
  }
  return map;
}

function fixControlHtml(spec: RemediationSpec | null, cls = 'btn btn-sm'): string {
  if (!spec) return '';
  if (isJobActiveFor(spec.jobTitleKey)) {
    return `<a class="btn btn-sm" href="#/settings/downloads">${icon('download')} Queued — Open downloads</a>`;
  }
  return `<button type="button" class="${cls}" data-int-fix="${escapeHtml(spec.key)}">${escapeHtml(spec.label)}</button>`;
}

function provenanceHtml(t: IntegrityTarget, technicalNotes: string[]): string {
  const rows = provenanceRows(t.provenance);
  const pubRows = rows.filter(r => !r.hash);
  const hashRows = rows.filter(r => r.hash);
  const renderRows = (list: typeof rows) => list.map(r => {
    let v = escapeHtml(r.value);
    if (r.hash && r.value !== 'unknown') v = `<code title="${escapeHtml(r.value)}">${escapeHtml(shortHash(r.value))}</code>`;
    else if (r.key === 'source_url' && safeHttpUrl(r.value)) {
      v = `<a href="${escapeHtml(safeHttpUrl(r.value))}" target="_blank" rel="noopener">${escapeHtml(r.value)}</a>`;
    }
    return `<dt>${escapeHtml(r.label)}</dt><dd${r.value === 'unknown' ? ' class="is-unknown"' : ''}>${v}</dd>`;
  }).join('');

  const hasTech = hashRows.length > 0 || technicalNotes.length > 0;
  return `${pubRows.length ? `<dl class="int-prov">${renderRows(pubRows)}</dl>` : ''}
    ${hasTech ? `<details class="int-tech">
      <summary>Technical details &amp; fingerprints</summary>
      ${technicalNotes.length ? `<ul class="int-tech-notes">${technicalNotes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
      ${hashRows.length ? `<dl class="int-prov">${renderRows(hashRows)}</dl>` : ''}
    </details>` : ''}`;
}

function railTagFor(info: { health: TargetHealth; repairCount: number; updateCount: number }): { label: string; isOn: boolean } {
  if (info.repairCount > 0) return { label: 'Repair', isOn: false };
  if (info.updateCount > 0) return { label: 'Update', isOn: false };
  return { label: 'OK', isOn: true };
}

function overviewStageHtml(
  report: IntegrityReport,
  infos: ReturnType<typeof assessedGroup>[],
): string {
  const busy = state.integrityLoading ? ' disabled aria-busy="true"' : '';
  const allAssessments = infos.flatMap(i => i.assessments);
  const repairs = allAssessments.filter(a => a.health === 'repair');
  const updates = allAssessments.filter(a => a.health === 'update');
  const actionable = [...repairs, ...updates];
  const healthyCount = allAssessments.length - actionable.length;
  const when = report.checked_at ? new Date(report.checked_at).toLocaleString() : '';

  const headline = repairs.length > 0
    ? `${plural(repairs.length, 'collection')} need repair`
    : updates.length > 0
      ? `${plural(updates.length, 'update')} available`
      : 'All local collections verified';

  const summaryParts = [
    `${healthyCount} of ${allAssessments.length} ${allAssessments.length === 1 ? 'edition' : 'editions'} verified`,
    actionable.length ? `${plural(actionable.length, 'item')} need attention` : '',
    when ? `checked ${when}` : '',
  ].filter(Boolean);

  const actionableHtml = actionable.length > 0
    ? `<section class="int-section" aria-label="Needs attention">
        <h3 class="pref-subhead">Needs attention</h3>
        <div class="pref-list">
          ${actionable.map((a) => {
            const w = healthWord(a.health);
            const titleText = a.titleNum != null ? `${a.frameworkLabel} — ${a.displayLabel}` : a.displayLabel;
            return `<div class="int-issue-row">
              <div class="int-issue-copy">
                <div class="service-title-row">
                  <span class="set-control-label">${escapeHtml(titleText)}</span>
                  <span class="int-st ${w.cls}">${escapeHtml(w.text)}</span>
                </div>
                <span class="set-control-sub">${escapeHtml(a.headline)}</span>
              </div>
              <div class="int-issue-acts">${fixControlHtml(a.fix, a.health === 'repair' ? 'btn btn-sm btn-accent' : 'btn btn-sm')}</div>
            </div>`;
          }).join('')}
        </div>
      </section>`
    : '';

  const frameworksListHtml = `<section class="int-section" aria-label="Installed frameworks">
      <h3 class="pref-subhead">Installed frameworks</h3>
      <div class="pref-list">
        ${infos.map((info) => {
          const w = healthWord(info.health);
          const sub = [
            plural(info.assessments.length, info.assessments.some(a => a.titleNum != null) ? 'title' : 'archive'),
            info.repairCount ? `${info.repairCount} to repair` : '',
            info.updateCount ? `${info.updateCount} to update` : '',
            !info.repairCount && !info.updateCount && info.assessments[0]?.editionLabel ? info.assessments[0].editionLabel : '',
          ].filter(Boolean).join(' — ');
          return `<section class="int-fw-row int-card" aria-label="${escapeHtml(info.group.label)}">
            <div class="int-issue-copy">
              <span class="set-control-label">${escapeHtml(info.group.label)}</span>
              <span class="set-control-sub">${escapeHtml(sub)}</span>
            </div>
            <div class="int-fw-acts">
              <span class="int-st ${w.cls}">${escapeHtml(w.text)}</span>
              <button type="button" class="btn btn-sm" data-int-sec="${escapeHtml(info.group.corpus)}">Inspect</button>
            </div>
          </section>`;
        }).join('')}
      </div>
    </section>`;

  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">${escapeHtml(headline)}</h2>
      <p class="int-lead">Confirms every downloaded collection is complete, readable, and matches its recorded federal edition. ${report.online ? 'This run also compared editions with the official sources.' : 'This run stayed offline.'}</p>
    </div>
    <div class="int-acts">
      <button type="button" class="btn btn-sm" data-int-act="offline"${busy}>Verify local copies</button>
      <button type="button" class="btn btn-sm" data-int-act="online"${busy}>Compare with official sources</button>
      ${actionable.length > 0 ? `<button type="button" class="btn btn-sm btn-accent" data-int-act="fix-all"${busy}>Fix all (${actionable.length})</button>` : ''}
      ${helpTipBtn('Verification modes', 'Verify local copies checks every local database and checksum offline. Compare with official sources contacts eCFR, OLRC, GovInfo, and RegInfo.gov to find newer published editions.')}
    </div>
    <p class="int-sum">${escapeHtml(summaryParts.join(' — '))}</p>
    ${actionableHtml}
    ${frameworksListHtml}`;
}

function targetListHtml(info: ReturnType<typeof assessedGroup>): string {
  const q = state.integrityFilter.trim().toLowerCase();
  const issueCount = info.repairCount + info.updateCount;
  let visible = info.assessments;
  if (state.integrityOnlyIssues) {
    visible = visible.filter(a => a.health === 'repair' || a.health === 'update');
  }
  if (q) {
    visible = visible.filter(a => `${a.displayLabel} ${a.editionLabel} ${a.headline}`.toLowerCase().includes(q));
  }
  if (!visible.length) {
    return `<p class="dr-note">${state.integrityOnlyIssues ? 'Everything in this framework is verified — no actions needed.' : `No editions match “${escapeHtml(state.integrityFilter.trim())}”.`}</p>`;
  }

  return `<div class="int-target-list">${visible.map((a) => {
    const rawTarget = info.byTarget.get(a.target);
    const w = healthWord(a.health);
    const open = (a.health === 'repair' || a.health === 'update') && issueCount <= 4;
    const isQueued = a.fix ? isJobActiveFor(a.fix.jobTitleKey) : false;
    const actionBtn = a.fix
      ? fixControlHtml(a.fix, a.health === 'repair' ? 'btn btn-sm btn-accent' : 'btn btn-sm')
      : '';
    const forceBtn = a.forceRebuild && !isQueued
      ? (isJobActiveFor(a.forceRebuild.jobTitleKey)
        ? `<a class="btn btn-sm" href="#/settings/downloads">${icon('download')} Queued</a>`
        : `<button type="button" class="btn btn-sm" data-int-force="${escapeHtml(a.forceRebuild.key)}">Re-download fresh copy</button>`)
      : '';

    return `<div class="int-target-item">
        <div class="int-target-head">
          <div class="int-target-meta">
            <span class="set-control-label">${escapeHtml(a.displayLabel)}</span>
            ${a.editionLabel ? `<span class="int-target-ed">${escapeHtml(a.editionLabel)}</span>` : ''}
          </div>
          <div class="int-target-acts">
            <span class="int-st ${w.cls}">${escapeHtml(w.text)}</span>
            ${actionBtn}
          </div>
        </div>
        <details class="int-target"${open ? ' open' : ''}>
          <summary class="int-target-sum">${escapeHtml(a.headline)}</summary>
          <div class="int-target-body">
            ${a.primaryChecks.length ? `<ul class="int-checks">${a.primaryChecks.map((c) => {
              const cw = checkStatusWord(c.status);
              return `<li><span class="int-st ${cw.cls}">${escapeHtml(cw.text)}</span><span class="int-check">${escapeHtml(c.label)}</span><span class="int-detail">${escapeHtml(c.text)}</span></li>`;
            }).join('')}</ul>` : ''}
            ${rawTarget ? provenanceHtml(rawTarget, a.technicalNotes) : ''}
            <div class="int-target-foot">
              <a class="btn btn-sm" href="${escapeHtml(readerHrefForTarget(a.corpus, a.titleNum))}">${icon('book')} Open</a>
              ${forceBtn}
            </div>
          </div>
        </details>
      </div>`;
  }).join('')}</div>`;
}

function frameworkStageHtml(info: ReturnType<typeof assessedGroup>): string {
  const corpus = info.group.corpus;
  const verifyingThis = state.integrityVerifyingCorpus === corpus || state.integrityLoading;
  const busy = verifyingThis ? ' disabled aria-busy="true"' : '';
  const issueCount = info.repairCount + info.updateCount;
  const subtitle = [
    plural(info.assessments.length, info.assessments.some(a => a.titleNum != null) ? 'title' : 'archive'),
    issueCount ? `${plural(issueCount, 'item')} need attention` : 'all verified',
  ].join(' — ');

  const toolbarHtml = info.assessments.length > 6
    ? `<div class="int-toolbar">
        <div class="model-search-wrap int-filter-wrap">
          ${icon('search')}
          <input id="int-target-filter" class="key-input model-search-input" type="search" value="${escapeHtml(state.integrityFilter)}" placeholder="Filter ${escapeHtml(info.group.label)}…" autocomplete="off" spellcheck="false" aria-label="Filter editions">
        </div>
        ${segmentedHtml({
          label: 'Filter verification rows',
          cls: 'seg seg-md',
          value: state.integrityOnlyIssues ? 'issues' : 'all',
          dataAttr: 'data-int-filter-mode',
          items: [
            { value: 'all', label: `All (${info.assessments.length})` },
            { value: 'issues', label: `Needs action (${issueCount})` },
          ],
        })}
      </div>`
    : '';

  return `<section class="int-card" aria-label="${escapeHtml(info.group.label)}">
      <div class="pref-stage-head">
        <h2 class="pref-stage-title">${escapeHtml(info.group.label)}</h2>
        <p class="pref-stage-desc">${escapeHtml(subtitle)}</p>
      </div>
      <div class="int-acts">
        <button type="button" class="btn btn-sm" data-int-verify-corpus="${escapeHtml(corpus)}" data-online="0"${busy}>Verify local files</button>
        <button type="button" class="btn btn-sm" data-int-verify-corpus="${escapeHtml(corpus)}" data-online="1"${busy}>Compare with official source</button>
        ${issueCount > 1 ? `<button type="button" class="btn btn-sm btn-accent" data-int-fix-corpus="${escapeHtml(corpus)}"${busy}>Fix all (${issueCount})</button>` : ''}
      </div>
      ${toolbarHtml}
      <div id="int-targets-slot">${targetListHtml(info)}</div>
    </section>`;
}

/** The tab body. */
export function integrityHtml(): string {
  const report = state.integrityReport;
  if (state.integrityError) {
    return `<div id="integrity-root">
        <div class="int-bar">
          <p class="int-lead">Checks that every downloaded collection is complete, readable, and matches its recorded federal edition.</p>
          <div class="int-acts">
            <button type="button" class="btn btn-sm" data-int-act="offline">Try again</button>
          </div>
        </div>
        <div class="empty-state"><h2>The verification check didn’t run</h2><p>${escapeHtml(state.integrityError)}</p></div>
      </div>`;
  }
  if (!report) {
    return `<div id="integrity-root">${skeletonHtml('list', 'Checking every edition…')}</div>`;
  }

  const allGroups = groupIntegrity(report);
  const installed = allGroups.filter(g => g.installed).map(assessedGroup);
  const absent = allGroups.filter(g => !g.installed).map(g => g.label);

  if (!installed.length) {
    return `<div id="integrity-root">
        <div class="empty-state"><h2>Nothing installed yet</h2><p>Download a framework in the <a href="#/library">Library</a> and its verification details appear here.</p></div>
      </div>`;
  }

  const validSections = new Set<string>(['overview', ...installed.map(i => i.group.corpus)]);
  const sec: VerificationSection = validSections.has(state.verificationSection)
    ? state.verificationSection
    : 'overview';
  const totalIssues = installed.reduce((sum, i) => sum + i.repairCount + i.updateCount, 0);
  const overviewTag = totalIssues > 0
    ? { label: `${totalIssues} to fix`, isOn: false }
    : { label: 'Verified', isOn: true };

  const activeInfo = sec === 'overview'
    ? null
    : installed.find(i => i.group.corpus === sec) || null;
  const stageHtml = activeInfo ? frameworkStageHtml(activeInfo) : overviewStageHtml(report, installed);
  const absentHtml = absent.length
    ? `<p class="int-absent">Not downloaded yet: ${escapeHtml(absent.join(', '))}. Add them from the <a class="dr-inline-link" href="#/library">Library</a>.</p>`
    : '';
  const hasJobs = Boolean(state.jobs.current || state.jobs.queued.length);

  return `<div id="integrity-root" class="pref-shell settings-bands">
      <div class="pref-side">
        <nav class="pref-nav" role="tablist" aria-orientation="vertical" aria-label="Verification sections">
          <button type="button" role="tab" class="pref-nav-btn${sec === 'overview' ? ' is-active' : ''}" id="int-tab-overview" data-int-sec="overview" aria-selected="${sec === 'overview'}" aria-controls="int-stage" tabindex="${sec === 'overview' ? '0' : '-1'}">${icon('check')}<span>Overview</span><span class="pref-soon-tag${overviewTag.isOn ? ' is-on' : ''}">${escapeHtml(overviewTag.label)}</span></button>
          ${installed.map((info) => {
            const c = info.group.corpus;
            const active = sec === c;
            const tag = railTagFor(info);
            return `<button type="button" role="tab" class="pref-nav-btn${active ? ' is-active' : ''}" id="int-tab-${escapeHtml(c)}" data-int-sec="${escapeHtml(c)}" aria-selected="${active}" aria-controls="int-stage" tabindex="${active ? '0' : '-1'}">${icon(frameworkIcon(c))}<span>${escapeHtml(info.group.label)}</span><span class="pref-soon-tag${tag.isOn ? ' is-on' : ''}">${escapeHtml(tag.label)}</span></button>`;
          }).join('')}
        </nav>
        <div class="pref-nav-foot">
          ${absentHtml}
          ${hasJobs ? '<p class="int-foot-link"><a class="dr-inline-link" href="#/settings/downloads">Open Downloads queue</a></p>' : ''}
        </div>
      </div>
      <div class="pref-stage int-stage" id="int-stage" role="tabpanel" aria-labelledby="int-tab-${escapeHtml(sec)}">
        ${stageHtml}
      </div>
    </div>`;
}

function rerenderIntegrity(focusSel?: string): void {
  const root = document.getElementById('integrity-root');
  if (!root) return;
  const active = document.activeElement as HTMLInputElement | null;
  const keepFilter = active?.id === 'int-target-filter'
    ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
    : null;
  root.outerHTML = integrityHtml();
  if (focusSel) {
    document.querySelector<HTMLElement>(focusSel)?.focus();
  } else if (keepFilter) {
    const next = document.getElementById('int-target-filter') as HTMLInputElement | null;
    if (next) {
      next.value = keepFilter.value;
      next.focus();
      if (keepFilter.start != null && keepFilter.end != null && next.setSelectionRange) {
        try { next.setSelectionRange(keepFilter.start, keepFilter.end); } catch { /* ignore */ }
      }
    }
  }
}

/** Run the report (offline unless `online`); resolves once `integrityHtml()` reflects it. */
export async function loadIntegrity(online = false): Promise<void> {
  state.integrityLoading = true;
  state.integrityError = '';
  try {
    state.integrityReport = await getJSON<IntegrityReport>(`/api/integrity${online ? '' : '?offline=true'}`);
  } catch (err) {
    state.integrityError = err instanceof Error ? err.message : 'The server didn’t answer.';
  } finally {
    state.integrityLoading = false;
  }
}

async function verifySingleCorpus(corpus: string, online: boolean): Promise<void> {
  state.integrityVerifyingCorpus = corpus;
  rerenderIntegrity();
  try {
    const partial = await getJSON<IntegrityReport>(
      `/api/integrity?corpus=${encodeURIComponent(corpus)}${online ? '' : '&offline=true'}`,
    );
    state.integrityReport = mergeCorpusIntegrityReport(state.integrityReport, partial, corpus);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not verify this collection.', 5000);
  } finally {
    state.integrityVerifyingCorpus = null;
    rerenderIntegrity();
  }
}

async function dispatchRemediation(spec: RemediationSpec): Promise<boolean> {
  try {
    const res = await getJSON<{ id?: number; job?: { id?: number } }>(
      spec.url,
      spec.body !== null
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec.body) }
        : { method: 'POST' },
    );
    const jid = res.job?.id ?? res.id;
    if (typeof jid === 'number') state.jobsSeenActive.add(jid);
    return true;
  } catch (err) {
    showToast(err instanceof Error ? err.message : `Could not queue ${spec.label}.`, 5000);
    return false;
  }
}

async function dispatchBatch(specs: RemediationSpec[]): Promise<void> {
  if (!specs.length) return;
  let okCount = 0;
  for (const spec of specs) {
    if (isJobActiveFor(spec.jobTitleKey)) continue;
    const ok = await dispatchRemediation(spec);
    if (ok) okCount++;
  }
  if (okCount > 0) {
    await pollJobs();
    rerenderIntegrity();
  }
}

onView('click', (e) => {
  const t = e.target as Element | null;
  if (!t?.closest('#integrity-root')) return;

  const secBtn = t.closest<HTMLElement>('[data-int-sec]');
  if (secBtn?.dataset.intSec) {
    state.verificationSection = secBtn.dataset.intSec as VerificationSection;
    state.integrityFilter = '';
    state.integrityOnlyIssues = false;
    rerenderIntegrity(`#int-tab-${state.verificationSection}`);
    return;
  }

  const verifyCorpusBtn = t.closest<HTMLButtonElement>('[data-int-verify-corpus]');
  if (verifyCorpusBtn?.dataset.intVerifyCorpus) {
    void verifySingleCorpus(verifyCorpusBtn.dataset.intVerifyCorpus, verifyCorpusBtn.dataset.online === '1');
    return;
  }

  const modeBtn = t.closest<HTMLButtonElement>('[data-int-filter-mode]');
  if (modeBtn?.dataset.intFilterMode) {
    state.integrityOnlyIssues = modeBtn.dataset.intFilterMode === 'issues';
    rerenderIntegrity(`[data-int-filter-mode="${modeBtn.dataset.intFilterMode}"]`);
    return;
  }

  const fixBtn = t.closest<HTMLButtonElement>('[data-int-fix]');
  if (fixBtn?.dataset.intFix) {
    const spec = fixRegistryFrom(state.integrityReport).get(fixBtn.dataset.intFix);
    if (!spec) return;
    fixBtn.disabled = true;
    void dispatchBatch([spec]);
    return;
  }

  const forceBtn = t.closest<HTMLButtonElement>('[data-int-force]');
  if (forceBtn?.dataset.intForce) {
    const spec = fixRegistryFrom(state.integrityReport).get(`force:${forceBtn.dataset.intForce}`);
    if (!spec) return;
    forceBtn.disabled = true;
    void dispatchBatch([spec]);
    return;
  }

  const fixCorpusBtn = t.closest<HTMLButtonElement>('[data-int-fix-corpus]');
  if (fixCorpusBtn?.dataset.intFixCorpus && state.integrityReport) {
    const corpus = fixCorpusBtn.dataset.intFixCorpus;
    const g = groupIntegrity(state.integrityReport).find(x => x.installed && x.corpus === corpus);
    if (!g) return;
    const specs = assessedGroup(g).assessments.map(a => a.fix).filter((x): x is RemediationSpec => Boolean(x));
    fixCorpusBtn.disabled = true;
    void dispatchBatch(specs);
    return;
  }

  const actBtn = t.closest<HTMLButtonElement>('[data-int-act="fix-all"]');
  if (actBtn && state.integrityReport) {
    const specs = groupIntegrity(state.integrityReport)
      .filter(x => x.installed)
      .flatMap(g => assessedGroup(g).assessments.map(a => a.fix).filter((x): x is RemediationSpec => Boolean(x)));
    actBtn.disabled = true;
    void dispatchBatch(specs);
  }
});

onView('keydown', (e) => {
  const ev = e as KeyboardEvent;
  const tab = (ev.target as Element | null)?.closest<HTMLElement>('[data-int-sec]');
  if (!tab || !tab.closest('#integrity-root')) return;
  const tabs = [...document.querySelectorAll<HTMLElement>('#integrity-root [data-int-sec]')];
  const idx = tabs.indexOf(tab);
  if (idx < 0) return;
  let nextIdx = -1;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
  else if (ev.key === 'Home') nextIdx = 0;
  else if (ev.key === 'End') nextIdx = tabs.length - 1;
  if (nextIdx < 0) return;
  ev.preventDefault();
  const next = tabs[nextIdx]?.dataset.intSec as VerificationSection | undefined;
  if (!next) return;
  state.verificationSection = next;
  state.integrityFilter = '';
  state.integrityOnlyIssues = false;
  rerenderIntegrity(`#int-tab-${next}`);
});

onView('input', (e) => {
  const inp = e.target as HTMLInputElement | null;
  if (!inp || inp.id !== 'int-target-filter' || !state.integrityReport) return;
  state.integrityFilter = inp.value;
  const g = groupIntegrity(state.integrityReport).find(x => x.installed && x.corpus === state.verificationSection);
  const slot = document.getElementById('int-targets-slot');
  if (g && slot) slot.innerHTML = targetListHtml(assessedGroup(g));
});

on('jobs:updated', () => {
  if (document.getElementById('integrity-root')) rerenderIntegrity();
});
