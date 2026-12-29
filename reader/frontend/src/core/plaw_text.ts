import { formatUscDivisionText } from './usc_text';

// Pure editorial metadata for the Public Laws directory (#/library/plaw): landmark
// enactments across Congresses 113–118, popular short names for procedural shell-bill
// titles, date guards, and chronological session grouping. Zero DOM and zero fetches.

export interface PlawLandmarkLaw {
  label: string;
  lawId: string;
  congress: number;
  cite: string;
  why: string;
}

export const PLAW_LANDMARK_LAWS: ReadonlyArray<PlawLandmarkLaw> = [
  {
    label: 'Fiscal Responsibility Act',
    lawId: '118-5',
    congress: 118,
    cite: 'Pub. L. 118-5',
    why: 'Suspends the debt ceiling, caps discretionary spending, and reforms permitting.',
  },
  {
    label: 'National Security Supp.',
    lawId: '118-50',
    congress: 118,
    cite: 'Pub. L. 118-50',
    why: 'Enacts defense aid, sanctions, data-broker limits, and app divestiture rules.',
  },
  {
    label: 'Electoral Count Reform',
    lawId: '117-328',
    congress: 117,
    cite: 'Pub. L. 117-328',
    why: 'Modernizes Electoral College vote counting inside the FY2023 omnibus act.',
  },
  {
    label: 'Respect for Marriage Act',
    lawId: '117-228',
    congress: 117,
    cite: 'Pub. L. 117-228',
    why: 'Repeals DOMA and requires federal and interstate recognition of valid marriages.',
  },
  {
    label: 'Inflation Reduction Act',
    lawId: '117-169',
    congress: 117,
    cite: 'Pub. L. 117-169',
    why: 'Enacts clean-energy tax credits, Medicare drug negotiation, and deficit measures.',
  },
  {
    label: 'PACT Act',
    lawId: '117-168',
    congress: 117,
    cite: 'Pub. L. 117-168',
    why: 'Expands VA health care and presumptive benefits for toxic-exposed veterans.',
  },
  {
    label: 'CHIPS and Science Act',
    lawId: '117-167',
    congress: 117,
    cite: 'Pub. L. 117-167',
    why: 'Funds domestic semiconductor fabrication, supply chains, and federal R&D.',
  },
  {
    label: 'Infrastructure Act (IIJA)',
    lawId: '117-58',
    congress: 117,
    cite: 'Pub. L. 117-58',
    why: 'Authorizes multi-year investments in roads, rail, broadband, water, and power.',
  },
  {
    label: 'American Rescue Plan',
    lawId: '117-2',
    congress: 117,
    cite: 'Pub. L. 117-2',
    why: 'Provides pandemic relief aid to households, schools, and local cities.',
  },
  {
    label: 'CARES Act',
    lawId: '116-136',
    congress: 116,
    cite: 'Pub. L. 116-136',
    why: 'Creates Paycheck Protection loans, jobless aid, and health relief.',
  },
  {
    label: 'First Step Act',
    lawId: '115-391',
    congress: 115,
    cite: 'Pub. L. 115-391',
    why: 'Reforms federal mandatory minimums, earned-time credits, and prison reentry.',
  },
  {
    label: 'Tax Cuts and Jobs Act',
    lawId: '115-97',
    congress: 115,
    cite: 'Pub. L. 115-97',
    why: 'Overhauls individual tax brackets, standard deductions, and corporate tax rates.',
  },
];

export function plawLandmarkHref(lm: PlawLandmarkLaw, installedCongresses: Set<number>): string {
  return installedCongresses.has(lm.congress)
    ? `#/law/${encodeURIComponent(lm.lawId)}`
    : `#/library/plaw/${lm.congress}`;
}

export const PLAW_POPULAR_NAMES: Record<string, string> = {
  '118-5': 'Fiscal Responsibility Act of 2023',
  '118-50': 'National Security Supplemental Act of 2024',
  '117-328': 'Consolidated Appropriations Act, 2023 (Electoral Count Reform)',
  '117-228': 'Respect for Marriage Act',
  '117-169': 'Inflation Reduction Act of 2022',
  '117-168': 'Honoring our PACT Act of 2022',
  '117-167': 'CHIPS and Science Act',
  '117-58': 'Infrastructure Investment and Jobs Act (IIJA)',
  '117-2': 'American Rescue Plan Act of 2021',
  '116-260': 'Consolidated Appropriations Act, 2021',
  '116-136': 'CARES Act',
  '115-391': 'First Step Act of 2018',
  '115-254': 'FAA Reauthorization Act of 2018',
  '115-174': 'Economic Growth, Regulatory Relief, and Consumer Protection Act',
  '115-97': 'Tax Cuts and Jobs Act',
  '114-255': '21st Century Cures Act',
  '114-95': 'Every Student Succeeds Act (ESSA)',
  '114-94': 'FAST Act',
  '113-128': 'Workforce Innovation and Opportunity Act (WIOA)',
  '113-4': 'Violence Against Women Reauthorization Act of 2013',
};

export const plawPopularName = (lawId: string): string => PLAW_POPULAR_NAMES[lawId] || '';

/** Return YYYY-MM-DD only when the date is real (>= 1789), rejecting GovInfo's 0001-01-01 quirk. */
export function validPlawDate(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '';
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const y = Number(d.slice(0, 4));
  return y >= 1789 ? d : '';
}

export interface PlawPeriodGroup<T> {
  key: string;
  kicker: string;
  title: string;
  ariaLabel: string;
  summary: string;
  laws: T[];
}

type PlawDateLike = {
  id: string;
  congress: number;
  number: number;
  approved_date?: string | null;
};

/** Group a Congress's public laws into chronological half-year session chapters, newest first. */
export function groupCongressLawsByPeriod<T extends PlawDateLike>(
  congress: number,
  publicLaws: T[],
): PlawPeriodGroup<T>[] {
  if (!publicLaws.length) return [];
  const y1 = 1789 + (congress - 1) * 2;
  const y2 = y1 + 1;
  const sorted = [...publicLaws].sort((a, b) => b.number - a.number);

  // Fill rare missing/malformed dates (e.g. 0001-01-01 in 118th) from nearest valid neighbor.
  const dates = sorted.map(l => validPlawDate(l.approved_date));
  for (let i = 0; i < dates.length; i++) {
    if (dates[i]) continue;
    let found = '';
    for (let j = i - 1; j >= 0; j--) {
      if (dates[j]) { found = dates[j]!; break; }
    }
    if (!found) {
      for (let j = i + 1; j < dates.length; j++) {
        if (dates[j]) { found = dates[j]!; break; }
      }
    }
    dates[i] = found;
  }

  let hasJanCloseout = false;
  for (const d of dates) {
    if (d && Number(d.slice(0, 4)) === y2 + 1) {
      hasJanCloseout = true;
      break;
    }
  }

  type Bucket = { order: number; group: PlawPeriodGroup<T> };
  const buckets = new Map<string, Bucket>();

  for (let i = 0; i < sorted.length; i++) {
    const law = sorted[i]!;
    const d = dates[i] || '';
    let periodKey = 's1-h1';
    let kicker = 'First Session';
    let title = `Jan–Jun ${y1}`;
    let summary = 'Early enactments of the first annual session of the Congress.';
    let order = y1 * 10 + 1;

    if (d) {
      const year = Number(d.slice(0, 4));
      const month = Number(d.slice(5, 7));
      if (year >= y1 && year <= y2 + 1) {
        if (year > y2 || (year === y2 && month >= 7)) {
          periodKey = 's2-h2';
          kicker = 'Second Session';
          title = hasJanCloseout ? `Jul ${y2} – Jan ${y2 + 1}` : `Jul–Dec ${y2}`;
          summary = 'Year-end enactments, omnibus packages, and second-session laws signed at the close of the Congress.';
          order = y2 * 10 + 2;
        } else if (year === y2) {
          periodKey = 's2-h1';
          kicker = 'Second Session';
          title = `Jan–Jun ${y2}`;
          summary = 'First-half enactments of the second annual session, including authorizations and spring legislation.';
          order = y2 * 10 + 1;
        } else if (month >= 7) {
          periodKey = 's1-h2';
          kicker = 'First Session';
          title = `Jul–Dec ${y1}`;
          summary = 'Second-half enactments and year-end legislation closing out the first session of the Congress.';
          order = y1 * 10 + 2;
        } else {
          periodKey = 's1-h1';
          kicker = 'First Session';
          title = `Jan–Jun ${y1}`;
          summary = 'Early enactments of the first annual session of the Congress.';
          order = y1 * 10 + 1;
        }
      } else {
        const half = month >= 7 ? 2 : 1;
        periodKey = `y${year}-h${half}`;
        kicker = year <= y1 ? 'First Session' : 'Second Session';
        title = half === 2 ? `Jul–Dec ${year}` : `Jan–Jun ${year}`;
        summary = half === 2
          ? 'Second-half public laws enacted during this session period.'
          : 'First-half public laws enacted during this session period.';
        order = year * 10 + half;
      }
    }

    const existing = buckets.get(periodKey);
    if (existing) {
      existing.group.laws.push(law);
    } else {
      buckets.set(periodKey, {
        order,
        group: {
          key: `plaw:${congress}:${periodKey}`,
          kicker,
          title,
          ariaLabel: `${kicker} — ${title}`,
          summary,
          laws: [law],
        },
      });
    }
  }

  return [...buckets.values()]
    .sort((a, b) => b.order - a.order)
    .map(b => b.group);
}

// --- Pure editorial display helpers for the Public Law reader (#/law/{id}) ---

/** Choose the clearest display heading + secondary official-title deck for a Public Law. */
export function plawDisplayHeadings(opts: {
  lawId: string;
  officialTitle?: string | null;
  xmlShortTitle?: string | null;
}): { title: string; officialDeck: string } {
  const shortName = plawPopularName(opts.lawId) || (opts.xmlShortTitle || '').replace(/\s+/g, ' ').trim();
  const official = (opts.officialTitle || '').replace(/\s+/g, ' ').trim();
  if (shortName && shortName.toLowerCase() !== official.toLowerCase()) {
    return { title: shortName, officialDeck: official };
  }
  return { title: official || 'Public Law', officialDeck: '' };
}

/** Uppercase editorial eyebrow above a Public Law's display heading. */
export function plawEyebrow(law: { congress: number; number: number; law_type: 'public' | 'private' }): string {
  return `${law.law_type === 'private' ? 'PRIVATE' : 'PUBLIC'} LAW ${law.congress}-${law.number}`;
}

/** Normalize and de-shout GPO division/title breadcrumbs inside Public Laws. */
export function formatPlawGroupLabel(groupLabel: string | null | undefined): string {
  if (!groupLabel) return '';
  return groupLabel
    .split(/\s*·\s*/)
    .map(seg => seg.trim())
    .filter(Boolean)
    .map(seg => {
      const m = /^([A-Za-z]+\s+[A-Za-z0-9.-]+)\s*[—–-]\s*(.+)$/.exec(seg);
      if (m) {
        const prefix = formatUscDivisionText(m[1]!);
        const name = formatUscDivisionText(m[2]!);
        return name ? `${prefix}: ${name}` : prefix;
      }
      return formatUscDivisionText(seg);
    })
    .join(' · ');
}

/** Normalize section markers (`SEC. 2`, `Sec. 2`, `SECTION 1`) to clean eyebrow form (`SECTION 2`). */
export function formatPlawSectionLabel(rawLabel: string): string {
  const s = (rawLabel || '').replace(/\.\s*$/, '').trim();
  return s.replace(/^SEC\.?\s+/i, 'SECTION ').toUpperCase();
}
