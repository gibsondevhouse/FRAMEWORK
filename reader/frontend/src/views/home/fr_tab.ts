import { type CorpusSummary, type HomeFrCat, type NewsStatusSnapshot, state } from '../../state';
import { frDocumentNumber, linkifyNewsText, newsPartHref, newsSectionHref, titleInstalled } from '../../core/news_format';
import { type WorkspaceRecord } from '../../core/projects_store';
import { escapeHtml, icon } from '../../dom';
import { canManage } from '../../core/hosted';
import { fmt, timeAgo } from '../../usage';
import { shortDate, statPill } from '../../components/ui';
import { articlePrimaryHref, frCategoryLabel, type HomeNewsItem, type UpdateAttentionItem } from '../../components/home_hero';
import { frAttentionReason, articleDateNoteHtml, updatesBannerHtml, pulseChipsHtml, newsSkeletonHtml, newsSectionHtml } from './shared';

function frLeadSpotlightHtml(
  filteredArticles: HomeNewsItem[],
  allFrArticles: HomeNewsItem[],
): string {
  if (!allFrArticles.length) return '';
  const lead = filteredArticles.find(a => a.category === 'rules')
    || filteredArticles[0]
    || allFrArticles[0];
  if (!lead) return '';

  const leadHref = articlePrimaryHref(lead);
  const docNum = frDocumentNumber(lead);
  const firstPart = lead.cfr_parts?.[0];
  const dateBadge = articleDateNoteHtml(lead);
  const docket = lead.docket_ids?.[0] || '';

  const takeawaysHtml = lead.takeaways && lead.takeaways.length ? `
    <dl class="hm-fr-takeaways">
      ${lead.takeaways.slice(0, 3).map(t => `
        <div class="hm-fr-takeaway-row">
          <dt>${escapeHtml(t.label)}</dt>
          <dd>${linkifyNewsText(t.text)}</dd>
        </div>`).join('')}
    </dl>` : (lead.action || lead.snippet) ? `
    <p class="hm-fr-lead-dek">${linkifyNewsText(lead.action || lead.snippet || '')}</p>` : '';

  // Deadlines & effective dates watchlist across all FR articles
  const datedFilings = allFrArticles
    .filter(a => a.effective_on || a.comments_close_on || a.scheduled_on)
    .slice(0, 4);

  // Affected CFR parts across all FR articles
  const partMap = new Map<string, { title: number; part: string | number; count: number }>();
  for (const a of allFrArticles) {
    for (const p of a.cfr_parts || []) {
      const k = `${p.title}|${p.part}`;
      const cur = partMap.get(k);
      if (cur) cur.count += 1;
      else partMap.set(k, { title: p.title, part: p.part, count: 1 });
    }
  }
  const sectionSet = [...new Set(allFrArticles.flatMap(a => a.sections || []))].slice(0, 5);
  const touchedParts = [...partMap.values()].sort((a, b) => b.count - a.count).slice(0, 6);

  return `
    <div class="hm-fr-desk" aria-label="Lead rulemaking dispatch and deadlines watchlist">
      <article class="hm-fr-lead" data-ref-tier="fr">
        <div class="hm-fr-lead-top">
          <div class="hm-fr-lead-kicker-wrap">
            <span class="ref-badge" data-ref-tier="fr">${escapeHtml(frCategoryLabel(lead.category))}</span>
            ${lead.citation ? `<span class="hm-fr-cite">${escapeHtml(lead.citation)}</span>` : ''}
            ${docket ? `<span class="hm-fr-docket">${escapeHtml(docket)}</span>` : ''}
          </div>
          <time class="hm-news-date">${escapeHtml(shortDate(lead.published_at))}</time>
        </div>
        <h3 class="hm-fr-lead-title"><a href="${leadHref}">${escapeHtml(lead.title)}</a></h3>
        ${dateBadge ? `<div class="hm-fr-lead-dates">${dateBadge}${lead.agency ? `<span class="hm-fr-agency">${escapeHtml(lead.agency)}</span>` : ''}</div>` : ''}
        ${takeawaysHtml}
        ${pulseChipsHtml(lead)}
        <div class="hm-fr-lead-acts">
          <a class="btn btn-sm btn-accent" href="${leadHref}">${docNum ? 'Read in-app preamble' : 'Open filing'} ${icon('chevronRight')}</a>
          ${firstPart ? `<a class="btn btn-sm" href="${newsPartHref(firstPart.title, firstPart.part)}">Open ${firstPart.title} CFR Part ${escapeHtml(String(firstPart.part))}</a>` : ''}
          <a class="hm-inline-link" href="#/news?cat=${encodeURIComponent(lead.category)}">All ${escapeHtml(frCategoryLabel(lead.category).toLowerCase())}s ${icon('chevronRight')}</a>
        </div>
      </article>
      <aside class="hm-fr-rail" aria-label="Effective dates, comment deadlines, and affected CFR provisions">
        <div class="hm-fr-rail-block">
          <div class="hm-trail-head">
            <span class="hm-kicker">Effective Dates &amp; Comment Deadlines</span>
            <a class="hm-inline-link" href="#/news">Calendar ${icon('chevronRight')}</a>
          </div>
          ${datedFilings.length ? `
            <div class="hm-fr-date-list">
              ${datedFilings.map(a => {
                const isDeadline = Boolean(a.comments_close_on);
                const dateVal = a.comments_close_on || a.effective_on || a.scheduled_on || a.published_at;
                const kindLbl = a.comments_close_on
                  ? 'Comments close'
                  : a.effective_status === 'Delayed'
                    ? 'Effective date delayed'
                    : a.effective_status === 'Scheduled' ? 'Scheduled' : a.effective_on ? 'Effective' : 'Publishes';
                const isDelayed = a.effective_status === 'Delayed';
                return `
                  <a class="hm-fr-date-row" href="${articlePrimaryHref(a)}">
                    <span class="hm-fr-date-pill${isDelayed ? ' is-delayed' : isDeadline ? ' is-deadline' : ' is-effective'}">${escapeHtml(kindLbl)}${isDelayed ? '' : ` ${escapeHtml(shortDate(dateVal))}`}</span>
                    <span class="hm-fr-date-title">${escapeHtml(a.title)}</span>
                  </a>`;
              }).join('')}
            </div>` : '<p class="hm-muted">Effective dates and comment deadlines from synced rules appear here.</p>'}
        </div>
        <div class="hm-fr-rail-block">
          <div class="hm-trail-head">
            <span class="hm-kicker">Affected CFR Parts &amp; Sections</span>
          </div>
          ${(touchedParts.length || sectionSet.length) ? `
            <div class="hm-news-chips">
              ${touchedParts.map(p => {
                const ok = titleInstalled(p.title);
                return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${newsPartHref(p.title, p.part)}">${p.title} CFR Part ${escapeHtml(String(p.part))}${p.count > 1 ? ` (${p.count})` : ''}</a>`;
              }).join('')}
              ${sectionSet.map(s => {
                const ok = titleInstalled(29);
                return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${newsSectionHref(29, s)}">§ ${escapeHtml(s)}</a>`;
              }).join('')}
            </div>` : '<p class="hm-muted">CFR citations extracted from Federal Register dockets appear here.</p>'}
        </div>
      </aside>
    </div>`;
}

export function renderFrTabHtml(
  allFrameworks: CorpusSummary[],
  projects: WorkspaceRecord[],
  status: NewsStatusSnapshot | null,
  articles: HomeNewsItem[],
  attention: UpdateAttentionItem[],
  hasCachedNews: boolean,
): string {
  const frAttention = attention.filter(a => a.tier === 'fr');
  const frArticles = (articles || []).filter(a => a && a.category !== 'enforcement');
  const activeCat: HomeFrCat = state.homeFrCat || 'all';
  const filteredArticles = activeCat === 'all'
    ? frArticles
    : frArticles.filter(a => a.category === activeCat);
  const shownArticles = filteredArticles;

  const frSyncing = Boolean(status?.syncing);
  const lastOk = status?.sources?.federal_register?.last_ok_at;
  const totalCached = Number(status?.articles || frArticles.length || 0);
  const frReason = frAttentionReason(status);

  const pill = frSyncing
    ? statPill('busy', 'Syncing…')
    : frReason
      ? statPill('stale', 'Sync due')
      : totalCached > 0
        ? statPill('synced', lastOk ? `Synced ${timeAgo(Date.parse(lastOk))}` : 'Synced')
        : statPill('partial', 'Ready');

  const cats: Array<{ cat: HomeFrCat; label: string; desc: string; count: number }> = [
    { cat: 'all', label: 'All Filings', desc: 'Complete daily Federal Register stream', count: frArticles.length },
    { cat: 'rules', label: 'Final Rules', desc: 'Codified CFR amendments & effective dates', count: frArticles.filter(a => a.category === 'rules').length },
    { cat: 'rulemaking', label: 'Proposed Rules', desc: 'Open dockets & comment deadlines', count: frArticles.filter(a => a.category === 'rulemaking').length },
    { cat: 'notices', label: 'Notices', desc: 'Agency guidance, meetings & dockets', count: frArticles.filter(a => a.category === 'notices').length },
    { cat: 'public_inspection', label: 'Public Inspection', desc: 'Pre-publication filings scheduled next', count: frArticles.filter(a => a.category === 'public_inspection').length },
  ];

  const activeCatMeta = cats.find(c => c.cat === activeCat) || cats[0]!;
  const feedHeading = activeCat === 'all'
    ? 'Recent Federal Register Dispatches'
    : `${activeCatMeta.label} Dispatches`;

  const feedHtml = hasCachedNews || frArticles.length
    ? newsSectionHtml({ articles: shownArticles }, status, { limit: 6, heading: feedHeading })
    : newsSkeletonHtml(feedHeading);

  void allFrameworks;
  void projects;

  return `
    ${frAttention.length ? updatesBannerHtml(frAttention, []) : ''}
    <div class="pg-lead" data-ref-tier="fr">
      <div class="pg-lead-copy">
        <div class="pg-lead-kicker"><span class="ref-badge" data-ref-tier="fr">FR — Daily rulemaking</span><span>Federal Register API v1 &amp; In-App Preamble Reader</span></div>
        <h2 class="pg-lead-title">Federal Register</h2>
        <p class="pg-lead-sub">Daily Final Rules, Proposed Rules, Notices, and Public Inspection filings across configured federal agencies and installed CFR titles, with sanitized in-app preamble reading.</p>
      </div>
      <div class="pg-lead-acts">
        <span id="hm-news-pill">${pill}</span>
        ${status?.sync_enabled !== false && canManage()
          ? `<button type="button" class="btn btn-sm btn-accent" data-hm-act="sync-fr"${frSyncing ? ' disabled' : ''}>${icon('refresh')} ${frSyncing ? 'Syncing…' : 'Sync now'}</button>`
          : ''}
        <a class="btn btn-sm" href="#/news">Open Newsroom ${icon('chevronRight')}</a>
      </div>
    </div>
    <div class="hm-fr-cats" role="group" aria-label="Filter Federal Register categories">
      ${cats.map(c => {
        const isOn = activeCat === c.cat;
        return `
          <button type="button" class="hm-fr-cat${isOn ? ' is-active' : ''}" data-hm-fr-cat="${c.cat}" aria-pressed="${isOn}">
            <span class="hm-fr-cat-top">
              <span class="hm-fr-cat-label">${escapeHtml(c.label)}</span>
              <span class="hm-fr-cat-count">${fmt(c.count)}</span>
            </span>
            <span class="hm-fr-cat-meta">${escapeHtml(c.desc)}</span>
          </button>`;
      }).join('')}
    </div>
    ${frLeadSpotlightHtml(shownArticles, frArticles)}
    <section class="hm-news" id="hm-news" data-news-loaded="1" aria-label="Federal Register filings">
      ${feedHtml}
    </section>`;
}


