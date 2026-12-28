import { state } from '../state';
import { getJSON } from '../api/client';
import { frameworkLandingHtml } from '../components/framework_landing';
import { shortDate, statPill } from '../components/ui';
import { LibraryCatalogData } from '../core/library_meta';
import { congressYears, fetchPlawStatus, ordinal, plawCounts, PlawStatus } from '../core/plaw';
import { isUscAppendix, uscCite } from '../core/usc_label';
import { enterView, escapeHtml, icon, skeletonHtml } from '../dom';
import { dom } from '../state_init';
import { fmt } from '../usage';
import { releaseLine, UscCatalog, UscCatalogTitle } from './library_usc';

// --- Dedicated Framework Landing Pages: #/usc/, #/law/, #/cfr/ ---
// Pure HTML builders (`uscLandingHtml`, `plawLandingHtml`, `cfrLandingHtml`) reuse
// `components/framework_landing.ts` so every framework shares the same editorial voice
// as `#/constitution/`, with zero DOM side effects on import for Node unit tests.

const USC_HISTORY_TEXT = 'First enacted as a unified codification in 1926 to replace the 1874 Revised Statutes and decades of scattered session laws, the United States Code is the official subject-matter compilation of general and permanent federal statutory law. Prepared by the Office of the Law Revision Counsel of the House of Representatives, it integrates new Public Laws as Congress amends, adds, or repeals statutory text across 54 titles.';

const USC_BRIEF_COLUMNS = [
  {
    heading: 'Who relies on it',
    items: [
      { lead: 'Courts & litigators', body: 'Applying enacted statutory mandates, remedies, jurisdiction, and definitions in federal disputes.' },
      { lead: 'Executive agencies', body: 'Grounding every rule, enforcement action, permit, and grant program in delegated statutory authority.' },
      { lead: 'Counsel & researchers', body: 'Reading current federal law by subject rather than piecing together centuries of individual enactments.' },
    ],
  },
  {
    heading: 'How it is structured',
    items: [
      { lead: '54 subject-matter titles', body: 'Broad domains from Title 1 (General Provisions) through Title 54 (National Park Service), with Title 53 reserved.' },
      { lead: 'Title-to-Section hierarchy', body: 'Organized into Subtitles, Parts, Chapters, Subchapters, and Sections (§), plus four active Title Appendices.' },
      { lead: 'Positive law vs. prima facie', body: 'Titles enacted into positive law are legal evidence of the law itself; others remain prima facie evidence backed by the Statutes at Large.' },
    ],
  },
  {
    heading: 'How to read & cite it',
    items: [
      { lead: 'Standard citations', body: 'Written title-first with the section symbol, such as 42 U.S.C. § 6921(a)(1) or 29 U.S.C. § 654.' },
      { lead: 'Statutory notes', body: 'Effective dates, transition rules, and uncodified congressional directives appear below the text and still carry the force of law.' },
      { lead: 'Source credits', body: 'Parenthetical history notes at the end of a section trace every Public Law that enacted or amended it.' },
    ],
  },
] as const;

const USC_STRUCTURE_ROWS = [
  { num: 'Titles 1–54', title: 'Subject-Matter Domains', desc: 'Top-level volumes grouping permanent federal laws by topic—tax, labor, commerce, environment, defense, and courts.' },
  { num: 'Subtitles & Ch.', title: 'Organizational Divisions', desc: 'Subtitles, Parts, Chapters, and Subchapters group related statutory programs, agencies, and remedies inside a title.' },
  { num: 'Sections (§)', title: 'Operative Provisions', desc: 'The working units of statutory law, broken down into subsections (a), paragraphs (1), subparagraphs (A), and clauses (i).' },
  { num: 'Statutory Notes', title: 'Effective Dates & Directives', desc: 'Uncodified provisions, findings, and sunset clauses printed under a section that govern how and when it operates.' },
  { num: 'Appendices', title: 'Supplemental Rules & Acts', desc: 'Four active appendix volumes (Titles 5, 11, 18, and 28) holding court rules, ethics laws, and reorganization plans.' },
] as const;

export function uscLandingHtml(cat: UscCatalog | null): string {
  const live = (cat?.titles || []).filter(t => !t.reserved);
  const main = live.filter(t => !isUscAppendix(t.title));
  const mainCount = main.length || 53;
  const installedMain = main.filter(t => Boolean(t.installed));
  const firstInstalled = [...installedMain].sort((a, b) => a.title - b.title)[0] || null;
  const relText = cat?.release ? releaseLine(cat) : '';

  const kickerLeftHtml = [
    '<span>United States Code</span>',
    relText ? `<span class="sep" aria-hidden="true">—</span><span>${escapeHtml(relText)}</span>` : '',
  ].filter(Boolean).join('');
  const kickerRightHtml = installedMain.length > 0
    ? statPill('synced', `${installedMain.length} of ${mainCount} titles installed`, { bare: true })
    : statPill('uninstalled', 'Not installed', { bare: true });

  const actionsHtml = [
    `<a class="btn btn-accent" href="#/library/usc">${icon('book')} ${installedMain.length > 0 ? 'Browse U.S. Code in Library' : 'Download titles in Library'}</a>`,
    firstInstalled ? `<a class="btn" href="#/usc/${firstInstalled.title}/">Open ${escapeHtml(uscCite(firstInstalled.title))}</a>` : '',
  ].filter(Boolean).join('');

  const orgRowsHtml = USC_STRUCTURE_ROWS.map(r => `<div class="fw-charter-row">
    <span class="fw-charter-num">${escapeHtml(r.num)}</span>
    <span class="fw-charter-body">
      <span class="fw-charter-name">${escapeHtml(r.title)}</span>
      <span class="fw-charter-desc">${escapeHtml(r.desc)}</span>
    </span>
    <span class="fw-charter-meta"></span>
  </div>`).join('');

  let domainsHtml = '';
  if (cat && main.length) {
    const names = [...cat.desks];
    for (const t of main) if (!names.includes(t.desk)) names.push(t.desk);
    domainsHtml = names.map(deskName => {
      const ts: UscCatalogTitle[] = main.filter(t => t.desk === deskName).sort((a, b) => a.title - b.title);
      if (!ts.length) return '';
      const chips = ts.map(t => {
        const href = t.installed ? `#/usc/${t.title}/` : `#/library/usc/${t.title}`;
        const label = uscCite(t.title);
        return `<a class="fw-amdt-chip" href="${href}" title="${escapeHtml(`${label} — ${t.name}`)}">${escapeHtml(label)}</a>`;
      }).join('');
      return `<div class="fw-era-row">
        <div class="fw-era-top">
          <h3 class="fw-era-title">${escapeHtml(deskName)}</h3>
          <span class="fw-era-years">${escapeHtml(`${ts.length} ${ts.length === 1 ? 'title' : 'titles'}`)}</span>
        </div>
        <div class="fw-era-chips">${chips}</div>
      </div>`;
    }).join('');
  } else {
    const fallbackDomains = [
      { title: 'Government, Courts & Procedure', desc: 'Titles governing Congress, the Presidency, the Judiciary, elections, and administrative procedure.' },
      { title: 'Commerce, Tax & Finance', desc: 'The Internal Revenue Code, banking, securities, bankruptcy, patents, copyrights, and interstate trade.' },
      { title: 'Workplace, Health & Environment', desc: 'Federal labor standards, public health programs, food and drug oversight, and environmental protection statutes.' },
      { title: 'Defense, Infrastructure & Resources', desc: 'Armed forces, homeland security, highways, transportation, public lands, energy, and agriculture.' },
    ];
    domainsHtml = fallbackDomains.map(d => `<div class="fw-era-row">
      <div class="fw-era-top"><h3 class="fw-era-title">${escapeHtml(d.title)}</h3></div>
      <p class="fw-era-desc">${escapeHtml(d.desc)}</p>
    </div>`).join('');
  }

  const bodyHtml = `
    <section class="fw-band" aria-label="How a Statute Is Organized">
      <header class="fw-band-head">
        <h2 class="fw-band-title">How a Statute Is Organized</h2>
        <span class="fw-band-meta">${escapeHtml(`${mainCount} active titles — 4 appendices`)}</span>
      </header>
      <div class="fw-charter-list">${orgRowsHtml}</div>
    </section>
    <section class="fw-band" aria-label="Titles by Subject Domain">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Titles by Subject Domain</h2>
        <span class="fw-band-meta">Browse or install by topic</span>
      </header>
      <div class="fw-era-list">${domainsHtml}</div>
    </section>`;

  return frameworkLandingHtml({
    id: 'usc-landing',
    refTier: 'usc',
    kickerLeftHtml,
    kickerRightHtml,
    title: 'The United States Code',
    historyText: USC_HISTORY_TEXT,
    actionsHtml,
    briefColumns: USC_BRIEF_COLUMNS,
    bodyHtml,
  });
}

const PLAW_HISTORY_TEXT = 'Since the First Congress convened in 1789, every bill passed by the House and Senate and signed by the President—or enacted over a veto—has been issued first as an individual slip law and compiled chronologically into the United States Statutes at Large. Where the U.S. Code shows federal law as merged today, Public Laws preserve each act of Congress intact as enacted, recording what changed and when.';

const PLAW_BRIEF_COLUMNS = [
  {
    heading: 'Who relies on it',
    items: [
      { lead: 'Legislative & policy teams', body: 'Tracking exactly what a newly signed act changed, funded, mandated, or scheduled for agency rulemaking.' },
      { lead: 'Litigators & interpreters', body: 'Resolving statutory ambiguity by checking the original enacted text in the Statutes at Large.' },
      { lead: 'Compliance & agency counsel', body: 'Reading uncodified effective dates, transition windows, and one-time reporting duties that never enter the U.S. Code.' },
    ],
  },
  {
    heading: 'How it is structured',
    items: [
      { lead: 'Sequential by Congress', body: 'Numbered in order of enactment within each two-year Congress, such as Pub. L. 119-1, Pub. L. 119-2, and so on.' },
      { lead: 'Public vs. Private laws', body: 'Public laws apply generally across the United States; private laws grant relief to named individuals or entities.' },
      { lead: 'Sections or Divisions', body: 'Short acts run SEC. 1, SEC. 2, and so on; omnibus packages nest Divisions, Titles, and Subtitles.' },
    ],
  },
  {
    heading: 'How to read & cite it',
    items: [
      { lead: 'Bluebook citations', body: 'Cited by law number, Statutes at Large volume and page, and year—for example, Pub. L. No. 118-5, 137 Stat. 10 (2023).' },
      { lead: 'Amendatory instructions', body: '“Strike and insert” text links directly to the U.S. Code sections enacted, amended, or noted.' },
      { lead: 'Uncodified mandates', body: 'Appropriations, pilot studies, and agency deadlines often live exclusively inside the Public Law.' },
    ],
  },
] as const;

const PLAW_ANATOMY_ROWS = [
  { num: 'Header', title: 'Slip Law Header & Bill Origin', desc: 'Identifies the Public Law number, Congress, signing date, originating House or Senate bill, and Statutes at Large volume.' },
  { num: 'Title', title: 'Long Title & Enacting Clause', desc: 'Summarizes the act’s legislative purpose and opens with the formal enacting clause required of every federal statute.' },
  { num: 'SEC. 1', title: 'Short Title, Findings & Definitions', desc: 'Names the act for everyday reference and defines key statutory terms used throughout its operative text.' },
  { num: 'Amendments', title: 'Codified & Amendatory Sections', desc: 'Directs specific additions, removals, and substitutions inside existing titles of the United States Code.' },
  { num: 'Directives', title: 'Appropriations, Deadlines & Effective Dates', desc: 'Sets agency funding, rulemaking timelines, studies, and delayed effective dates governing implementation.' },
] as const;

export function plawLandingHtml(st: PlawStatus | null): string {
  const installed = Boolean(st?.installed);
  const firstCong = st?.first_congress || 113;
  const currentCong = st?.current_congress || 119;
  const counts = plawCounts(st);

  const kickerLeftHtml = '<span>Public Laws</span><span class="sep" aria-hidden="true">—</span><span>Slip Laws &amp; Statutes at Large</span>';
  const kickerRightHtml = installed && st
    ? statPill('synced', `${fmt(st.law_count)} laws installed`, { bare: true })
    : statPill('uninstalled', 'Not installed', { bare: true });

  const actionsHtml = `<a class="btn btn-accent" href="#/library/plaw">${icon('book')} ${installed ? 'Browse laws in Library' : 'Download in Library'}</a>`;

  const anatomyHtml = PLAW_ANATOMY_ROWS.map(r => `<div class="fw-charter-row">
    <span class="fw-charter-num">${escapeHtml(r.num)}</span>
    <span class="fw-charter-body">
      <span class="fw-charter-name">${escapeHtml(r.title)}</span>
      <span class="fw-charter-desc">${escapeHtml(r.desc)}</span>
    </span>
    <span class="fw-charter-meta"></span>
  </div>`).join('');

  const congressRows: string[] = [];
  for (let c = currentCong; c >= firstCong; c--) {
    const n = counts.get(c);
    const meta = n != null ? `${fmt(n)} ${n === 1 ? 'law' : 'laws'}` : 'Available in Library';
    congressRows.push(`<a class="fw-charter-row" href="#/library/plaw/${c}">
      <span class="fw-charter-num">${escapeHtml(ordinal(c))}</span>
      <span class="fw-charter-body">
        <span class="fw-charter-name">${escapeHtml(`${ordinal(c)} Congress`)}</span>
        <span class="fw-charter-desc">${escapeHtml(congressYears(c))}</span>
      </span>
      <span class="fw-charter-meta">${escapeHtml(meta)}</span>
    </a>`);
  }

  const bodyHtml = `
    <section class="fw-band" aria-label="Anatomy of an Act of Congress">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Anatomy of an Act of Congress</h2>
        <span class="fw-band-meta">Enacted slip-law format</span>
      </header>
      <div class="fw-charter-list">${anatomyHtml}</div>
    </section>
    <section class="fw-band" aria-label="Congresses in USLM">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Congresses in USLM</h2>
        <span class="fw-band-meta">${escapeHtml(`${ordinal(firstCong)}–${ordinal(currentCong)} Congress`)}</span>
      </header>
      <div class="fw-charter-list">${congressRows.join('')}</div>
    </section>`;

  return frameworkLandingHtml({
    id: 'plaw-landing',
    refTier: 'usc',
    kickerLeftHtml,
    kickerRightHtml,
    title: 'Public Laws of the United States',
    historyText: PLAW_HISTORY_TEXT,
    actionsHtml,
    briefColumns: PLAW_BRIEF_COLUMNS,
    bodyHtml,
  });
}

const CFR_HISTORY_TEXT = 'Authorized by Congress in the Federal Register Act of 1935 and first published in 1938 to bring public order to executive rulemaking, the Code of Federal Regulations is the codification of general and permanent rules issued by federal departments and independent agencies. Maintained daily in the electronic CFR alongside the Federal Register, its 50 titles translate congressional statutes into binding operational standards, procedures, and compliance duties.';

const CFR_BRIEF_COLUMNS = [
  {
    heading: 'Who relies on it',
    items: [
      { lead: 'Regulated operators', body: 'Following day-to-day safety, environmental, financial, transportation, and workplace compliance rules.' },
      { lead: 'Agencies & inspectors', body: 'Administering permits, conducting inspections, assessing penalties, and issuing interpretive guidance.' },
      { lead: 'Administrative counsel', body: 'Tracing how final rules implement statutory authority and evaluating challenges to agency rulemaking.' },
    ],
  },
  {
    heading: 'How it is structured',
    items: [
      { lead: '50 broad subject titles', body: 'Parallel to the U.S. Code in topic, covering general federal administration through wildlife and fisheries (Title 35 reserved).' },
      { lead: 'Agency-assigned chapters', body: 'Each title divides into Roman-numeral Chapters belonging to specific agencies or departments.' },
      { lead: 'Parts to Appendices', body: 'Rules live inside Parts, Subparts, Sections (§), nested paragraphs (a)(1)(i), tables, and technical Appendices.' },
    ],
  },
  {
    heading: 'How to read & cite it',
    items: [
      { lead: 'Standard citations', body: 'Formatted as 29 CFR 1910.1200(b)(1), where the digits before the decimal identify the Part.' },
      { lead: 'Authority & Source notes', body: 'Every Part lists the U.S. Code statutes authorizing it and the Federal Register documents that created or revised it.' },
      { lead: 'Three reading modes', body: 'Read any rule clause by clause, as a full section, or as a complete scrollable part.' },
    ],
  },
] as const;

const CFR_HIERARCHY_ROWS = [
  { num: 'Titles 1–50', title: 'Broad Subject Areas', desc: 'Top-level volumes updated on a staggered annual schedule across four publication quarters.' },
  { num: 'Chapters', title: 'Agency Assignments', desc: 'Subtitles and Roman-numeral Chapters assign each segment of a title to the department or commission enforcing it.' },
  { num: 'Parts', title: 'Regulatory Programs', desc: 'Self-contained rulebooks covering a distinct program, standard, licensing regime, or industry sector.' },
  { num: 'Sections (§)', title: 'Binding Rules', desc: 'Individual enforceable provisions numbered with the part prefix (for example, § 1910.1200 in Part 1910).' },
  { num: 'Appendices', title: 'Tables, Forms & Standards', desc: 'Technical specifications, calculation methods, mandatory notices, and incorporated consensus standards.' },
] as const;

const CFR_QUARTERS: ReadonlyArray<{ id: string; title: string; revised: string; summary: string; start: number; end: number }> = [
  { id: 'q1', title: 'Titles 1–16', revised: 'Revised January 1', summary: 'General federal rules, agriculture, energy, banking, aviation, commerce, and consumer protection.', start: 1, end: 16 },
  { id: 'q2', title: 'Titles 17–27', revised: 'Revised April 1', summary: 'Securities, customs, employee benefits, food and drugs, housing, tax, and alcohol and firearms.', start: 17, end: 27 },
  { id: 'q3', title: 'Titles 28–41', revised: 'Revised July 1', summary: 'Justice, labor, mining, Treasury, defense, navigation, education, parks, patents, and environmental protection.', start: 28, end: 41 },
  { id: 'q4', title: 'Titles 42–50', revised: 'Revised October 1', summary: 'Public health, public lands, emergency management, shipping, telecom, federal procurement, transportation, and wildlife.', start: 42, end: 50 },
];

export function cfrLandingHtml(d: LibraryCatalogData | null): string {
  const rows = d?.titles || [];
  const byNum = new Map(rows.map(t => [t.title, t]));
  const live = rows.filter(t => !t.reserved);
  const liveCount = live.length || 49;
  const instCount = live.filter(t => Boolean(t.installed)).length;
  const newest = live.map(t => t.latest || '').filter(Boolean).sort().pop() || '';

  const kickerLeftHtml = [
    '<span>Code of Federal Regulations</span>',
    newest ? `<span class="sep" aria-hidden="true">—</span><span>Edition ${escapeHtml(shortDate(newest))}</span>` : '',
  ].filter(Boolean).join('');
  const kickerRightHtml = instCount > 0
    ? statPill('synced', `${instCount} of ${liveCount} titles installed`, { bare: true })
    : statPill('uninstalled', 'Not installed', { bare: true });

  const actionsHtml = `<a class="btn btn-accent" href="#/library/cfr">${icon('book')} ${instCount > 0 ? 'Browse CFR titles in Library' : 'Download titles in Library'}</a>`
    + `<a class="btn" href="#/news">${icon('news')} Federal Register</a>`;

  const hierarchyHtml = CFR_HIERARCHY_ROWS.map(r => `<div class="fw-charter-row">
    <span class="fw-charter-num">${escapeHtml(r.num)}</span>
    <span class="fw-charter-body">
      <span class="fw-charter-name">${escapeHtml(r.title)}</span>
      <span class="fw-charter-desc">${escapeHtml(r.desc)}</span>
    </span>
    <span class="fw-charter-meta"></span>
  </div>`).join('');

  const quartersHtml = CFR_QUARTERS.map(q => {
    const chips: string[] = [];
    for (let n = q.start; n <= q.end; n++) {
      const row = byNum.get(n);
      const isReserved = n === 35 || Boolean(row?.reserved);
      if (isReserved) {
        chips.push(`<span class="fw-amdt-chip is-static" title="Title ${n} CFR — Reserved">${n} CFR</span>`);
        continue;
      }
      const href = row?.installed ? `#/title/${n}/` : `#/library/cfr/${n}`;
      const tip = `${n} CFR${row?.name ? ` — ${row.name}` : ''}`;
      chips.push(`<a class="fw-amdt-chip" href="${href}" title="${escapeHtml(tip)}">${n} CFR</a>`);
    }
    return `<div class="fw-era-row">
      <div class="fw-era-top">
        <h3 class="fw-era-title">${escapeHtml(q.title)}</h3>
        <span class="fw-era-years">${escapeHtml(q.revised)}</span>
      </div>
      <p class="fw-era-desc">${escapeHtml(q.summary)}</p>
      <div class="fw-era-chips">${chips.join('')}</div>
    </div>`;
  }).join('');

  const bodyHtml = `
    <section class="fw-band" aria-label="Hierarchy Inside a Regulation">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Hierarchy Inside a Regulation</h2>
        <span class="fw-band-meta">${escapeHtml(`${liveCount} active titles — 1 reserved`)}</span>
      </header>
      <div class="fw-charter-list">${hierarchyHtml}</div>
    </section>
    <section class="fw-band" aria-label="Annual Revision Quarters and Titles">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Annual Revision Quarters &amp; Titles</h2>
        <span class="fw-band-meta">Updated daily in eCFR</span>
      </header>
      <div class="fw-era-list">${quartersHtml}</div>
    </section>`;

  return frameworkLandingHtml({
    id: 'cfr-landing',
    refTier: 'cfr',
    kickerLeftHtml,
    kickerRightHtml,
    title: 'The Code of Federal Regulations',
    historyText: CFR_HISTORY_TEXT,
    actionsHtml,
    briefColumns: CFR_BRIEF_COLUMNS,
    bodyHtml,
  });
}

export async function loadUscFrameworkLanding(): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  document.title = 'United States Code — FRAMEWORK';
  dom.view.innerHTML = skeletonHtml('cards', 'Loading United States Code overview…');
  const cat = await getJSON<UscCatalog>('/api/usc/catalog?appendix=true', { signal }).catch(() => null);
  if (seq !== state.routeSeq) return;
  dom.view.innerHTML = uscLandingHtml(cat);
  enterView();
}

export async function loadPlawFrameworkLanding(): Promise<void> {
  const seq = state.routeSeq;
  document.title = 'Public Laws — FRAMEWORK';
  dom.view.innerHTML = skeletonHtml('cards', 'Loading Public Laws overview…');
  const st = await fetchPlawStatus(state.routeAbort?.signal);
  if (seq !== state.routeSeq) return;
  dom.view.innerHTML = plawLandingHtml(st);
  enterView();
}

export async function loadCfrFrameworkLanding(): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  document.title = 'Code of Federal Regulations — FRAMEWORK';
  dom.view.innerHTML = skeletonHtml('cards', 'Loading Code of Federal Regulations overview…');
  const data = await getJSON<LibraryCatalogData>('/api/library', { signal }).catch(() => null);
  if (seq !== state.routeSeq) return;
  dom.view.innerHTML = cfrLandingHtml(data);
  enterView();
}
