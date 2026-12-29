import { state } from '../state';
import { WorkspaceSectionRef, clipToWorkspace, currentSectionRef } from '../core/projects_store';
import { anyFrameworkInstalled } from '../core/search_frameworks';
import { openChat } from '../components/chat';
import { positionPopover } from './popover';
import { getActiveSplitDoc, getActiveSplitSectionRef } from './split_pane';
import { dom } from '../state_init';
import { formatRefCitation, parseCfrHref, resolveParagraphPath } from '../views/doc_utils';

// --- Selection Floating Tool ("Explain", "Ask about this", "Clip") ---
state.selectedText = '';
let selectedPara = '';
let selectedFromSplit = false;
let selectedSplitRef: WorkspaceSectionRef | null = null;

document.addEventListener('mouseup', () => {
  const sel = window.getSelection();
  if (!sel) {
    dom.askFloat.hidden = true;
    selectedPara = '';
    selectedFromSplit = false;
    selectedSplitRef = null;
    return;
  }
  const str = sel.toString().trim();
  const inMain = dom.view.contains(sel.anchorNode);
  const inSplit = Boolean(dom.splitPane && dom.splitPane.contains(sel.anchorNode));
  const inReader = Boolean(state.currentSection || state.currentUscSection || state.currentConstUnit || state.currentPlaw || state.currentPart);
  if (str.length > 10 && ((inMain && inReader) || inSplit) && sel.rangeCount > 0) {
    state.selectedText = str;
    selectedFromSplit = inSplit;
    selectedSplitRef = null;
    const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const paraEl = anchorEl?.closest?.('.reg-p');
    const paneRoot = inSplit ? dom.splitPane : dom.view;
    selectedPara = paraEl ? resolveParagraphPath(paneRoot, paraEl) : '';
    if (inSplit && !getActiveSplitDoc()) {
      const fs = anchorEl?.closest?.('.full-section');
      const link = fs?.querySelector<HTMLAnchorElement>('.full-section-anchor');
      const parsed = parseCfrHref(link?.getAttribute('href') || '', state.splitState?.title || state.currentTitle);
      if (parsed && parsed.kind === 'section' && parsed.section) {
        selectedSplitRef = {
          title: parsed.title,
          id: parsed.section,
          label: link?.querySelector('.full-section-num')?.textContent?.trim() || `§ ${parsed.section}`,
          heading: link?.querySelector('.full-section-title')?.textContent?.trim() || '',
          part: state.splitState?.partId || '',
          tier: 'federal-reg',
          jurisdiction: 'US',
          edition: null,
          fetched_at: null,
          source_status: null,
          ecfr_url: null,
        };
      }
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    dom.askFloat.hidden = false;
    positionPopover(dom.askFloat, rect, { offset: 8, placement: 'auto', padding: 10 });
  } else {
    dom.askFloat.hidden = true;
    selectedPara = '';
    selectedFromSplit = false;
    selectedSplitRef = null;
  }
});

for (const scroller of [dom.main, dom.splitPane]) {
  if (scroller) {
    scroller.addEventListener('scroll', () => {
      if (!dom.askFloat.hidden) dom.askFloat.hidden = true;
    }, { passive: true });
  }
}

dom.askFloat.addEventListener('click', (e) => {
  const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-ask]');
  const action = btn?.dataset.ask;
  if (!action || !state.selectedText) return;
  if (action === 'clip') {
    const splitDoc = selectedFromSplit ? getActiveSplitDoc() : null;
    const ref = selectedFromSplit
      ? (getActiveSplitSectionRef() || (splitDoc ? {
        title: splitDoc.title,
        id: splitDoc.id,
        label: splitDoc.label || `§ ${splitDoc.id}`,
        heading: splitDoc.section_title || splitDoc.title_label || '',
        part: splitDoc.part || '',
        tier: 'federal-reg',
        jurisdiction: 'US',
        edition: splitDoc.edition ?? null,
        fetched_at: splitDoc.fetched_at ?? null,
        source_status: splitDoc.source_status ?? null,
        ecfr_url: splitDoc.ecfr_url ?? null,
      } : selectedSplitRef))
      : currentSectionRef();
    if (ref) {
      clipToWorkspace(ref, {
        para: selectedPara,
        quote: state.selectedText,
        cite: formatRefCitation(ref, selectedPara),
        edition: ref.edition || '',
        fetchedAt: ref.fetched_at || '',
        sourceUrl: ref.ecfr_url || '',
      });
    }
    dom.askFloat.hidden = true;
    window.getSelection()?.removeAllRanges();
    return;
  }
  if (!anyFrameworkInstalled(state.installedFrameworks)) {
    dom.askFloat.hidden = true;
    return;
  }
  openChat();
  if (action === 'explain') {
    dom.chatText.value = `Can you explain what this clause means in plain English?\n\n"${state.selectedText}"`;
  } else {
    dom.chatText.value = `Regarding this provision: "${state.selectedText}"\n\n`;
  }
  dom.askFloat.hidden = true;
  dom.chatText.focus();
});
