// Pure editorial copy, landmark regulations, and practitioner search aliases
// for the Regulations (CFR) Library directory (#/library/cfr) and reader views.
import { formatUscDivisionText } from './usc_text';

export interface CfrLandmarkRegulation {
  label: string;
  cfrTitle: number;
  partId: string;
  cite: string;
  why: string;
}

export const CFR_LANDMARK_REGULATIONS: ReadonlyArray<CfrLandmarkRegulation> = [
  {
    label: 'Uniform Grant Guidance',
    cfrTitle: 2,
    partId: '200',
    cite: '2 CFR Part 200',
    why: 'Sets cost principles and audit rules for federal grants and awards.',
  },
  {
    label: 'Truth in Lending (Reg Z)',
    cfrTitle: 12,
    partId: '1026',
    cite: '12 CFR Part 1026',
    why: 'Requires clear APR, fee, and credit disclosures for consumer loans.',
  },
  {
    label: 'General Flight Rules',
    cfrTitle: 14,
    partId: '91',
    cite: '14 CFR Part 91',
    why: 'Governs civil aircraft operation, airspace, and pilot safety rules.',
  },
  {
    label: 'Export Administration',
    cfrTitle: 15,
    partId: '730',
    cite: '15 CFR Part 730',
    why: 'Controls dual-use technology exports and commercial licensing.',
  },
  {
    label: 'SEC Exchange Act Rules',
    cfrTitle: 17,
    partId: '240',
    cite: '17 CFR Part 240',
    why: 'Defines public company reporting, proxy rules, and Rule 10b-5 fraud.',
  },
  {
    label: 'FDA New Drug Approvals',
    cfrTitle: 21,
    partId: '314',
    cite: '21 CFR Part 314',
    why: 'Governs NDA and generic ANDA clinical review and drug marketing.',
  },
  {
    label: 'Income Tax Regulations',
    cfrTitle: 26,
    partId: '1',
    cite: '26 CFR Part 1',
    why: 'Implements individual, corporate, and pass-through tax rules.',
  },
  {
    label: 'OSHA General Industry',
    cfrTitle: 29,
    partId: '1910',
    cite: '29 CFR Part 1910',
    why: 'Sets workplace hazard, PPE, chemical, and machine safety standards.',
  },
  {
    label: 'EPA Hazardous Waste',
    cfrTitle: 40,
    partId: '261',
    cite: '40 CFR Part 261',
    why: 'Identifies and lists RCRA hazardous wastes for tracking and disposal.',
  },
  {
    label: 'HIPAA Privacy & Security',
    cfrTitle: 45,
    partId: '164',
    cite: '45 CFR Part 164',
    why: 'Protects electronic health information and patient privacy rights.',
  },
  {
    label: 'Federal Acquisition (FAR)',
    cfrTitle: 48,
    partId: '1',
    cite: '48 CFR Part 1',
    why: 'Establishes the core procurement rulebook for federal contracting.',
  },
  {
    label: 'HazMat Transport Table',
    cfrTitle: 49,
    partId: '172',
    cite: '49 CFR Part 172',
    why: 'Specifies shipping papers, placards, and emergency HazMat labels.',
  },
];

export function cfrLandmarkHref(lm: CfrLandmarkRegulation, installedWholeTitles: ReadonlySet<number>): string {
  const part = encodeURIComponent(lm.partId);
  return installedWholeTitles.has(lm.cfrTitle)
    ? `#/title/${lm.cfrTitle}/part/${part}`
    : `#/library/cfr/${lm.cfrTitle}/part/${part}`;
}

export const CFR_DESK_SUMMARIES: Readonly<Record<string, string>> = {
  'Workplace & Labor':
    'OSHA workplace safety, wage and hour standards, employee benefit plans (ERISA), workers’ compensation, and federal civil-service employment rules.',
  'Environment & Energy':
    'EPA air, water, chemical, and hazardous-waste rules alongside nuclear licensing, FERC electric and pipeline regulation, and mine safety.',
  Transportation:
    'FAA aviation and commercial space, federal highway and vehicle safety, Coast Guard waterways and shipping, and PHMSA hazardous-materials transport.',
  'Health, Education & Welfare':
    'FDA food, drug, biologics, and device regulation, Medicare and Medicaid, HIPAA privacy, public housing, education, and veterans’ benefits.',
  'Agriculture & Natural Resources':
    'USDA farm, food-inspection, and nutrition programs, animal health, national parks and forests, public lands, and endangered-species wildlife rules.',
  'Business, Finance & Trade':
    'Banking and consumer finance, SEC and CFTC markets, IRS tax regulations, FTC consumer protection, export controls, customs, patents, and telecommunications.',
  'Security & Foreign Affairs':
    'Homeland security, immigration and nationality, passports and arms export controls (ITAR), national defense, Treasury sanctions (OFAC), and FEMA emergency management.',
  'Government & Law':
    'Federal Register publication, OMB grant guidance, executive orders, GAO accounting, election rules, DOJ judicial administration, postal service, and the FAR.',
  Reserved:
    'Title 35 (formerly Panama Canal) is reserved in the Code of Federal Regulations.',
};

export function cfrDeskSummary(desk: string): string {
  return CFR_DESK_SUMMARIES[desk] || '';
}

export const CFR_SEARCH_ALIASES: Readonly<Record<number, string>> = {
  2: 'uniform grant guidance omb 200',
  5: 'foia civil service hatch act',
  8: 'uscis ice cbp visa asylum',
  10: 'nuclear energy reactor',
  12: 'cfpb reg z tila reg e reg x truth in lending fdic',
  14: 'far part 91 part 121 drone uas pilot aviation',
  15: 'ear export control dual-use entity list',
  16: 'coppa telemarketing antitrust warranty',
  17: '10b-5 reg s-k reg d proxy securities derivatives',
  19: 'tariff import harmonized',
  20: 'ssa social security unemployment',
  21: 'nda anda ind cgmp biologics medical device',
  22: 'itar passport visa arms export',
  24: 'fair housing section 8 mortgage',
  26: 'treasury reg income tax 401k',
  27: 'firearms alcohol tobacco explosives',
  28: 'ada fara prisons foia',
  29: 'osha 1910 1926 flsa fmla erisa nlrb ppe',
  30: 'mining coal offshore',
  31: 'ofac bsa aml kyc sanctions cfi',
  33: 'clean water wetlands ports',
  34: 'ferpa title ix pell student loan idea',
  37: 'patent trademark copyright ptab',
  38: 'gi bill disability veterans',
  40: 'rcra cercla superfund clean air npdes fifra tsca',
  42: 'medicare medicaid stark anti-kickback clia',
  45: 'hipaa privacy security rule irb common rule',
  47: 'spectrum broadband tcpa radio',
  48: 'far dfars procurement contracting',
  49: 'hazmat fmcsa dot cdl pipeline rail',
};

export function cfrTitleSearchTerms(title: number): string {
  return CFR_SEARCH_ALIASES[title] || '';
}

// --- Pure editorial display helpers for CFR Title / Part / Section readers ---

/** Strip inline tags, optional leading "Part N —" prefix, and trailing GPO periods;
 *  convert ALL-CAPS headings to editorial title case while keeping mixed case intact. */
export function cleanCfrHeading(raw: string | null | undefined, stripPartId?: string | number | null): string {
  let s = String(raw || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (stripPartId !== undefined && stripPartId !== null && String(stripPartId).trim() !== '') {
    const pid = String(stripPartId).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`^PART\\s+${pid}\\s*(?:[—–:-]+\\s*)?`, 'i'), '').trim();
  }
  s = s.replace(/\.+$/, '').trim();
  if (!s) return '';
  if (/[A-Z]/.test(s) && !/[a-z]/.test(s)) {
    return formatUscDivisionText(s);
  }
  return s;
}

/** Spelled-out eyebrow preserving exact case of CFR section/appendix identifiers (`1910.134`, `1.1a`). */
export function cfrSectionEyebrow(
  titleNum: number,
  label: string | null | undefined,
  part?: string | null,
  kind?: string | null,
): string {
  const cleanLbl = String(label || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const base = `TITLE ${titleNum}`;
  if (!cleanLbl) return part ? `${base} · PART ${part}` : base;
  if (kind === 'appendix' || /^Appendix\b/i.test(cleanLbl)) {
    const cleanPart = String(part || '').trim();
    return cleanPart ? `${base} · PART ${cleanPart} · ${cleanLbl}` : `${base} · ${cleanLbl}`;
  }
  const sec = cleanLbl.replace(/^§\s*/, '').replace(/\.+$/, '').trim();
  return sec ? `${base} · SECTION ${sec}` : base;
}

/** Editorial deck line showing CFR division trail (chapter/subchapter/part/subpart) and unit count. */
export function cfrSectionSubhead(opts: {
  titleNum: number;
  titleName?: string | null;
  part?: string | null;
  path?: ReadonlyArray<Record<string, unknown>> | null;
  unitCount?: number | null;
}): string {
  const trail: string[] = [];
  for (const node of opts.path || []) {
    const t = String(node.t || '').toLowerCase();
    if (t === 'title' || t === 'section' || t === 'appendix') continue;
    const rawL = String(node.l || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const rawD = String(node.d || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const l = cleanCfrHeading(rawL);
    const d = cleanCfrHeading(rawD);
    if (l && d && d.toLowerCase() !== l.toLowerCase()) {
      const stripped = d.toLowerCase().startsWith(l.toLowerCase())
        ? d.slice(l.length).replace(/^[\s—–:-]+/, '').trim()
        : d;
      trail.push(stripped ? `${l}: ${stripped}` : l);
    } else if (l || d) {
      trail.push(l || d);
    }
  }
  let base = trail.join(' · ');
  if (!base) {
    const parts: string[] = [];
    if (opts.titleName) parts.push(cleanCfrHeading(opts.titleName));
    if (opts.part) parts.push(`Part ${opts.part}`);
    base = parts.join(' · ');
  }
  const unitCount = Number(opts.unitCount || 0);
  const meta = unitCount >= 2 ? `${unitCount} units` : '';
  if (!base) return meta;
  return meta ? `${base} — ${meta}` : base;
}

function stripInlineTags(raw: string | null | undefined): string {
  return String(raw || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripLeadingPrefix(text: string, prefix: string): string {
  if (!text || !prefix) return text;
  const rx = new RegExp(`^${escapeRegExp(prefix)}\\s*(?:[—–:-]+\\s*)?`, 'i');
  return text.replace(rx, '').trim();
}

/** Normalize a CFR subpart / subject-group heading so duplicate labels like
 *  `Subpart C` + `Subpart C [Reserved]` or `Subparts V-Y` render cleanly. */
export function formatCfrSubpartHeader(
  rawLabel: string | null | undefined,
  rawDesc: string | null | undefined,
): { kicker: string; title: string; reserved: boolean } {
  const label = stripInlineTags(rawLabel);
  const desc = stripInlineTags(rawDesc);
  const kicker = label.replace(/([A-Za-z0-9])-([A-Za-z0-9])/g, '$1–$2');
  const reserved = /\[reserved\]/i.test(label) || /\[reserved\]/i.test(desc);

  let title = desc;
  if (label) {
    title = stripLeadingPrefix(title, label);
    title = stripLeadingPrefix(title, kicker);
  }
  title = title
    .replace(/^(?:Subparts?|Subject Group)\s+[A-Z0-9]+(?:[–-][A-Z0-9]+)?\s*(?:[—–:-]+\s*)?/i, '')
    .replace(/\[reserved\]/gi, '')
    .replace(/^[\s—–:-]+|[\s—–:-]+$/g, '')
    .trim();

  const cleaned = title ? cleanCfrHeading(title) : '';
  return {
    kicker,
    title: cleaned || (reserved ? 'Reserved' : (cleanCfrHeading(kicker) || kicker)),
    reserved,
  };
}

/** Normalize a CFR Part TOC row (section, appendix, or reserved range) for editorial display. */
export function formatCfrTocItem(node: {
  t?: string;
  id?: string | number;
  l?: string;
  d?: string;
  r?: boolean | number | null;
}): { code: string; title: string; subtitle: string; reserved: boolean; isAppendix: boolean } {
  const rawLabel = stripInlineTags(node.l);
  const rawDesc = stripInlineTags(node.d);
  const isAppendix = node.t === 'appendix' || /^Appendi(?:x|ces|xes)\b/i.test(rawLabel);
  const reserved = Boolean(node.r) || /\[reserved\]/i.test(rawLabel) || /\[reserved\]/i.test(rawDesc);

  if (isAppendix) {
    const letterMatch = /^Appendix\s+(?!to\b)([A-Z0-9-]+)\b/i.exec(rawLabel);
    const code = letterMatch
      ? `App. ${letterMatch[1]}`
      : /^Appendi(?:ces|xes)\b/i.test(rawLabel)
        ? 'Appendices'
        : 'Appendix';
    const scope = rawLabel
      .replace(/\s+of\s+Part\s+[0-9A-Za-z.-]+$/i, '')
      .replace(/([A-Za-z0-9])-([A-Za-z0-9])/g, '$1–$2')
      .trim();
    const stripped = stripLeadingPrefix(rawDesc, rawLabel);
    const cleanedTitle = cleanCfrHeading(stripped);
    const title = cleanedTitle || scope || code;
    const subtitle = scope && scope.toLowerCase() !== code.toLowerCase() && scope.toLowerCase() !== title.toLowerCase()
      ? scope
      : '';
    return { code, title, subtitle, reserved, isAppendix: true };
  }

  if (reserved) {
    const code = rawLabel.replace(/([0-9A-Za-z])-([0-9A-Za-z])/g, '$1–$2');
    let rest = stripLeadingPrefix(rawDesc, rawLabel);
    rest = rest.replace(/\[reserved\]/gi, '').replace(/^[\s—–:-]+|[\s—–:-]+$/g, '').trim();
    const cleanedRest = rest ? cleanCfrHeading(rest) : '';
    const title = cleanedRest ? `${cleanedRest} [Reserved]` : 'Reserved';
    return { code, title, subtitle: '', reserved: true, isAppendix: false };
  }

  const code = rawLabel;
  const stripped = stripLeadingPrefix(rawDesc, rawLabel);
  const title = cleanCfrHeading(stripped) || code;
  return { code, title, subtitle: '', reserved: false, isAppendix: false };
}

/** Drop exact duplicate `<aside>…</aside>` blocks from CFR front-matter HTML (e.g. repeated Source lines). */
export function dedupeCfrFrontHtml(html: string | null | undefined): string {
  const raw = String(html || '').trim();
  if (!raw) return '';
  const blocks = raw.match(/<aside\b[\s\S]*?<\/aside>/gi);
  if (!blocks || !blocks.length) return raw;
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const blk of blocks) {
    const key = blk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(blk.trim());
  }
  return kept.join('\n');
}
