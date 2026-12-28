import { escapeHtml, icon } from '../dom';
import { createPopover, PopoverController } from './popover';

// Reusable custom popover dropdown (`menuSelectHtml`) backed by a hidden `<select>`
// so every existing `change` listener, test selector, and form lookup continues to work
// while eliminating inconsistent OS/WebView `<select>` rendering across the app.

export interface MenuSelectOption {
  value: string;
  label: string;
}

export interface MenuSelectGroup {
  label: string;
  options: MenuSelectOption[];
}

export interface MenuSelectConfig {
  id: string;
  label: string;
  value: string;
  options?: MenuSelectOption[];
  groups?: MenuSelectGroup[];
  selectAttrs?: string;
  cls?: string;
}

function findSelectedLabel(opts: MenuSelectConfig): string {
  const flat: MenuSelectOption[] = [];
  if (opts.options) flat.push(...opts.options);
  if (opts.groups) {
    for (const g of opts.groups) flat.push(...g.options);
  }
  const hit = flat.find(o => o.value === opts.value);
  return hit ? hit.label : (flat[0]?.label || '');
}

function backingOptionsHtml(opts: MenuSelectConfig): string {
  const optHtml = (o: MenuSelectOption) =>
    `<option value="${escapeHtml(o.value)}"${o.value === opts.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`;
  if (opts.groups?.length) {
    return opts.groups.map(g =>
      `<optgroup label="${escapeHtml(g.label)}">${g.options.map(optHtml).join('')}</optgroup>`,
    ).join('');
  }
  return (opts.options || []).map(optHtml).join('');
}

export function menuSelectHtml(opts: MenuSelectConfig): string {
  const selectedLabel = findSelectedLabel(opts);
  const extraAttrs = opts.selectAttrs ? ` ${opts.selectAttrs}` : '';
  return `<div class="ui-menu-select${opts.cls ? ` ${escapeHtml(opts.cls)}` : ''}">
    <button type="button" class="key-select ui-menu-select-btn" id="${escapeHtml(opts.id)}-btn" data-menu-select-for="${escapeHtml(opts.id)}" aria-haspopup="listbox" aria-expanded="false" aria-label="${escapeHtml(opts.label)}">
      <span class="ui-menu-select-label">${escapeHtml(selectedLabel)}</span>
    </button>
    <select id="${escapeHtml(opts.id)}"${extraAttrs} hidden tabindex="-1" aria-hidden="true">${backingOptionsHtml(opts)}</select>
  </div>`;
}

// --- Shared Popover Controller ---
let popCtrl: PopoverController | null = null;
let popEl: HTMLElement | null = null;
let activeSelectId = '';
let activeTrigger: HTMLElement | null = null;

function buildListMarkup(select: HTMLSelectElement): string {
  const curVal = select.value;
  const parts: string[] = [];
  for (const child of select.children) {
    if (child.tagName === 'OPTGROUP') {
      const grp = child as HTMLOptGroupElement;
      parts.push(`<div class="ui-select-group-lbl" role="presentation">${escapeHtml(grp.label)}</div>`);
      for (const opt of grp.querySelectorAll('option')) {
        parts.push(optionButtonHtml(opt, curVal));
      }
    } else if (child.tagName === 'OPTION') {
      parts.push(optionButtonHtml(child as HTMLOptionElement, curVal));
    }
  }
  return parts.join('');
}

function optionButtonHtml(opt: HTMLOptionElement, curVal: string): string {
  const isSelected = opt.value === curVal;
  return `<button type="button" role="option" class="ui-select-opt${isSelected ? ' is-selected' : ''}" data-menu-opt="${escapeHtml(opt.value)}" aria-selected="${isSelected ? 'true' : 'false'}">
    <span class="ui-select-opt-lbl">${escapeHtml(opt.textContent || '')}</span>
    ${isSelected ? icon('check', 'ui-select-opt-check') : ''}
  </button>`;
}

function ensurePopover(): PopoverController | null {
  if (typeof document === 'undefined') return null;
  if (popCtrl && popEl && document.body.contains(popEl)) return popCtrl;

  popEl = document.createElement('div');
  popEl.id = 'ui-select-pop';
  popEl.className = 'ui-select-pop';
  popEl.setAttribute('role', 'listbox');
  popEl.hidden = true;
  document.body.appendChild(popEl);

  popCtrl = createPopover({
    el: popEl,
    triggerSelector: '[data-menu-select-for]',
    placement: 'auto',
    offset: 6,
    closeOnRoute: true,
    scrollContainer: document.getElementById('main'),
    onClose: () => {
      if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger = null;
      activeSelectId = '';
    },
  });

  popEl.addEventListener('click', (e) => {
    const optBtn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-menu-opt]');
    if (!optBtn || !activeSelectId) return;
    const value = optBtn.dataset.menuOpt ?? '';
    const select = document.getElementById(activeSelectId) as HTMLSelectElement | null;
    const trigger = activeTrigger;
    popCtrl?.close(false);
    if (select) {
      select.value = value;
      const lbl = trigger?.querySelector<HTMLElement>('.ui-menu-select-label');
      const matched = [...select.options].find(o => o.value === value);
      if (lbl && matched) lbl.textContent = matched.textContent || '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    requestAnimationFrame(() => {
      const target = (trigger && document.contains(trigger) ? trigger : document.getElementById(`${select?.id || ''}-btn`));
      target?.focus();
    });
  });

  popEl.addEventListener('keydown', (e) => {
    const items = [...(popEl?.querySelectorAll<HTMLButtonElement>('[data-menu-opt]') || [])];
    if (!items.length) return;
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(cur + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(cur - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  });

  return popCtrl;
}

function openMenuFor(trigger: HTMLElement): void {
  const id = trigger.dataset.menuSelectFor || '';
  const select = id ? (document.getElementById(id) as HTMLSelectElement | null) : null;
  const ctrl = ensurePopover();
  if (!select || !ctrl || !popEl) return;

  if (ctrl.isOpen() && activeSelectId === id) {
    ctrl.close(true);
    return;
  }

  activeSelectId = id;
  activeTrigger = trigger;
  const width = Math.max(200, Math.round(trigger.getBoundingClientRect().width));
  popEl.style.minWidth = `${width}px`;
  popEl.setAttribute('aria-label', trigger.getAttribute('aria-label') || 'Options');
  trigger.setAttribute('aria-expanded', 'true');
  ctrl.open(trigger, buildListMarkup(select), {
    interactive: true,
    returnFocus: trigger,
    focusSelector: '[aria-selected="true"], [data-menu-opt]',
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const trigger = (e.target as Element | null)?.closest<HTMLElement>('[data-menu-select-for]');
    if (!trigger) return;
    e.preventDefault();
    openMenuFor(trigger);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popCtrl?.isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      popCtrl.close(true);
    }
  });
}
