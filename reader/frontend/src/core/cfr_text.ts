// Pure editorial copy, landmark regulations, and practitioner search aliases
// for the Regulations (CFR) Library directory (#/library/cfr).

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
