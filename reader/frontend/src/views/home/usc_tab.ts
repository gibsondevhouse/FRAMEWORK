import { type CorpusSummary, type NewsStatusSnapshot, state, type TitleSnapshotRow } from '../../state';
import { titleInstalled } from '../../core/news_format';
import { type WorkspaceRecord } from '../../core/projects_store';
import { plural } from '../../components/sidebar';
import { escapeHtml, icon, safeHttpUrl } from '../../dom';
import { fmt, timeAgo, titleHref, type UsageStore } from '../../usage';
import { authorityForCorpus, corpusHashFor, deskFilterRibbonHtml, FOUNDATIONAL_ADMIN_STATUTES, mapRawDeskToId } from '../../components/corpora';
import { shortDate, statPill } from '../../components/ui';
import { sectionLinkHref, type HomeNewsItem, type RecentSectionItem } from '../../components/home_hero';
import { HM_SEP, hmJoinSep, readCountForTitle, newsSectionHtml } from './shared';

function uscDossierCardHtml(
  c: CorpusSummary,
  titles: TitleSnapshotRow[],
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  usage: UsageStore,
  articles: HomeNewsItem[],
): string {
  const auth = authorityForCorpus(c);
  const href = corpusHashFor(c);
  const ext = safeHttpUrl(c.external_url);
  const linkedTitleNum = (c.linked_titles || [])[0];
  const linkedTitle = linkedTitleNum ? titles.find(t => t.title === linkedTitleNum) : null;
  const linkedInstalled = Boolean(linkedTitle);

  const relatedRules = linkedTitleNum
    ? articles.filter(a => a && a.category !== 'enforcement' && (a.cfr_parts || []).some(p => p.title === linkedTitleNum))
    : [];
  const readInLinked = linkedTitleNum ? readCountForTitle(linkedTitleNum, usage) : 0;
  const pinnedInLinked = linkedTitleNum
    ? projects.reduce((sum, p) => sum + (p.sections || []).filter(s => s.title === linkedTitleNum).length, 0)
    : 0;
  const lastInLinked = linkedTitleNum ? recent.find(e => e.ti === linkedTitleNum) : null;

  const statusPill = linkedInstalled
    ? statPill('synced', `Linked to ${linkedTitleNum} CFR`, { bare: true })
    : statPill('partial', c.status_label || 'Statutory', { bare: true });

  const chainHtml = `
    <div class="hm-chain-bar" aria-label="Federal authority delegation chain">
      <span class="hm-chain-node is-usc" data-ref-tier="usc"><span class="tier-pip" aria-hidden="true"></span>${escapeHtml((c.code.split('§§')[0] ?? '').trim())}</span>
      <span class="hm-chain-arrow" aria-hidden="true"></span>
      ${linkedTitleNum
        ? `<a class="hm-chain-node is-cfr" data-ref-tier="cfr" href="${linkedInstalled ? titleHref(linkedTitleNum) : `#/library/${linkedTitleNum}`}"><span class="tier-pip" aria-hidden="true"></span>${linkedTitleNum} CFR ${escapeHtml(linkedTitle?.name || '')}</a>`
        : '<span class="hm-chain-node is-cfr" data-ref-tier="cfr">Implementing CFR</span>'}
      <span class="hm-chain-arrow" aria-hidden="true"></span>
      <a class="hm-chain-node is-fr" data-ref-tier="fr" href="${linkedTitleNum ? `#/news?cfr_title=${linkedTitleNum}` : '#/news'}"><span class="tier-pip" aria-hidden="true"></span>${relatedRules.length ? plural(relatedRules.length, 'FR filing') : 'FR Rulemaking'}</a>
    </div>`;

  const actsHtml = auth && auth.acts.length ? `
    <div class="hm-usc-block">
      <div class="hm-usc-sec-lbl">Principal Enacted Acts</div>
      <div class="hm-usc-acts">
        ${auth.acts.map(act => `<span class="hm-usc-act">${escapeHtml(act)}</span>`).join('')}
      </div>
    </div>` : '';

  const provsHtml = auth && auth.provisions.length ? `
    <div class="hm-usc-block">
      <div class="hm-usc-sec-lbl">Enabling provisions</div>
      <div class="hm-usc-provs">
        ${auth.provisions.map(p => {
          const ok = titleInstalled(p.cfrTitle);
          const cfrHref = ok
            ? (p.cfrSection ? `#/title/${p.cfrTitle}/section/${encodeURIComponent(p.cfrSection)}` : `#/title/${p.cfrTitle}/part/${encodeURIComponent(p.cfrPart || '')}`)
            : `#/library/${p.cfrTitle}`;
          const cfrLabel = p.cfrSection ? `${p.cfrTitle} CFR § ${p.cfrSection}` : `${p.cfrTitle} CFR Part ${p.cfrPart}`;
          return `
            <div class="hm-usc-prov-row">
              <div class="hm-usc-prov-main">
                <span class="hm-usc-prov-cite">${escapeHtml(p.cite)}</span>
                <span class="hm-usc-prov-title">${escapeHtml(p.title)}</span>
              </div>
              <a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${cfrHref}">${escapeHtml(cfrLabel)}</a>
            </div>`;
        }).join('')}
      </div>
    </div>` : '';

  const footprintSignal = lastInLinked
    ? `<a class="hm-signal-link" href="${sectionLinkHref(lastInLinked)}">Studied ${escapeHtml(lastInLinked.l)} under this mandate${HM_SEP}${escapeHtml(timeAgo(lastInLinked.t || 0))}</a>`
    : (readInLinked || pinnedInLinked)
      ? `<span class="hm-signal-muted">${hmJoinSep([readInLinked ? `${fmt(readInLinked)} implementing sections read` : '', pinnedInLinked ? `${plural(pinnedInLinked, 'provision')} saved` : ''])}</span>`
      : `<span class="hm-signal-muted">${escapeHtml(auth?.frNote || 'Federal statutory authority')}</span>`;

  return `
    <article class="hm-title-card hm-usc-card has-tier-bar" data-ref-tier="usc">
      <div class="hm-title-top">
        <span class="hm-title-kicker">${escapeHtml(c.code)}${HM_SEP}<span class="hm-title-ag">U.S. Congress</span></span>
        ${statusPill}
      </div>
      <h3 class="hm-title-name"><a href="${escapeHtml(href)}">${escapeHtml(c.name)}</a></h3>
      ${c.summary ? `<p class="hm-title-desc">${escapeHtml(c.summary)}</p>` : ''}
      ${chainHtml}
      ${actsHtml}
      ${provsHtml}
      <div class="hm-title-foot">
        <div class="hm-title-signal-row">
          ${footprintSignal}
          <div class="hm-usc-foot-acts">
            ${ext ? `<a class="hm-inline-link" href="${escapeHtml(ext)}" target="_blank" rel="noopener noreferrer">Official U.S.C. ${icon('external')}</a>` : ''}
            <a class="hm-inline-link" href="${escapeHtml(href)}">Authority overview ${icon('chevronRight')}</a>
          </div>
        </div>
      </div>
    </article>`;
}

export function renderUscTabHtml(
  allFrameworks: CorpusSummary[],
  titles: TitleSnapshotRow[],
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  status: NewsStatusSnapshot | null,
  usage: UsageStore,
  articles: HomeNewsItem[],
): string {
  const uscList = allFrameworks.filter(c => c.tier === 'federal-statute');
  const deskId = state.activeDesk || 'all';
  const filtered = deskId === 'all'
    ? uscList
    : uscList.filter(c => mapRawDeskToId(c.desk, (c.linked_titles || [])[0] ?? null) === deskId);
  const shown = filtered.length ? filtered : uscList;
  const ribbonHtml = deskFilterRibbonHtml(deskId, uscList);

  const linkedCfrSet = new Set(uscList.flatMap(c => c.linked_titles || []));
  const relatedRules = (articles || [])
    .filter(a => a && a.category !== 'enforcement' && (a.cfr_parts || []).some(p => linkedCfrSet.has(p.title)));

  let totalActs = 0;
  let totalProvs = 0;
  for (const c of uscList) {
    const auth = authorityForCorpus(c);
    totalActs += auth?.acts.length || 1;
    totalProvs += auth?.provisions.length || 0;
  }

  const cards = shown.map(c => uscDossierCardHtml(c, titles, recent, projects, usage, articles)).join('');

  return `
    <div class="pg-lead" data-ref-tier="usc">
      <div class="pg-lead-copy">
        <div class="pg-lead-kicker"><span class="ref-badge" data-ref-tier="usc">U.S.C. — Statutory authority</span><span>Acts of Congress &amp; Regulatory Delegation</span></div>
        <h2 class="pg-lead-title">United States Code</h2>
        <p class="pg-lead-sub">Enabling federal statutes enacted by Congress, their major statutory mandates, and direct delegation chains into your installed CFR titles and active Federal Register rulemaking.</p>
      </div>
      <div class="pg-lead-acts">
        <a class="btn btn-sm" href="https://uscode.house.gov/" target="_blank" rel="noopener noreferrer">Official U.S.C. Portal ${icon('external')}</a>
        <button type="button" class="btn btn-sm btn-accent" data-hm-tab="cfr">Implementing CFR Desk ${icon('chevronRight')}</button>
      </div>
    </div>
    <div class="pg-kpi-strip" data-ref-tier="usc" aria-label="United States Code telemetry">
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Tracked Statutes</span>
        <span class="pg-kpi-val">${fmt(uscList.length)} U.S.C. titles</span>
        <span class="pg-kpi-sub">Linked to ${plural(linkedCfrSet.size || titles.length, 'CFR title')}</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Principal Enacted Acts</span>
        <span class="pg-kpi-val">${fmt(totalActs)} organic acts</span>
        <span class="pg-kpi-sub">OSH Act, FLSA, RCRA, CAA, CWA, HMTA</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Enabling Mandates Mapped</span>
        <span class="pg-kpi-val">${fmt(totalProvs)} provisions</span>
        <span class="pg-kpi-sub">Deep-linked to implementing CFR parts</span>
      </div>
      <div class="pg-kpi-cell">
        <span class="pg-kpi-lbl">Implementing Rulemaking</span>
        <span class="pg-kpi-val">${fmt(relatedRules.length)} FR dockets</span>
        <span class="pg-kpi-sub">${relatedRules[0] ? `Latest ${escapeHtml(shortDate(relatedRules[0].published_at))}` : 'Synced via Federal Register API'}</span>
      </div>
    </div>
    <section class="hm-titles" id="hm-titles" data-snapshot-loaded="1" aria-label="United States Code statutory dossiers">
      <div class="hm-sec-flag">
        <div class="hm-sec-head-left">
          <h2 class="hm-flag-label">Statutory Delegation &amp; Implementing Regulations</h2>
          <span class="hm-sec-meta">${hmJoinSep([plural(shown.length, 'statutory title'), `${fmt(totalProvs)} mapped provisions`])}</span>
        </div>
        <a class="hm-inline-link" href="#/library">Add CFR titles to expand statutory coverage ${icon('chevronRight')}</a>
      </div>
      ${ribbonHtml ? `<div class="hm-filters">${ribbonHtml}</div>` : ''}
      <div class="hm-title-grid is-usc-grid">${cards || '<p class="hm-muted">No U.S.C. titles configured.</p>'}</div>
    </section>
    <section class="hm-usc-foundations" aria-label="Foundational federal administrative statutes">
      <div class="hm-sec-flag">
        <div class="hm-sec-head-left">
          <h2 class="hm-flag-label">Cross-Agency Rulemaking &amp; Administrative Law Bedrock</h2>
          <span class="hm-sec-meta">Title 5 &amp; Title 44 U.S.C. — governing all federal agency rulemaking and enforcement</span>
        </div>
      </div>
      <div class="hm-found-grid">
        ${FOUNDATIONAL_ADMIN_STATUTES.map(st => {
          const safeHref = safeHttpUrl(st.href);
          return `
            <article class="hm-found-card" data-ref-tier="usc">
              <div class="hm-found-top">
                <span class="hm-found-code">${escapeHtml(st.code)}</span>
                <span class="hm-found-scope">${escapeHtml(st.scope)}</span>
              </div>
              <h3 class="hm-found-name">${escapeHtml(st.name)}</h3>
              <div class="hm-found-act">${escapeHtml(st.act)}</div>
              <p class="hm-found-desc">${escapeHtml(st.summary)}</p>
              ${safeHref ? `<a class="hm-inline-link hm-found-link" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">Read on uscode.house.gov ${icon('external')}</a>` : ''}
            </article>`;
        }).join('')}
      </div>
    </section>
    <section class="hm-news" id="hm-news" data-news-loaded="1" aria-label="Implementing Federal Register rulemaking">
      ${newsSectionHtml({ articles: relatedRules }, status, { limit: 3, heading: 'Implementing Federal Register Rulemaking' })}
    </section>`;
}
