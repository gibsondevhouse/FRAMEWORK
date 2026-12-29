import { isUscAppendix, uscTitleLabel } from './usc_label';

// Pure editorial metadata for the U.S. Code directory (#/library/usc): landmark
// statutes, subject-domain summaries, and plain-English title blurbs naming major acts.
// No DOM and no fetches, so Node unit tests import this directly.
// Keep "CFR" out of USC_TITLE_BLURBS so `#lib-filter` queries like "29 cfr" match strictly
// via each title's structured `cfr` array.

export interface UscLandmarkStatute {
  label: string;
  uscTitle: number;
  sectionId: string;
  cite: string;
  why: string;
}

export const USC_LANDMARK_STATUTES: ReadonlyArray<UscLandmarkStatute> = [
  {
    label: 'APA Rulemaking',
    uscTitle: 5,
    sectionId: '553',
    cite: '5 U.S.C. § 553',
    why: 'Governs agency notice-and-comment rulemaking and public participation.',
  },
  {
    label: 'FOIA & Public Records',
    uscTitle: 5,
    sectionId: '552',
    cite: '5 U.S.C. § 552',
    why: 'Requires federal agencies to disclose records upon public request.',
  },
  {
    label: 'Judicial Review (APA)',
    uscTitle: 5,
    sectionId: '706',
    cite: '5 U.S.C. § 706',
    why: 'Empowers courts to set unlawful or arbitrary agency actions aside.',
  },
  {
    label: 'Immigration & Nationality',
    uscTitle: 8,
    sectionId: '1101',
    cite: '8 U.S.C. § 1101',
    why: 'Defines visas, admission, asylum, naturalization, and citizenship.',
  },
  {
    label: 'Federal Arbitration Act',
    uscTitle: 9,
    sectionId: '2',
    cite: '9 U.S.C. § 2',
    why: 'Makes written arbitration agreements valid and enforceable in court.',
  },
  {
    label: 'Sherman Antitrust Act',
    uscTitle: 15,
    sectionId: '1',
    cite: '15 U.S.C. § 1',
    why: 'Outlaws cartels, price-fixing agreements, and monopolization.',
  },
  {
    label: 'Food, Drug & Cosmetic Act',
    uscTitle: 21,
    sectionId: '331',
    cite: '21 U.S.C. § 331',
    why: 'Anchors FDA safety review of foods, drugs, devices, and biologics.',
  },
  {
    label: 'Internal Revenue Code',
    uscTitle: 26,
    sectionId: '1',
    cite: '26 U.S.C. § 1',
    why: 'Establishes federal income, corporate, estate, and excise taxation.',
  },
  {
    label: 'Fair Labor Standards Act',
    uscTitle: 29,
    sectionId: '206',
    cite: '29 U.S.C. § 206',
    why: 'Sets federal minimum wage, overtime pay, and child-labor standards.',
  },
  {
    label: 'OSHA Workplace Safety',
    uscTitle: 29,
    sectionId: '654',
    cite: '29 U.S.C. § 654',
    why: 'Mandates hazard-free workplaces and compliance with safety standards.',
  },
  {
    label: 'Civil Rights (§ 1983)',
    uscTitle: 42,
    sectionId: '1983',
    cite: '42 U.S.C. § 1983',
    why: 'Provides a remedy for constitutional violations under color of state law.',
  },
  {
    label: 'Clean Air Act',
    uscTitle: 42,
    sectionId: '7401',
    cite: '42 U.S.C. § 7401',
    why: 'Directs national air-quality standards and emissions controls.',
  },
];

export function uscLandmarkHref(lm: UscLandmarkStatute, installedTitles: Set<number>): string {
  return installedTitles.has(lm.uscTitle)
    ? `#/usc/${lm.uscTitle}/section/${encodeURIComponent(lm.sectionId)}`
    : `#/library/usc/${lm.uscTitle}`;
}

export const USC_DESK_SUMMARIES: Record<string, string> = {
  'Labor, Health & Safety': 'Workplace standards, food and drug safety, Social Security, Medicare, civil rights, and public health statutes.',
  'Environment, Energy & Land': 'Conservation, navigable waters, clean water, mining, public lands, and national park system laws.',
  'Transportation & Space': 'Highways, railroads, maritime shipping, aviation, motor carriers, and commercial space programs.',
  'Commerce, Finance & Trade': 'Taxation, antitrust, securities, banking, bankruptcy, customs, intellectual property, and telecommunications.',
  'Government & Administration': 'Structure of Congress, the Presidency, the federal courts, administrative procedure, procurement, and elections.',
  'Defense & Security': 'Armed forces, criminal law, law enforcement, veterans’ benefits, Coast Guard, intelligence, and national defense.',
  'Agriculture, Education & People': 'Farm programs, immigration and nationality, education, foreign relations, tribal affairs, and U.S. territories.',
  'Appendices': 'Supplemental procedural rules, federal ethics statutes, reorganization plans, and compiled acts attached to core titles.',
  'Reserved': 'Title slots held vacant or eliminated after reorganization into other parts of the Code.',
};

export const uscDeskSummary = (desk: string): string => USC_DESK_SUMMARIES[desk] || '';

export const USC_TITLE_BLURBS: Record<number, string> = {
  1: 'Dictionary Act, rules of statutory construction, and enactment and format of federal laws.',
  2: 'Organization of Congress, legislative officers, lobbying disclosure, and Congressional Budget Office.',
  3: 'Presidential elections, Electoral Count Reform, Executive Office of the President, and Secret Service protection.',
  4: 'U.S. flag and seal, District of Columbia, interstate compacts, and official state oaths.',
  5: 'Administrative Procedure Act (APA), FOIA, Privacy Act, civil service, and federal agency organization.',
  6: 'Homeland Security Act, cybersecurity (CISA), FEMA emergency management, and border security agencies.',
  7: 'Farm bills, crop subsidies, SNAP nutrition assistance, pesticide rules (FIFRA), and commodity exchanges.',
  8: 'Immigration and Nationality Act (INA), visas, asylum, deportation, naturalization, and citizenship.',
  9: 'Federal Arbitration Act (FAA), enforceability of arbitration clauses, and international arbitral awards.',
  10: 'Department of Defense, Army, Navy, Air Force, Space Force, and Uniform Code of Military Justice (UCMJ).',
  11: 'Federal bankruptcy code: Chapter 7 liquidation, Chapter 11 reorganization, and Chapter 13 debt plans.',
  12: 'Federal Reserve, national banks, FDIC deposit insurance, CFPB, and Dodd-Frank financial oversight.',
  13: 'Decennial census, economic surveys, confidentiality of census responses, and Census Bureau authority.',
  14: 'Organization, maritime enforcement, search and rescue, and personnel laws of the U.S. Coast Guard.',
  15: 'Sherman and Clayton Antitrust Acts, FTC consumer protection, Securities Acts, and NIST standards.',
  16: 'Endangered Species Act, National Wildlife Refuge System, Forest Service, and hydroelectric licensing.',
  17: 'Copyright Act, fair use, music licensing, Copyright Office, and Digital Millennium Copyright Act (DMCA).',
  18: 'Federal criminal offenses, fraud, firearms, wiretapping, sentencing, and federal prisons.',
  19: 'Tariff Act, customs enforcement, trade agreements, antidumping duties, and U.S. Trade Representative.',
  20: 'Higher Education Act, student loans, Pell Grants, Title IX, IDEA special education, and ESSA.',
  21: 'Food, Drug, and Cosmetic Act (FDCA), FDA drug approvals, Controlled Substances Act, and meat inspection.',
  22: 'State Department, diplomatic immunity, foreign aid, export controls, and international organizations.',
  23: 'Federal-aid highway funding, bridge safety, highway trust fund, and motor vehicle safety grants.',
  24: 'National homes, Armed Forces Retirement Home, and federal hospital and asylum provisions.',
  25: 'Federal Indian law, tribal sovereignty, trust lands, Indian Child Welfare Act, and tribal gaming.',
  26: 'Internal Revenue Code: individual and corporate income taxes, payroll taxes, estates, and ERISA tax rules.',
  27: 'Federal Alcohol Administration Act, interstate liquor rules, and labeling of alcoholic beverages.',
  28: 'Supreme Court and federal court jurisdiction, removal, diversity, Federal Tort Claims Act, and DOJ.',
  29: 'Fair Labor Standards Act (FLSA), OSHA workplace safety, NLRA, FMLA, ADA employment, and ERISA.',
  30: 'Mine Safety and Health Act (MSHA), surface mining reclamation, and federal mineral leasing.',
  31: 'Federal budget, Treasury, False Claims Act (qui tam), Bank Secrecy Act, and anti-money laundering.',
  32: 'Organization, training, deployment, federal recognition, and pay rules for the National Guard.',
  33: 'Clean Water Act, Rivers and Harbors Act, oil pollution liability, and Army Corps waterway rules.',
  34: 'Federal law enforcement grants, DNA databases, sex-offender registry, victims’ rights, and juvenile justice.',
  35: 'Patent Act, USPTO examination, patentability, infringement remedies, and inter partes review.',
  36: 'National anthem, holidays, federal observances, patriotic societies, and Olympic Committee charter.',
  37: 'Basic pay, housing and subsistence allowances, bonuses, and travel pay for uniformed service members.',
  38: 'VA disability compensation, GI Bill education benefits, health care, home loans, and veterans’ appeals.',
  39: 'U.S. Postal Service structure, mail classes, postage rates, postal monopoly, and Postal Regulatory Commission.',
  40: 'Federal buildings, GSA property management, Davis-Bacon prevailing wages, and federal IT procurement.',
  41: 'Federal procurement policy, Contract Disputes Act, competitive bidding, and service contract standards.',
  42: 'Social Security, Medicare, Medicaid, HIPAA, Civil Rights Acts, § 1983, Clean Air Act, and CERCLA.',
  43: 'BLM public lands, Federal Land Policy and Management Act, Outer Continental Shelf, and reclamation.',
  44: 'Federal Register Act, Government Publishing Office, National Archives, and Paperwork Reduction Act.',
  45: 'Railway Labor Act, Railroad Retirement Act, federal railroad liability (FELA), and Amtrak statutes.',
  46: 'Maritime law, Jones Act, vessel inspection, merchant mariners, shipping regulations, and carriage of goods.',
  47: 'Communications Act, FCC broadcast and spectrum licensing, broadband, Section 230, and robocall limits.',
  48: 'Governance of Puerto Rico, Guam, U.S. Virgin Islands, American Samoa, and Northern Mariana Islands.',
  49: 'DOT, FAA aviation safety, FMCSA trucking, pipelines, hazardous materials transport, and FRA rail.',
  50: 'National Security Act, intelligence agencies, FISA, War Powers, sanctions (IEEPA), and Defense Production.',
  51: 'NASA organization, commercial space launch licensing, space exploration, and remote sensing law.',
  52: 'Voting Rights Act, National Voter Registration Act, Help America Vote Act, and campaign finance (FECA).',
  53: 'Reserved slot — no enacted statutes are currently assigned to Title 53.',
  54: 'National Park Service Organic Act, Historic Preservation Act, and Land and Water Conservation Fund.',
  105: 'Inspector General Act, Federal Advisory Committee Act (FACA), ethics rules, and reorganization plans.',
  111: 'Federal Rules of Bankruptcy Procedure and Official Bankruptcy Forms.',
  118: 'Federal Rules of Criminal Procedure, Classified Information Procedures Act, and sentencing rules.',
  128: 'Federal Rules of Civil and Appellate Procedure, Federal Rules of Evidence, and judicial conduct.',
  150: 'Eliminated appendix — active provisions were transferred to Title 50 and related titles.',
};

export const uscTitleSummary = (title: number): string => USC_TITLE_BLURBS[title] || '';

// --- Pure editorial display helpers for the U.S. Code reader (#/usc/...) ---

const USC_UPPER_ACRONYMS = new Set([
  'U.S.', 'U.S.C.', 'D.C.', 'FBI', 'CIA', 'NASA', 'EPA', 'OSHA', 'FDA', 'FCC', 'SEC', 'FTC',
  'IRS', 'VA', 'DOD', 'DOE', 'DHS', 'HHS', 'HUD', 'DOT', 'DOJ', 'USDA', 'GSA', 'SBA', 'FEMA',
  'NATO', 'HIV', 'AIDS', 'DNA', 'RNA', 'TVA', 'FDIC', 'NOAA', 'NIST', 'FISA', 'FLSA', 'ERISA',
  'FMLA', 'ADA', 'NLRA', 'FOIA', 'USA', 'OMB', 'OPM', 'GAO', 'FAA', 'FRA', 'DEA',
  'MA-PD', 'MA–PD', 'CHIP',
]);

const USC_LOWER_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'onto',
  'or', 'over', 'per', 'the', 'to', 'upon', 'with',
]);

const USC_ROMAN_RE = /^(?=[IVXLC])(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})(?:-[A-Z0-9]+)?$/;

function titleCaseUscWord(word: string, keepCap: boolean): string {
  const m = /^([([“"']*)(.*?)([),.;:?”"']*)$/.exec(word);
  if (!m) return word;
  const [, pre = '', core = '', post = ''] = m;
  if (!core) return word;
  const upper = core.toUpperCase();
  if (USC_UPPER_ACRONYMS.has(upper) || USC_UPPER_ACRONYMS.has(`${upper}.`)) {
    return `${pre}${core}${post}`;
  }
  if (USC_ROMAN_RE.test(core)) {
    return `${pre}${core}${post}`;
  }
  if (core.includes('-')) {
    const parts = core.split('-').map((p, idx) => titleCaseUscWord(p, keepCap || idx > 0));
    return `${pre}${parts.join('-')}${post}`;
  }
  const lower = core.toLowerCase();
  if (!keepCap && USC_LOWER_WORDS.has(lower)) {
    return `${pre}${lower}${post}`;
  }
  return `${pre}${lower.charAt(0).toUpperCase()}${lower.slice(1)}${post}`;
}

/** Convert OLRC ALL-CAPS division headings ("CHAPTER 1", "HOMELAND SECURITY ORGANIZATION")
 *  to editorial title case while leaving already mixed-case strings untouched. */
export function formatUscDivisionText(raw: string): string {
  const s = (raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  // Leave strings that already contain lowercase letters untouched (e.g. mixed-case catalog names).
  if (/[a-z]/.test(s)) return s;
  const tokens = s.split(' ');
  let capNext = true;
  return tokens.map((tok, idx) => {
    if (tok === '—' || tok === '–' || tok === '-' || tok === ':') {
      capNext = true;
      return tok;
    }
    const forceCap = idx === 0 || capNext || tok.startsWith('(') || tok.startsWith('“') || tok.startsWith('"');
    const out = titleCaseUscWord(tok, forceCap);
    capNext = /[—–:;]$/.test(tok);
    return out;
  }).join(' ');
}

/** Spelled-out eyebrow preserving exact case of statutory section letters (`103a`, `409A`). */
export function uscSectionEyebrow(titleNum: number, sectionLabel: string): string {
  const sec = (sectionLabel || '').replace(/^§\s*/, '').replace(/\.\s*$/, '').trim();
  const base = isUscAppendix(titleNum)
    ? `TITLE ${uscTitleLabel(titleNum).replace(/a$/i, '')} APPENDIX`
    : `TITLE ${uscTitleLabel(titleNum)}`;
  return sec ? `${base} · SECTION ${sec}` : base;
}

/** Editorial deck line showing division trail, positive-law status, and subsection count. */
export function uscSectionSubhead(opts: {
  titleNum: number;
  titleName?: string | null;
  path?: ReadonlyArray<{ t?: string; l?: string; d?: string }> | null;
  positiveLaw?: boolean;
  unitCount?: number;
}): string {
  const trail = (opts.path || [])
    .map(p => {
      const l = formatUscDivisionText(p.l || '');
      const d = formatUscDivisionText(p.d || '');
      return l && d ? `${l}: ${d}` : (l || d);
    })
    .filter(Boolean)
    .join(' · ');
  const base = trail || (opts.titleName ? opts.titleName.trim() : '');
  const meta: string[] = [];
  if (opts.positiveLaw) meta.push('Positive law');
  if (opts.unitCount && opts.unitCount >= 2) meta.push(`${opts.unitCount} subsections`);
  if (!base) return meta.join(' · ');
  return meta.length ? `${base} — ${meta.join(' · ')}` : base;
}

const USC_NOTE_TOPICS: Readonly<Record<string, string>> = {
  historicalAndRevision: 'Historical and Revision Notes',
  referencesInText: 'References in Text',
  effectiveDate: 'Effective Date',
  effectiveDateOfAmendment: 'Effective Date of Amendment',
  shortTitle: 'Short Title',
  shortTitleOfAmendment: 'Short Title of Amendment',
  codification: 'Codification',
  amendments: 'Amendments',
  priorProvisions: 'Prior Provisions',
  changeOfName: 'Change of Name',
  transferOfFunctions: 'Transfer of Functions',
  regulations: 'Regulations',
  miscellaneous: 'Statutory Note',
  enacting: 'Enacting Provision',
};

const USC_CATEGORY_FALLBACK: Readonly<Record<string, string>> = {
  statutory: 'Statutory Note',
  editorial: 'Editorial Note',
  executive: 'Executive Document',
};

/** Clean display heading for a U.S.C. note when OLRC leaves `heading` empty. */
export function uscNoteDisplayHeading(note: {
  category?: string | null;
  topic?: string | null;
  heading?: string | null;
}): string {
  const h = (note.heading || '').replace(/\s+/g, ' ').trim();
  if (h) return h;
  const topic = (note.topic || '').trim();
  if (topic && USC_NOTE_TOPICS[topic]) return USC_NOTE_TOPICS[topic]!;
  if (topic) {
    const words = topic.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return words.split(/\s+/).map((w, i) => titleCaseUscWord(w.toUpperCase(), i === 0)).join(' ');
  }
  const cat = (note.category || '').toLowerCase();
  return USC_CATEGORY_FALLBACK[cat] || 'Note';
}

function normHeadingCmp(s: string): string {
  return s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[.:—–-]+$/, '');
}

/** Drop a leading `<span class="usc-heading">…</span>` inside a note's `<section>` when it
 *  duplicates the ledger row's own `<h3>` heading. */
export function stripDuplicateUscNoteHeading(html: string, heading: string): string {
  const target = normHeadingCmp(heading);
  if (!target || !html) return html;
  return html.replace(
    /^(<section[^>]*>\s*)<span class="usc-heading">([\s\S]*?)<\/span>\s*/i,
    (full, prefix: string, inner: string) => (normHeadingCmp(inner) === target ? prefix : full),
  );
}
