// The one "not legal advice" disclaimer, shared by the chat panel, the chat context audit,
// and the hosted signup/account/billing pages (local mode includes it in the chat too).
import { icon } from '../dom';

export const NOT_LEGAL_ADVICE =
  'Not legal advice — verify against the official editions before relying on it.';

export function legalNoticeHtml(cls = 'legal-note'): string {
  return `<p class="${cls}">${icon('book')} <span>${NOT_LEGAL_ADVICE}</span></p>`;
}
