import { ActionProjectItem, state, TabGroupRecord } from '../state';
import { emit } from './events';
import { lsGet, lsSet, showToast } from '../dom';

// Workspace persistence and mutation engine (`localStorage` `framework_projects_v1`).

export const PROJECTS_KEY = 'framework_projects_v1';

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
  sections: p.sections.map(s => ({ tier: 'federal-reg', jurisdiction: 'US', ...s, clips: Array.isArray(s.clips) ? s.clips : [] })),
  cases: Array.isArray(p.cases) ? p.cases : [],
  projects: Array.isArray(p.projects) ? p.projects : [],
  tab_groups: Array.isArray(p.tab_groups) ? p.tab_groups : [],
});

export function loadProjects(): WorkspaceRecord[] {
  try {
    const v = JSON.parse(lsGet(PROJECTS_KEY) || '[]');
    return Array.isArray(v) ? v.filter(validProject).map(normalizeWorkspace) : [];
  } catch {
    return [];
  }
}

export function saveProjects(list: WorkspaceRecord[], { quiet = false } = {}): void {
  lsSet(PROJECTS_KEY, JSON.stringify(list));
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

export const secKey = (title: number, id: string): string => `${title}|${id}`;

export const projectsWith = (title: number, id: string): WorkspaceRecord[] =>
  loadProjects().filter(p => p.sections.some(s => s.title === title && s.id === id));

export function togglePin(projectId: string, sec: WorkspaceSectionRef): boolean {
  let pinned = false;
  const p = updateProject(projectId, (proj) => {
    const i = proj.sections.findIndex(s => s.title === sec.title && s.id === sec.id);
    if (i >= 0) proj.sections.splice(i, 1);
    else {
      proj.sections.push({ ...sec, pinned_at: nowIso(), note: '' });
      pinned = true;
    }
  });
  if (p) showToast(pinned ? `Pinned ${sec.label} to ${p.name}` : `Removed ${sec.label} from ${p.name}`);
  return pinned;
}

export const USC_TIER = 'federal-statute';

/** A U.S. Code section's workspace reference (tier `federal-statute`, so Workspaces link it to the U.S.C. reader). */
export function uscSectionRef(title: number, sec: { id: string; label?: string; heading?: string }): WorkspaceSectionRef {
  return {
    title,
    id: sec.id,
    label: (sec.label || `§ ${sec.id}`).replace(/\.\s*$/, ''),
    heading: sec.heading || '',
    tier: USC_TIER,
    jurisdiction: 'US',
  };
}

export const CONST_TIER = 'federal-constitution';

/** A unit of the Constitution as a workspace reference (title 0, tier `federal-constitution`). */
export function constSectionRef(unit: { id: string; label: string; heading?: string }): WorkspaceSectionRef {
  return { title: 0, id: unit.id, label: unit.label, heading: unit.heading || '', tier: CONST_TIER, jurisdiction: 'US' };
}

export function currentSectionRef(): WorkspaceSectionRef | null {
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
  const clippedCite = cite || `${sec.title} C.F.R. ${sec.label || '§ ' + sec.id}${para || ''}`;
  // A clip is a structured, versioned object — never a `[cite] "quote"` line inside the note —
  // so it reopens showing the exact edition it was cut from even after the corpus updates.
  const clip: ClipRecord = {
    id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    urri: urri || `reg://federal/cfr/${sec.title}/${encodeURIComponent(sec.id)}`,
    cite: clippedCite,
    excerpt: cleanQuote,
    footnotes: Array.isArray(footnotes) ? footnotes : [],
    edition: edition || sec.edition || '',
    fetched_at: fetchedAt || sec.fetched_at || '',
    source_url: sourceUrl || '',
    clipped_at: nowIso(),
  };

  updateProject(targetProj.id, (p) => {
    let item = p.sections.find(s => s.title === sec.title && s.id === sec.id);
    if (!item) {
      item = { ...sec, pinned_at: nowIso(), note: '', clips: [clip] };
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
// durable copy that survives a port change, a browser reset and a corpus re-download.

let wsSyncTimer: number | null = null;

export async function pushWorkspaces(): Promise<void> {
  try {
    const list = loadProjects();
    await fetch('/api/workspaces', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(list),
    });
  } catch {
    /* offline or no server: localStorage remains the local copy */
  }
}

export function scheduleWorkspaceSync(delayMs = 400): void {
  if (wsSyncTimer !== null) window.clearTimeout(wsSyncTimer);
  wsSyncTimer = window.setTimeout(() => { void pushWorkspaces(); }, delayMs);
}

/** On load: adopt the server's workspaces when present, otherwise push the browser's up
 *  (the one-time migration from `localStorage['framework_projects_v1']`). */
export async function hydrateWorkspaces(): Promise<void> {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) return;
    const body = await res.json() as { workspaces?: WorkspaceRecord[]; count?: number };
    const remote = Array.isArray(body.workspaces) ? body.workspaces : [];
    if (remote.length) {
      lsSet(PROJECTS_KEY, JSON.stringify(remote));
      emit('projects:changed', { quiet: true });
    } else if (loadProjects().length) {
      await pushWorkspaces();
    }
  } catch {
    /* a failed hydration leaves localStorage untouched */
  }
}
