import { StorageSnapshot } from '../state';
import { escapeHtml, icon, plural } from '../dom';
import { fmtBytes } from './ui';

// Interactive, grouped Storage Map for Settings -> Library & storage -> Disk space.
// Aggregates CFR titles, U.S.C. titles, peer single-store collections, and temporary files
// into one honest total (no double counting), rendering an unfurling stacked horizontal bar
// with bi-directional hover/focus spotlighting and collapsible title drawers so 50+ titles
// never weigh down the settings page.

export interface StorageSourceInput {
  id: string;
  label: string;
  status?: {
    installed?: boolean;
    bytes?: number | null;
    documents?: number;
    items?: Array<number | string>;
  };
}

export interface StorageTitleMeta {
  title: number;
  name?: string;
}

export type StorageHue = 'cfr' | 'usc' | 'fr' | 'ibr' | 'cross' | 'const' | 'state' | 'county' | 'temp';

export interface StorageChildItem {
  label: string;
  bytes: number;
  href?: string;
  shareWithinGroup: number;
}

export interface StorageGroupItem {
  id: string;
  label: string;
  bytes: number;
  pct: number;
  pctLabel: string;
  hue: StorageHue;
  countLabel: string;
  children: StorageChildItem[];
}

export interface StorageBreakdown {
  totalBytes: number;
  collectionCount: number;
  groups: StorageGroupItem[];
}

const SOURCE_HUE_MAP: Record<string, StorageHue> = {
  cfr: 'cfr',
  usc: 'usc',
  fr: 'fr',
  public_laws: 'ibr',
  unified_agenda: 'cross',
  constitution: 'const',
  news: 'state',
  dol_enforcement: 'county',
};

function formatSharePct(pct: number): string {
  if (pct <= 0) return '0%';
  if (pct < 1) return '<1%';
  return `${Math.round(pct)}%`;
}

export function buildStorageBreakdown(input: {
  storage: StorageSnapshot;
  sources?: StorageSourceInput[];
  cfrMeta?: StorageTitleMeta[];
  uscMeta?: StorageTitleMeta[];
}): StorageBreakdown {
  const { storage, sources = [], cfrMeta = [], uscMeta = [] } = input;
  const cfrNames = new Map(cfrMeta.map(m => [m.title, m.name || '']));
  const uscNames = new Map(uscMeta.map(m => [m.title, m.name || '']));
  const rawGroups: Array<{
    id: string;
    label: string;
    bytes: number;
    hue: StorageHue;
    countLabel: string;
    children: Array<{ label: string; bytes: number; href?: string }>;
  }> = [];

  // Code of Federal Regulations (grouped peer collection).
  const cfrChildren: Array<{ label: string; bytes: number; href?: string }> = [];
  for (const t of storage.titles || []) {
    const nm = cfrNames.get(t.title);
    cfrChildren.push({
      label: nm ? `Title ${t.title} — ${nm}` : `Title ${t.title}`,
      bytes: Math.max(0, t.bytes || 0),
      href: `#/title/${t.title}/`,
    });
  }
  if (storage.legacy_bytes > 0) {
    cfrChildren.push({
      label: 'Title 29 legacy copy',
      bytes: storage.legacy_bytes,
    });
  }
  if ((storage.figures_bytes || 0) > 0) {
    cfrChildren.push({
      label: 'Offline figures cache',
      bytes: storage.figures_bytes || 0,
    });
  }
  cfrChildren.sort((a, b) => b.bytes - a.bytes);
  const cfrBytes = cfrChildren.reduce((sum, c) => sum + c.bytes, 0);
  if (cfrBytes > 0 || (storage.titles || []).length > 0) {
    rawGroups.push({
      id: 'cfr',
      label: 'Code of Federal Regulations',
      bytes: cfrBytes,
      hue: 'cfr',
      countLabel: plural((storage.titles || []).length, 'title'),
      children: cfrChildren,
    });
  }

  // United States Code (grouped peer collection when installed).
  const uscSource = sources.find(s => s.id === 'usc');
  const uscChildren: Array<{ label: string; bytes: number; href?: string }> = [];
  for (const t of storage.usc || []) {
    const nm = uscNames.get(t.title);
    uscChildren.push({
      label: nm ? `Title ${t.title} — ${nm}` : `Title ${t.title}`,
      bytes: Math.max(0, t.bytes || 0),
      href: `#/usc/${t.title}/`,
    });
  }
  uscChildren.sort((a, b) => b.bytes - a.bytes);
  const uscBytes = uscChildren.length > 0
    ? uscChildren.reduce((sum, c) => sum + c.bytes, 0)
    : (uscSource?.status?.installed ? Math.max(0, uscSource.status.bytes || 0) : 0);
  if (uscBytes > 0 || uscChildren.length > 0) {
    rawGroups.push({
      id: 'usc',
      label: 'United States Code',
      bytes: uscBytes,
      hue: 'usc',
      countLabel: uscChildren.length > 0 ? plural(uscChildren.length, 'title') : 'Installed',
      children: uscChildren,
    });
  }

  // Peer single-store federal collections.
  for (const s of sources) {
    if (s.id === 'cfr' || s.id === 'usc') continue;
    const bytes = s.status?.installed ? Math.max(0, s.status.bytes || 0) : 0;
    if (bytes <= 0) continue;
    const docs = s.status?.documents;
    const countLabel = docs && docs > 0
      ? `${docs.toLocaleString()} ${docs === 1 ? 'doc' : 'docs'}`
      : 'Single archive';
    rawGroups.push({
      id: s.id,
      label: s.label,
      bytes,
      hue: SOURCE_HUE_MAP[s.id] || 'cross',
      countLabel,
      children: [],
    });
  }

  // Temporary download files.
  if (storage.temp_bytes > 0) {
    rawGroups.push({
      id: 'temp',
      label: 'Temporary download files',
      bytes: storage.temp_bytes,
      hue: 'temp',
      countLabel: plural(storage.temp_files || 1, 'file'),
      children: [],
    });
  }

  rawGroups.sort((a, b) => b.bytes - a.bytes);
  const totalBytes = rawGroups.reduce((sum, g) => sum + g.bytes, 0);
  const collectionCount = rawGroups.filter(g => g.id !== 'temp').length;

  const groups: StorageGroupItem[] = rawGroups.map((g) => {
    const pct = totalBytes > 0 ? (g.bytes / totalBytes) * 100 : 0;
    const maxChild = g.children.reduce((m, c) => Math.max(m, c.bytes), 0);
    return {
      id: g.id,
      label: g.label,
      bytes: g.bytes,
      pct,
      pctLabel: formatSharePct(pct),
      hue: g.hue,
      countLabel: g.countLabel,
      children: g.children.map(c => ({
        ...c,
        shareWithinGroup: maxChild > 0 ? c.bytes / maxChild : 0,
      })),
    };
  });

  return { totalBytes, collectionCount, groups };
}

function spotlightText(g: StorageGroupItem): string {
  const sz = fmtBytes(g.bytes) || '0 KB';
  return `${g.label}: ${sz} (${g.pctLabel} of total)`;
}

export function storageMeterHtml(
  breakdown: StorageBreakdown,
  expandedGroups: ReadonlySet<string>,
): string {
  const defaultSpotlight = breakdown.totalBytes > 0
    ? 'Hover or focus a bar segment or framework to inspect its share.'
    : 'No federal frameworks are downloaded on this computer yet.';

  const barHtml = breakdown.totalBytes > 0
    ? `<div class="storage-bar" role="group" aria-label="Storage distribution across frameworks">
        ${breakdown.groups.map((g, i) => {
          const flexWeight = Math.max(g.pct, 2.2).toFixed(2);
          const sz = fmtBytes(g.bytes) || '0 KB';
          const delay = Math.min(i * 45, 240);
          return `<button type="button" class="storage-seg" data-storage-seg="${escapeHtml(g.id)}" data-storage-group="${escapeHtml(g.id)}" data-storage-spotlight="${escapeHtml(spotlightText(g))}" data-storage-hue="${g.hue}" style="flex:${flexWeight} 1 0%;--seg-delay:${delay}ms" aria-label="${escapeHtml(`${g.label}: ${sz} (${g.pctLabel})`)}"></button>`;
        }).join('')}
      </div>`
    : '';

  const rowsHtml = breakdown.groups.map((g) => {
    const sz = fmtBytes(g.bytes) || '0 KB';
    const spot = escapeHtml(spotlightText(g));
    if (g.children.length > 0) {
      const open = expandedGroups.has(g.id);
      return `<div class="storage-group" data-storage-group-wrap="${escapeHtml(g.id)}">
          <button type="button" class="storage-row storage-row-btn" id="storage-row-${escapeHtml(g.id)}" data-storage-toggle="${escapeHtml(g.id)}" data-storage-group="${escapeHtml(g.id)}" data-storage-spotlight="${spot}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="storage-drawer-${escapeHtml(g.id)}">
            <span class="storage-swatch" data-storage-hue="${g.hue}" aria-hidden="true"></span>
            <span class="storage-name">${escapeHtml(g.label)}</span>
            <span class="storage-count">${escapeHtml(g.countLabel)}</span>
            <span class="storage-pct">${escapeHtml(g.pctLabel)}</span>
            <span class="storage-bytes">${escapeHtml(sz)}</span>
            ${icon('chevronRight', 'storage-chev')}
          </button>
          <div class="storage-drawer${open ? ' is-open' : ''}" id="storage-drawer-${escapeHtml(g.id)}"${open ? '' : ' inert'}>
            <div class="storage-drawer-inner">
              <ul class="storage-children" role="list">
                ${g.children.map((c) => {
                  const childSz = fmtBytes(c.bytes) || '0 KB';
                  const labelHtml = c.href
                    ? `<a class="storage-child-link" href="${escapeHtml(c.href)}">${escapeHtml(c.label)}</a>`
                    : `<span class="storage-child-label">${escapeHtml(c.label)}</span>`;
                  return `<li class="storage-child">
                    <span class="storage-child-main">
                      ${labelHtml}
                      <span class="storage-child-track" aria-hidden="true"><span class="storage-child-bar" data-storage-hue="${g.hue}" style="transform:scaleX(${c.shareWithinGroup.toFixed(3)})"></span></span>
                    </span>
                    <span class="storage-child-bytes">${escapeHtml(childSz)}</span>
                  </li>`;
                }).join('')}
              </ul>
            </div>
          </div>
        </div>`;
    }

    return `<div class="storage-row" id="storage-row-${escapeHtml(g.id)}" tabindex="0" data-storage-group="${escapeHtml(g.id)}" data-storage-spotlight="${spot}">
        <span class="storage-swatch" data-storage-hue="${g.hue}" aria-hidden="true"></span>
        <span class="storage-name">${escapeHtml(g.label)}</span>
        <span class="storage-count">${escapeHtml(g.countLabel)}</span>
        <span class="storage-pct">${escapeHtml(g.pctLabel)}</span>
        <span class="storage-bytes">${escapeHtml(sz)}</span>
        <span class="storage-chev-spacer" aria-hidden="true"></span>
      </div>`;
  }).join('');

  return `<div class="storage-map" id="ds-storage-map">
      <div class="storage-hero-block">
        <div class="ds-storage-hero">
          <span class="ds-storage-val">${escapeHtml(fmtBytes(breakdown.totalBytes) || '0 KB')}</span>
          <span class="ds-storage-sub">${breakdown.collectionCount ? `across ${plural(breakdown.collectionCount, 'framework')}` : 'on this computer'}</span>
        </div>
        <p class="storage-spotlight" id="ds-storage-spotlight" data-default-spotlight="${escapeHtml(defaultSpotlight)}">${escapeHtml(defaultSpotlight)}</p>
      </div>
      ${barHtml}
      ${rowsHtml ? `<div class="storage-list" role="region" aria-label="Storage breakdown by framework">${rowsHtml}</div>` : ''}
    </div>`;
}

export function setActiveStorageGroup(mapEl: HTMLElement | null, groupId: string | null): void {
  if (!mapEl) return;
  const spotEl = mapEl.querySelector<HTMLElement>('#ds-storage-spotlight');
  if (!groupId) {
    delete mapEl.dataset.activeGroup;
    if (spotEl) spotEl.textContent = spotEl.dataset.defaultSpotlight || '';
    return;
  }
  mapEl.dataset.activeGroup = groupId;
  if (spotEl) {
    const src = mapEl.querySelector<HTMLElement>(`[data-storage-group="${CSS.escape(groupId)}"][data-storage-spotlight]`);
    spotEl.textContent = src?.dataset.storageSpotlight || spotEl.dataset.defaultSpotlight || '';
  }
}
