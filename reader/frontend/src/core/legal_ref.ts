import { formatUscDivisionText } from './usc_text';
import { parseCfrHref } from '../views/doc_utils';

export type ParsedLegalRef =
  | { kind: 'usc'; title: number; section: string; para: string | null; installed: boolean; href: string; externalUrl: string }
  | { kind: 'const'; unitId: string; installed: boolean; href: string }
  | { kind: 'plaw'; lawId: string; unit: string | null; installed: boolean; href: string }
  | { kind: 'cfr-section'; title: number; section: string; para?: string | null; unit?: string | null }
  | { kind: 'cfr-part'; title: number; part: string }
  | { kind: 'cfr-uninstalled'; title: number; part: string | null };

type ParsedHrefTarget =
  | { kind: 'section'; title: number; section: string; para?: string | null; unit?: string | null }
  | { kind: 'part'; title: number; part: string };

function decodeSeg(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** Parse any in-app or Cornell U.S.C., Constitution, Public Law, or CFR cross-reference href. */
export function parseLegalRefHref(
  rawHref: string | null | undefined,
  opts: {
    rootTitle?: number;
    linkText?: string;
    isLocalUscClass?: boolean;
    installedUscTitles?: Iterable<number>;
    installedCfrTitles?: Iterable<number>;
    constitutionInstalled?: boolean;
  } = {},
): ParsedLegalRef | null {
  const href = (rawHref || '').trim();
  if (!href) return null;

  const installedUsc = new Set(opts.installedUscTitles || []);
  const installedCfr = opts.installedCfrTitles ? new Set(opts.installedCfrTitles) : null;

  // 1. U.S. Code (#/usc/{t}/section/{s}[/{unit}][?p=...], /usc/{t}/{s}, Cornell /uscode/text/{t}/{s}, or #/library/usc/{t})
  const hashUsc = /^#\/usc\/(\d+)\/section\/([^/?#]+)(?:\/([^/?#]+))?(?:\?([^#]*))?/.exec(href);
  const localUsc = !hashUsc ? /^\/usc\/(\d+)\/([^/?#]+)(?:\?([^#]*))?/.exec(href) : null;
  const cornellUsc = (!hashUsc && !localUsc) ? /\/uscode\/text\/(\d+)\/([^/?#]+)/i.exec(href) : null;
  const libUsc = (!hashUsc && !localUsc && !cornellUsc) ? /^#\/library\/usc\/(\d+)\/?$/.exec(href) : null;
  if (hashUsc || localUsc || cornellUsc || libUsc) {
    const m = (hashUsc || localUsc || cornellUsc || libUsc)!;
    const title = parseInt(m[1]!, 10);
    let section = '';
    if (libUsc) {
      const textMatch = /§§?\s*([0-9A-Za-z.-]+)/.exec(opts.linkText || '');
      section = textMatch ? textMatch[1]! : '';
    } else {
      section = decodeSeg(m[2]!);
    }
    const qs = hashUsc ? m[4] : localUsc ? m[3] : '';
    const para = qs ? (new URLSearchParams(qs).get('p') || null) : null;
    const installed = Boolean(hashUsc || localUsc || opts.isLocalUscClass || installedUsc.has(title));
    const appHref = section
      ? `#/usc/${title}/section/${encodeURIComponent(section)}${para ? `?p=${encodeURIComponent(para)}` : ''}`
      : `#/usc/${title}/`;
    const externalUrl = cornellUsc
      ? href
      : section
        ? `https://www.law.cornell.edu/uscode/text/${title}/${encodeURIComponent(section)}`
        : `https://www.law.cornell.edu/uscode/text/${title}`;
    return { kind: 'usc', title, section, para, installed, href: installed ? appHref : externalUrl, externalUrl };
  }

  // 2. U.S. Constitution (#/constitution/{unitId}, excluding landing and /full)
  const constM = /^#\/constitution\/([^/?#]+)/.exec(href);
  if (constM) {
    const unitId = decodeSeg(constM[1]!);
    if (unitId && unitId !== 'full') {
      return {
        kind: 'const',
        unitId,
        installed: opts.constitutionInstalled !== false,
        href,
      };
    }
    return null;
  }

  // 3. Public Laws (#/law/{id}[/{unit}])
  const plawM = /^#\/law\/([^/?#]+)(?:\/([^/?#]+))?/.exec(href);
  if (plawM) {
    const lawId = decodeSeg(plawM[1]!);
    if (lawId) {
      return {
        kind: 'plaw',
        lawId,
        unit: plawM[2] ? decodeSeg(plawM[2]) : null,
        installed: true,
        href,
      };
    }
    return null;
  }

  // 4. Uninstalled Library CFR chip (#/library/cfr/{t}[/part/{p}])
  const libCfr = /^#\/library\/cfr\/(\d+)(?:\/part\/([^/?#]+))?\/?$/.exec(href);
  if (libCfr) {
    const title = parseInt(libCfr[1]!, 10);
    const part = libCfr[2] ? decodeSeg(libCfr[2]) : null;
    if (!installedCfr || !installedCfr.has(title)) {
      return { kind: 'cfr-uninstalled', title, part };
    }
    if (part) return { kind: 'cfr-part', title, part };
    return null;
  }

  // 5. CFR sections & parts
  if (href.startsWith('#')) {
    const cfr = parseCfrHref(href, opts.rootTitle || 0) as ParsedHrefTarget | null;
    if (cfr?.kind === 'section') {
      return { kind: 'cfr-section', title: cfr.title, section: cfr.section, para: cfr.para, unit: cfr.unit };
    }
    if (cfr?.kind === 'part') {
      return { kind: 'cfr-part', title: cfr.title, part: cfr.part };
    }
  }
  return null;
}

const BARE_STATUS_HEADING_RE = /^(transferred|repealed|omitted|reserved)\.?$/i;

const NOTE_TOPIC_RANK: ReadonlyArray<string> = [
  'codification',
  'prior_provisions',
  'amendments',
  'repeal',
  'effective_date',
];

function cleanWhitespace(raw: string): string {
  return (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

function clipPreviewText(txt: string, max = 420): string {
  const s = cleanWhitespace(txt);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Enrich bare U.S.C. status headings ("Transferred", "Repealed", "Omitted", "Reserved")
 *  with the deepest chapter/subchapter subject and extract the most informative note
 *  excerpt (codification / prior provisions / amendments / source credit) for peek cards. */
export function extractUscStatusAndNotePreview(data: {
  heading?: string;
  status?: string | null;
  source_credit?: string | null;
  path?: Array<{ l?: string; d?: string }>;
  notes?: Array<{ category?: string; topic?: string; heading?: string; text?: string; html?: string }>;
}): { heading: string; noteSnippet: string } {
  const rawHeading = cleanWhitespace(data.heading || '');
  let heading = rawHeading;
  if (!heading || BARE_STATUS_HEADING_RE.test(heading)) {
    const pathDesc = [...(data.path || [])].reverse().find(p => p && (p.d || '').trim())?.d || '';
    const formattedDesc = pathDesc ? formatUscDivisionText(pathDesc) : '';
    if (heading && formattedDesc) {
      heading = `${heading.replace(/\.$/, '')} — ${formattedDesc}`;
    } else if (!heading && formattedDesc) {
      heading = formattedDesc;
    }
  }

  const notes = (data.notes || []).filter(n => n && ((n.text || '').trim() || (n.html || '').trim()));
  let chosen = notes.find(n => (n.topic || '').toLowerCase() === 'codification');
  if (!chosen) {
    for (const topic of NOTE_TOPIC_RANK) {
      chosen = notes.find(n => (n.topic || '').toLowerCase() === topic);
      if (chosen) break;
    }
  }
  if (!chosen) chosen = notes[0];

  let noteSnippet = '';
  if (chosen) {
    const rawText = (chosen.text || '').trim()
      ? (chosen.text || '')
      : (chosen.html || '').replace(/<[^>]+>/g, ' ');
    let cleaned = cleanWhitespace(rawText);
    const noteHead = cleanWhitespace(chosen.heading || '');
    if (noteHead && cleaned.toLowerCase().startsWith(noteHead.toLowerCase())) {
      cleaned = cleaned.slice(noteHead.length).replace(/^[\s.:—–-]+/, '').trim();
    }
    noteSnippet = clipPreviewText(cleaned || rawText, 420);
  }
  if (!noteSnippet && data.source_credit) {
    noteSnippet = clipPreviewText(data.source_credit, 420);
  }

  return { heading, noteSnippet };
}

export interface ParsedSplitTarget {
  kind: 'section' | 'part';
  tier: 'cfr' | 'usc' | 'const' | 'plaw';
  title: number;
  sectionId?: string;
  partId?: string;
  full?: boolean;
  unit?: string | null;
  para?: string | null;
}

/** Parse any reader provision href into a `#split-pane` target, or null for non-reader routes. */
export function parseSplitTargetFromHref(
  rawHref: string | null | undefined,
  fallbackTitle = 0,
): ParsedSplitTarget | null {
  const href = (rawHref || '').trim();
  if (!href.startsWith('#')) return null;
  const [pathPart = '', qs = ''] = href.slice(1).split('?');
  const params = new URLSearchParams(qs);
  const para = params.get('p') || null;

  // U.S. Code section: #/usc/{t}/section/{id}[/{unit}][?p=...]
  const uscM = /^\/usc\/(\d+)\/section\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathPart);
  if (uscM) {
    return {
      kind: 'section',
      tier: 'usc',
      title: parseInt(uscM[1]!, 10),
      sectionId: decodeSeg(uscM[2]!),
      unit: uscM[3] ? decodeSeg(uscM[3]) : null,
      para,
    };
  }

  // Constitution unit: #/constitution/{unitId} (map /full to preamble in split)
  const constM = /^\/constitution\/([^/]+)\/?$/.exec(pathPart);
  if (constM) {
    const rawUnit = decodeSeg(constM[1]!);
    if (!rawUnit) return null;
    return {
      kind: 'section',
      tier: 'const',
      title: 0,
      sectionId: rawUnit === 'full' ? 'preamble' : rawUnit,
    };
  }

  // Public Law: #/law/{id}[/{unit}]
  const plawM = /^\/law\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathPart);
  if (plawM) {
    const lawId = decodeSeg(plawM[1]!);
    if (!lawId) return null;
    const congress = parseInt(lawId.split('-')[0] || '', 10);
    return {
      kind: 'section',
      tier: 'plaw',
      title: Number.isFinite(congress) ? congress : 0,
      sectionId: lawId,
      unit: plawM[2] ? decodeSeg(plawM[2]) : null,
    };
  }

  // CFR part (including /full): #/title/{t}/part/{p}[/full] or #/part/{p}[/full]
  const cfrTitlePartFull = /^\/title\/(\d+)\/part\/([^/]+)\/full\/?$/.exec(pathPart);
  if (cfrTitlePartFull) {
    return {
      kind: 'part',
      tier: 'cfr',
      title: parseInt(cfrTitlePartFull[1]!, 10),
      partId: decodeSeg(cfrTitlePartFull[2]!),
      full: true,
    };
  }
  const cfrPartFull = /^\/part\/([^/]+)\/full\/?$/.exec(pathPart);
  if (cfrPartFull && fallbackTitle > 0) {
    return {
      kind: 'part',
      tier: 'cfr',
      title: fallbackTitle,
      partId: decodeSeg(cfrPartFull[1]!),
      full: true,
    };
  }

  // Standard CFR section or part
  const cfr = parseCfrHref(href, fallbackTitle);
  if (cfr?.kind === 'section') {
    return {
      kind: 'section',
      tier: 'cfr',
      title: cfr.title,
      sectionId: cfr.section,
      unit: cfr.unit,
      para: cfr.para,
    };
  }
  if (cfr?.kind === 'part') {
    return {
      kind: 'part',
      tier: 'cfr',
      title: cfr.title,
      partId: cfr.part,
      full: false,
    };
  }
  return null;
}
