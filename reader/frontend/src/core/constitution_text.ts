import type { ConstitutionOutlineItem } from '../state';

// Pure helpers for the U.S. Constitution (names, Bluebook citations, grouping, clause
// splitting). No DOM and no fetches, so the Node unit tests import them directly.

const ARTICLE_NAMES: Record<number, string> = {
  1: 'The Legislative Branch',
  2: 'The Executive Branch',
  3: 'The Judicial Branch',
  4: 'The States',
  5: 'Amending the Constitution',
  6: 'Debts, Supremacy and Oaths',
  7: 'Ratification',
};

const SECTION_NAMES: Record<string, string> = {
  'art1-s1': 'Legislative powers vested in Congress',
  'art1-s2': 'The House of Representatives',
  'art1-s3': 'The Senate',
  'art1-s4': 'Elections and meetings of Congress',
  'art1-s5': 'Rules and proceedings of each House',
  'art1-s6': 'Pay, privileges and limits on other offices',
  'art1-s7': 'How bills become law',
  'art1-s8': 'Powers of Congress',
  'art1-s9': 'Limits on Congress',
  'art1-s10': 'Limits on the States',
  'art2-s1': 'The President and Vice President',
  'art2-s2': 'Powers of the President',
  'art2-s3': 'Duties of the President',
  'art2-s4': 'Impeachment',
  'art3-s1': 'The federal courts',
  'art3-s2': 'Judicial power and jurisdiction',
  'art3-s3': 'Treason',
  'art4-s1': 'Full faith and credit',
  'art4-s2': 'Privileges and immunities; extradition',
  'art4-s3': 'New States and federal property',
  'art4-s4': 'A republican form of government',
  'amdt13-s1': 'Slavery and involuntary servitude abolished',
  'amdt13-s2': 'Congress’s power to enforce',
  'amdt14-s1': 'Citizenship, privileges or immunities, due process, and equal protection',
  'amdt14-s2': 'Apportionment of Representatives',
  'amdt14-s3': 'Disqualification for insurrection or rebellion',
  'amdt14-s4': 'Validity of the public debt',
  'amdt14-s5': 'Congress’s power to enforce',
  'amdt15-s1': 'Voting rights regardless of race or color',
  'amdt15-s2': 'Congress’s power to enforce',
  'amdt18-s1': 'Prohibition of intoxicating liquors',
  'amdt18-s2': 'Concurrent enforcement power',
  'amdt18-s3': 'Ratification time limit',
  'amdt20-s1': 'Beginning of presidential and congressional terms',
  'amdt20-s2': 'Annual meeting of Congress',
  'amdt20-s3': 'Succession if President-elect dies or fails to qualify',
  'amdt20-s4': 'Contingency if a candidate dies during House or Senate selection',
  'amdt20-s5': 'Effective date',
  'amdt20-s6': 'Ratification time limit',
  'amdt21-s1': 'Repeal of the Eighteenth Amendment',
  'amdt21-s2': 'State control of alcohol importation',
  'amdt21-s3': 'Ratification by State conventions',
  'amdt22-s1': 'Two-term limit for the President',
  'amdt22-s2': 'Ratification time limit',
  'amdt23-s1': 'Presidential electors for the District of Columbia',
  'amdt23-s2': 'Congress’s power to enforce',
  'amdt24-s1': 'No poll tax in federal elections',
  'amdt24-s2': 'Congress’s power to enforce',
  'amdt25-s1': 'Vice President becomes President upon vacancy',
  'amdt25-s2': 'Filling a vacancy in the Vice Presidency',
  'amdt25-s3': 'Voluntary transfer of presidential powers',
  'amdt25-s4': 'Involuntary determination of presidential inability',
  'amdt26-s1': 'Voting age of eighteen',
  'amdt26-s2': 'Congress’s power to enforce',
};

const AMENDMENT_NAMES: Record<number, string> = {
  1: 'Freedom of religion, speech, press, assembly and petition',
  2: 'Right to keep and bear arms',
  3: 'Quartering of soldiers',
  4: 'Searches and seizures',
  5: 'Grand jury, double jeopardy, self-incrimination, due process, takings',
  6: 'Rights in criminal prosecutions',
  7: 'Jury trial in civil cases',
  8: 'Bail, fines and punishments',
  9: 'Rights kept by the people',
  10: 'Powers reserved to the States and the people',
  11: 'Suits against States',
  12: 'Electing the President and Vice President',
  13: 'Abolition of slavery',
  14: 'Citizenship, due process and equal protection',
  15: 'Voting rights regardless of race',
  16: 'Income tax',
  17: 'Direct election of Senators',
  18: 'Prohibition of alcohol',
  19: 'Women’s right to vote',
  20: 'Terms of office and succession',
  21: 'Repeal of Prohibition',
  22: 'Two-term limit for the President',
  23: 'Presidential electors for the District of Columbia',
  24: 'No poll tax in federal elections',
  25: 'Presidential disability and succession',
  26: 'Voting age of eighteen',
  27: 'Changes to Congress’s pay',
};

export function toRoman(n: number): string {
  let out = '';
  for (const [v, r] of [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as Array<[number, string]>) {
    while (n >= v) { out += r; n -= v; }
  }
  return out;
}

export const articleName = (n: number): string => ARTICLE_NAMES[n] || '';
export const amendmentName = (n: number): string => AMENDMENT_NAMES[n] || '';

/** A plain-English heading for a unit: "Powers of Congress", "Citizenship, due process…". */
export function constUnitName(u: Pick<ConstitutionOutlineItem, 'id' | 'kind' | 'article' | 'amendment'>): string {
  if (u.kind === 'preamble') return 'Purposes of the Constitution';
  const section = SECTION_NAMES[u.id];
  if (section) return section;
  if (u.amendment) return amendmentName(u.amendment);
  if (u.article) return articleName(u.article);
  return '';
}

/** Bluebook form: "U.S. Const. art. I, § 8", "U.S. Const. amend. XIV, § 1", "U.S. Const. pmbl.". */
export function constCitation(label: string): string {
  const l = (label || '').trim();
  if (/^preamble$/i.test(l)) return 'U.S. Const. pmbl.';
  const out = l.replace(/^Art\.\s*/i, 'art. ').replace(/^Amdt\.\s*/i, 'amend. ');
  return `U.S. Const. ${out}`;
}

export interface ConstGroup {
  key: string;
  label: string;
  name: string;
  units: ConstitutionOutlineItem[];
}

/** The outline grouped the way the document reads: Preamble, Articles I–VII, Amendments I–XXVII. */
export function constGroups(outline: ConstitutionOutlineItem[]): { preamble: ConstGroup | null; articles: ConstGroup[]; amendments: ConstGroup[] } {
  let preamble: ConstGroup | null = null;
  const articles = new Map<number, ConstGroup>();
  const amendments = new Map<number, ConstGroup>();
  for (const u of outline) {
    if (u.kind === 'preamble') {
      preamble = { key: 'preamble', label: 'Preamble', name: constUnitName(u), units: [u] };
    } else if (u.amendment) {
      const g = amendments.get(u.amendment) || { key: `amdt${u.amendment}`, label: `Amendment ${toRoman(u.amendment)}`, name: amendmentName(u.amendment), units: [] };
      g.units.push(u);
      amendments.set(u.amendment, g);
    } else if (u.article) {
      const g = articles.get(u.article) || { key: `art${u.article}`, label: `Article ${toRoman(u.article)}`, name: articleName(u.article), units: [] };
      g.units.push(u);
      articles.set(u.article, g);
    }
  }
  return { preamble, articles: [...articles.values()], amendments: [...amendments.values()] };
}

/** The short form shown inside a group: "§ 8" for a section, else the unit's own label. */
export const constShortLabel = (u: ConstitutionOutlineItem): string => (u.section ? `§ ${u.section}` : u.label);

/** Split "1 The House … Year. 2 No Person …" into numbered clauses; handles short lead-ins
 *  before clause 1 (such as Art. I, § 8: "The Congress shall have Power 1 To lay…"). */
export function splitClauses(text: string): Array<{ n: number | null; text: string }> {
  const t = (text || '').trim();
  const out: Array<{ n: number | null; text: string }> = [];
  let rest: string;
  const first = /^\[?1\]?\s+(?=\S)/.exec(t);
  if (first) {
    rest = t.slice(first[0].length);
  } else {
    const lead = /^([^.;:]+?)\s+\[?1\]?\s+(?=[A-Z“"[])/.exec(t);
    if (!lead) return [{ n: null, text: t }];
    out.push({ n: null, text: lead[1]!.trim() });
    rest = t.slice(lead[0].length);
  }
  let n = 1;
  for (;;) {
    const next = new RegExp(`([.;:]|—\\s*And)\\s+\\[?${n + 1}\\]?\\s+(?=[A-Z“"[])`).exec(rest);
    if (!next) { out.push({ n, text: rest.trim() }); break; }
    out.push({ n, text: rest.slice(0, next.index + next[1]!.length).trim() });
    rest = rest.slice(next.index + next[0].length);
    n += 1;
  }
  const numbered = out.filter(c => c.n !== null).length;
  return numbered > 1 ? out : [{ n: null, text: t }];
}

/** Replace a run of GPO's `* * * * * *` omission markers (escaped text) with one quiet
 *  ellipsis carrying an accessible label, instead of a row of literal asterisks. */
export function markAsteriskElisions(html: string): string {
  return html.replace(/\*(?:\s*\*)+/g, () =>
    '<span class="reg-elide" role="img" aria-label="Text omitted">…</span>');
}

export interface ConstArticleMeta {
  key: string;
  numLabel: string;
  title: string;
  summary: string;
  article: number | null;
  defaultUnitId: string;
}

export const CONST_CHARTER_PARTS: ReadonlyArray<ConstArticleMeta> = [
  {
    key: 'preamble',
    numLabel: 'Preamble',
    title: 'Purposes of the Union',
    summary: 'Declares “We the People” as sovereign and states the six civic aims of the Constitution.',
    article: null,
    defaultUnitId: 'preamble',
  },
  {
    key: 'art1',
    numLabel: 'Article I',
    title: 'The Legislative Branch',
    summary: 'Vests lawmaking in a bicameral Congress, sets how bills become law, enumerates federal powers (§ 8), and limits federal and state action.',
    article: 1,
    defaultUnitId: 'art1-s1',
  },
  {
    key: 'art2',
    numLabel: 'Article II',
    title: 'The Executive Branch',
    summary: 'Establishes the Presidency, Electoral College selection, Commander-in-Chief and treaty/appointment powers, duties, and impeachment.',
    article: 2,
    defaultUnitId: 'art2-s1',
  },
  {
    key: 'art3',
    numLabel: 'Article III',
    title: 'The Judicial Branch',
    summary: 'Creates the Supreme Court and lower federal courts, defines life tenure and federal court jurisdiction, and defines treason.',
    article: 3,
    defaultUnitId: 'art3-s1',
  },
  {
    key: 'art4',
    numLabel: 'Article IV',
    title: 'The States',
    summary: 'Governs full faith and credit, interstate privileges and extradition, admission of new States, federal territory, and republican government.',
    article: 4,
    defaultUnitId: 'art4-s1',
  },
  {
    key: 'art5',
    numLabel: 'Article V',
    title: 'Amending the Constitution',
    summary: 'Sets the two-thirds proposal and three-fourths state ratification thresholds for constitutional amendments.',
    article: 5,
    defaultUnitId: 'art5',
  },
  {
    key: 'art6',
    numLabel: 'Article VI',
    title: 'Debts, Supremacy and Oaths',
    summary: 'Establishes the Constitution, federal laws, and treaties as supreme law of the land and bars religious tests for office.',
    article: 6,
    defaultUnitId: 'art6',
  },
  {
    key: 'art7',
    numLabel: 'Article VII',
    title: 'Ratification',
    summary: 'Provided that ratification by nine state conventions would establish the Constitution.',
    article: 7,
    defaultUnitId: 'art7',
  },
];

export const constArticleSummary = (articleNum: number): string =>
  CONST_CHARTER_PARTS.find(p => p.article === articleNum)?.summary || '';

export const CONST_SINGLE_ARTICLES_SUMMARY =
  'Sets the two-thirds proposal and three-fourths ratification rules for amendments (Art. V), federal supremacy and no religious tests for office (Art. VI), and original ratification (Art. VII).';

export interface ConstAmendmentEra {
  id: string;
  title: string;
  years: string;
  summary: string;
  numbers: ReadonlyArray<number>;
}

export const CONST_PREAMBLE_TEXT = 'We the People of the United States, in Order to form a more perfect Union, establish Justice, insure domestic Tranquility, provide for the common defence, promote the general Welfare, and secure the Blessings of Liberty to ourselves and our Posterity, do ordain and establish this Constitution for the United States of America.';

export interface ConstLandmarkClause {
  label: string;
  unitId: string;
  cite: string;
  why: string;
  clause?: number;
}

export const CONST_LANDMARK_CLAUSES: ReadonlyArray<ConstLandmarkClause> = [
  { label: 'Commerce Clause', unitId: 'art1-s8', cite: 'Art. I, § 8, cl. 3', why: 'Anchors federal regulation of interstate markets and trade.', clause: 3 },
  { label: 'Necessary & Proper', unitId: 'art1-s8', cite: 'Art. I, § 8, cl. 18', why: 'Lets Congress enact implied means to carry out its powers.', clause: 18 },
  { label: 'Habeas Corpus', unitId: 'art1-s9', cite: 'Art. I, § 9, cl. 2', why: 'Guards the right to challenge unlawful executive detention.', clause: 2 },
  { label: 'Appointments Clause', unitId: 'art2-s2', cite: 'Art. II, § 2, cl. 2', why: 'Governs how federal judges and agency officers take office.', clause: 2 },
  { label: 'Cases & Controversies', unitId: 'art3-s2', cite: 'Art. III, § 2, cl. 1', why: 'Confines federal courts to live legal disputes and standing.', clause: 1 },
  { label: 'Full Faith & Credit', unitId: 'art4-s1', cite: 'Art. IV, § 1', why: 'Binds every State to honor judgments and records of others.' },
  { label: 'Supremacy Clause', unitId: 'art6', cite: 'Art. VI, cl. 2', why: 'Makes federal law prevail whenever state law conflicts.', clause: 2 },
  { label: 'Free Speech & Religion', unitId: 'amdt1', cite: 'Amdt. I', why: 'Protects expression, press, assembly, and religious conscience.' },
  { label: 'Searches & Seizures', unitId: 'amdt4', cite: 'Amdt. IV', why: 'Requires probable cause and warrants for government searches.' },
  { label: 'Due Process & Takings', unitId: 'amdt5', cite: 'Amdt. V', why: 'Bars arbitrary deprivation and uncompensated property takings.' },
  { label: 'Equal Protection', unitId: 'amdt14-s1', cite: 'Amdt. XIV, § 1', why: 'Applies core liberties and equal treatment against the States.' },
];

const CONST_UNIT_CLAUSES: Record<string, string> = {
  'art1-s1': 'Legislative Vesting Clause — bicameral Congress',
  'art1-s2': 'House composition, qualifications, apportionment, Speaker, sole power of impeachment',
  'art1-s3': 'Senate composition, staggered classes, Vice President, impeachment trials & conviction',
  'art1-s5': 'Quorum, journal, internal rules, expulsion',
  'art1-s6': 'Compensation, Speech or Debate Clause, Incompatibility & Emoluments',
  'art1-s7': 'Origination Clause, Presentment Clause, presidential veto and two-thirds override',
  'art1-s8': 'Taxing & Spending, Commerce, Naturalization, Bankruptcy, Coinage, Patents & Copyrights, War Powers, Necessary & Proper',
  'art1-s9': 'Habeas Corpus, Bills of Attainder, Ex Post Facto Laws, Export Tax Ban, Appropriations Clause, Foreign Emoluments',
  'art1-s10': 'Contract Clause, State Import/Export Duties, Interstate Compacts',
  'art2-s1': 'Executive Vesting Clause, Electoral College, Natural-Born Citizen Qualification, Oath of Office',
  'art2-s2': 'Commander in Chief, Reprieves & Pardons, Treaties, Appointments & Recess Appointments',
  'art2-s3': 'State of the Union, Convening Congress, Receiving Ambassadors, Take Care Clause',
  'art2-s4': 'Impeachment and removal for Treason, Bribery, or other high Crimes and Misdemeanors',
  'art3-s1': 'Judicial Vesting Clause, Supreme & Inferior Courts, Life Tenure & Compensation Protection',
  'art3-s2': 'Cases & Controversies, Standing, Original & Appellate Jurisdiction, Criminal Jury Trials',
  'art3-s3': 'Definition of Treason, Two-Witness Rule, No Corruption of Blood',
  'art4-s1': 'Full Faith and Credit across States for public acts, records, and judicial proceedings',
  'art4-s2': 'Privileges and Immunities Clause, Interstate Extradition',
  'art4-s3': 'Admission of New States, Federal Property & Territorial Clause',
  'art4-s4': 'Guarantee of a Republican Form of Government, Protection Against Invasion',
  'art5': 'Two-thirds proposal by Congress or convention; three-fourths state ratification',
  'art6': 'Prior Debts, Supremacy Clause, Oaths of Office & Ban on Religious Tests',
  'art7': 'Establishment upon ratification by nine state conventions',
  'amdt1': 'Establishment Clause, Free Exercise, Free Speech, Free Press, Peaceable Assembly, Petition',
  'amdt2': 'Well-regulated Militia, Right to Keep and Bear Arms',
  'amdt4': 'Unreasonable Searches and Seizures, Warrants, Probable Cause',
  'amdt5': 'Grand Jury, Double Jeopardy, Self-Incrimination, Due Process, Takings & Just Compensation',
  'amdt6': 'Speedy & Public Trial, Impartial Jury, Notice, Confrontation, Compulsory Process, Counsel',
  'amdt7': 'Civil Jury Trials & Re-examination Clause',
  'amdt8': 'Excessive Bail, Excessive Fines, Cruel and Unusual Punishments',
  'amdt9': 'Unenumerated Rights retained by the people',
  'amdt10': 'Reserved Powers — Federalism boundary between federal and state authority',
  'amdt11': 'State Sovereign Immunity in federal court',
  'amdt12': 'Separate Electoral College ballots for President and Vice President; contingent elections',
  'amdt16': 'Federal Income Tax without apportionment among the States',
  'amdt17': 'Popular election of Senators and gubernatorial vacancy appointments',
  'amdt19': 'Women’s Suffrage',
  'amdt27': 'Congressional pay changes take effect only after an intervening House election',
};

export const constUnitClauses = (unitId: string): string => CONST_UNIT_CLAUSES[unitId] || '';

const CONST_SECTION_SHORT: Record<string, string> = {
  'amdt13-s1': 'Slavery abolished',
  'amdt13-s2': 'Enforcement',
  'amdt14-s1': 'Citizenship, due process & equal protection',
  'amdt14-s2': 'Apportionment',
  'amdt14-s3': 'Insurrection disqualification',
  'amdt14-s4': 'Public debt',
  'amdt14-s5': 'Enforcement',
  'amdt15-s1': 'Voting rights regardless of race',
  'amdt15-s2': 'Enforcement',
  'amdt18-s1': 'Prohibition of liquors',
  'amdt18-s2': 'Concurrent power',
  'amdt18-s3': 'Ratification limit',
  'amdt20-s1': 'End of terms (Jan 20 / Jan 3)',
  'amdt20-s2': 'Annual session',
  'amdt20-s3': 'President-elect succession',
  'amdt20-s4': 'Contingent election death',
  'amdt20-s5': 'Effective date',
  'amdt20-s6': 'Ratification limit',
  'amdt21-s1': 'Repeals 18th Amendment',
  'amdt21-s2': 'State liquor laws',
  'amdt21-s3': 'Convention ratification',
  'amdt22-s1': 'Two-term limit',
  'amdt22-s2': 'Ratification limit',
  'amdt23-s1': 'D.C. presidential electors',
  'amdt23-s2': 'Enforcement',
  'amdt24-s1': 'Poll-tax ban',
  'amdt24-s2': 'Enforcement',
  'amdt25-s1': 'Presidential vacancy',
  'amdt25-s2': 'Vice-presidential vacancy',
  'amdt25-s3': 'Voluntary inability',
  'amdt25-s4': 'Cabinet & VP inability declaration',
  'amdt26-s1': 'Voting age 18',
  'amdt26-s2': 'Enforcement',
};

export const constSectionShortName = (
  u: Pick<ConstitutionOutlineItem, 'id' | 'kind' | 'article' | 'amendment'>,
): string => CONST_SECTION_SHORT[u.id] || constUnitName(u);

export const constAmendmentStatusNote = (amendmentNum: number): string =>
  (amendmentNum === 18 ? 'Repealed by Amdt. XXI' : '');

export const CONST_AMENDMENT_ERAS: ReadonlyArray<ConstAmendmentEra> = [
  {
    id: 'bill-of-rights',
    title: 'The Bill of Rights',
    years: '1791',
    summary: 'Ten foundational guarantees of individual liberty—speech, religion, press, arms, searches, due process, jury trials—and reserved powers.',
    numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  },
  {
    id: 'early-structural',
    title: 'Early Structural Fixes',
    years: '1795–1804',
    summary: 'State sovereign immunity in federal courts and separate Electoral College ballots for President and Vice President.',
    numbers: [11, 12],
  },
  {
    id: 'reconstruction',
    title: 'The Reconstruction Amendments',
    years: '1865–1870',
    summary: 'Abolished slavery, defined national citizenship, applied due process and equal protection to the States, and barred racial denial of the vote.',
    numbers: [13, 14, 15],
  },
  {
    id: 'modern',
    title: 'Progressive & Modern Amendments',
    years: '1913–1992',
    summary: 'Income tax, direct Senate elections, women’s and age-18 suffrage, presidential two-term limit and disability succession, D.C. electors, poll-tax ban, Prohibition and repeal, and congressional pay.',
    numbers: [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27],
  },
];

