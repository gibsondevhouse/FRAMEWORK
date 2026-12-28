/**
 * The integrity report (`GET /api/integrity`, `app/integrity.py`) shaped for the Settings
 * "Data integrity" tab (FT-07), plus the incomplete-title notice (FT-08).
 *
 * Pure (no DOM, no state) so it is unit-tested in `tests/unit.test.ts`. Statuses here are
 * words with their own class, never `statPill`, which stays reserved for sync state.
 */

export type IntegrityStatus = 'OK' | 'WARN' | 'FAIL' | 'INFO';

export interface IntegrityItem {
  corpus: string;
  target: string;
  check: string;
  status: IntegrityStatus;
  detail: string;
  provenance?: Record<string, string>;
}

export interface IntegrityReport {
  status: IntegrityStatus;
  summary: Partial<Record<IntegrityStatus, number>>;
  items: IntegrityItem[];
  checked_at?: string;
  online?: boolean;
}

export interface IntegrityTarget {
  target: string;
  status: IntegrityStatus;
  checks: IntegrityItem[];
  provenance: Record<string, string> | null;
}

export interface IntegrityGroup {
  corpus: string;
  label: string;
  status: IntegrityStatus;
  targets: IntegrityTarget[];
  /** False when the framework's only line is the INFO "not installed" note. */
  installed: boolean;
}

/** The authority chain's order, as the rest of the app lists frameworks. */
export const INTEGRITY_FRAMEWORKS: ReadonlyArray<[string, string]> = [
  ['constitution', 'U.S. Constitution'],
  ['usc', 'United States Code'],
  ['plaw', 'Public Laws'],
  ['cfr', 'Code of Federal Regulations'],
  ['fr', 'Federal Register'],
  ['agenda', 'Unified Agenda'],
];

const RANK: Record<IntegrityStatus, number> = { FAIL: 3, WARN: 2, OK: 1, INFO: 0 };

/** The most serious status of a set (a store with only notes reads as a note). */
export function worstStatus(statuses: IntegrityStatus[]): IntegrityStatus {
  return statuses.reduce<IntegrityStatus>((w, s) => (RANK[s] > RANK[w] ? s : w), 'INFO');
}

/** The plain word shown for a status. */
export function statusWord(s: IntegrityStatus): string {
  return { OK: 'OK', WARN: 'Check', FAIL: 'Problem', INFO: 'Note' }[s] || s;
}

/** The report grouped by framework, then by store ("title 29", "corpus", …), in report order. */
export function groupIntegrity(report: IntegrityReport | null): IntegrityGroup[] {
  const items = report?.items || [];
  const names = new Map(INTEGRITY_FRAMEWORKS);
  const order = [...INTEGRITY_FRAMEWORKS.map(([k]) => k), ...items.map(i => i.corpus).filter(c => !names.has(c))];
  const groups: IntegrityGroup[] = [];
  for (const corpus of [...new Set(order)]) {
    const mine = items.filter(i => i.corpus === corpus);
    if (!mine.length) continue;
    const targets: IntegrityTarget[] = [];
    for (const target of [...new Set(mine.map(i => i.target))]) {
      const rows = mine.filter(i => i.target === target);
      const prov = rows.find(i => i.check === 'provenance' && i.provenance);
      targets.push({
        target,
        status: worstStatus(rows.map(r => r.status)),
        checks: rows.filter(r => r !== prov),
        provenance: prov?.provenance || null,
      });
    }
    const installed = !mine.every(i => i.check === 'installed' && i.status === 'INFO');
    groups.push({ corpus, label: names.get(corpus) || corpus.toUpperCase(), status: worstStatus(mine.map(i => i.status)), targets, installed });
  }
  return groups;
}

/** "a1b2c3d4e5f6…" for a SHA-256 (the full value goes in a title attribute). */
export function shortHash(h: string | null | undefined): string {
  if (!h || h === 'unknown') return h || '';
  return h.length > 16 ? `${h.slice(0, 12)}…` : h;
}

/** Provenance rows worth showing, labelled in plain words, in a fixed order; "unknown" stays visible. */
export function provenanceRows(p: Record<string, string> | null): Array<{ key: string; label: string; value: string; hash: boolean }> {
  if (!p) return [];
  const labels: Array<[string, string]> = [
    ['edition', 'Edition'], ['release_point', 'Release point'], ['current_through', 'Current through'],
    ['source_url', 'Source'], ['fetched_at', 'Fetched'], ['built_at', 'Built'],
    ['xml_sha256', 'Source SHA-256'], ['zip_sha256', 'Download SHA-256'], ['structure_sha256', 'Structure SHA-256'],
  ];
  return labels.filter(([k]) => p[k]).map(([key, label]) => ({ key, label, value: p[key] ?? '', hash: key.endsWith('sha256') }));
}

/** FT-08: the sentence a CFR title shows when its download had sections with no text. */
export function incompleteTitleNotice(meta: { missing_sections?: number | null; missing_sample?: string[] | null } | null | undefined): string {
  const n = Number(meta?.missing_sections || 0);
  if (!n) return '';
  const sample = (meta?.missing_sample || []).slice(0, 3).map(id => `§\u00a0${id}`).join(', ');
  return `${n === 1 ? '1 section' : `${n.toLocaleString()} sections`} listed in eCFR’s table of contents had no text in this download`
    + `${sample ? ` (for example ${sample})` : ''}, so ${n === 1 ? 'it isn’t' : 'they aren’t'} in this copy.`;
}

// --- Smart triage, plain-English summaries, and one-click remediation (Verification workbench) ---

export type TargetHealth = 'healthy' | 'update' | 'repair' | 'offline_unreachable';

export interface RemediationSpec {
  key: string;
  label: string;
  url: string;
  body: Record<string, unknown> | null;
  jobTitleKey: number;
}

export interface TargetCheckRow {
  label: string;
  status: IntegrityStatus;
  text: string;
}

export interface TargetAssessment {
  corpus: string;
  frameworkLabel: string;
  target: string;
  titleNum: number | null;
  displayLabel: string;
  editionLabel: string;
  health: TargetHealth;
  headline: string;
  primaryChecks: TargetCheckRow[];
  technicalNotes: string[];
  fix: RemediationSpec | null;
  forceRebuild: RemediationSpec | null;
}

const CHECK_LABELS: Record<string, string> = {
  database: 'Local database',
  sqlite_integrity: 'Local database',
  schema: 'Database structure',
  sections: 'Section count',
  counts: 'Item count',
  section_counts: 'Section count',
  documents: 'Document count',
  laws: 'Law count',
  entries: 'Entry count',
  editions: 'Edition counts',
  completeness: 'Completeness',
  missing_leaves: 'Missing sections',
  coverage: 'Archive coverage',
  raw_sha256: 'Record checksums',
  body_sha256: 'Document checksums',
  sha256: 'Checksums',
  source_xml: 'Source XML',
  source_zip: 'Source archive',
  xml_sha256: 'Source checksum',
  upstream: 'Official edition',
  freshness: 'Freshness',
  last_update: 'Last update',
  govinfo: 'GovInfo cross-check',
  installed: 'Install state',
  staged_build: 'Staged build',
};

const REPAIR_WARN_CHECKS = new Set([
  'sections', 'documents', 'counts', 'laws', 'entries', 'editions', 'coverage', 'missing_leaves',
]);

const UPDATE_WARN_CHECKS = new Set(['upstream', 'freshness', 'last_update']);

const TECHNICAL_ONLY_CHECKS = new Set(['unknown_tags', 'duplicate_ids']);

function friendlyCheckLabel(check: string): string {
  if (CHECK_LABELS[check]) return CHECK_LABELS[check];
  const s = check.replace(/_/g, ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : check;
}

function isTechnicalOnlyNote(c: IntegrityItem): boolean {
  if (TECHNICAL_ONLY_CHECKS.has(c.check)) return true;
  if (c.status === 'INFO') {
    const d = c.detail.toLowerCase();
    if (
      d.includes('not cached on disk')
      || d.includes('built before it was recorded')
      || d.includes('no full-text bodies fetched yet')
      || d.includes('govinfo_api_key not set')
      || d.includes('no recorded hash')
      || d.includes('no hash was recorded')
      || d.includes('no publication date to cross-check')
    ) return true;
  }
  return false;
}

function isOfflineUnreachable(c: IntegrityItem): boolean {
  return (c.check === 'upstream' || c.check === 'govinfo')
    && c.status === 'WARN'
    && /couldn't reach/i.test(c.detail);
}

function friendlyDetail(c: IntegrityItem): string {
  const d = c.detail;
  if (c.check === 'database' && /:\s*ok$/i.test(d)) {
    return 'Database file is readable and passed integrity check.';
  }
  if (c.check === 'missing_leaves' && c.status === 'OK') {
    return 'All table-of-contents sections contain text.';
  }
  if (c.check === 'missing_leaves' && c.status === 'WARN') {
    const m = /^(\d+)\s+structure leaves had no XML text(?:,\s*e\.g\.\s*(.+))?/i.exec(d);
    if (m) {
      const n = Number(m[1]);
      return `${n === 1 ? '1 section' : `${n.toLocaleString()} sections`} in the table of contents had no text in this download${m[2] ? ` (for example ${m[2]})` : ''}.`;
    }
  }
  if (c.check === 'raw_sha256' && c.status === 'OK') {
    const m = /all (\d+) API records/i.exec(d);
    if (m) return `All ${Number(m[1]).toLocaleString()} records match their recorded SHA-256 checksums.`;
  }
  if (c.check === 'upstream' && c.status === 'WARN') {
    const cfrMatch = /^edition\s+(\S+),\s*eCFR has\s+(\S+)/i.exec(d);
    if (cfrMatch) return `Newer edition ${cfrMatch[2]} is available from eCFR (installed: ${cfrMatch[1]}).`;
    const uscMatch = /^release point\s+(\S+),\s*OLRC is at\s+(\S+)/i.exec(d);
    if (uscMatch) return `Newer release ${uscMatch[2]} is available from OLRC (installed: ${uscMatch[1]}).`;
    const constMatch = /^installed\s+(\S+),\s*GovInfo has\s+(\S+)/i.exec(d);
    if (constMatch) return `Newer House Manual ${constMatch[2]} is available from GovInfo (installed: ${constMatch[1]}).`;
    const agMatch = /^newest installed\s+(\S+),\s*reginfo\.gov has\s+(\S+)/i.exec(d);
    if (agMatch) return `Newer Unified Agenda edition ${agMatch[2]} is available (installed: ${agMatch[1]}).`;
  }
  if (c.check === 'upstream' && c.status === 'OK') {
    return `${d.charAt(0).toUpperCase()}${d.slice(1)}.`;
  }
  return d;
}

export function remediationForTarget(
  corpus: string,
  titleNum: number | null,
  mode: 'update' | 'repair',
): RemediationSpec | null {
  if (corpus === 'cfr' && titleNum != null) {
    return mode === 'update'
      ? { key: `cfr:${titleNum}`, label: `Update Title ${titleNum}`, url: `/api/library/${titleNum}/update`, body: null, jobTitleKey: titleNum }
      : { key: `cfr:${titleNum}`, label: `Re-download Title ${titleNum}`, url: '/api/library/download', body: { title: titleNum }, jobTitleKey: titleNum };
  }
  if (corpus === 'usc' && titleNum != null) {
    return {
      key: `usc:${titleNum}`,
      label: `${mode === 'update' ? 'Update' : 'Re-download'} Title ${titleNum}`,
      url: '/api/usc/download',
      body: { title: titleNum },
      jobTitleKey: 1000 + titleNum,
    };
  }
  if (corpus === 'fr') {
    return mode === 'update'
      ? { key: 'fr:corpus', label: 'Refresh archive', url: '/api/fr/update', body: null, jobTitleKey: 0 }
      : { key: 'fr:corpus', label: 'Rebuild archive', url: '/api/fr/build', body: {}, jobTitleKey: 0 };
  }
  if (corpus === 'constitution') {
    return mode === 'update'
      ? { key: 'constitution:corpus', label: 'Check for update', url: '/api/constitution/update', body: null, jobTitleKey: 2000 }
      : { key: 'constitution:corpus', label: 'Re-download', url: '/api/constitution/build', body: null, jobTitleKey: 2000 };
  }
  if (corpus === 'plaw') {
    return mode === 'update'
      ? { key: 'plaw:corpus', label: 'Update Public Laws', url: '/api/plaw/update', body: null, jobTitleKey: 3000 }
      : { key: 'plaw:corpus', label: 'Rebuild Public Laws', url: '/api/plaw/build', body: {}, jobTitleKey: 3000 };
  }
  if (corpus === 'agenda') {
    return mode === 'update'
      ? { key: 'agenda:corpus', label: 'Update Unified Agenda', url: '/api/agenda/update', body: null, jobTitleKey: 4000 }
      : { key: 'agenda:corpus', label: 'Rebuild Unified Agenda', url: '/api/agenda/build', body: {}, jobTitleKey: 4000 };
  }
  return null;
}

export function readerHrefForTarget(corpus: string, titleNum: number | null): string {
  if (corpus === 'cfr' && titleNum != null) return `#/title/${titleNum}/`;
  if (corpus === 'usc' && titleNum != null) return `#/usc/${titleNum}/`;
  if (corpus === 'constitution') return '#/constitution';
  if (corpus === 'plaw') return '#/library/plaw';
  if (corpus === 'agenda') return '#/news?cat=agenda';
  if (corpus === 'fr') return '#/news';
  return '#/library';
}

function editionLabelFrom(prov: Record<string, string> | null): string {
  if (!prov) return '';
  if (prov.edition && prov.edition !== 'unknown') return `Edition ${prov.edition}`;
  if (prov.release_point && prov.release_point !== 'unknown') return `Release ${prov.release_point}`;
  if (prov.window_end && prov.window_end !== 'unknown') return `Through ${prov.window_end}`;
  if (prov.current_through && prov.current_through !== 'unknown') return `Through ${prov.current_through}`;
  return '';
}

export function assessIntegrityTarget(
  corpus: string,
  frameworkLabel: string,
  t: IntegrityTarget,
  titleNames?: ReadonlyMap<number, string>,
): TargetAssessment {
  const m = /^title\s+(\d+)$/i.exec(t.target.trim());
  const titleNum = m ? Number(m[1]) : null;
  const knownName = titleNum != null ? titleNames?.get(titleNum) : '';
  const displayLabel = titleNum != null
    ? (knownName ? `Title ${titleNum} — ${knownName}` : `Title ${titleNum}`)
    : frameworkLabel;

  const primaryChecks: TargetCheckRow[] = [];
  const technicalNotes: string[] = [];
  let hasRepair = false;
  let hasUpdate = false;
  let hasOffline = false;
  let repairHeadline = '';
  let updateHeadline = '';

  for (const c of t.checks) {
    if (isTechnicalOnlyNote(c)) {
      if (c.status !== 'OK' || TECHNICAL_ONLY_CHECKS.has(c.check)) {
        technicalNotes.push(`${friendlyCheckLabel(c.check)}: ${c.detail}`);
      }
      continue;
    }
    const text = friendlyDetail(c);
    if (isOfflineUnreachable(c)) {
      hasOffline = true;
      primaryChecks.push({ label: friendlyCheckLabel(c.check), status: 'INFO', text: 'Could not reach official server right now; local copy is intact.' });
      continue;
    }
    if (c.status === 'FAIL' || (c.status === 'WARN' && REPAIR_WARN_CHECKS.has(c.check))) {
      hasRepair = true;
      if (!repairHeadline) repairHeadline = text;
      primaryChecks.push({ label: friendlyCheckLabel(c.check), status: c.status, text });
      continue;
    }
    if (c.status === 'WARN' && UPDATE_WARN_CHECKS.has(c.check)) {
      hasUpdate = true;
      if (!updateHeadline) updateHeadline = text;
      primaryChecks.push({ label: friendlyCheckLabel(c.check), status: 'WARN', text });
      continue;
    }
    primaryChecks.push({ label: friendlyCheckLabel(c.check), status: c.status, text });
  }

  let health: TargetHealth = 'healthy';
  let headline = 'Database readable and all recorded checks passed.';
  if (hasRepair) {
    health = 'repair';
    headline = repairHeadline;
  } else if (hasUpdate) {
    health = 'update';
    headline = updateHeadline;
  } else if (hasOffline) {
    health = 'offline_unreachable';
    headline = 'Local copy is intact; official source could not be reached.';
  }

  const fix = health === 'repair'
    ? remediationForTarget(corpus, titleNum, 'repair')
    : health === 'update'
      ? remediationForTarget(corpus, titleNum, 'update')
      : null;
  const forceRebuild = remediationForTarget(corpus, titleNum, 'repair');

  return {
    corpus,
    frameworkLabel,
    target: t.target,
    titleNum,
    displayLabel,
    editionLabel: editionLabelFrom(t.provenance),
    health,
    headline,
    primaryChecks,
    technicalNotes,
    fix,
    forceRebuild,
  };
}

export function mergeCorpusIntegrityReport(
  existing: IntegrityReport | null,
  partial: IntegrityReport,
  corpus: string,
): IntegrityReport {
  const kept = (existing?.items || []).filter(i => i.corpus !== corpus);
  const items = [...kept, ...(partial.items || [])];
  const summary: Partial<Record<IntegrityStatus, number>> = { OK: 0, WARN: 0, FAIL: 0, INFO: 0 };
  for (const item of items) {
    summary[item.status] = (summary[item.status] || 0) + 1;
  }
  const status: IntegrityStatus = (summary.FAIL || 0) > 0
    ? 'FAIL'
    : (summary.WARN || 0) > 0
      ? 'WARN'
      : 'OK';
  return {
    status,
    summary,
    items,
    checked_at: partial.checked_at || new Date().toISOString(),
    online: Boolean(existing?.online || partial.online),
  };
}
