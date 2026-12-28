import { CorpusSummary, InstalledFrameworks, RefTier } from '../state';
import { corpusHashFor, deskLabel } from '../components/corpora';

export const RECENT_FW_STORAGE_KEY = 'fw.recentFrameworks';
export const COLLAPSE_THRESHOLD = 5;

export interface SwitcherItem {
  key: string;
  code: string;
  name: string;
  meta: string;
  refTier: RefTier;
  href: string;
  cfrTitle?: number;
  isCurrent: boolean;
  installed: boolean;
  searchHay: string;
}

export interface SwitcherGroup {
  id: string;
  label: string;
  refTier: RefTier;
  items: SwitcherItem[];
  collapsible: boolean;
  expanded: boolean;
}

export function pushRecentFramework(list: string[], key: string, max = 4): string[] {
  const clean = key.trim();
  if (!clean) return list.slice(0, max);
  const next = [clean, ...list.filter(item => item && item !== clean)];
  return next.slice(0, max);
}

export function activeFrameworkKey(opts: {
  route: string;
  query?: string;
  currentTitle: number;
  currentUscTitle: number | null;
  activeCorpus: CorpusSummary | null;
  noTitles: boolean;
}): string | null {
  const p = (opts.route || '/').split('?')[0] || '/';
  const rawQuery = opts.query !== undefined ? opts.query : ((opts.route || '').split('?')[1] || '');
  const params = new URLSearchParams(rawQuery);

  if (/^\/constitution(?:\/|$)/.test(p)) return 'const';
  if (/^\/law\/[^/]+/.test(p)) return 'plaw';
  if (/^\/news\/agenda(?:\/|$)/.test(p) || (p.startsWith('/news') && params.get('cat') === 'agenda')) return 'agenda';
  if (p.startsWith('/news') || p.startsWith('/corpus/federal-register/')) return 'fr';

  const uscMatch = /^\/usc\/(\d+)(?:\/|$)/.exec(p);
  if (uscMatch) {
    const num = opts.currentUscTitle || parseInt(uscMatch[1]!, 10);
    return num > 0 ? `usc:${num}` : null;
  }

  const titleMatch = /^\/title\/(\d+)(?:\/|$)/.exec(p);
  if (titleMatch) {
    const num = parseInt(titleMatch[1]!, 10);
    return num > 0 ? `cfr:${num}` : null;
  }
  if (/^\/(?:part|section)\//.test(p) && !opts.noTitles && opts.currentTitle > 0) {
    return `cfr:${opts.currentTitle}`;
  }

  if (p.startsWith('/corpus/') && opts.activeCorpus) {
    if (opts.activeCorpus.tier === 'federal-register') return 'fr';
    return `corpus:${opts.activeCorpus.corpus_id}`;
  }
  return null;
}

function makeHaystack(groupLabel: string, code: string, name: string, agencies: string[], desk?: string): string {
  const topic = desk && desk !== 'all' ? deskLabel(desk) : '';
  return `${groupLabel} ${code} ${name} ${agencies.join(' ')} ${topic}`.toLowerCase();
}

export function buildSwitcherGroups(opts: {
  corpora: CorpusSummary[];
  installedFrameworks: InstalledFrameworks;
  installedUscCount: number;
  activeKey: string | null;
  recentKeys: string[];
  expandedMap: Record<string, boolean>;
  query: string;
}): SwitcherGroup[] {
  const tokens = (opts.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const baseGroups: Array<{ id: string; label: string; refTier: RefTier; items: SwitcherItem[] }> = [];

  // 1. U.S. Constitution (only when installed)
  const constEntry = opts.corpora.find(c => c.tier === 'federal-constitution');
  if (opts.installedFrameworks.constitution || constEntry?.installed === true) {
    const code = 'U.S. Const.';
    const name = 'Constitution of the United States';
    const key = 'const';
    baseGroups.push({
      id: 'const',
      label: 'U.S. Constitution',
      refTier: 'const',
      items: [{
        key,
        code,
        name,
        meta: '',
        refTier: 'const',
        href: '#/constitution/',
        isCurrent: opts.activeKey === key,
        installed: true,
        searchHay: makeHaystack('U.S. Constitution constitution supreme law', code, name, []),
      }],
    });
  }

  // 2. U.S. Code (installed titles only once any U.S.C. title is installed; fallback reference stubs when 0 installed)
  const allUsc = opts.corpora.filter(c => c.tier === 'federal-statute');
  const hasInstalledUsc = opts.installedUscCount > 0 || allUsc.some(c => c.installed !== false);
  const uscSource = hasInstalledUsc ? allUsc.filter(c => c.installed !== false) : allUsc;
  uscSource.sort((a, b) => {
    const an = a.title_num ?? (parseInt(a.code, 10) || 999);
    const bn = b.title_num ?? (parseInt(b.code, 10) || 999);
    return an - bn;
  });
  if (uscSource.length) {
    baseGroups.push({
      id: 'usc',
      label: 'U.S. Code',
      refTier: 'usc',
      items: uscSource.map(c => {
        const installed = c.installed !== false;
        const code = installed ? c.code : (c.code.split('§§')[0] ?? c.code).trim();
        const key = installed && c.title_num ? `usc:${c.title_num}` : `corpus:${c.corpus_id}`;
        return {
          key,
          code,
          name: c.name,
          meta: installed ? '' : 'Reference',
          refTier: 'usc',
          href: corpusHashFor(c),
          isCurrent: opts.activeKey === key,
          installed,
          searchHay: makeHaystack('U.S. Code USC statute statutory', code, c.name, c.agencies || [], c.desk),
        };
      }),
    });
  }

  // 3. Public Laws (only when installed)
  if (opts.installedFrameworks.plaw) {
    const key = 'plaw';
    const code = 'Pub. L.';
    const name = 'Public Laws (Statutes at Large)';
    baseGroups.push({
      id: 'plaw',
      label: 'Public Laws',
      refTier: 'usc',
      items: [{
        key,
        code,
        name,
        meta: '',
        refTier: 'usc',
        href: '#/library/plaw',
        isCurrent: opts.activeKey === key,
        installed: true,
        searchHay: makeHaystack('Public Laws Statutes at Large Congress', code, name, ['U.S. Congress']),
      }],
    });
  }

  // 4. Code of Federal Regulations (installed titles only, sorted numerically)
  const cfrSource = opts.corpora
    .filter(c => c.tier === 'federal-reg' && c.installed !== false)
    .sort((a, b) => (a.title_num ?? 0) - (b.title_num ?? 0));
  if (cfrSource.length) {
    baseGroups.push({
      id: 'cfr',
      label: 'Code of Federal Regulations',
      refTier: 'cfr',
      items: cfrSource.map(c => {
        const key = `cfr:${c.title_num ?? c.code}`;
        const code = `${c.code} CFR`;
        const meta = c.partial ? 'Partial' : (c.agencies?.[0] || '');
        return {
          key,
          code,
          name: c.name,
          meta,
          refTier: 'cfr',
          href: corpusHashFor(c),
          cfrTitle: c.title_num,
          isCurrent: opts.activeKey === key,
          installed: true,
          searchHay: makeHaystack('Code of Federal Regulations CFR rules', code, c.name, c.agencies || [], c.desk),
        };
      }),
    });
  }

  // 5. Federal Register (+ Unified Agenda when installed)
  const frItems: SwitcherItem[] = [{
    key: 'fr',
    code: 'FR',
    name: 'Federal Register',
    meta: '',
    refTier: 'fr',
    href: '#/news',
    isCurrent: opts.activeKey === 'fr',
    installed: true,
    searchHay: makeHaystack('Federal Register FR rulemaking newsroom notices proposed final rules', 'FR', 'Federal Register', ['OFR', 'Federal Agencies']),
  }];
  if (opts.installedFrameworks.agenda) {
    frItems.push({
      key: 'agenda',
      code: 'Agenda',
      name: 'Unified Agenda',
      meta: '',
      refTier: 'fr',
      href: '#/news?cat=agenda',
      isCurrent: opts.activeKey === 'agenda',
      installed: true,
      searchHay: makeHaystack('Unified Agenda RIN regulatory plan reginfo', 'Agenda', 'Unified Agenda', ['OMB', 'OIRA']),
    });
  }
  baseGroups.push({
    id: 'fr',
    label: 'Federal Register',
    refTier: 'fr',
    items: frItems,
  });

  // Apply multi-token filtering
  const filteredGroups = baseGroups
    .map(g => ({
      ...g,
      items: tokens.length ? g.items.filter(item => tokens.every(t => item.searchHay.includes(t))) : g.items,
    }))
    .filter(g => g.items.length > 0);

  const totalItems = filteredGroups.reduce((sum, g) => sum + g.items.length, 0);
  const result: SwitcherGroup[] = [];

  // Prepend Recent section when unfiltered and the catalog is large enough to benefit
  if (tokens.length === 0 && totalItems > COLLAPSE_THRESHOLD) {
    const installedByKey = new Map<string, SwitcherItem>();
    for (const g of filteredGroups) {
      for (const item of g.items) {
        if (item.installed && !installedByKey.has(item.key)) installedByKey.set(item.key, item);
      }
    }
    const candidateKeys: string[] = [];
    for (const k of [...(opts.activeKey ? [opts.activeKey] : []), ...opts.recentKeys]) {
      if (k && !candidateKeys.includes(k)) candidateKeys.push(k);
    }
    const recentItems = candidateKeys
      .map(k => installedByKey.get(k))
      .filter((item): item is SwitcherItem => Boolean(item))
      .slice(0, 3);
    if (recentItems.length) {
      result.push({
        id: 'recent',
        label: 'Recent',
        refTier: 'local',
        items: recentItems,
        collapsible: false,
        expanded: true,
      });
    }
  }

  for (const g of filteredGroups) {
    const collapsible = g.items.length > 1;
    const expanded = !collapsible || tokens.length > 0
      ? true
      : (opts.expandedMap[g.id] ?? (g.items.length <= COLLAPSE_THRESHOLD));
    result.push({
      ...g,
      collapsible,
      expanded,
    });
  }

  return result;
}
