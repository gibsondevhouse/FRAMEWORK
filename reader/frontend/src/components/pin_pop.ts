import { state } from '../state';
import { on } from '../core/events';
import { onView } from '../core/view_dispatch';
import {
  addTabGroupToWorkspace, CONST_TIER, createProject, currentSectionRef, DEFAULT_TIER,
  loadProjects, PLAW_TIER, projDot, projectsWith, sameSection, togglePin, USC_TIER, WorkspaceSectionRef,
} from '../core/projects_store';
import { uscCite } from '../core/usc_label';
import { createPopover } from './popover';
import { escapeHtml, icon, isMac } from '../dom';
import { buildTabGroupSnapshot, suggestTabGroupName } from './reader_tabs';

// --- Pin popover (and Save Tab Group menu in #pin-pop) ---
export const pinPop = document.getElementById('pin-pop') as HTMLElement;
let pinTargetOverride: WorkspaceSectionRef | null = null;
let pinAnchorOverride: Element | null = null;
let pinPopMode: 'pin' | 'tabgroup' = 'pin';

function splitWorkspaceTier(refTier?: string): string {
  if (refTier === 'usc') return USC_TIER;
  if (refTier === 'const') return CONST_TIER;
  if (refTier === 'plaw') return PLAW_TIER;
  return DEFAULT_TIER;
}

function pinDisplayLabel(sec: WorkspaceSectionRef): string {
  if (sec.tier === USC_TIER && !sec.label.includes('U.S.C.')) {
    return `${uscCite(sec.title)} ${sec.label}`;
  }
  if ((!sec.tier || sec.tier === DEFAULT_TIER) && sec.title && !sec.label.includes('CFR')) {
    return `${sec.title} CFR ${sec.label}`;
  }
  return sec.label;
}

function activePinSection(): WorkspaceSectionRef | null {
  return pinTargetOverride || currentSectionRef();
}

export function pinButtonHtml(secRef: Pick<WorkspaceSectionRef, 'title' | 'id' | 'tier'> | null = null, id = 'btn-pin'): string {
  const ref = secRef || currentSectionRef();
  const n = ref ? projectsWith(ref.title, ref.id, ref.tier).length : 0;
  const cls = id === 'btn-pin' ? 'btn' : 'btn btn-small';
  return `<button type="button" class="${cls}${n ? ' is-pinned' : ''}" id="${id}" aria-haspopup="dialog" aria-expanded="false" title="Pin to a workspace (${isMac ? '⌘' : 'Ctrl '}D)">${icon(n ? 'bookmarkFilled' : 'bookmark')} ${n ? 'Pinned' : 'Pin'}</button>`;
}

export function updatePinButton(): void {
  const paint = (b: HTMLElement | null, html: string): void => {
    if (!b) return;
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    const next = t.content.firstElementChild as HTMLElement | null;
    if (!next) return;
    // Keep the existing element so an open popover's anchor/returnFocus stays attached.
    b.className = next.className;
    b.innerHTML = next.innerHTML;
    if (next.title) b.title = next.title;
  };
  paint(document.getElementById('btn-pin'), pinButtonHtml());
  const sb = document.getElementById('split-btn-pin');
  if (sb && state.splitState?.sectionId) {
    paint(sb, pinButtonHtml({
      title: state.splitState.title,
      id: state.splitState.sectionId,
      tier: splitWorkspaceTier(state.splitState.tier),
    }, 'split-btn-pin'));
  }
}

export function renderPinMenu(): void {
  const sec = activePinSection();
  if (!sec) return;
  const list = loadProjects();
  pinPop.innerHTML = `<div class="pin-head">
      <span>Pin <strong>${escapeHtml(pinDisplayLabel(sec))}</strong> to</span>
      <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close pin menu">${icon('close')}</button>
    </div>
    ${list.length ? `<div class="pin-list" role="group" aria-label="Workspaces">${list.map(p => {
      const on = p.sections.some(s => sameSection(s, sec));
      return `<button type="button" class="pin-opt" role="menuitemcheckbox" aria-checked="${on}" data-proj="${escapeHtml(p.id)}">
        <span class="pin-check">${on ? icon('check') : ''}</span>${projDot(p)}<span class="pin-name">${escapeHtml(p.name)}</span><span class="pin-count">${p.sections.length}</span></button>`;
    }).join('')}</div>` : '<p class="pin-none">No workspaces yet. Name one to start.</p>'}
    <form class="pin-new"><input class="dr-input" name="name" placeholder="New workspace…" maxlength="80" autocomplete="off" aria-label="New workspace name"></form>`;
}

const pinCtrl = createPopover({
  el: pinPop,
  triggerSelector: '#btn-pin, #split-btn-pin, [data-tabs-act="save-group"], [data-split-tabs-act="save-group"]',
  onClose: () => {
    pinTargetOverride = null;
    pinAnchorOverride = null;
    pinPopMode = 'pin';
  },
});

function renderSaveGroupMenu(initialName = ''): void {
  const list = loadProjects();
  const mainCount = state.mainTabs.length;
  const splitCount = state.splitTabs.length;
  const counts = `${mainCount} main${splitCount ? ` + ${splitCount} side-by-side` : ''}`;
  const groupName = initialName || suggestTabGroupName();
  pinPop.innerHTML = `<div class="pin-head">
      <span>Save <strong>${escapeHtml(counts)}</strong> tab group</span>
      <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close save tab group menu">${icon('close')}</button>
    </div>
    <div class="pin-group-field">
      <input class="dr-input" id="pin-group-name" value="${escapeHtml(groupName)}" placeholder="Research path name…" maxlength="80" autocomplete="off" aria-label="Tab group name">
    </div>
    ${list.length ? `<div class="pin-list" role="group" aria-label="Choose workspace">${list.map(p => {
      const grpCount = (p.tab_groups || []).length;
      return `<button type="button" class="pin-opt" data-save-group-proj="${escapeHtml(p.id)}">
        <span class="pin-check">${icon('folder')}</span>${projDot(p)}<span class="pin-name">${escapeHtml(p.name)}</span><span class="pin-count">${grpCount ? `${grpCount} grp` : p.sections.length}</span></button>`;
    }).join('')}</div>` : '<p class="pin-none">No workspaces yet. Name one below to save this research path.</p>'}
    <form class="pin-new"><input class="dr-input" name="name" placeholder="New workspace…" maxlength="80" autocomplete="off" aria-label="New workspace name and save"></form>`;
}

export function openSaveTabGroupMenu(anchorEl: Element | null): void {
  if (!anchorEl) return;
  if (!pinPop.hidden && pinPopMode === 'tabgroup' && pinAnchorOverride === anchorEl) {
    closePinMenu(true);
    return;
  }
  pinPopMode = 'tabgroup';
  pinTargetOverride = null;
  pinAnchorOverride = anchorEl;
  renderSaveGroupMenu();
  pinCtrl.open(anchorEl, null, {
    focusSelector: '#pin-group-name, .pin-opt',
    returnFocus: anchorEl,
  });
}

export function openPinMenu(anchorEl: Element | null = null, customRef: WorkspaceSectionRef | null = null): void {
  const sec = customRef || currentSectionRef();
  if (!sec) return;
  pinPopMode = 'pin';
  pinTargetOverride = customRef || null;
  const btn = anchorEl || document.getElementById('btn-pin');
  pinAnchorOverride = btn;
  renderPinMenu();
  pinCtrl.open(btn, null, {
    focusSelector: '.pin-opt, .pin-new input',
    returnFocus: btn || document.activeElement,
  });
}

export function toggleSplitPinMenu(anchorEl: Element | null, customRef: WorkspaceSectionRef | null): void {
  if (!pinPop.hidden && pinTargetOverride?.id === customRef?.id && pinTargetOverride?.title === customRef?.title) {
    closePinMenu(true);
  } else {
    openPinMenu(anchorEl, customRef);
  }
}

export function closePinMenu(returnFocus = true): void {
  pinCtrl.close(returnFocus);
}

pinPop.addEventListener('click', (e) => {
  const t = e.target as Element | null;
  if (t?.closest('[data-pop-close]')) {
    closePinMenu(true);
    return;
  }
  const saveProjBtn = t?.closest<HTMLElement>('[data-save-group-proj]');
  if (saveProjBtn && pinPopMode === 'tabgroup') {
    const grpName = pinPop.querySelector<HTMLInputElement>('#pin-group-name')?.value || '';
    const snapshot = buildTabGroupSnapshot(grpName);
    if (saveProjBtn.dataset.saveGroupProj) addTabGroupToWorkspace(saveProjBtn.dataset.saveGroupProj, snapshot);
    closePinMenu(true);
    return;
  }
  const opt = t?.closest<HTMLElement>('.pin-opt');
  if (!opt || !opt.dataset.proj) return;
  const sec = activePinSection();
  if (!sec) return;
  const targetAnchor = pinAnchorOverride?.isConnected ? pinAnchorOverride : document.getElementById(pinAnchorOverride?.id || 'btn-pin');
  togglePin(opt.dataset.proj, sec);
  const focusId = opt.dataset.proj;
  renderPinMenu();
  pinCtrl.reposition(targetAnchor);
  pinPop.querySelector<HTMLElement>(`.pin-opt[data-proj="${focusId}"]`)?.focus();
});

pinPop.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const input = form.elements.namedItem('name') as HTMLInputElement | null;
  const name = input?.value.trim() || '';
  if (!name) return;
  if (pinPopMode === 'tabgroup') {
    const grpName = pinPop.querySelector<HTMLInputElement>('#pin-group-name')?.value || '';
    const p = createProject(name);
    addTabGroupToWorkspace(p.id, buildTabGroupSnapshot(grpName));
    closePinMenu(true);
    return;
  }
  const sec = activePinSection();
  if (!sec) return;
  const targetAnchor = pinAnchorOverride?.isConnected ? pinAnchorOverride : document.getElementById(pinAnchorOverride?.id || 'btn-pin');
  const p = createProject(name);
  togglePin(p.id, sec);
  renderPinMenu();
  pinCtrl.reposition(targetAnchor);
  pinPop.querySelector<HTMLElement>(`.pin-opt[data-proj="${p.id}"]`)?.focus();
});

pinPop.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePinMenu(true); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...pinPop.querySelectorAll<HTMLElement>('.pin-opt, input')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  e.preventDefault();
  items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
});

onView('click', (e) => {
  if ((e.target as Element | null)?.closest('#btn-pin')) {
    if (pinPop.hidden) openPinMenu();
    else closePinMenu();
  }
});

on('pin:open', () => openPinMenu());
on('tabs:save-group', ({ anchor }) => openSaveTabGroupMenu(anchor));
on('projects:changed', () => updatePinButton());
