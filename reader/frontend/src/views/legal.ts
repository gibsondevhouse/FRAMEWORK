// The operator-supplied Terms of Service and Privacy Policy pages (#/terms, #/privacy).
// The Markdown comes from GET /api/legal/{kind} and renders through the same marked +
// DOMPurify path as the rest of the app; nothing here is authored legal text.
import { dom } from '../state_init';
import { renderMarkdown, escapeHtml } from '../dom';
import { getJSON } from '../api/client';
import { state } from '../state';
import { hideMainTabs } from '../components/reader_tabs';
import { setViewHead } from '../components/view_head';
import { legalNoticeHtml } from '../components/legal_notice';

const TITLES: Record<string, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
};

export async function renderLegalPage(kind: 'terms' | 'privacy'): Promise<void> {
  if (typeof document === 'undefined') return;
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  document.title = `${TITLES[kind]} — FRAMEWORK`;
  dom.view.innerHTML = '<div class="legal pg"><div class="loading">Loading…</div></div>';
  try {
    const res = await getJSON<{ markdown: string }>(`/api/legal/${kind}`);
    const md = typeof res?.markdown === 'string' ? res.markdown : '';
    dom.view.innerHTML = `
      <div class="legal pg">
        <div class="pg-masthead"><h1 class="pg-title">${escapeHtml(TITLES[kind])}</h1></div>
        <div class="md legal-body">${renderMarkdown(md)}</div>
        ${legalNoticeHtml('legal-note')}
      </div>`;
  } catch {
    dom.view.innerHTML = `
      <div class="legal pg">
        <div class="pg-masthead"><h1 class="pg-title">${escapeHtml(TITLES[kind])}</h1></div>
        <p class="hg-error" role="alert">No ${escapeHtml(TITLES[kind])} document is configured on this server.</p>
        <p><a href="#/login">Back to sign in</a></p>
      </div>`;
  }
}
