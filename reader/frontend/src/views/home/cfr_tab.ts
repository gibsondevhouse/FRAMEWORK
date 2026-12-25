import { type NewsStatusSnapshot, state, type TitleSnapshotRow } from '../../state';
import { amendedWeek, isStale, jobFor, type LibraryTitleRow } from '../../core/library_meta';
import { type WorkspaceRecord } from '../../core/projects_store';
import { HOME_CONTENT } from '../../data/home_content';
import { plural } from '../../components/sidebar';
import { escapeHtml, icon } from '../../dom';
import { canManage } from '../../core/hosted';
import { fmt, timeAgo, titleHref, type UsageStore } from '../../usage';
import { allSystemFrameworks, deskFilterRibbonHtml, mapRawDeskToId, syncCorporaState } from '../../components/corpora';
import { fmtMB, fmtSections, shortDate, statPill } from '../../components/ui';
import { sectionLinkHref, type RecentSectionItem, type UpdateAttentionItem } from '../../components/home_hero';
import { HM_SEP, hmJoinSep, FEATURED_CATALOG_FALLBACK, activeTransfersHtml, updatesBannerHtml, cfrCardHtml } from './shared';

function cfrCatalogDiscoveryHtml(titles: TitleSnapshotRow[]): string {
  const installedSet = new Set(titles.map(t => t.title));
  const libRows = ((state.navLibData?.titles || []) as LibraryTitleRow[])
    .filter(r => !r.reserved && !installedSet.has(r.title));

  const candidates = libRows.length
    ? libRows.slice(0, 6).map(r => ({
      title: r.title,
      name: r.name || `Title ${r.title}`,
      agencies: (r.agencies || []).slice(0, 3),
      sections: Number(r.sections || 0),
      size_mb: Number(r.size_mb || 0),
      summary: r.summary || '',
    }))
    : FEATURED_CATALOG_FALLBACK.filter(f => !installedSet.has(f.title)).slice(0, 6);

  if (!candidates.length) return '';

  return `
    <section class="hm-cfr-catalog" aria-label="Available in eCFR catalog">
      <div class="hm-sec-flag">
        <div class="hm-sec-head-left">
          <h2 class="hm-flag-label">Available in eCFR Catalog</h2>
          <span class="hm-sec-meta">Download full titles or individual parts for instant offline indexing</span>
        </div>
        <a class="hm-inline-link" href="#/library">Explore all 50 CFR titles ${icon('chevronRight')}</a>
      </div>
      <div class="hm-catalog-grid">
        ${candidates.map(c => {
          const busy = Boolean(jobFor(c.title, 'title'));
          return `
            <article class="hm-catalog-card" data-ref-tier="uninstalled">
              <div class="hm-title-top">
                <span class="hm-title-kicker">${c.title} CFR${c.agencies.length ? `${HM_SEP}<span class="hm-title-ag">${c.agencies.map(escapeHtml).join(', ')}</span>` : ''}</span>
                ${busy ? statPill('busy', 'Queued', { bare: true }) : statPill('uninstalled', 'Available', { bare: true })}
              </div>
              <h3 class="hm-catalog-name"><a href="#/library/${c.title}">${escapeHtml(c.name)}</a></h3>
              ${c.summary ? `<p class="hm-title-desc">${escapeHtml(c.summary)}</p>` : ''}
              <div class="hm-catalog-foot">
                <span class="hm-signal-muted">${hmJoinSep([c.sections ? fmtSections(c.sections) : '', c.size_mb ? fmtMB(c.size_mb) : ''])}</span>
                <div class="hm-catalog-acts">
                  <a class="hm-inline-link" href="#/library/${c.title}">Parts</a>
                  ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="download-title" data-title="${c.title}"${busy ? ' disabled' : ''}>${icon('download')} ${busy ? 'Queued' : 'Install'}</button>` : ''}
                </div>
              </div>
            </article>`;
        }).join('')}
      </div>
    </section>`;
}

export function renderCfrTabHtml(
  titles: TitleSnapshotRow[],
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  totalSections: number,
  totalRead: number,
  status: NewsStatusSnapshot | null,
  usage: UsageStore,
  attention: UpdateAttentionItem[],
): string {
  const cfrAttention = attention.filter(a => a.tier === 'cfr');
  const staleSet = new Set(((state.navLibData && state.navLibData.titles) || []).filter(isStale).map(t => t.title));
  syncCorporaState();
  const deskId = state.activeDesk || 'all';
  const allFrameworks = allSystemFrameworks(titles, titles, status);
  const cfrFrameworks = allFrameworks.filter(c => c.tier === 'federal-reg');
  const filtered = deskId === 'all'
    ? titles
    : titles.filter(t => {
      const corp = cfrFrameworks.find(c => c.title_num === t.title);
      return mapRawDeskToId(corp?.desk, t.title) === deskId;
    });
  const shown = filtered.length ? filtered : titles;
  const ribbonHtml = deskFilterRibbonHtml(deskId, cfrFrameworks);

  const installedSet = new Set(titles.map(t => t.title));
  const partsExplored = Object.keys(usage.p).filter(k => installedSet.has(parseInt(k.slice(0, k.indexOf('|')), 10))).length;
  const totalPinnedCfr = projects.reduce((sum, p) => sum + (p.sections || []).filter(s =>
    (s.tier || 'federal-reg') === 'federal-reg').length, 0);
  const cfrWorkspaces = projects.filter(p => (p.sections || []).some(s =>
    (s.tier || 'federal-reg') === 'federal-reg')).length;
  const libTitles = (state.navLibData?.titles || []) as LibraryTitleRow[];
  const week = libTitles.length ? amendedWeek({ titles: libTitles }) : { newest: '', cut: '', recent: 0 };
  const latestEdition = week.newest || titles.reduce((m, t) => (t.edition && t.edition > m ? t.edition : m), '') || state.metaInfo.edition || '';

  // Curated High-Signal Parts across installed titles
  const keyParts: Array<{ ti: number; part: string; kicker: string; title: string; desc: string }> = [];
  for (const t of titles) {
    const curated = HOME_CONTENT[t.title]?.cards || [];
    for (const c of curated.slice(0, 2)) {
      keyParts.push({
        ti: t.title,
        part: c.part,
        kicker: `${t.title} CFR — ${c.kicker}`,
        title: c.title,
        desc: c.desc,
      });
      if (keyParts.length >= 6) break;
    }
    if (keyParts.length >= 6) break;
  }

  const last = recent[0];
  const activeStudyHtml = last ? `
    <div class="hm-cfr-study">
      <div class="hm-card-top">
        <span class="hm-kicker">Active CFR Provision</span>
        <span class="hm-time">${escapeHtml(timeAgo(last.t || 0))}</span>
      </div>
      <div class="hm-resume-loc">
        <span class="hm-loc-tier" data-ref-tier="cfr">${last.ti} CFR</span>
        ${last.p ? `${HM_SEP}<a href="${titleHref(last.ti, 'part/' + encodeURIComponent(last.p))}">Part ${escapeHtml(last.p)}</a>` : ''}
        ${last.ul ? `${HM_SEP}<span class="hm-unit-badge">${escapeHtml(last.ul)}</span>` : ''}
      </div>
      <a class="hm-resume-title" href="${sectionLinkHref(last)}">${escapeHtml(last.l)} ${escapeHtml(last.h || '')}</a>
      <div class="hm-resume-acts">
        <a class="btn btn-sm btn-accent" href="${sectionLinkHref(last)}">Resume section ${icon('chevronRight')}</a>
        ${last.p ? `<a class="btn btn-sm" href="${titleHref(last.ti, 'part/' + encodeURIComponent(last.p))}">Part ${escapeHtml(last.p)} Atlas</a>` : ''}
        ${last.p ? `<a class="hm-inline-link" href="${titleHref(last.ti, 'part/' + encodeURIComponent(last.p) + '/full')}">Full Part text ${icon('chevronRight')}</a>` : ''}
        <button type="button" class="hm-inline-link" data-hm-act="resume-split" data-title="${last.ti}" data-section="${escapeHtml(last.id)}"${last.u ? ` data-unit="${escapeHtml(last.u)}"` : ''}>${icon('stack')} Side-by-side</button>
      </div>
      ${recent.length > 1 ? `
        <div class="hm-trail">
          <div class="hm-trail-head"><span class="hm-kicker">Recent CFR trail</span></div>
          <div class="hm-trail-list">
            ${recent.slice(1, 5).map(e => `
              <a class="hm-trail-row" href="${sectionLinkHref(e)}">
                <span class="hm-tag" data-ref-tier="cfr">${e.ti} CFR</span>
                <span class="hm-row-num">${escapeHtml(String(e.l || e.id).replace(/^§\s*/, ''))}</span>
                <span class="hm-row-text">${escapeHtml(e.h || '')}</span>
                <span class="hm-row-val">${escapeHtml(timeAgo(e.t || 0))}</span>
              </a>`).join('')}
          </div>
        </div>` : ''}
    </div>` : `
    <div class="hm-cfr-study">
      <div class="hm-card-top"><span class="hm-kicker">CFR Reading Modes</span></div>
      <div class="hm-resume-title is-static">Clause-by-clause, full section, or full part</div>
      <p class="hm-muted">Open any installed title or high-frequency part to read unitized clauses with inline citation peeks, IBR consensus standards, and side-by-side comparison tabs.</p>
      ${titles[0] ? `<div class="hm-resume-acts"><a class="btn btn-sm btn-accent" href="${titleHref(titles[0].title)}">Open ${titles[0].title} CFR Start ${icon('chevronRight')}</a></div>` : ''}
    </div>`;

  const keyPartsBenchHtml = keyParts.length ? `
    <div class="hm-cfr-parts-bench">
      <div class="hm-panel-head">
        <h3 class="hm-panel-title">High-Frequency Regulatory Parts</h3>
        <span class="hm-count">${plural(keyParts.length, 'core part')}</span>
      </div>
      <div class="hm-cfr-parts-list">
        ${keyParts.map(kp => `
          <div class="hm-cfr-part-row">
            <div class="hm-cfr-part-main">
              <span class="hm-cfr-part-kicker" data-ref-tier="cfr">${escapeHtml(kp.kicker)}</span>
              <a class="hm-cfr-part-name" href="${titleHref(kp.ti, 'part/' + encodeURIComponent(kp.part))}">${escapeHtml(kp.title)}</a>
              <span class="hm-cfr-part-desc">${escapeHtml(kp.desc)}</span>
            </div>
            <div class="hm-cfr-part-acts">
              <a class="hm-part-chip" href="${titleHref(kp.ti, 'part/' + encodeURIComponent(kp.part))}"><span class="hm-part-num">Atlas</span></a>
              <a class="hm-part-chip" href="${titleHref(kp.ti, 'part/' + encodeURIComponent(kp.part) + '/full')}"><span class="hm-part-num">Full</span></a>
            </div>
          </div>`).join('')}
      </div>
    </div>` : '';

  const cards = shown.map(t => cfrCardHtml(t, staleSet, recent, projects, usage)).join('');

  return `
    ${activeTransfersHtml()}
    ${updatesBannerHtml(cfrAttention, titles)}
    <div class="pg-lead" data-ref-tier="cfr">
      <div class="pg-lead-copy">
        <div class="pg-lead-kicker"><span class="ref-badge" data-ref-tier="cfr">CFR — Codified regulations</span><span>Local SQLite FTS5 &amp; Citation Graph</span></div>
        <h2 class="pg-lead-title">Code of Federal Regulations</h2>
        <p class="pg-lead-sub">Locally indexed eCFR editions with clause-by-clause unit reading, Part TOC Atlases, deterministic cross-reference graphs, and incorporation-by-reference (IBR) standards.</p>
      </div>
      <div class="pg-lead-acts">
        ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="check-updates">${icon('refresh')} Check eCFR</button>` : ''}
        <a class="btn btn-sm btn-accent" href="#/library">${icon('download')} ${canManage() ? 'Manage Library' : 'Browse Library'} ${icon('chevronRight')}</a>
      </div>
    </div>
    <div class="pg-kpi-strip" data-ref-tier="cfr" aria-label="CFR archive telemetry">
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Installed Editions</span>
        <span class="pg-kpi-val">${plural(titles.length, 'CFR title')}</span>
        <span class="pg-kpi-sub">${fmt(totalSections)} offline sections indexed</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">eCFR Currency</span>
        <span class="pg-kpi-val">${cfrAttention.length > 0 ? `${plural(cfrAttention.length, 'update')} ready` : (latestEdition ? `Edition ${escapeHtml(shortDate(latestEdition))}` : 'Verified current')}</span>
        <span class="pg-kpi-sub">${week.recent > 0 ? `${plural(week.recent, 'title')} amended this week` : 'Checked against eCFR Versioner'}</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Study Coverage</span>
        <span class="pg-kpi-val">${fmt(totalRead)} sections</span>
        <span class="pg-kpi-sub">${fmt(partsExplored)} regulatory parts explored</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Workspace Citations</span>
        <span class="pg-kpi-val">${fmt(totalPinnedCfr)} pinned</span>
        <span class="pg-kpi-sub">${cfrWorkspaces ? `Across ${plural(cfrWorkspaces, 'active workspace')}` : 'Pin any section with ⌘D'}</span>
      </div>
    </div>
    <div class="hm-cfr-desk">
      ${activeStudyHtml}
      ${keyPartsBenchHtml}
    </div>
    <section class="hm-titles" id="hm-titles" data-snapshot-loaded="1" aria-label="Installed CFR titles">
      <div class="hm-sec-flag">
        <div class="hm-sec-head-left">
          <h2 class="hm-flag-label">Installed CFR Titles</h2>
          <span class="hm-sec-meta">${hmJoinSep([plural(shown.length, 'title'), totalSections ? `${fmt(totalSections)} offline sections` : '', totalRead ? `${fmt(totalRead)} read` : ''])}</span>
        </div>
        <a class="hm-inline-link" href="#/library">Add or update CFR titles ${icon('chevronRight')}</a>
      </div>
      ${ribbonHtml ? `<div class="hm-filters">${ribbonHtml}</div>` : ''}
      ${cards ? `<div class="hm-title-grid">${cards}</div>` : '<p class="hm-muted">No CFR titles installed yet. <a href="#/library">Browse the Library</a> to download one.</p>'}
    </section>
    ${cfrCatalogDiscoveryHtml(titles)}`;
}
