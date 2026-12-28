import { escapeHtml } from '../dom';

// Pure HTML builders for reusable federal framework landing pages (#/constitution/,
// and later #/usc/, #/law/, #/cfr/). No DOM side effects on import so Node unit tests
// can exercise escaping and structure directly.

export interface FrameworkBriefItem {
  lead: string;
  body: string;
}

export interface FrameworkBriefColumn {
  heading: string;
  items: ReadonlyArray<FrameworkBriefItem>;
}

export interface FrameworkLandingOptions {
  id: string;
  refTier: 'const' | 'usc' | 'cfr' | 'fr';
  kickerLeftHtml: string;
  kickerRightHtml?: string;
  title: string;
  historyText: string;
  actionsHtml: string;
  briefColumns: ReadonlyArray<FrameworkBriefColumn>;
  bodyHtml: string;
}

export function frameworkLandingHtml(opts: FrameworkLandingOptions): string {
  const colsHtml = opts.briefColumns.map(col => `
    <div class="fw-brief-col">
      <h2 class="fw-col-title">${escapeHtml(col.heading)}</h2>
      <ul class="fw-col-list">
        ${col.items.map(it => `<li><strong>${escapeHtml(it.lead)}</strong> ${escapeHtml(it.body)}</li>`).join('')}
      </ul>
    </div>`).join('');

  return `<div class="fw-landing pg" id="${escapeHtml(opts.id)}" data-ref-tier="${escapeHtml(opts.refTier)}">
    <header class="fw-hero">
      <div class="fw-kicker-row">
        <div class="fw-kicker-left">${opts.kickerLeftHtml}</div>
        ${opts.kickerRightHtml ? `<div class="fw-kicker-right">${opts.kickerRightHtml}</div>` : ''}
      </div>
      <h1 class="doc-title fw-title">${escapeHtml(opts.title)}</h1>
      <p class="fw-history">${escapeHtml(opts.historyText)}</p>
      ${opts.actionsHtml ? `<div class="fw-actions">${opts.actionsHtml}</div>` : ''}
    </header>
    <section class="fw-well" aria-label="About this framework">
      <div class="fw-brief-grid">${colsHtml}</div>
    </section>
    ${opts.bodyHtml}
  </div>`;
}
