import { ActionProjectItem, state, TabGroupRecord } from '../state';
import { emit } from './events';
import { lsGet, lsSet, showToast } from '../dom';
import { uscCite } from './usc_label';

// Workspace persistence and mutation engine (`localStorage` `framework_projects_v1`).
// In hosted mode the storage keys are namespaced per signed-in account (`…:acct:<id>`), so
// one browser shared by several accounts can never expose or upload another account's
// workspaces or tombstones; local mode keeps the legacy origin-wide key untouched.

export const PROJECTS_KEY = 'framework_projects_v1';

/** The localStorage key for `base`, scoped to the signed-in hosted account when there is one.
 *  Workspaces and tombstones both go through this, so every read/write is account-safe. In
 *  hosted mode even a signed-out session never touches the legacy origin-wide key. */
export function storageKey(base: string): string {
  const sid = state.hostedSession;
  if (sid?.hosted) {
    return sid.user ? `${base}:acct:${sid.user.id}` : `${base}:signed-out`;
  }
  return base;
}

export const PROJECT_HUES = ['--accent', '--ok', '--warn', '--partial', '--blue', '--ref-cross'];

export interface WorkspaceSectionRef {
  title: number;
  id: string;
  label: string;
  heading?: string;
  part?: string;
  tier?: string;
  jurisdiction?: string;
  pinned_at?: string;
  note?: string;
  edition?: string | null;
  fetched_at?: string | null;
  source_status?: string | null;
  ecfr_url?: string | null;
  clips?: ClipRecord[];
}

/** A versioned clip: the exact clause, its footnotes and the edition it was cut from. */
export interface ClipRecord {
  id: string;
  urri: string;
  cite: string;
  excerpt: string;
  footnotes: string[];
  edition: string;
  fetched_at: string;
  source_url: string;
  clipped_at: string;
}

export interface WorkspaceCaseClip {
  activity_nr: number;
  estab_name: string;
  location?: string;
  penalty_usd?: number;
  open_date?: string;
  sections?: string[];
  clipped_at: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  description?: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  sections: WorkspaceSectionRef[];
  cases?: WorkspaceCaseClip[];
  projects?: ActionProjectItem[];
  tab_groups?: TabGroupRecord[];
}

export const validProject = (p: unknown): p is WorkspaceRecord =>
  Boolean(p && typeof p === 'object' && typeof (p as WorkspaceRecord).id === 'string'
    && typeof (p as WorkspaceRecord).name === 'string' && Array.isArray((p as WorkspaceRecord).sections));

const normalizeWorkspace = (p: WorkspaceRecord): WorkspaceRecord => ({
  ...p,
  tags: Array.isArray(p.tags) ? p.tags : [],
  sections: p.sections.map(s => ({
    tier: DEFAULT_TIER, jurisdiction: 'US', ...s,
    clips: Array.isArray(s.clips) ? s.clips : [],
  })),
  cases: Array.isArray(p.cases) ? p.cases : [],
  projects: Array.isArray(p.projects) ? p.projects : [],
  tab_groups: Array.isArray(p.tab_groups) ? p.tab_groups : [],
});

export { normalizeWorkspace };

/** Merge two copies of one workspace field-by-field: the newer record's scalar fields win,
 *  sections union by (tier, title, id) with the newer copy's section winning on conflict and
 *  clips unioned by id (never `>=`-clobbered by equal timestamps). */
export function mergeWorkspaceRecords(local: WorkspaceRecord, incoming: WorkspaceRecord): WorkspaceRecord {
  const base = normalizeWorkspace(incoming);
  const sections = new Map<string, WorkspaceSectionRef>();
  for (const s of base.sections) sections.set(secKey(s.title, s.id, s.tier), s);
  for (const s of normalizeWorkspace(local).sections) {
    const key = secKey(s.title, s.id, s.tier);
    const mine = sections.get(key);
    if (!mine) { sections.set(key, s); continue; }
    const clips = new Map<string, ClipRecord>();
    for (const c of mine.clips || []) clips.set(c.id, c);
    for (const c of s.clips || []) if (!clips.has(c.id)) clips.set(c.id, c);
    mine.clips = [...clips.values()];
  }
  base.sections = [...sections.values()];
  return base;
}

export function loadProjects(): WorkspaceRecord[] {
  try {
    const v = JSON.parse(lsGet(storageKey(PROJECTS_KEY)) || '[]');
    return Array.isArray(v) ? v.filter(validProject).map(normalizeWorkspace) : [];
  } catch {
    return [];
  }
}

export function saveProjects(list: WorkspaceRecord[], { quiet = false } = {}): void {
  lsSet(storageKey(PROJECTS_KEY), JSON.stringify(list));
  emit('projects:changed', { quiet });
  scheduleWorkspaceSync();
}

export const nowIso = (): string => new Date().toISOString();

export function createProject(name: string, extra: Partial<WorkspaceRecord> = {}): WorkspaceRecord {
  const list = loadProjects();
  const p: WorkspaceRecord = {
    id: `proj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: (name || '').trim() || 'Untitled workspace',
    description: '',
    tags: [],
    created_at: nowIso(),
    updated_at: nowIso(),
    sections: [],
    projects: [],
    tab_groups: [],
    ...extra,
  };
  list.unshift(p);
  saveProjects(list);
  return p;
}

export function updateProject(
  id: string | null | undefined,
  fn: (proj: WorkspaceRecord) => void,
  opts?: { quiet?: boolean },
): WorkspaceRecord | null {
  if (!id) return null;
  const list = loadProjects();
  const p = list.find(x => x.id === id);
  if (!p) return null;
  fn(p);
  p.updated_at = nowIso();
  saveProjects(list, opts);
  return p;
}

export function addTabGroupToWorkspace(
  workspaceId: string | null | undefined,
  groupSnapshot: TabGroupRecord | null,
): WorkspaceRecord | null {
  if (!groupSnapshot) return null;
  const p = updateProject(workspaceId, (proj) => {
    if (!Array.isArray(proj.tab_groups)) proj.tab_groups = [];
    proj.tab_groups.unshift(groupSnapshot);
  });
  if (p) {
    const count = (groupSnapshot.mainTabs?.length || 0) + (groupSnapshot.splitTabs?.length || 0);
    showToast(`Saved “${groupSnapshot.name}” (${count} ${count === 1 ? 'tab' : 'tabs'}) to ${p.name}`);
  }
  return p;
}

export function projectHue(p: { id: string }): string {
  let h = 0;
  for (const ch of p.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PROJECT_HUES[h % PROJECT_HUES.length]!;
}

export const projDot = (p: { id: string }): string =>
  `<span class="proj-dot" style="--hue: var(${projectHue(p)})" aria-hidden="true"></span>`;

export const DEFAULT_TIER = 'federal-reg';

/** CFR and U.S.C. share title numbers (both have a Title 26), so a section's identity is
 *  its tier plus `(title, id)`. The key is `tier|title|id`. */
export const secKey = (title: number, id: string, tier?: string): string =>
  `${tier || DEFAULT_TIER}|${title}|${id}`;

export const parseSecKey = (key: string): { tier: string; title: number; id: string } => {
  const parts = key.split('|');
  if (parts.length < 3 || !/^\d+$/.test(parts[1] || '')) return { tier: DEFAULT_TIER, title: 0, id: '' };
  return { tier: parts[0] || DEFAULT_TIER, title: Number(parts[1]), id: parts.slice(2).join('|') };
};

export const sameSection = (a: WorkspaceSectionRef, b: WorkspaceSectionRef): boolean =>
  a.title === b.title && a.id === b.id && (a.tier || DEFAULT_TIER) === (b.tier || DEFAULT_TIER);

export const projectsWith = (title: number, id: string, tier?: string): WorkspaceRecord[] =>
  loadProjects().filter(p => p.sections.some(s =>
    s.title === title && s.id === id && (!tier || (s.tier || DEFAULT_TIER) === tier)));

export function togglePin(projectId: string, sec: WorkspaceSectionRef): boolean {
  let pinned = false;
  const p = updateProject(projectId, (proj) => {
    const i = proj.sections.findIndex(s => sameSection(s, sec));
    if (i >= 0) proj.sections.splice(i, 1);
    else {
      proj.sections.push({ ...sec, tier: sec.tier || DEFAULT_TIER, pinned_at: nowIso(), note: '' });
      pinned = true;
    }
  });
  if (p) showToast(pinned ? `Pinned ${sec.label} to ${p.name}` : `Removed ${sec.label} from ${p.name}`);
  return pinned;
}

export const USC_TIER = 'federal-statute';

/** A U.S. Code section's workspace reference (tier `federal-statute`, so Workspaces link it to the U.S.C. reader). */
export function uscSectionRef(
  title: number,
  sec: {
    id: string; label?: string; heading?: string;
    edition?: string | null; fetched_at?: string | null; source_status?: string | null;
  },
): WorkspaceSectionRef {
  return {
    title,
    id: sec.id,
    label: (sec.label || `§ ${sec.id}`).replace(/\.\s*$/, ''),
    heading: sec.heading || '',
    tier: USC_TIER,
    jurisdiction: 'US',
    edition: sec.edition ?? null,
    fetched_at: sec.fetched_at ?? null,
    source_status: sec.source_status ?? null,
  };
}

export const CONST_TIER = 'federal-constitution';
export const PLAW_TIER = 'federal-plaw';

export function workspaceTierToRefTier(tier?: string): 'const' | 'usc' | 'plaw' | 'cfr' {
  if (tier === CONST_TIER) return 'const';
  if (tier === USC_TIER) return 'usc';
  if (tier === PLAW_TIER) return 'plaw';
  return 'cfr';
}

export function refTierToWorkspaceTier(refTier?: string): string {
  if (refTier === 'const') return CONST_TIER;
  if (refTier === 'usc') return USC_TIER;
  if (refTier === 'plaw') return PLAW_TIER;
  return DEFAULT_TIER;
}

/** A unit of the Constitution as a workspace reference (title 0, tier `federal-constitution`). */
export function constSectionRef(
  unit: {
    id: string; label: string; heading?: string;
    edition?: string | null; fetched_at?: string | null; source_status?: string | null;
  },
): WorkspaceSectionRef {
  return {
    title: 0, id: unit.id, label: unit.label, heading: unit.heading || '', tier: CONST_TIER, jurisdiction: 'US',
    edition: unit.edition ?? null, fetched_at: unit.fetched_at ?? null, source_status: unit.source_status ?? null,
  };
}

/** A Public Law as a workspace reference (title = congress number, tier `federal-plaw`). */
export function plawSectionRef(
  plaw: {
    id: string; congress: number; label: string; title?: string;
    edition?: string | null; fetched_at?: string | null;
  },
): WorkspaceSectionRef {
  return {
    title: plaw.congress,
    id: plaw.id,
    label: plaw.label,
    heading: plaw.title || '',
    tier: PLAW_TIER,
    jurisdiction: 'US',
    edition: plaw.edition ?? null,
    fetched_at: plaw.fetched_at ?? null,
    source_status: 'installed',
  };
}

export function currentSectionRef(): WorkspaceSectionRef | null {
  if (!state.currentSection && !state.currentUscSection && !state.currentConstUnit && state.currentPlaw) {
    return plawSectionRef(state.currentPlaw);
  }
  if (!state.currentSection && !state.currentUscSection && state.currentConstUnit) {
    return constSectionRef(state.currentConstUnit);
  }
  if (!state.currentSection && state.currentUscSection && state.currentUscTitle) {
    return uscSectionRef(state.currentUscTitle, state.currentUscSection);
  }
  if (!state.currentSection) return null;
  return {
    title: state.currentTitle,
    id: state.currentSection.id,
    label: state.currentSection.label || `§ ${state.currentSection.id}`,
    heading: state.currentSection.section_title || state.currentSection.title_label || '',
    part: state.currentSection.part || '',
    tier: 'federal-reg',
    jurisdiction: 'US',
    edition: state.currentSection.edition ?? null,
    fetched_at: state.currentSection.fetched_at ?? null,
    source_status: state.currentSection.source_status ?? null,
    ecfr_url: state.currentSection.ecfr_url ?? null,
  };
}

export function clipToWorkspace(
  sec: WorkspaceSectionRef,
  {
    para = '', quote = '', cite = '', projectId = null,
    footnotes = [], edition = '', fetchedAt = '', urri = '', sourceUrl = '',
  }: {
    para?: string; quote?: string; cite?: string; projectId?: string | null;
    footnotes?: string[]; edition?: string; fetchedAt?: string; urri?: string; sourceUrl?: string;
  } = {},
): WorkspaceRecord | null {
  if (!sec || !sec.id) return null;
  let list = loadProjects();
  let targetProj = projectId ? list.find(x => x.id === projectId) : list[0];
  if (!targetProj) {
    targetProj = createProject('Research clips');
    list = loadProjects();
    targetProj = list.find(x => x.id === targetProj!.id) || list[0];
  }
  if (!targetProj) return null;

  const cleanQuote = String(quote || '').replace(/\s+/g, ' ').trim();
  const tier = sec.tier || DEFAULT_TIER;
  const citePrefix = tier === USC_TIER ? uscCite(sec.title) : tier === CONST_TIER ? 'U.S. Const.' : `${sec.title} C.F.R.`;
  const clippedCite = cite || (tier === PLAW_TIER
    ? `${sec.label}${para ? `, ${para}` : ''}`
    : `${citePrefix} ${sec.label || '§ ' + sec.id}${para || ''}`);
  const urriBase = tier === USC_TIER ? `reg://federal/usc/${sec.title}/${encodeURIComponent(sec.id)}`
    : tier === CONST_TIER ? `reg://federal/constitution/${encodeURIComponent(sec.id)}`
      : tier === PLAW_TIER ? `reg://federal/plaw/${encodeURIComponent(sec.id)}`
        : `reg://federal/cfr/${sec.title}/${encodeURIComponent(sec.id)}`;
  // A clip is a structured, versioned object — never a `[cite] "quote"` line inside the note —
  // so it reopens showing the exact edition it was cut from even after the corpus updates.
  const clip: ClipRecord = {
    id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    urri: urri || urriBase,
    cite: clippedCite,
    excerpt: cleanQuote,
    footnotes: Array.isArray(footnotes) ? footnotes : [],
    edition: edition || sec.edition || '',
    fetched_at: fetchedAt || sec.fetched_at || '',
    source_url: sourceUrl || '',
    clipped_at: nowIso(),
  };

  updateProject(targetProj.id, (p) => {
    let item = p.sections.find(s => sameSection(s, sec));
    if (!item) {
      item = { ...sec, tier, pinned_at: nowIso(), note: '', clips: [clip] };
      p.sections.push(item);
    } else {
      if (!Array.isArray(item.clips)) item.clips = [];
      item.clips.push(clip);
    }
  });
  showToast(`Clipped ${clippedCite} to ${targetProj.name}`);
  return targetProj;
}

export function clipCaseToWorkspace(
  clip: Omit<WorkspaceCaseClip, 'clipped_at'>,
  projectId: string | null = null,
): WorkspaceRecord | null {
  if (!clip || !clip.activity_nr) return null;
  let list = loadProjects();
  let targetProj = projectId ? list.find(x => x.id === projectId) : list[0];
  if (!targetProj) {
    targetProj = createProject('Research clips');
    list = loadProjects();
    targetProj = list.find(x => x.id === targetProj!.id) || list[0];
  }
  if (!targetProj) return null;
  updateProject(targetProj.id, (p) => {
    if (!Array.isArray(p.cases)) p.cases = [];
    const idx = p.cases.findIndex(c => c.activity_nr === clip.activity_nr);
    const rec: WorkspaceCaseClip = { ...clip, clipped_at: nowIso() };
    if (idx >= 0) p.cases[idx] = rec;
    else p.cases.unshift(rec);
  });
  showToast(`Clipped Inspection #${clip.activity_nr} to ${targetProj.name}`);
  return targetProj;
}

export function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const exportProjects = (list: WorkspaceRecord[], name = 'framework-projects.json'): void =>
  downloadJson(name, { format: 'framework-projects', version: 1, exported_at: nowIso(), projects: list });

// --- Server persistence (`GET`/`PUT` /api/workspaces) ---------------------------
// localStorage remains the offline copy the UI reads synchronously; the server store is the
// durable copy that survives a port change, a browser reset and a corpus re-download. The
// server merges per record by `updated_at`; deletions travel as explicit tombstones so a
// stale full-list save from another tab or device cannot resurrect them.

const TOMBS_KEY = 'wsTombstones:v1';

let wsSyncTimer: number | null = null;

function loadTombstones(): { id: string; deleted_at: string }[] {
  try {
    const v = JSON.parse(lsGet(storageKey(TOMBS_KEY)) || '[]');
    return Array.isArray(v) ? v.filter(t => t && typeof t.id === 'string') : [];
  } catch {
    return [];
  }
}

function saveTombstones(list: { id: string; deleted_at: string }[]): void {
  lsSet(storageKey(TOMBS_KEY), JSON.stringify(list));
}

export function rememberDeleted(id: string): void {
  const ts = loadTombstones().filter(t => t.id !== id);
  ts.push({ id, deleted_at: nowIso() });
  saveTombstones(ts);
}

export async function pushWorkspaces(): Promise<void> {
  try {
    const list = loadProjects();
    const tombstones = loadTombstones();
    const res = await fetch('/api/workspaces', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: list, deleted: tombstones.map(t => t.id) }),
    });
    if (res.ok) saveTombstones([]);
  } catch {
    /* offline or no server: localStorage remains the local copy */
  }
}

export function scheduleWorkspaceSync(delayMs = 400): void {
  if (wsSyncTimer !== null) window.clearTimeout(wsSyncTimer);
  wsSyncTimer = window.setTimeout(() => { void pushWorkspaces(); }, delayMs);
}

/** On load: reconcile the server's workspaces with the browser's per record — the newer
 *  `updated_at` wins, local tombstones win over stale server copies, and any remaining
 *  local-only edits are pushed up (the one-time migration from
 *  `localStorage['framework_projects_v1']` happens on an empty server). */
export async function hydrateWorkspaces(): Promise<void> {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) return;
    const body = await res.json() as { workspaces?: WorkspaceRecord[]; count?: number };
    const remote = Array.isArray(body.workspaces) ? body.workspaces.map(normalizeWorkspace) : [];
    const local = loadProjects();
    const tombstones = loadTombstones();
    const remoteIds = new Set(remote.map(r => r.id));
    const localById = new Map(local.map(p => [p.id, p]));
    const tombById = new Map(tombstones.map(t => [t.id, t.deleted_at]));
    const merged: WorkspaceRecord[] = [];
    const seen = new Set<string>();
    let localWins = false;
    let changed = false;
    const keepLocal = (p: WorkspaceRecord): void => {
      if (!seen.has(p.id)) { seen.add(p.id); merged.push(p); }
    };
    const keepRemote = (r: WorkspaceRecord): void => {
      if (!seen.has(r.id)) { seen.add(r.id); merged.push(r); changed = true; }
    };
    for (const r of remote) {
      const tomb = tombById.get(r.id);
      if (tomb && (r.updated_at || '') <= tomb) continue;          // a local delete beats a stale copy
      const l = localById.get(r.id);
      if (!l) { keepRemote(r); continue; }
      if ((l.updated_at || '') > (r.updated_at || '')) { keepLocal(l); localWins = true; }
      else keepRemote(r);
    }
    for (const l of local) keepLocal(l);                            // local-only edits stay and are pushed
    if (changed || localWins) {
      saveProjects(merged, { quiet: true });
      emit('projects:changed', { quiet: true });
    }
    // Tombstones are still needed only for records the server still returns and that lost to
    // the deletion here; push them so the server-side copy goes away too.
    const stillNeeded = tombstones.filter(t => remoteIds.has(t.id) && !seen.has(t.id));
    saveTombstones(stillNeeded);
    if (localWins || stillNeeded.length) await pushWorkspaces();
  } catch {
    /* a failed hydration leaves localStorage untouched */
  }
}
