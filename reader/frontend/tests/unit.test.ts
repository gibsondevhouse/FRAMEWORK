import test from 'node:test';
import assert from 'node:assert/strict';

import { NEWS_CITE_RE, paragraphPathFrom } from '../src/citations';
import {
  cleanInlineLabel,
  escapeHtml,
  findPartInTree,
  plural,
  safeHttpUrl,
  tocTitle,
} from '../src/dom';
import { amendedWeek, isStale, suiteState, titleStatus } from '../src/core/library_meta';
import {
  extLink,
  fmtMoney,
  frDocumentNumber,
  inspectionActivityNr,
  linkifyNewsText,
  newsKicker,
  newsPartHref,
  newsSectionHref,
  stateName,
  accidentInjuryLine,
} from '../src/core/news_format';
import { dockHtml, dockModel, fmtEta } from '../src/components/transfer_dock';
import { activeFrameworkKey, buildSwitcherGroups, pushRecentFramework } from '../src/core/framework_switcher';
import { jobFrameworkLabel, jobOpenHref, jobOperationLabel } from '../src/views/settings_downloads';
import { normalizeCfrTarget, targetHashFor } from '../src/components/cfr_resolver';
import { cfrPartFullHref, cfrPartHref, cfrSectionHref, constitutionUnitHref, frDocumentHref, uscSectionHref } from '../src/core/routes';
import {
  activeMainReaderTarget, buildReaderHref, buildTabGroupSnapshot, formatTabLabel,
  hasSavableReaderTabs, NEW_TAB_HREF, savableTabCounts, suggestTabGroupName, tabIdentityMatch,
} from '../src/components/reader_tabs';
import { detectSidewaysImagePixels, parseCfrAppendixHeading } from '../src/views/doc_utils';
import { extractUscStatusAndNotePreview, parseLegalRefHref, parseSplitTargetFromHref } from '../src/core/legal_ref';
import { CONST_TIER, DEFAULT_TIER, PLAW_TIER, plawSectionRef, refTierToWorkspaceTier, USC_TIER, workspaceTierToRefTier } from '../src/core/projects_store';
import {
  findModel,
  formatContextWindow,
  groupModelsForPicker,
  modelOptionLabel,
  modelSourceLabel,
  providerDisplayName,
  selectedModel,
  toolCapableModels,
} from '../src/core/models';
import { EXTERNAL_WEB_LABEL, externalWebResultHtml } from '../src/components/external_web';
import {
  applyCalendarPrefsToParams,
  defaultCalendarPrefs,
  defaultNotificationPrefs,
  loadCalendarPrefs,
  loadFavoriteModels,
  loadNotificationPrefs,
  saveCalendarPrefs,
  saveFavoriteModels,
  saveNotificationPrefs,
  toggleFavoriteModel,
  validateNotificationEmail,
  validateNotificationPhone,
} from '../src/core/preferences';
import { compactClientHistory, estimateContextBudget, formatTokenCount } from '../src/core/assistant_context';
import { buildStorageBreakdown } from '../src/components/storage_meter';
import { shortScheduleLabel } from '../src/views/data_sources';
import {
  buildMonthlyChartModel,
  fmtUsageTokens,
  researchDepthFor,
  researchDepthPatch,
  sinceMonthLabel,
} from '../src/views/settings_usage';
import {
  allSystemFrameworks, authorityForCorpus, corpusHashFor,
  FOUNDATIONAL_ADMIN_STATUTES, parseCorpusPath, refTierForCorpus,
} from '../src/components/corpora';
import { isFrameworkRoute } from '../src/nav';
import { cardHtml, cardsFromMeta, resultCardsHtml } from '../src/components/result_cards';
import { formatCfrCitation, parseCfrHref } from '../src/views/doc_utils';
import {
  articleNewsTitle,
  isDefaultNewsView,
  newsApiUrl,
  newsChanged,
  newsHash,
  newsViewFromParams,
} from '../src/views/news';
import { state } from '../src/state';
import { openItemFromHash } from '../src/core/chat_context';

test('escapeHtml & cleanInlineLabel sanitize inline HTML safely', () => {
  assert.equal(escapeHtml('<script>"a" & \'b\'</script>'), '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(cleanInlineLabel('<span>Part 1910</span> — <em>General</em>  Industry'), 'Part 1910 — General Industry');
  assert.equal(plural(1, 'section'), '1 section');
  assert.equal(plural(3, 'section'), '3 sections');
});

test('safeHttpUrl permits http/https and rejects javascript/data URIs', () => {
  assert.equal(safeHttpUrl('https://www.ecfr.gov/current/title-29'), 'https://www.ecfr.gov/current/title-29');
  assert.equal(safeHttpUrl('http://localhost:8000/test'), 'http://localhost:8000/test');
  assert.equal(safeHttpUrl('/api/library'), '/api/library');
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl('data:text/html,<script>1</script>'), '');
  assert.equal(safeHttpUrl(undefined), '');
});

test('tocTitle & findPartInTree navigate tree hierarchy cleanly', () => {
  assert.equal(tocTitle({ l: '§ 1910.120', d: '§ 1910.120 Hazardous waste operations.' }), 'Hazardous waste operations.');
  assert.equal(tocTitle({ l: '§ 261.5', d: '[Reserved]' }), '[Reserved]');
  const tree = {
    t: 'title',
    c: [
      { t: 'chapter', c: [{ t: 'part', id: '1910', d: 'General Industry', c: [] }] },
      { t: 'part', id: 1926, d: 'Construction', c: [] },
    ],
  };
  assert.equal(findPartInTree(tree, '1910')?.d, 'General Industry');
  assert.equal(findPartInTree(tree, 1926)?.d, 'Construction');
  assert.equal(findPartInTree(tree, '9999'), null);
});

test('parseCfrHref handles standard title routes, fallback routes, and corpus routes', () => {
  assert.deepEqual(parseCfrHref('#/title/40/section/261.3/b?p=(b)(1)'), {
    kind: 'section',
    title: 40,
    section: '261.3',
    unit: 'b',
    para: '(b)(1)',
  });
  assert.deepEqual(parseCfrHref('#/section/1910.1200', 29), {
    kind: 'section',
    title: 29,
    section: '1910.1200',
    unit: null,
    para: null,
  });
  assert.deepEqual(parseCfrHref('#/corpus/federal-reg/US/29/part/1926'), {
    kind: 'part',
    title: 29,
    part: '1926',
  });
  assert.equal(parseCfrHref('https://example.com'), null);
});

test('normalizeCfrTarget & targetHashFor normalize parts, sections, appendices, and URLs', () => {
  const secTarget = normalizeCfrTarget({ cfrTitle: '29', section: '1910.134(a)', para: '(a)' });
  assert.equal(secTarget.title, 29);
  assert.equal(secTarget.part, '1910');
  assert.equal(secTarget.kind, 'section');
  assert.equal(targetHashFor(secTarget), '#/title/29/section/1910.134(a)?p=(a)');

  const appTarget = normalizeCfrTarget({ title: 29, part: '1910', section: '1910.134-app-a', kind: 'appendix' });
  assert.equal(appTarget.kind, 'appendix');
  assert.match(appTarget.ecfrUrl, /title-29\/section-1910\.134-app-a/);

  assert.equal(formatCfrCitation(29, '1910.120', '(q)(1)'), '29 C.F.R. § 1910.120(q)(1)');
});

test('core/routes builders match app/ids.py to_route parity', () => {
  assert.equal(cfrSectionHref(29, '1910.134'), '#/title/29/section/1910.134');
  assert.equal(cfrSectionHref(29, '1910.134', '(a)(1)'), '#/title/29/section/1910.134?p=(a)(1)');
  assert.equal(cfrPartHref(40, '261'), '#/title/40/part/261');
  assert.equal(cfrPartFullHref(29, '1910', '1910.134'), '#/title/29/part/1910/full?from=1910.134');
  assert.equal(uscSectionHref(42, '2000e-2'), '#/usc/42/section/2000e-2');
  assert.equal(frDocumentHref('2026-20001'), '#/news/fr/2026-20001');
  assert.equal(constitutionUnitHref('amdt14-s1'), '#/constitution/amdt14-s1');
});

test('reader_tabs helpers build hrefs, labels, match tab identities, and filter empty tabs', () => {
  assert.equal(
    buildReaderHref({ kind: 'section', title: 29, sectionId: '1910.120', unit: 'q', para: '(q)(1)' }),
    '#/title/29/section/1910.120/q?p=(q)(1)',
  );
  assert.equal(
    buildReaderHref({ kind: 'part', title: 40, partId: '261', full: true }),
    '#/title/40/part/261/full',
  );
  assert.equal(buildReaderHref({ kind: 'empty', title: 0 }), NEW_TAB_HREF);
  assert.equal(formatTabLabel({ kind: 'part', title: 40, partId: '261', full: true }), '40 CFR Part 261 — Full');
  assert.equal(formatTabLabel({ kind: 'empty', title: 0 }), 'New tab');
  assert.equal(
    tabIdentityMatch({ kind: 'part', title: 40, partId: '261', full: false }, { kind: 'part', title: 40, partId: '261', full: true }),
    false,
  );
  assert.equal(
    tabIdentityMatch({ kind: 'section', title: 29, sectionId: '1910.120', unit: 'a' }, { kind: 'section', title: 29, sectionId: '1910.120', unit: 'b' }),
    true,
  );
  assert.equal(
    tabIdentityMatch({ id: 'e1', kind: 'empty', title: 0 }, { id: 'e2', kind: 'empty', title: 0 }),
    false,
  );
  assert.equal(
    tabIdentityMatch({ id: 'e1', kind: 'empty', title: 0 }, { id: 'e1', kind: 'empty', title: 0 }),
    true,
  );

  state.mainTabs = [
    { id: 'm1', kind: 'section', title: 29, sectionId: '1910.120', label: '29 CFR § 1910.120', tier: 'cfr', href: '#/title/29/section/1910.120' },
    { id: 'm2', kind: 'empty', title: 0, label: 'New tab', tier: 'local', href: NEW_TAB_HREF },
  ];
  state.activeMainTabId = 'm2';
  state.splitTabs = [
    { id: 's1', kind: 'empty', title: 0, label: 'New tab', tier: 'local', href: NEW_TAB_HREF },
    { id: 's2', kind: 'section', title: 40, sectionId: '261.3', label: '40 CFR § 261.3', tier: 'cfr', href: '#/title/40/section/261.3' },
  ];
  state.activeSplitTabId = 's1';
  const snap = buildTabGroupSnapshot('Filtered');
  assert.equal(snap.mainTabs.length, 1);
  assert.equal(snap.mainTabs[0]?.id, 'm1');
  assert.equal(snap.activeMainIdx, 0);
  assert.equal(snap.splitTabs.length, 1);
  assert.equal(snap.splitTabs[0]?.id, 's2');
  assert.equal(snap.activeSplitIdx, 0);
  assert.deepEqual(savableTabCounts(), { main: 1, split: 1, total: 2 });
  assert.equal(hasSavableReaderTabs(), true);
  assert.equal(suggestTabGroupName(), '29 CFR § 1910.120 + 40 CFR § 261.3');
  state.mainTabs = [{ id: 'm2', kind: 'empty', title: 0, label: 'New tab', tier: 'local', href: NEW_TAB_HREF }];
  state.splitTabs = [{ id: 's1', kind: 'empty', title: 0, label: 'New tab', tier: 'local', href: NEW_TAB_HREF }];
  assert.deepEqual(savableTabCounts(), { main: 0, split: 0, total: 0 });
  assert.equal(hasSavableReaderTabs(), false);
  assert.equal(suggestTabGroupName(), 'Research tabs (0)');
  state.mainTabs = [];
  state.activeMainTabId = null;
  state.splitTabs = [];
  state.activeSplitTabId = null;

  assert.equal(workspaceTierToRefTier(CONST_TIER), 'const');
  assert.equal(workspaceTierToRefTier(USC_TIER), 'usc');
  assert.equal(workspaceTierToRefTier(PLAW_TIER), 'plaw');
  assert.equal(workspaceTierToRefTier(DEFAULT_TIER), 'cfr');
  assert.equal(workspaceTierToRefTier(undefined), 'cfr');
  assert.equal(refTierToWorkspaceTier('const'), CONST_TIER);
  assert.equal(refTierToWorkspaceTier('usc'), USC_TIER);
  assert.equal(refTierToWorkspaceTier('plaw'), PLAW_TIER);
  assert.equal(refTierToWorkspaceTier('cfr'), DEFAULT_TIER);

  state.currentTitle = 29;
  state.currentSection = null;
  state.currentPart = '1910';
  state.activeRoute = '/title/29/part/1910/full';
  assert.deepEqual(activeMainReaderTarget(), {
    kind: 'part',
    tier: 'cfr',
    title: 29,
    partId: '1910',
    full: true,
    label: '29 CFR Part 1910 — Full',
    href: '#/title/29/part/1910/full',
  });
  state.currentPart = null;
  state.activeRoute = '/';
  assert.equal(activeMainReaderTarget(), null);
});

test('parseSplitTargetFromHref parses CFR, U.S.C., Constitution, and Public Law reader routes', () => {
  assert.deepEqual(parseSplitTargetFromHref('#/title/29/section/1910.1200/a?p=(a)(1)'), {
    kind: 'section',
    tier: 'cfr',
    title: 29,
    sectionId: '1910.1200',
    unit: 'a',
    para: '(a)(1)',
  });
  assert.deepEqual(parseSplitTargetFromHref('#/title/40/part/262/full'), {
    kind: 'part',
    tier: 'cfr',
    title: 40,
    partId: '262',
    full: true,
  });
  assert.deepEqual(parseSplitTargetFromHref('#/usc/42/section/1983'), {
    kind: 'section',
    tier: 'usc',
    title: 42,
    sectionId: '1983',
    unit: null,
    para: null,
  });
  assert.deepEqual(parseSplitTargetFromHref('#/constitution/art1-s8'), {
    kind: 'section',
    tier: 'const',
    title: 0,
    sectionId: 'art1-s8',
  });
  assert.deepEqual(parseSplitTargetFromHref('#/constitution/full'), {
    kind: 'section',
    tier: 'const',
    title: 0,
    sectionId: 'preamble',
  });
  assert.deepEqual(parseSplitTargetFromHref('#/law/119-162/full'), {
    kind: 'section',
    tier: 'plaw',
    title: 119,
    sectionId: '119-162',
    unit: 'full',
  });
  assert.equal(parseSplitTargetFromHref('#/library/cfr'), null);
  assert.equal(parseSplitTargetFromHref('#/search?q=hazard'), null);
});

test('parseCfrAppendixHeading extracts code, scope, status, and title cleanly', () => {
  assert.deepEqual(
    parseCfrAppendixHeading('Appendix A to § 1910.1200—Health Hazard Criteria (Mandatory)'),
    {
      code: 'A',
      kicker: 'Appendix A to § 1910.1200 · Mandatory',
      title: 'Health Hazard Criteria',
      status: 'Mandatory',
    },
  );
  assert.deepEqual(
    parseCfrAppendixHeading('Appendix D to § 1910.1200 Safety Data Sheet (Mandatory)'),
    {
      code: 'D',
      kicker: 'Appendix D to § 1910.1200 · Mandatory',
      title: 'Safety Data Sheet',
      status: 'Mandatory',
    },
  );
  assert.deepEqual(
    parseCfrAppendixHeading('Appendix F to § 1910.1200—Guidance for Hazard Classifications (Non-Mandatory)'),
    {
      code: 'F',
      kicker: 'Appendix F to § 1910.1200 · Non-Mandatory',
      title: 'Guidance for Hazard Classifications',
      status: 'Non-Mandatory',
    },
  );
  assert.equal(parseCfrAppendixHeading('A.0 General Classification Considerations'), null);
});

test('detectSidewaysImagePixels flags tall 90-degree CCW broadside text buffers', () => {
  const mk = (w: number, h: number, mode: 'vert' | 'horiz') => {
    const buf = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ink = mode === 'vert'
          ? (x % 24) < 10 && (x % 3) === 0 && (y % 10) < 7
          : (y % 24) < 10 && (y % 3) === 0 && (x % 10) < 7;
        buf[y * w + x] = ink ? 20 : 255;
      }
    }
    return buf;
  };
  assert.equal(detectSidewaysImagePixels(mk(160, 320, 'vert'), 160, 320), 90);
  assert.equal(detectSidewaysImagePixels(mk(160, 320, 'horiz'), 160, 320), 0);
  assert.equal(detectSidewaysImagePixels(mk(240, 200, 'vert'), 240, 200), 0);
});

test('library_meta computes staleness, amendedWeek, status pills, and suite states', () => {
  state.jobs = { current: null, queued: [], recent: [] };
  const freshRow = { title: 29, latest: '2026-09-15', amended: '2026-09-12', installed: { whole: true, edition: '2026-09-15' } };
  const staleRow = { title: 40, latest: '2026-09-15', amended: '2026-09-01', installed: { whole: true, edition: '2026-08-01' } };
  const reservedRow = { title: 35, reserved: true };

  assert.equal(isStale(freshRow), false);
  assert.equal(isStale(staleRow), true);
  assert.equal(titleStatus(freshRow).state, 'synced');
  assert.equal(titleStatus(staleRow).state, 'stale');
  assert.equal(titleStatus(reservedRow).text, 'Reserved');

  const catalog = { titles: [freshRow, staleRow, reservedRow] };
  assert.deepEqual(amendedWeek(catalog), { newest: '2026-09-15', cut: '2026-09-08', recent: 1 });

  const suite = { id: 'ehs', name: 'EHS Pack', summary: 'Core pack', titles: [29, 40] };
  const st = suiteState(suite, catalog);
  assert.equal(st.total, 2);
  assert.equal(st.needs.length, 1);
  assert.equal(st.label, 'Update 1 title');
});

test('transfer_dock dockModel and fmtEta compute progress phases and ETAs', () => {
  assert.equal(fmtEta(45), '45s left');
  assert.equal(fmtEta(125), '2m 5s left');
  const dm = dockModel({
    id: 1,
    title: 29,
    kind: 'title',
    label: 'Title 29',
    state: 'running',
    phase: 'Downloading text',
    done: 200_000,
    total: 400_000,
  });
  assert.equal(dm.step, 2);
  assert.equal(dm.pct, 50);
  assert.match(dm.left, /of/);
});

test('corpora helpers map paths, hashes, and federal-only frameworks (U.S.C., CFR, FR)', () => {
  assert.equal(corpusHashFor({ corpus_id: 'us:cfr:29', tier: 'federal-reg', title_num: 29, jurisdiction: 'US', code: '29' }), '#/title/29/');
  assert.equal(corpusHashFor({ corpus_id: 'us:fr:daily', tier: 'federal-register', jurisdiction: 'US', code: 'FR' }), '#/corpus/federal-register/US/FR/');
  assert.deepEqual(parseCorpusPath('/corpus/federal-statute/US/29%20U.S.C./section/651'), {
    tier: 'federal-statute',
    jurisdiction: 'US',
    code: '29 U.S.C.',
    subPath: '/section/651',
  });
  assert.equal(refTierForCorpus('federal-statute'), 'usc');
  assert.equal(refTierForCorpus('federal-register'), 'fr');
  const systems = allSystemFrameworks([{ title: 29, name: 'Labor' }], undefined, null, []);
  const tiers = new Set(systems.map(s => s.tier));
  assert.ok(tiers.has('federal-reg'));
  assert.ok(tiers.has('federal-register'));
  assert.ok(tiers.has('federal-statute'));
  assert.equal(tiers.has('state'), false);
  assert.equal(tiers.has('county'), false);

  const usc29 = systems.find(s => s.tier === 'federal-statute' && s.code.startsWith('29'));
  assert.ok(usc29);
  const auth29 = authorityForCorpus(usc29);
  assert.ok(auth29);
  assert.ok(auth29.acts.some(a => a.includes('Occupational Safety and Health Act')));
  assert.ok(auth29.provisions.some(p => p.cite === '29 U.S.C. § 655' && p.cfrPart === '1910'));
  assert.equal(FOUNDATIONAL_ADMIN_STATUTES.length, 4);
  assert.ok(FOUNDATIONAL_ADMIN_STATUTES.some(f => f.code.includes('5 U.S.C.')));
});

test('isFrameworkRoute opens the secondary drawer only on start, TOC, reader, and federal corpus pages', () => {
  state.noTitles = false;
  for (const p of ['/title/29/', '/title/29', '/title/29/part/1910', '/title/29/part/1910/full', '/title/29/section/1910.1200/b', '/part/1910', '/section/1910.135', '/corpus/federal-register/US/FR/', '/corpus/federal-statute/US/29%20U.S.C./']) {
    assert.equal(isFrameworkRoute(p), true, `expected framework route: ${p}`);
  }
  for (const p of ['/', '/projects', '/projects/abc', '/news', '/news/inspection/123', '/news/fr/2026-1', '/library', '/library/29', '/settings', '/help', '/search', '/corpus/state/US-CA/8%20CCR/']) {
    assert.equal(isFrameworkRoute(p), false, `expected main page route: ${p}`);
  }
});

test('news helpers parse queries, build URLs/hashes, detect changes, and format citations', () => {
  state.installedTitles = [{ title: 29, name: 'Labor' }];
  const view = newsViewFromParams(new URLSearchParams('cat=enforcement&state=ca&min_penalty=50000&gravity=W&q=silica'));
  assert.deepEqual(view, {
    cat: 'enforcement',
    q: 'silica',
    cfr_title: '',
    section: '',
    part: '',
    state: 'CA',
    min_penalty: '50000',
    gravity: 'W',
    naics: '',
    gdc: '',
    fatality: '',
    jurisdiction: '',
    emphasis: '',
    dol_q: '',
    dol_mode: '',
  });
  assert.equal(isDefaultNewsView(view), false);
  assert.equal(newsHash(view), '#/news?cat=enforcement&q=silica&state=CA&min_penalty=50000&gravity=W');
  assert.equal(newsApiUrl(view, 25), '/api/news?category=enforcement&q=silica&state=CA&min_penalty=50000&gravity=W&offset=25');

  const d1 = { articles: [{ guid: 'a', category: 'rules', title: 'R', link: 'https://x', published_at: '2026-09-10' }], total: 1 };
  const d2 = { articles: [{ guid: 'b', category: 'rules', title: 'R', link: 'https://x', published_at: '2026-09-10' }], total: 1 };
  assert.equal(newsChanged(d1, d1, null, null), false);
  assert.equal(newsChanged(d1, d2, null, null), true);

  assert.equal(stateName('tx'), 'Texas');
  assert.equal(fmtMoney(125000), '$125,000');
  assert.equal(inspectionActivityNr({ category: 'enforcement', guid: 'dol-insp:307000001' }), '307000001');
  assert.equal(frDocumentNumber({ category: 'rules', guid: 'fr:2026-17726' }), '2026-17726');
  assert.equal(frDocumentNumber({ category: 'public_inspection', guid: 'fr:2026-22222' }), null);
  assert.equal(newsViewFromParams(new URLSearchParams('cfr_title=40')).cfr_title, '40');
  assert.equal(newsKicker({ category: 'rules', citation: '91 FR 1234' }), 'Final rule — 91 FR 1234');
  assert.equal(newsKicker({ category: 'enforcement', state: 'CA' }), 'Enforcement, CA');
  assert.equal(newsKicker({ category: 'public_inspection', doc_type: 'Rule' }), 'Public inspection, Rule');
  assert.equal(newsSectionHref(29, '1910.1200'), '#/title/29/section/1910.1200');
  assert.equal(newsPartHref(40, '261'), '#/library/40');
  assert.match(extLink('javascript:evil()', '<b>X</b>'), /^<b>X<\/b>$/);
  assert.match(linkifyNewsText('Violation of § 1910.134(a)(1)'), /href="#\/title\/29\/section\/1910\.134"/);
  assert.equal(articleNewsTitle({ category: 'rules', title: 'T', link: 'L', published_at: '2026-09-01', cfr_parts: [{ title: 40, part: 261 }] }), 40);
  NEWS_CITE_RE.lastIndex = 0;
  assert.ok(NEWS_CITE_RE.test('29 CFR 1910.1200'));
});

test('paragraphPathFrom walks folded markers without repeating siblings', () => {
  const paras = [
    { lvl: 0, marks: '' },
    { lvl: 1, marks: '(a)(1)' },
    { lvl: 2, marks: '(2)' },
    { lvl: 3, marks: '(i)' },
    { lvl: 1, marks: '(5)(A)' },
    { lvl: 2, marks: '(B)' },
    { lvl: 1, marks: '(b)' },
    { lvl: 2, marks: '(2)(A)' },
    { lvl: 3, marks: '(B)' },
    { lvl: 2, marks: '' },
  ];
  assert.equal(paragraphPathFrom(paras, 0), '');
  assert.equal(paragraphPathFrom(paras, 1), '(a)(1)');
  assert.equal(paragraphPathFrom(paras, 2), '(a)(2)');
  assert.equal(paragraphPathFrom(paras, 3), '(a)(2)(i)');
  assert.equal(paragraphPathFrom(paras, 4), '(5)(A)');
  assert.equal(paragraphPathFrom(paras, 5), '(5)(B)');
  assert.equal(paragraphPathFrom(paras, 7), '(b)(2)(A)');
  assert.equal(paragraphPathFrom(paras, 8), '(b)(2)(B)');
  assert.equal(paragraphPathFrom(paras, 9), '');
});

import { CONST_FULL_HREF } from '../src/core/constitution';
import {
  CONST_AMENDMENT_ERAS, CONST_CHARTER_PARTS, CONST_LANDMARK_CLAUSES, CONST_PREAMBLE_TEXT,
  CONST_SINGLE_ARTICLES_SUMMARY,
  amendmentName, cleanConstUnitText, constAmendmentStatusNote, constAmendmentYear, constArticleSummary,
  constCitation, constGroups, constSectionShortName, constUnitClauses, constUnitEyebrow, constUnitName, constUnitNameById,
  constUnitSubhead, formatConstClauseHtml, formatConstNoteParagraphHtml, markAsteriskElisions,
  normalizeConstNoteText, splitClauses, splitConstNoteParagraphs, splitConstParagraphs, toRoman,
} from '../src/core/constitution_text';
import { constContentsHtml } from '../src/views/library_constitution';
import {
  USC_LANDMARK_STATUTES, formatUscDivisionText, stripDuplicateUscNoteHeading, uscDeskSummary,
  uscLandmarkHref, uscNoteDisplayHeading, uscSectionEyebrow, uscSectionSubhead, uscTitleSummary,
} from '../src/core/usc_text';
import {
  PLAW_LANDMARK_LAWS, formatPlawGroupLabel, formatPlawSectionLabel, groupCongressLawsByPeriod,
  plawDisplayHeadings, plawEyebrow, plawLandmarkHref, plawPopularName, validPlawDate,
} from '../src/core/plaw_text';
import { plawTabHtml } from '../src/views/library_plaw';
import { uscTabHtml } from '../src/views/library_usc';
import {
  CFR_LANDMARK_REGULATIONS,
  cfrDeskSummary,
  cfrLandmarkHref,
  cfrSectionEyebrow,
  cfrSectionSubhead,
  cfrTitleSearchTerms,
  cleanCfrHeading,
  dedupeCfrFrontHtml,
  formatCfrSubpartHeader,
  formatCfrTocItem,
} from '../src/core/cfr_text';
import { libFrontHtml } from '../src/views/library';
import { frameworkLandingHtml } from '../src/components/framework_landing';
import { cfrLandingHtml, plawLandingHtml, uscLandingHtml } from '../src/views/framework_landings';
import { installedCorpusSummary, rowName } from '../src/core/library_meta';
import { mergedRecentProvisions } from '../src/usage';
import { binActivityByDay } from '../src/components/home_hero';

test('constCitation writes the Bluebook form of a Constitution unit', () => {
  assert.equal(constCitation('Art. I, § 8'), 'U.S. Const. art. I, § 8');
  assert.equal(constCitation('Art. V'), 'U.S. Const. art. V');
  assert.equal(constCitation('Amdt. XIV, § 1'), 'U.S. Const. amend. XIV, § 1');
  assert.equal(constCitation('Amdt. I'), 'U.S. Const. amend. I');
  assert.equal(constCitation('Preamble'), 'U.S. Const. pmbl.');
  assert.equal(toRoman(27), 'XXVII');
});

test('splitClauses splits numbered clauses and leaves plain text whole', () => {
  const two = splitClauses('1 The House shall be chosen every second Year. 2 No Person shall be a Representative under 25.');
  assert.deepEqual(two.map(c => c.n), [1, 2]);
  assert.equal(two[1].text, 'No Person shall be a Representative under 25.');
  assert.deepEqual(splitClauses('Congress shall make no law respecting religion.'), [{ n: null, text: 'Congress shall make no law respecting religion.' }]);
  // A "1" that never reaches a "2" is not a numbered list.
  assert.equal(splitClauses('1 Year after the ratification of this article.')[0].n, null);
  // A number inside a sentence (no closing punctuation before it) does not split.
  assert.equal(splitClauses('1 Each State shall have 2 Senators. 2 The Senate shall choose.').length, 2);
  // Art. I § 2 regression: bracketed clause heads must still split (Clauses 3–5 were merging into 2).
  const art1s2 = splitClauses('1 The House shall be chosen every second Year. 2 No Person shall be a Representative under 25. 3 [Representatives] shall be apportioned. 4 When vacancies happen. 5 The House shall choose.');
  assert.deepEqual(art1s2.map(c => c.n), [1, 2, 3, 4, 5]);
  // The real GPO text: clause 3 carries the bracketed superseded form and GPO asterisks.
  const real = splitClauses('1 The House of Representatives shall be composed of Members chosen every second Year, * * * * * * and the Electors in each State shall have the Qualifications requisite. 2 No Person shall be a Representative who shall not have attained to the Age of twenty five Years. 3 [Representatives and direct Taxes shall be apportioned among the several States, three fifths of all other Persons.] * * * * * * The actual Enumeration shall be made within three Years. 4 When vacancies happen in the Representation from any State, the Executive Authority thereof shall issue Writs of Election. 5 The House of Representatives shall chuse their Speaker and other Officers.');
  assert.deepEqual(real.map(c => c.n), [1, 2, 3, 4, 5]);
  assert.ok(real[2].text.startsWith('[Representatives'));
});

test('GPO asterisk ellipses render as one quiet omission ellipsis', () => {
  assert.equal(
    markAsteriskElisions('chosen every second Year, * * * * * * and the Electors'),
    'chosen every second Year, <span class="reg-elide" role="img" aria-label="Text omitted">…</span> and the Electors',
  );
  assert.equal(markAsteriskElisions('plain text without markers'), 'plain text without markers');
  assert.equal(markAsteriskElisions('two ** markers'), 'two <span class="reg-elide" role="img" aria-label="Text omitted">…</span> markers');
});

test('rowName drops names that repeat their own label', () => {
  assert.equal(rowName('[Reserved]', 'Reserved'), '');
  assert.equal(rowName('[Reserved]', 'General'), 'General');
  assert.equal(rowName('General', 'General'), '');
  assert.equal(rowName('1910.1200', 'Hazard communication'), 'Hazard communication');
});

test('installedCorpusSummary counts every corpus from one place', () => {
  const s = installedCorpusSummary({
    catalog: {
      titles: [
        { title: 29, installed: { whole: true, section_count: 2000, bytes: 5_000_000 } },
        { title: 40, installed: { whole: false, section_count: 500, bytes: 1_000_000 } },
        { title: 34, reserved: true },
      ],
    },
    usc: [{ title: 29, section_count: 900, bytes: 2_000_000 }, { title: 42, section_count: 400, bytes: 1_000_000 }],
    constitution: { installed: true, unit_count: 50, note_count: 12, bytes: 932_000, meta: {}, outline: [] },
    plaw: { installed: true, law_count: 2204, usc_link_count: 3, bytes: 318_000_000, meta: {}, congresses: [], first_congress: 1, current_congress: 119 },
  });
  assert.equal(s.cfr.titles, 2);
  assert.equal(s.cfr.sections, 2500);
  assert.equal(s.usc.titles, 2);
  assert.equal(s.totals.titles, 6);
  assert.equal(s.totals.sections, 2500 + 1300 + 50);
  assert.equal(s.totals.bytes, 6_000_000 + 3_000_000 + 932_000 + 318_000_000);
});

test('binActivityByDay buckets local dates into the trailing window', () => {
  // 2026-01-07 is a Wednesday.
  const now = new Date(Date.UTC(2026, 0, 7, 18, 0));
  const bins = binActivityByDay(
    ['2026-01-07T09:00:00Z', '2026-01-07T10:00:00Z', '2026-01-05T12:00:00Z', '2025-12-25T12:00:00Z', null, 'garbage', '2026-02-01T00:00:00Z'],
    14,
    now,
  );
  assert.equal(bins.length, 14);
  assert.equal(bins[13], 2); // today
  assert.equal(bins[11], 1); // two days ago
  assert.equal(bins[0], 1); // Christmas (13 days back)
  assert.equal(bins.reduce((a, b) => a + b, 0), 4); // future + invalid excluded
  // empty input → honest zero bars
  const empty = binActivityByDay([], 14, now);
  assert.equal(empty.every(n => n === 0), true);
});

test('constGroups orders the Preamble, articles and amendments', () => {
  const u = (id: string, kind: 'preamble' | 'section' | 'article' | 'amendment', article: number | null, amendment: number | null, section: number | null, label: string) =>
    ({ id, kind, article, amendment, section, label, chars: 1, note_count: 0 });
  const g = constGroups([
    u('preamble', 'preamble', null, null, null, 'Preamble'),
    u('art1-s1', 'section', 1, null, 1, 'Art. I, § 1'),
    u('art1-s2', 'section', 1, null, 2, 'Art. I, § 2'),
    u('art5', 'article', 5, null, null, 'Art. V'),
    u('amdt14-s1', 'amendment', null, 14, 1, 'Amdt. XIV, § 1'),
  ]);
  assert.equal(g.preamble?.label, 'Preamble');
  assert.deepEqual(g.articles.map(a => [a.label, a.units.length]), [['Article I', 2], ['Article V', 1]]);
  assert.equal(g.amendments[0].name, 'Citizenship, due process and equal protection');
  assert.equal(constUnitNameById('preamble'), 'Purposes of the Constitution');
  assert.equal(constUnitNameById('art1-s9'), 'Limits on Congress');
  assert.equal(constUnitNameById('amdt14-s1'), 'Citizenship, privileges or immunities, due process, and equal protection');
  assert.equal(constUnitNameById('amdt27'), 'Changes to Congress’s pay');
  assert.equal(constUnitNameById('art6'), 'Debts, Supremacy and Oaths');
  assert.equal(constUnitNameById('unknown'), '');
});

import { congressYears, lawCitation, lawShort, ordinal, plawCounts, plawPrivateCount, splitLawTypes } from '../src/core/plaw';
import { isUscAppendix, uscCite, uscTitleLabel } from '../src/core/usc_label';

test('Public Law names, citations and Congress years', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 113, 118, 122].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '113th', '118th', '122nd']);
  assert.equal(congressYears(118), '2023–2024');
  assert.equal(congressYears(113), '2013–2014');
  const law = { congress: 118, number: 5, law_type: 'public' as const, statute: '137 Stat. 50', approved_date: '2023-06-03' };
  assert.equal(lawShort(law), 'Pub. L. 118-5');
  assert.equal(lawCitation(law), 'Pub. L. No. 118-5, 137 Stat. 50 (2023)');
  assert.equal(lawCitation({ ...law, law_type: 'private', statute: null, approved_date: null }), 'Priv. L. No. 118-5');
});

test('Private laws count with their Congress and list after the public ones (FT-25)', () => {
  const st = { congresses: [
    { congress: 118, law_type: 'public' as const, laws: 10 },
    { congress: 118, law_type: 'private' as const, laws: 2 },
    { congress: 117, law_type: 'public' as const, laws: 4 },
  ] } as unknown as Parameters<typeof plawCounts>[0];
  assert.deepEqual([...plawCounts(st)], [[118, 12], [117, 4]]);
  assert.equal(plawPrivateCount(st), 2);
  assert.equal(plawPrivateCount(null), 0);
  const rows = [{ id: '118-5', law_type: 'public' as const }, { id: '118-pvt-1', law_type: 'private' as const }, { id: '118-4', law_type: 'public' as const }];
  const split = splitLawTypes(rows);
  assert.deepEqual(split.public.map(r => r.id), ['118-5', '118-4']);
  assert.deepEqual(split.private.map(r => r.id), ['118-pvt-1']);
});

test('U.S. Code appendix titles are keyed 100 + N', () => {
  assert.equal(isUscAppendix(105), true);
  assert.equal(isUscAppendix(42), false);
  assert.equal(uscTitleLabel(105), '5a');
  assert.equal(uscTitleLabel(29), '29');
  assert.equal(uscCite(128), '28 U.S.C. App.');
  assert.equal(uscCite(29), '29 U.S.C.');
});

import { agendaDate, editionLabel, parseAgendaCfr, parseAgendaUsc, stageKey, stageShort } from '../src/core/agenda';

test('Unified Agenda editions, dates and stages read plainly', () => {
  assert.equal(editionLabel('202510'), 'Fall 2025');
  assert.equal(editionLabel('202504'), 'Spring 2025');
  assert.equal(editionLabel('201200'), '2012');
  assert.equal(agendaDate('10/00/2025'), 'Oct 2025');
  assert.equal(agendaDate('03/15/2026'), 'Mar 15, 2026');
  assert.equal(agendaDate('To Be Determined'), 'To Be Determined');
  assert.equal(stageShort('Final Rule Stage'), 'Final rule');
  assert.equal(stageKey('Long-Term Actions'), 'long_term');
  assert.equal(stageShort('Something new'), 'Something new');
});

test('Unified Agenda CFR and legal-authority strings become reader links', () => {
  assert.deepEqual(parseAgendaCfr('29 CFR 1910'), { title: 29, part: '1910', section: null });
  assert.deepEqual(parseAgendaCfr('40 CFR 261.3'), { title: 40, part: '261', section: '261.3' });
  assert.equal(parseAgendaCfr('Not Yet Determined'), null);
  assert.deepEqual(parseAgendaUsc('29 U.S.C. 655'), { title: 29, section: '655' });
  assert.deepEqual(parseAgendaUsc('42 USC 7401 et seq'), { title: 42, section: '7401' });
  assert.equal(parseAgendaUsc('Pub. L. 117-58'), null);
});

import {
  anyFrameworkInstalled, frameworkGroups, mergeFrameworks, otherFrameworkInstalled, parseFrameworkFilter,
} from '../src/core/search_frameworks';

test('cross-framework search blocks become one row shape, installed frameworks only', () => {
  const groups = frameworkGroups({
    query: 'silica', title: 'all', total: 3, results: [], ms: 1,
    usc: { installed: true, total: 40, results: [
      { id: '655', heading: 'Standards', status: null, usc_title: 29, snippet: 'a \x02silica\x03 rule' },
      { id: '101', heading: 'Rules', status: 'repealed', usc_title: 105, snippet: '' },
    ] },
    fr: { installed: true, total: 1, results: [
      { document_number: '2026-00001', type: 'Rule', title: 'Silica', abstract: 'An abstract.', publication_date: '2026-01-05', citation: '91 FR 100', snippet: '' },
    ] },
    constitution: { installed: false, total: 0, results: [] },
    plaw: { installed: true, total: 1, results: [
      { id: '114-2', congress: 114, law_type: 'public', number: 2, statute: '129 Stat. 5', title: 'Second law', approved_date: '2015-02-01', snippet: null },
    ] },
    agenda: { installed: true, total: 3, results: [
      { rin: '1218-AD39', edition: '202510', title: 'Heat', stage: 'Final Rule Stage', parent_acronym: 'DOL', snippet: '' },
    ] },
  });
  assert.deepEqual(groups.map(g => g.key), ['usc', 'plaw', 'fr', 'agenda']);
  const [usc, plaw, fr, agenda] = groups;
  assert.equal(usc.total, 40);
  assert.deepEqual([usc.rows[0].href, usc.rows[0].num], ['#/usc/29/section/655', '29 U.S.C. § 655']);
  assert.deepEqual([usc.rows[1].num, usc.rows[1].meta], ['5 U.S.C. App. § 101', 'repealed']);
  assert.deepEqual([plaw.rows[0].href, plaw.rows[0].num], ['#/law/114-2', 'Pub. L. 114-2']);
  assert.deepEqual([fr.rows[0].href, fr.rows[0].num, fr.rows[0].snippet], ['#/news/fr/2026-00001', '91 FR 100', 'An abstract.']);
  assert.equal(agenda.total, 3);                             // the API's distinct-rule count, unchanged
  assert.equal(agenda.rows[0].href, '#/news/agenda/1218-AD39?edition=202510');
  assert.equal(agenda.rows[0].meta, 'DOL — Final rule — Fall 2025');
  assert.equal(parseFrameworkFilter('usc'), 'usc');
  assert.equal(parseFrameworkFilter('state'), 'all');
  assert.equal(parseFrameworkFilter(null), 'all');
});

test('Home and search stay open without a CFR title when another framework is installed (FT-02)', () => {
  const none = mergeFrameworks(null, 0, 0);
  assert.deepEqual(none, { cfr: 0, usc: 0, constitution: false, plaw: false, agenda: false, fr: false });
  assert.equal(anyFrameworkInstalled(none), false);
  assert.equal(otherFrameworkInstalled(none), false);
  // The caller's own title lists win over the endpoint's counts.
  const usc = mergeFrameworks({ cfr: 3, usc: 0, constitution: false, plaw: false, agenda: false, fr: false }, 0, 2);
  assert.deepEqual([usc.cfr, usc.usc], [0, 2]);
  assert.equal(otherFrameworkInstalled(usc), true);
  const cfrOnly = mergeFrameworks({ cfr: 1, usc: 0, constitution: false, plaw: false, agenda: false, fr: false }, 1, 0);
  assert.equal(otherFrameworkInstalled(cfrOnly), false);
  assert.equal(anyFrameworkInstalled(cfrOnly), true);
  for (const k of ['constitution', 'plaw', 'agenda', 'fr'] as const) {
    assert.equal(otherFrameworkInstalled({ ...none, [k]: true }), true, k);
  }
});

test('openItemFromHash names the non-CFR unit on screen for Claude (TL-09)', () => {
  assert.deepEqual(openItemFromHash('#/usc/42/section/2000e%E2%80%932'),
    { corpus: 'usc', key: '2000e\u20132', collection: '42', label: '42 U.S.C. \u00a7 2000e\u20132' });
  assert.equal(openItemFromHash('#/usc/42/section/655/b?p=(b)(1)')?.key, '655');
  assert.equal(openItemFromHash('#/usc/105/section/App-rule1')?.label.startsWith('5 U.S.C. App.'), true);
  assert.equal(openItemFromHash('#/usc/42/'), null);
  assert.equal(openItemFromHash('#/usc/42/node/ch21'), null);
  assert.deepEqual(openItemFromHash('#/constitution/amdt14-s1'),
    { corpus: 'constitution', key: 'amdt14-s1', label: 'U.S. Constitution \u2014 amdt14-s1' });
  assert.equal(openItemFromHash('#/constitution/'), null);
  assert.equal(openItemFromHash('#/law/117-58/s1')?.key, '117-58');
  assert.equal(openItemFromHash('#/law/118-pvt-3')?.label, 'Private Law 118-3');
  assert.deepEqual(openItemFromHash('#/news/fr/2026-20001'), { corpus: 'fr', key: '2026-20001', label: 'FR Doc. 2026-20001' });
  assert.deepEqual(openItemFromHash('#/news/agenda/1218-ad39?edition=202510'),
    { corpus: 'agenda', key: '1218-AD39', label: 'RIN 1218-AD39', collection: '202510' });
  assert.equal(openItemFromHash('#/news/agenda/1218-AD39?edition=bad')?.collection, undefined);
  assert.equal(openItemFromHash('#/title/29/section/1910.134'), null);
  assert.equal(openItemFromHash('#/news'), null);
  assert.equal(openItemFromHash('#/law/%E0%A4%A'), null);
  assert.equal(openItemFromHash('#/law/' + 'x'.repeat(300)), null);
});

test('Accident injury lines name the degree and the fall, skipping blanks (FT-28)', () => {
  assert.equal(accidentInjuryLine({ degree: 'Fatality', degree_code: '1', fall_distance_ft: 20, fall_height_ft: 25, fatality_cause_code: '4' }),
    'Fatality — fell 20 ft from a height of 25 ft — DOL cause code 4');
  assert.equal(accidentInjuryLine({ degree: 'Hospitalized injury', fall_height_ft: 12 }), 'Hospitalized injury — fall from a height of 12 ft');
  assert.equal(accidentInjuryLine({ degree: null, degree_code: '9' }), 'Injury degree code 9');
  assert.equal(accidentInjuryLine({}), 'Injury');
});

import {
  assessIntegrityTarget,
  groupIntegrity,
  incompleteTitleNotice,
  mergeCorpusIntegrityReport,
  provenanceRows,
  shortHash,
  statusWord,
  worstStatus,
} from '../src/core/integrity';

test('The integrity report groups by framework and store, worst status first (FT-07)', () => {
  const report = {
    status: 'WARN' as const, summary: { OK: 2, WARN: 1, INFO: 1 },
    items: [
      { corpus: 'cfr', target: 'title 29', check: 'database', status: 'OK' as const, detail: 'ok' },
      { corpus: 'cfr', target: 'title 29', check: 'missing_leaves', status: 'WARN' as const, detail: '2 leaves' },
      { corpus: 'cfr', target: 'title 29', check: 'provenance', status: 'INFO' as const, detail: '…',
        provenance: { edition: '2026-11-12', xml_sha256: 'a'.repeat(64), fetched_at: 'unknown' } },
      { corpus: 'usc', target: 'title 4', check: 'database', status: 'OK' as const, detail: 'ok' },
      { corpus: 'plaw', target: 'corpus', check: 'installed', status: 'INFO' as const, detail: 'Public Laws not installed' },
    ],
  };
  const groups = groupIntegrity(report);
  assert.deepEqual(groups.map(g => [g.corpus, g.status, g.installed]), [['usc', 'OK', true], ['plaw', 'INFO', false], ['cfr', 'WARN', true]]);
  assert.equal(groups[2].label, 'Code of Federal Regulations');
  const t29 = groups[2].targets[0];
  assert.deepEqual(t29.checks.map(c => c.check), ['database', 'missing_leaves']);
  assert.deepEqual(provenanceRows(t29.provenance).map(r => r.label), ['Edition', 'Fetched', 'Source SHA-256']);
  assert.equal(shortHash('a'.repeat(64)), 'aaaaaaaaaaaa…');
  assert.equal(shortHash('unknown'), 'unknown');
  assert.equal(worstStatus(['INFO', 'OK', 'FAIL', 'WARN']), 'FAIL');
  assert.equal(worstStatus(['INFO']), 'INFO');
  assert.equal(statusWord('WARN'), 'Check');
  assert.deepEqual(groupIntegrity(null), []);
});

test('An incomplete CFR title says how many sections are missing (FT-08)', () => {
  assert.equal(incompleteTitleNotice({ missing_sections: 0 }), '');
  assert.equal(incompleteTitleNotice({ missing_sections: null }), '');
  assert.equal(incompleteTitleNotice(null), '');
  assert.equal(incompleteTitleNotice({ missing_sections: 1, missing_sample: ['1910.999'] }),
    '1 section listed in eCFR’s table of contents had no text in this download (for example §\u00a01910.999), so it isn’t in this copy.');
  assert.match(incompleteTitleNotice({ missing_sections: 12, missing_sample: ['1', '2', '3', '4'] }), /^12 sections .*\(for example §\u00a01, §\u00a02, §\u00a03\), so they aren’t/);
});

test('integrity triage separates real repairs/updates from parser notes and builds fix actions', () => {
  const healthyWithNoise = assessIntegrityTarget('cfr', 'Code of Federal Regulations', {
    target: 'title 29',
    status: 'WARN',
    checks: [
      { corpus: 'cfr', target: 'title 29', check: 'database', status: 'OK', detail: 'title-29.sqlite3: ok' },
      { corpus: 'cfr', target: 'title 29', check: 'unknown_tags', status: 'WARN', detail: '{"FOO": 2}' },
      { corpus: 'cfr', target: 'title 29', check: 'source_xml', status: 'INFO', detail: 'title-29.xml.tmp not cached on disk; nothing to re-hash' },
    ],
    provenance: { edition: '2026-12-10' },
  }, new Map([[29, 'Labor']]));
  assert.equal(healthyWithNoise.health, 'healthy');
  assert.equal(healthyWithNoise.displayLabel, 'Title 29 — Labor');
  assert.equal(healthyWithNoise.editionLabel, 'Edition 2026-12-10');
  assert.equal(healthyWithNoise.fix, null);
  assert.equal(healthyWithNoise.technicalNotes.length, 2);

  const staleTitle = assessIntegrityTarget('cfr', 'Code of Federal Regulations', {
    target: 'title 29',
    status: 'WARN',
    checks: [
      { corpus: 'cfr', target: 'title 29', check: 'upstream', status: 'WARN', detail: 'edition 2026-11-01, eCFR has 2026-12-20' },
    ],
    provenance: { edition: '2026-11-01' },
  });
  assert.equal(staleTitle.health, 'update');
  assert.equal(staleTitle.fix?.url, '/api/library/29/update');
  assert.equal(staleTitle.fix?.jobTitleKey, 29);

  const corruptTitle = assessIntegrityTarget('cfr', 'Code of Federal Regulations', {
    target: 'title 40',
    status: 'WARN',
    checks: [
      { corpus: 'cfr', target: 'title 40', check: 'missing_leaves', status: 'WARN', detail: '2 structure leaves had no XML text, e.g. 261.4' },
    ],
    provenance: null,
  });
  assert.equal(corruptTitle.health, 'repair');
  assert.equal(corruptTitle.fix?.url, '/api/library/download');
  assert.deepEqual(corruptTitle.fix?.body, { title: 40 });

  const merged = mergeCorpusIntegrityReport(
    {
      status: 'OK',
      summary: { OK: 1 },
      items: [
        { corpus: 'cfr', target: 'title 29', check: 'database', status: 'OK', detail: 'ok' },
        { corpus: 'fr', target: 'corpus', check: 'database', status: 'OK', detail: 'ok' },
      ],
    },
    {
      status: 'WARN',
      summary: { WARN: 1 },
      items: [
        { corpus: 'cfr', target: 'title 29', check: 'upstream', status: 'WARN', detail: 'edition 2026-11-01, eCFR has 2026-12-20' },
      ],
      online: true,
    },
    'cfr',
  );
  assert.equal(merged.status, 'WARN');
  assert.equal(merged.summary.OK, 1);
  assert.equal(merged.summary.WARN, 1);
  assert.equal(merged.items.length, 2);
});

import { mergeWorkspaceRecords, parseSecKey, sameSection, secKey } from '../src/core/projects_store';

test('section keys carry the tier so CFR and U.S.C. Title 26 stay apart', () => {
  assert.equal(secKey(26, '1'), 'federal-reg|26|1');
  assert.equal(secKey(26, '1', 'federal-statute'), 'federal-statute|26|1');
  assert.deepEqual(parseSecKey('federal-statute|26|1'), { tier: 'federal-statute', title: 26, id: '1' });
  assert.deepEqual(parseSecKey('federal-reg|29|1910.134'), { tier: 'federal-reg', title: 29, id: '1910.134' });
  assert.deepEqual(parseSecKey('garbage'), { tier: DEFAULT_TIER, title: 0, id: '' });
  assert.equal(sameSection({ title: 26, id: '1', label: 'x', tier: 'federal-reg' }, { title: 26, id: '1', label: 'y', tier: 'federal-statute' }), false);
  assert.equal(sameSection({ title: 26, id: '1', label: 'x' }, { title: 26, id: '1', label: 'y' }), true);
});

test('import merge is field-by-field and never >=-clobbers', () => {
  const local = {
    id: 'w1', name: 'Old', tags: [], created_at: '', updated_at: '2026-01-04T00:00:00Z',
    sections: [
      { title: 29, id: '1910.134', label: '§ 1910.134', tier: 'federal-reg', note: 'local note',
        clips: [{ id: 'c1', urri: '', cite: '29 CFR 1910.134', excerpt: '', footnotes: [], edition: '', fetched_at: '', source_url: '', clipped_at: '' }] },
      { title: 29, id: '1910.135', label: '§ 1910.135', tier: 'federal-reg', note: 'only here' },
    ],
  };
  const incoming = {
    id: 'w1', name: 'New', tags: [], created_at: '', updated_at: '2026-01-05T00:00:00Z',
    sections: [
      { title: 29, id: '1910.134', label: '§ 1910.134', tier: 'federal-reg', note: 'incoming note',
        clips: [{ id: 'c2', urri: '', cite: '29 CFR 1910.134(a)', excerpt: '', footnotes: [], edition: '', fetched_at: '', source_url: '', clipped_at: '' }] },
    ],
  };
  const merged = mergeWorkspaceRecords(local, incoming);
  assert.equal(merged.name, 'New');
  assert.equal(merged.updated_at, '2026-01-05T00:00:00Z');
  assert.equal(merged.sections.length, 2);                     // the local-only pin survives
  const s134 = merged.sections.find(s => s.id === '1910.134')!;
  assert.equal(s134.note, 'incoming note');                    // newer section wins
  assert.equal(s134.clips!.length, 2);                         // clips union by id, no duplicates
  assert.equal(new Set(s134.clips!.map(c => c.id)).size, 2);
  const s135 = merged.sections.find(s => s.id === '1910.135')!;
  assert.equal(s135.note, 'only here');
});

// --- Calendar model: pure month grid, countdowns and day grouping ---

import {
  addDays,
  agencyLabel,
  calendarHash,
  calendarQueryRecord,
  countdownLabel,
  daysBetween,
  deadlineRows,
  decodeCalendarQuery,
  defaultFilters,
  defaultKindsForSources,
  defaultQueryState,
  enactedEvents,
  eventDayKey,
  eventsByDay,
  exportHref,
  facetCounts,
  filterEvents,
  filtersActive,
  gridKeyMove,
  installedEditionMap,
  isIsoDay,
  lifecycleSteps,
  monthMatrix,
  monthWindow,
  parseDateParam,
  parseSources,
  pinMatchesEvent,
  pinPart,
  PROJECTED_MAX_GROUPS,
  PROJECTED_PREVIEW_ROWS,
  projectedEvents,
  projectedPlan,
  radarBuckets,
  scopeEvents,
  shiftMonth,
  staleEditionNotes,
  visibleProjectedGroups,
  visibleProjectedRows,
  writeCalendarHash,
} from '../src/core/calendar_model';
import type { CalendarEvent } from '../src/core/calendar_model';

const calEvent = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: 'fr:2026-0001:effective_date:2026-12-24',
  source: 'fr',
  kind: 'effective_date',
  date: '2026-12-24',
  precision: 'day',
  title: 'Test rule',
  agency: 'osha',
  agencies: ['osha'],
  doc_type: 'Rule',
  document_number: '2026-0001',
  citation: '91 FR 1',
  cfr_refs: [],
  docket_ids: [],
  rins: [],
  lifecycle: { publication_date: '2026-11-01', comments_close_on: null, effective_on: '2026-12-24', scheduled_on: null },
  ...over,
});

test('calendar model: ISO days, month windows and the 42-key matrix', () => {
  assert.equal(isIsoDay('2024-02-29'), true);
  assert.equal(isIsoDay('2026-02-29'), false);
  assert.equal(isIsoDay('2026-13-01'), false);
  assert.equal(isIsoDay('2026-1-01'), false);
  assert.equal(isIsoDay('nope'), false);

  assert.deepEqual(monthWindow('2026-02-14'), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(monthWindow('2024-02-14'), { start: '2024-02-01', end: '2024-02-29' });

  const grid = monthMatrix(2026, 12);
  assert.equal(grid.length, 42);
  assert.equal(monthMatrix(2026, 2)[0], '2026-02-01');   // month starting on Sunday
  assert.equal(monthMatrix(2026, 8)[6], '2026-08-01');   // month starting on Saturday
  assert.equal(grid[0], '2026-11-29');            // Sunday before Dec 1
  assert.equal(grid[2], '2026-12-01');            // Tuesday
  assert.equal(grid[41], '2027-01-09');
  assert.equal(new Set(grid).size, 42);
  assert.equal(grid[0], monthMatrix(2026, 12)[0]);
});

test('calendar model: day arithmetic and month clamping', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(daysBetween('2026-12-24', '2027-01-01'), 8);

  assert.equal(shiftMonth('2026-03-31', -1), '2026-02-28');
  assert.equal(shiftMonth('2024-01-31', 1), '2024-02-29');
  assert.equal(shiftMonth('2028-02-29', 12), '2029-02-28');
  assert.equal(shiftMonth('2026-12-24', 1), '2027-01-24');

  assert.equal(parseDateParam(null, '2026-12-24'), '2026-12-24');
  assert.equal(parseDateParam('2026-02-31', '2026-12-24'), '2026-02-28');
  assert.equal(parseDateParam('2026-13-01', '2026-12-24'), '2026-12-24');
  assert.equal(parseDateParam('garbage', '2026-12-24'), '2026-12-24');
  assert.equal(parseDateParam('2027-01-05', '2026-12-24'), '2027-01-05');
});

test('calendar model: countdowns, lifecycle and agency labels', () => {
  assert.deepEqual(countdownLabel('2026-12-24', '2026-12-24'), { state: 'today', days: 0 });
  assert.deepEqual(countdownLabel('2026-12-25', '2026-12-24'), { state: 'future', days: 1 });
  assert.deepEqual(countdownLabel('2026-12-27', '2026-12-24'), { state: 'future', days: 3 });
  assert.deepEqual(countdownLabel('2027-01-11', '2026-12-24'), { state: 'future', days: 18 });
  assert.deepEqual(countdownLabel('2026-12-21', '2026-12-24'), { state: 'past', days: 3 });
  assert.equal(countdownLabel('not-a-day', '2026-12-24'), null);

  const steps = lifecycleSteps(calEvent({
    lifecycle: {
      publication_date: '2026-11-03',
      comments_close_on: '2026-12-02',
      effective_on: '2027-01-15',
      scheduled_on: '2026-10-30',
    },
  }));
  assert.deepEqual(steps.map(s => s.key), ['scheduled_on', 'publication_date', 'comments_close_on', 'effective_on']);
  assert.deepEqual(lifecycleSteps(calEvent({ lifecycle: { publication_date: null, comments_close_on: null, effective_on: '2026-12-24', scheduled_on: null } })).map(s => s.label), ['Effective']);

  assert.equal(agencyLabel('osha'), 'OSHA');
  assert.equal(agencyLabel('wage-and-hour-division'), 'Wage and Hour Division');
  assert.equal(agencyLabel(null), '');
});

test('calendar model: day grouping drops month-precision events and sorts by kind', () => {
  const late = calEvent({ id: 'b', kind: 'effective_date', document_number: '2026-0002' });
  const early = calEvent({ id: 'a', kind: 'comment_deadline', date: '2026-12-24', document_number: '2026-0003' });
  const projected = calEvent({ id: 'c', kind: 'publication', precision: 'month', date: '2026-12-01', document_number: '2026-0004' });
  const map = eventsByDay([late, projected, early]);
  assert.equal(map.size, 1);
  assert.deepEqual(map.get('2026-12-24')!.map(e => e.kind), ['comment_deadline', 'effective_date']);
  assert.equal(eventDayKey(projected), null);
  assert.equal(eventDayKey(early), '2026-12-24');
});

test('calendar model: projected Agenda months and enacted laws stay off the day grid', () => {
  const projected = calEvent({ id: 'ag', source: 'agenda', kind: 'agenda_nprm', precision: 'month', date: '2026-12-01', document_number: 'RIN-1', rin: 'RIN-1' });
  const enacted = calEvent({ id: 'law', source: 'plaw', kind: 'plaw_enacted', date: '2026-12-20', document_number: '119-1', law_id: '119-1' });
  const day = calEvent({ id: 'd' });
  assert.deepEqual(projectedEvents([projected, enacted, day], '2026-12').map(e => e.id), ['ag']);
  assert.deepEqual(projectedEvents([projected], '2027-01'), []);
  assert.deepEqual(enactedEvents([projected, enacted, day], '2026-12').map(e => e.id), ['law']);
  assert.equal(eventDayKey(enacted), null);
  assert.equal(eventsByDay([enacted, projected]).size, 0);
  // The radar's bands take the same two out: the month step is shown under Projected instead.
  const bands = radarBuckets([projected, enacted, day], '2026-12-24');
  assert.deepEqual([...bands.week, ...bands.days30, ...bands.days90].map(e => e.id), ['d']);
  assert.deepEqual([projected, enacted].filter(e => e.precision === 'month').map(e => e.id), ['ag']);
});

test('calendar model: projected milestones group by agency, cap their preview and split undated', () => {
  const step = (agency: string, n: number, over: Partial<CalendarEvent> = {}) => calEvent({
    id: `agenda:${agency || 'none'}:${n}`,
    source: 'agenda',
    kind: 'agenda_nprm',
    precision: 'month',
    date: '2026-08-01',
    agency,
    agencies: agency ? [agency] : [],
    title: `Step ${n}`,
    document_number: `RIN-${agency || 'none'}-${n}`,
    rin: `RIN-${agency || 'none'}-${n}`,
    edition: '202510',
    lifecycle: { publication_date: null, comments_close_on: null, effective_on: null, scheduled_on: null },
    ...over,
  });

  const osha = [1, 2, 3, 4, 5].map(n => step('osha', n));
  const epa = [1, 2].map(n => step('epa', n));
  const msha = [step('msha', 1, { kind: 'agenda_final_rule' })];
  const undated = [1, 2, 3].map(n => step('osha', n, { date: '2026-07-01', undated: true }));

  const plan = projectedPlan([...msha, ...epa, ...osha, ...undated]);
  assert.equal(plan.dated.length, 3);
  assert.deepEqual(plan.dated.map(g => [g.key, g.events.length]), [['osha', 5], ['epa', 2], ['msha', 1]]);
  assert.deepEqual(plan.dated.map(g => g.label), ['OSHA', 'EPA', 'MSHA']);
  assert.deepEqual(plan.dated[0].events.map(e => e.title), ['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5']);
  // A run-month placeholder never joins a real month group.
  assert.ok(!plan.dated.some(g => g.events.some(e => e.undated)));
  assert.equal(plan.undated.key, 'undated');
  assert.equal(plan.undated.label, 'Date not yet set');
  assert.equal(plan.undated.events.length, 3);
  assert.equal(plan.undated.events[0].date, '2026-07-01');

  // Rows: three previewed per group, the rest behind the reveal.
  const busy = plan.dated[0];
  assert.deepEqual(visibleProjectedRows(busy, false), { rows: busy.events.slice(0, PROJECTED_PREVIEW_ROWS), more: 2 });
  assert.deepEqual(visibleProjectedRows(busy, true), { rows: busy.events, more: 0 });
  const short = plan.dated[1];
  assert.deepEqual(visibleProjectedRows(short, false), { rows: short.events, more: 0 });
  assert.equal(visibleProjectedRows(plan.undated, false).more, 0);

  // Groups: the busiest PROJECTED_MAX_GROUPS lead, the rest behind one reveal.
  const many = Array.from({ length: PROJECTED_MAX_GROUPS + 2 }, (_, i) => step(`agency-${i}`, i));
  const crowded = projectedPlan(many).dated;
  assert.equal(crowded.length, PROJECTED_MAX_GROUPS + 2);
  const capped = visibleProjectedGroups(crowded, false);
  assert.equal(capped.groups.length, PROJECTED_MAX_GROUPS);
  assert.equal(capped.more, 2);
  assert.equal(visibleProjectedGroups(crowded, true).groups.length, crowded.length);
  assert.equal(visibleProjectedGroups(crowded.slice(0, 2), false).more, 0);

  // A step naming no agency still lands somewhere readable.
  const bare = projectedPlan([step('', 1)]).dated;
  assert.deepEqual(bare.map(g => [g.key, g.label]), [['', 'Other agencies']]);
  assert.deepEqual(projectedPlan([]), { dated: [], undated: { key: 'undated', label: 'Date not yet set', events: [] } });
});

test('calendar model: source chips ride the query and refetch only when they narrow it', () => {
  assert.deepEqual(parseSources(null), ['fr', 'pi']);
  assert.deepEqual(parseSources('agenda,plaw'), ['agenda', 'plaw']);
  assert.deepEqual(parseSources('agenda,agenda,bogus'), ['agenda']);
  assert.deepEqual(parseSources(''), ['fr', 'pi']);
  const q = decodeCalendarQuery(new URLSearchParams('source=agenda,plaw&agency=osha'));
  assert.deepEqual(q.filters.sources, ['agenda', 'plaw']);
  assert.equal(calendarQueryRecord(q).source, 'agenda,plaw');
  assert.equal(calendarQueryRecord(defaultQueryState()).source, undefined);
  assert.equal(calendarHash({ ...defaultQueryState(), filters: { ...defaultFilters(), sources: ['agenda', 'plaw'] } }),
    '#/calendar?source=agenda%2Cplaw');
  // The pair in any order is still the default the server assumes.
  assert.equal(filtersActive({ ...defaultFilters(), sources: ['pi', 'fr'] }), false);
  assert.equal(filtersActive({ ...defaultFilters(), sources: ['fr'] }), true);
  assert.equal(filtersActive({ ...defaultFilters(), sources: ['fr', 'pi', 'plaw'] }), true);
});

test('calendar model: APG grid keys move focus and clamp across months', () => {
  assert.deepEqual(gridKeyMove('ArrowRight', false, '2026-12-31'), { date: '2027-01-01', monthDelta: 0 });
  assert.deepEqual(gridKeyMove('ArrowLeft', false, '2027-01-01'), { date: '2026-12-31', monthDelta: 0 });
  assert.deepEqual(gridKeyMove('ArrowUp', false, '2026-12-24'), { date: '2026-12-17', monthDelta: 0 });
  assert.deepEqual(gridKeyMove('ArrowDown', false, '2026-12-24'), { date: '2026-12-31', monthDelta: 0 });
  assert.deepEqual(gridKeyMove('Home', false, '2026-12-24'), { date: '2026-12-20', monthDelta: 0 });  // Thursday → Sunday
  assert.deepEqual(gridKeyMove('End', false, '2026-12-24'), { date: '2026-12-26', monthDelta: 0 });   // → Saturday
  assert.deepEqual(gridKeyMove('PageUp', false, '2026-01-31'), { date: '2025-12-31', monthDelta: -1 });
  assert.deepEqual(gridKeyMove('PageDown', false, '2026-01-31'), { date: '2026-02-28', monthDelta: 1 });
  assert.deepEqual(gridKeyMove('PageDown', false, '2024-01-31'), { date: '2024-02-29', monthDelta: 1 });
  assert.deepEqual(gridKeyMove('PageUp', false, '2026-03-31'), { date: '2026-02-28', monthDelta: -1 });
  assert.deepEqual(gridKeyMove('PageDown', false, '2026-03-31'), { date: '2026-04-30', monthDelta: 1 });
  assert.deepEqual(gridKeyMove('PageUp', false, '2024-03-31'), { date: '2024-02-29', monthDelta: -1 });
  assert.deepEqual(gridKeyMove('PageDown', true, '2028-02-29'), { date: '2029-02-28', monthDelta: 12 });
  assert.deepEqual(gridKeyMove('PageUp', true, '2028-02-29'), { date: '2027-02-28', monthDelta: -12 });
  assert.deepEqual(gridKeyMove('Enter', false, '2026-12-24'), { select: true });
  assert.deepEqual(gridKeyMove(' ', false, '2026-12-24'), { select: true });
  assert.equal(gridKeyMove('Escape', false, '2026-12-24'), null);
  assert.equal(gridKeyMove('PageDown', false, 'bad'), null);
});

test('calendar model: radar bands stop at 0, 7, 8, 30, 31, 90 and skip month days', () => {
  const at = (days: number, over: Partial<CalendarEvent> = {}) =>
    calEvent({ id: `e${days}`, date: addDays('2026-12-24', days), document_number: `2026-${String(days).padStart(4, '0')}`, ...over });
  const buckets = radarBuckets([
    at(-1), at(0), at(7), at(8), at(30), at(31), at(90), at(91),
    at(3, { precision: 'month' }),
  ], '2026-12-24');
  assert.deepEqual(buckets.week.map(e => e.date), ['2026-12-24', '2026-12-31']);
  assert.deepEqual(buckets.days30.map(e => e.date), ['2027-01-01', '2027-01-23']);
  assert.deepEqual(buckets.days90.map(e => e.date), ['2027-01-24', '2027-03-24']);
  assert.deepEqual(radarBuckets([at(2)], 'bad'), { week: [], days30: [], days90: [] });
});

test('calendar model: filters narrow by type, agency, title, part and doc type', () => {
  const rule = calEvent({
    id: 'r', kind: 'effective_date', agency: 'osha', agencies: ['osha', 'labor'],
    doc_type: 'Rule', cfr_refs: [{ title: 29, part: '1910', section: '1910.1200' }],
  });
  const notice = calEvent({ id: 'n', kind: 'comment_deadline', agency: 'epa', agencies: ['epa'], doc_type: 'Proposed Rule', date: '2026-12-30' });
  const ids = (over: Partial<ReturnType<typeof defaultFilters>>) =>
    filterEvents([rule, notice], { ...defaultFilters(), ...over }).map(e => e.id);
  assert.deepEqual(ids({}), ['r', 'n']);
  assert.deepEqual(ids({ types: ['comment_deadline'] }), ['n']);
  assert.deepEqual(ids({ types: [] }), []);
  assert.deepEqual(ids({ agency: 'labor' }), ['r']);
  assert.deepEqual(ids({ title: '29' }), ['r']);
  assert.deepEqual(ids({ part: '1910' }), ['r']);
  assert.deepEqual(ids({ doctype: 'proposed' }), ['n']);
  assert.equal(filtersActive(defaultFilters()), false);
  assert.equal(filtersActive({ ...defaultFilters(), agency: 'osha' }), true);
  assert.equal(filtersActive({ ...defaultFilters(), types: ['publication'] }), true);
  // The source chips narrow client-side too, so a stale payload can't flash a hidden source.
  assert.deepEqual(ids({ sources: ['pi'] }), []);
  assert.deepEqual(ids({ sources: ['fr', 'pi', 'agenda'] }), ['r', 'n']);
  assert.deepEqual(ids({ types: ['plaw_enacted'] }), []);
});

test('calendar model: facet counts rank options on the unfiltered window', () => {
  const facets = facetCounts([
    calEvent({ id: 'a', kind: 'effective_date', agency: 'osha', doc_type: 'Rule' }),
    calEvent({ id: 'b', kind: 'comment_deadline', agency: 'osha', doc_type: 'Rule' }),
    calEvent({ id: 'c', kind: 'scheduled_pi', agency: 'epa', doc_type: 'Notice', agencies: ['epa'] }),
  ]);
  assert.equal(facets.types.effective_date, 1);
  assert.equal(facets.types.publication, 0);
  assert.deepEqual(facets.agencies.map(a => [a.value, a.label, a.count]), [['osha', 'OSHA', 2], ['epa', 'EPA', 1]]);
  assert.deepEqual(facets.doctypes.map(d => [d.value, d.count]), [['Rule', 2], ['Notice', 1]]);
  assert.deepEqual(facetCounts([]).agencies, []);
});

test('calendar model: query decode, record and hash round-trip', () => {
  const defaults = decodeCalendarQuery(new URLSearchParams(''));
  assert.deepEqual(defaults, defaultQueryState());
  assert.deepEqual(defaults.filters.types, ['comment_deadline', 'effective_date', 'scheduled_pi']);
  assert.deepEqual(defaults.filters.sources, ['fr', 'pi']);
  // A source-only link expands to that source's kinds, as the server's default_kinds does.
  assert.deepEqual(defaultKindsForSources(['fr', 'pi']), ['comment_deadline', 'effective_date', 'scheduled_pi']);
  assert.deepEqual(defaultKindsForSources(['agenda']), ['agenda_nprm', 'agenda_final_rule', 'agenda_comment_end']);
  assert.deepEqual(defaultKindsForSources(['plaw', 'fr']), ['comment_deadline', 'effective_date', 'plaw_enacted']);
  assert.deepEqual(defaultKindsForSources([]), []);
  assert.deepEqual(decodeCalendarQuery(new URLSearchParams('source=agenda')).filters.types,
    ['agenda_nprm', 'agenda_final_rule', 'agenda_comment_end']);
  assert.deepEqual(decodeCalendarQuery(new URLSearchParams('source=agenda&types=plaw_enacted')).filters.types,
    ['plaw_enacted']);

  const parsed = decodeCalendarQuery(new URLSearchParams(
    'view=radar&date=2026-12-24&types=effective_date,publication&agency=osha&title=29&part=1910&doctype=Rule&preset=installed'));
  assert.equal(parsed.view, 'radar');
  assert.equal(parsed.date, '2026-12-24');
  assert.deepEqual(parsed.filters.types, ['effective_date', 'publication']);
  assert.equal(parsed.filters.agency, 'osha');
  assert.equal(parsed.preset, 'installed');
  assert.equal(decodeCalendarQuery(new URLSearchParams('view=nope&date=2026-02-31&preset=other')).view, 'month');
  assert.equal(decodeCalendarQuery(new URLSearchParams('date=2026-02-31')).date, '');
  assert.equal(decodeCalendarQuery(new URLSearchParams('preset=other')).preset, null);
  assert.deepEqual(decodeCalendarQuery(new URLSearchParams('types=')).filters.types, []);

  const record = calendarQueryRecord(parsed);
  assert.equal(record.view, 'radar');
  assert.equal(record.types, 'effective_date,publication');
  assert.equal(calendarQueryRecord(defaultQueryState()).view, undefined);
  assert.equal(calendarQueryRecord(defaultQueryState()).types, undefined);
  assert.equal(calendarHash(parsed),
    '#/calendar?view=radar&date=2026-12-24&types=effective_date%2Cpublication&agency=osha&title=29&part=1910&doctype=Rule&preset=installed');
  assert.equal(calendarHash(defaultQueryState()), '#/calendar');
  assert.equal(calendarHash({ ...defaultQueryState(), view: 'radar', preset: 'workspaces' }), '#/calendar?view=radar&preset=workspaces');
  // Node has no `history`, so writing the hash is a no-op rather than a crash.
  assert.equal(writeCalendarHash(parsed), undefined);
});

test('calendar model: installed-title and workspace-pin scope predicates', () => {
  const section = calEvent({ id: 's', cfr_refs: [{ title: 29, part: '1910', section: '1910.1200' }] });
  const partOnly = calEvent({ id: 'p', date: '2026-12-30', cfr_refs: [{ title: 29, part: '1910', section: '' }] });
  const other = calEvent({ id: 'o', date: '2027-01-02', cfr_refs: [{ title: 40, part: '261', section: '261.2' }] });
  const plain = calEvent({ id: 'x', date: '2027-01-03', cfr_refs: [] });
  const events = [section, partOnly, other, plain];

  assert.deepEqual(scopeEvents(events, { kind: 'installed', titles: [29] }).map(e => e.id), ['s', 'p']);
  assert.deepEqual(scopeEvents(events, { kind: 'installed', titles: [] }), []);

  const pins = [{ title: 29, id: '1910.135' }];
  assert.equal(pinMatchesEvent(section, { title: 29, id: '1910.1200' }), true);
  assert.equal(pinMatchesEvent(partOnly, { title: 29, id: '1910.1200' }), true);   // part-level reference
  assert.equal(pinMatchesEvent(other, { title: 29, id: '1910.1200' }), false);     // other title
  assert.equal(pinMatchesEvent(plain, { title: 29, id: '1910.1200' }), false);     // no CFR refs
  assert.deepEqual(scopeEvents(events, { kind: 'workspaces', pins }).map(e => e.id), ['s', 'p']);
  assert.deepEqual(scopeEvents(events, { kind: 'workspaces', pins: [] }), []);
  assert.equal(pinPart('1910.1200'), '1910');
  assert.equal(pinPart('1910'), '1910');
});

test('calendar model: installed editions and effective-date freshness notes', () => {
  const editions = installedEditionMap([
    { title: 29, installed: { edition: '2026-09-14' } },
    { title: 40, installed: { edition: '2026-12-30' } },
    { title: 49, installed: null },
    { title: 12, installed: { edition: null } },
  ] as Array<{ title: number; installed?: { edition?: string | null } | null }>);
  assert.deepEqual([...editions.keys()], [29, 40]);
  assert.equal(installedEditionMap(null).size, 0);

  const future = (title: number, over: Partial<CalendarEvent> = {}) => calEvent({
    cfr_refs: [{ title, part: '1910', section: '1910.1200' }],
    ...over,
  });
  // Newer than the local edition: the reader's text predates the change.
  assert.deepEqual(staleEditionNotes(future(29), editions), ['29 CFR local edition is 2026-09-14 — this effective date is newer']);
  // Equal, older, not installed, and a non-effective kind all stay silent.
  assert.deepEqual(staleEditionNotes(future(40, { date: '2026-12-30' }), editions), []);
  assert.deepEqual(staleEditionNotes(future(40, { date: '2026-12-01' }), editions), []);
  assert.deepEqual(staleEditionNotes(future(49), editions), []);
  assert.deepEqual(staleEditionNotes(future(12), editions), []);
  assert.deepEqual(staleEditionNotes(future(29, { kind: 'comment_deadline' }), editions), []);
  assert.deepEqual(staleEditionNotes(calEvent({ cfr_refs: [] }), editions), []);
  // One note per title, even when several sections of it are cited.
  const multi = calEvent({
    cfr_refs: [
      { title: 29, part: '1910', section: '1910.1200' },
      { title: 29, part: '1926', section: '1926.55' },
      { title: 40, part: '261', section: '261.2' },
    ],
  });
  assert.deepEqual(staleEditionNotes(multi, editions), ['29 CFR local edition is 2026-09-14 — this effective date is newer']);
});

test('calendar model: Home deadline rows carry a month-day stamp and a day link', () => {
  const item = {
    id: 'fr:2026-0001:comment_deadline:2026-12-15',
    date: '2026-12-15',
    title: 'Hazard Communication: Proposed Amendments',
    agency: 'osha',
    document_number: '2026-0001',
    citation: '91 FR 60123',
  };
  assert.deepEqual(deadlineRows([item]), [{
    id: item.id,
    date: '2026-12-15',
    label: 'Dec 15',
    href: '#/calendar?date=2026-12-15',
    title: item.title,
    agency: 'OSHA',
    citation: '91 FR 60123',
  }]);
  // Leading zeros drop from the day, an unknown agency leaves its label blank, and a
  // hyphenated slug is title-cased.
  const second = deadlineRows([{ ...item, id: 'x', date: '2027-01-05', agency: 'labor-stats', citation: null }])[0]!;
  assert.equal(second.label, 'Jan 5');
  assert.equal(second.agency, 'Labor Stats');
  assert.equal(second.citation, '');
  // At most three rows, malformed dates skipped, and an empty list stays empty.
  const many = [item, { ...item, date: '2026-12-16' }, { ...item, date: '2026-12-17' }, { ...item, date: '2026-12-18' }];
  assert.deepEqual(deadlineRows(many).map(row => row.date), ['2026-12-15', '2026-12-16', '2026-12-17']);
  assert.deepEqual(deadlineRows([{ ...item, date: 'next week' }]), []);
  assert.deepEqual(deadlineRows([]), []);
});

test('calendar model: .ics export links a single deadline or the filtered window', () => {
  // One deadline: the id keeps its colons encoded, so the server sees one query value.
  assert.equal(
    exportHref({ id: 'fr:2026-17726:comment_deadline:2027-01-12' }),
    '/api/calendar/export.ics?id=fr%3A2026-17726%3Acomment_deadline%3A2027-01-12',
  );
  // The default filter bar adds nothing, so the export matches the plain window.
  assert.equal(
    exportHref({ start: '2026-12-01', end: '2026-12-31', filters: defaultFilters() }),
    '/api/calendar/export.ics?start=2026-12-01&end=2026-12-31',
  );
  // A narrowed bar carries each field the server understands, in a stable order.
  assert.equal(
    exportHref({
      start: '2026-12-15',
      end: '2027-03-15',
      filters: { ...defaultFilters(), types: ['comment_deadline'], agency: ' osha ', title: '29', part: '1910', doctype: 'Rule' },
    }),
    '/api/calendar/export.ics?start=2026-12-15&end=2027-03-15&types=comment_deadline&agency=osha&title=29&part=1910&doc_type=Rule',
  );
  // An empty kind set is a real choice (no kinds), so it still travels.
  assert.equal(
    exportHref({ start: '2026-12-01', end: '2026-12-31', filters: { ...defaultFilters(), types: [] } }),
    '/api/calendar/export.ics?start=2026-12-01&end=2026-12-31&types=',
  );
  // The default source pair adds nothing; a narrowed set travels after the kinds.
  const sources = (list: Array<'fr' | 'pi' | 'agenda' | 'plaw'>) =>
    exportHref({ start: '2026-12-01', end: '2026-12-31', filters: { ...defaultFilters(), sources: list } });
  assert.equal(sources(['pi', 'fr']), '/api/calendar/export.ics?start=2026-12-01&end=2026-12-31');
  assert.equal(
    sources(['fr']),
    '/api/calendar/export.ics?start=2026-12-01&end=2026-12-31&source=fr',
  );
  assert.equal(
    sources(['agenda', 'plaw']),
    '/api/calendar/export.ics?start=2026-12-01&end=2026-12-31&source=agenda%2Cplaw',
  );
});

const CARD_BASE = { v: 1, corpus: 'cfr', kind: 'section', title: '', subtitle: '', citation: '', route: '', excerpt: '' };
test('result cards escape text, keep only in-app routes and filter meta', () => {
  const unsafe = cardHtml({
    ...CARD_BASE, title: '<b>§ 1910.134</b>', subtitle: 'Title 29 · Part 1910', citation: '29 CFR 1910.134',
    route: 'javascript:alert(1)', excerpt: 'a & b',
  });
  assert.ok(!unsafe.includes('<b>'));
  assert.ok(unsafe.includes('&lt;b&gt;§ 1910.134&lt;/b&gt;'));
  assert.ok(!unsafe.includes('javascript:'));
  assert.ok(unsafe.includes('class="rc-card is-static"'));
  assert.ok(unsafe.includes('rc-kicker">CFR'));
  assert.ok(unsafe.includes('a &amp; b'));

  const linked = cardHtml({ ...CARD_BASE, corpus: 'usc', title: '§ 2000e-2', route: '#/usc/42/section/2000e-2' });
  assert.ok(linked.includes('href="#/usc/42/section/2000e-2"'));
  assert.ok(linked.includes('rc-kicker">U.S.C.'));

  assert.equal(resultCardsHtml([]), '');
  assert.equal(resultCardsHtml(null), '');
  const fromMeta = cardsFromMeta({
    cards: [
      { corpus: 'cfr', title: '§ 1', route: '#/title/29/section/1' },
      { title: '' },
      { corpus: 'cfr', title: 'Bad route', route: 'http://evil.example' },
      null,
      'nope',
    ],
  });
  assert.equal(fromMeta.length, 2);
  assert.equal(fromMeta[1].route, '');
  assert.ok(resultCardsHtml(fromMeta).includes('rc-card is-static'));
});

test('model picker filters non-tool models and labels provider + BYOK/Platform badge', () => {
  const models = [
    { id: 'gpt-oss:120b', name: 'gpt-oss:120b', provider: 'ollama', provider_label: 'Ollama Cloud', tools: true, key_source: 'platform' },
    { id: 'nomic-embed-text', name: 'nomic-embed-text', provider: 'ollama', provider_label: 'Ollama Cloud', tools: false, key_source: 'platform' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet', provider: 'anthropic', provider_label: 'Anthropic', tools: true, key_source: 'byok' },
  ];
  const usable = toolCapableModels(models);
  assert.deepEqual(usable.map(m => m.id), ['gpt-oss:120b', 'claude-sonnet-5-5']);
  assert.equal(modelOptionLabel(usable[0]), 'Ollama Cloud · Platform — gpt-oss:120b');
  assert.equal(modelOptionLabel(usable[1]), 'Anthropic · BYOK — Claude Sonnet');
  assert.equal(modelSourceLabel(usable[0]), 'Platform');
  assert.equal(modelSourceLabel(usable[1]), 'BYOK');
  assert.equal(findModel(usable, 'nope'), null);
  assert.equal(selectedModel(usable, 'missing')?.id, 'gpt-oss:120b');
  assert.equal(selectedModel([], 'missing'), null);
});

test('external web results carry the non-corpus banner and only safe http citations', () => {
  const html = externalWebResultHtml({
    provenance: 'external_web',
    provenance_label: EXTERNAL_WEB_LABEL,
    kind: 'web',
    query: 'state law <respirator>',
    answer: '<script>alert(1)</script> external answer',
    citations: [
      { title: 'OSHA', url: 'https://www.osha.gov/laws-regs' },
      { title: 'Bad', url: 'javascript:alert(1)' },
      { title: 'Data', url: 'data:text/html,<h1>x</h1>' },
    ],
    cached: true,
  });
  assert.ok(html.includes('data-provenance="external_web"'));
  assert.ok(html.includes('External web — outside FRAMEWORK corpus'));
  assert.ok(html.includes('class="web-card"'));
  assert.ok(!html.includes('rc-card'));
  assert.ok(html.includes('href="https://www.osha.gov/laws-regs"'));
  assert.ok(html.includes('target="_blank"'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('data:text/html'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('Cached'));
  assert.ok(html.includes('state law &lt;respirator&gt;'));
  assert.equal(externalWebResultHtml(null), '');
});

test('calendar and notification preferences validate input and apply defaults without overriding URL params', () => {
  const calDefaults = defaultCalendarPrefs();
  assert.equal(calDefaults.defaultView, 'month');
  assert.equal(calDefaults.defaultPreset, 'all');
  assert.deepEqual(calDefaults.defaultSources, ['fr', 'pi']);
  assert.equal(calDefaults.reminderLeadDays, 7);

  const filled = applyCalendarPrefsToParams(new URLSearchParams(''), {
    defaultView: 'radar',
    defaultPreset: 'installed',
    defaultSources: ['agenda'],
    reminderLeadDays: 3,
  });
  assert.equal(filled.get('view'), 'radar');
  assert.equal(filled.get('preset'), 'installed');
  assert.equal(filled.get('source'), 'agenda');

  // Explicit URL params must always win over saved defaults.
  const kept = applyCalendarPrefsToParams(new URLSearchParams('view=month&preset=workspaces&source=plaw'), {
    defaultView: 'radar',
    defaultPreset: 'installed',
    defaultSources: ['agenda'],
    reminderLeadDays: 14,
  });
  assert.equal(kept.get('view'), 'month');
  assert.equal(kept.get('preset'), 'workspaces');
  assert.equal(kept.get('source'), 'plaw');

  // In Node without localStorage, loaders fall back cleanly and savers do not throw.
  assert.deepEqual(loadCalendarPrefs(), calDefaults);
  const savedCal = saveCalendarPrefs({ defaultView: 'radar', reminderLeadDays: 14 });
  assert.equal(savedCal.defaultView, 'radar');
  assert.equal(savedCal.reminderLeadDays, 14);
  const notifs = defaultNotificationPrefs('legal@example.gov');
  assert.equal(notifs.email.address, 'legal@example.gov');
  assert.equal(notifs.email.enabled, false);
  assert.equal(notifs.sms.enabled, false);
  assert.equal(notifs.push.enabled, false);
  assert.deepEqual(loadNotificationPrefs('legal@example.gov'), notifs);
  assert.equal(saveNotificationPrefs(notifs).sms.quietHours, true);

  assert.equal(validateNotificationEmail(''), 'Enter an email address, for example name@example.com.');
  assert.equal(validateNotificationEmail('not-an-email'), 'That email address looks incomplete. Write it as name@example.com.');
  assert.equal(validateNotificationEmail('policy@example.gov'), '');

  assert.equal(validateNotificationPhone(''), 'Enter a mobile number with area code, for example +1 202 555 0143.');
  assert.equal(validateNotificationPhone('1234'), 'Enter a valid phone number (7 to 15 digits, including country code if outside the U.S.).');
  assert.equal(validateNotificationPhone('+1 202 555 0143'), '');
});

test('assistant context estimator and compaction preserve recent turns and legal citations', () => {
  const messages = [
    { role: 'user' as const, content: 'Explain 29 CFR § 1910.134 respirator medical evaluation.' },
    { role: 'assistant' as const, content: 'Under 29 CFR § 1910.134, evaluation is required before fit testing.' },
    { role: 'user' as const, content: 'How does 42 U.S.C. § 655 relate?' },
    { role: 'assistant' as const, content: 'It authorizes standards.' },
    { role: 'user' as const, content: 'What about training?' },
    { role: 'assistant' as const, content: 'Annual training is mandatory.' },
  ];
  const est = estimateContextBudget({
    messages,
    openChars: 8000,
    maxContextChars: 120000,
    maxHistoryTurns: 4,
    includeOpen: true,
    includePins: true,
    pinsCount: 2,
    contextWindow: 10000,
  });
  assert.equal(est.willTrim, true);
  assert.ok(est.estimatedTokens > 2000);
  assert.equal(est.pct !== null && est.pct > 0, true);
  assert.equal(formatTokenCount(12500), '13k');
  assert.equal(formatTokenCount(1200), '1.2k');

  const compacted = compactClientHistory(messages, 2);
  assert.equal(compacted.dropped, 4);
  assert.equal(compacted.messages.length, 4);
  assert.equal(compacted.messages[0]?.role, 'user');
  assert.ok(compacted.messages[0]?.content.includes('29 CFR § 1910.134'));
  assert.ok(compacted.messages[0]?.content.includes('42 U.S.C. § 655'));
  assert.equal(compacted.messages[2]?.content, 'What about training?');
});

test('research depth presets map cleanly between plain-language labels and assistant limits', () => {
  for (const depth of ['brief', 'balanced', 'thorough'] as const) {
    const patch = researchDepthPatch(depth);
    const classified = researchDepthFor({
      max_tool_rounds: patch.max_tool_rounds ?? 10,
      max_output_tokens: patch.max_output_tokens ?? 8000,
      max_context_chars: patch.max_context_chars ?? 120000,
    });
    assert.equal(classified, depth);
  }
});

test('usage formatter and monthly chart model build stacked series with exact day ticks', () => {
  assert.equal(fmtUsageTokens(229), '229');
  assert.equal(fmtUsageTokens(6889), '6,889');
  assert.equal(fmtUsageTokens(577_500_000), '577.5M');
  assert.equal(fmtUsageTokens(1_400_000_000), '1.4B');
  assert.equal(sinceMonthLabel('2026-12'), 'Since December 1');

  const model = buildMonthlyChartModel({
    day: '2026-12-26',
    month_key: '2026-12',
    month_by_model: [
      { provider: 'ollama', model: 'deepseek-v4', key_source: 'platform', requests: 10, tool_calls: 0, input_tokens: 400_000, output_tokens: 100_000, total_tokens: 500_000 },
      { provider: 'openrouter', model: 'claude-sonnet', key_source: 'platform', requests: 5, tool_calls: 0, input_tokens: 200_000, output_tokens: 50_000, total_tokens: 250_000 },
    ],
    by_model: [],
    daily_by_model: [
      { day: '2026-12-21', provider: 'ollama', model: 'deepseek-v4', requests: 4, tool_calls: 0, input_tokens: 200_000, output_tokens: 50_000, total_tokens: 250_000 },
      { day: '2026-12-21', provider: 'openrouter', model: 'claude-sonnet', requests: 2, tool_calls: 0, input_tokens: 100_000, output_tokens: 20_000, total_tokens: 120_000 },
      { day: '2026-12-26', provider: 'ollama', model: 'deepseek-v4', requests: 6, tool_calls: 0, input_tokens: 200_000, output_tokens: 50_000, total_tokens: 250_000 },
    ],
    daily: [],
  });
  assert.equal(model.spanDays, 26);
  assert.deepEqual(model.ticks, [1, 6, 11, 16, 21, 26]);
  assert.equal(model.series.length, 2);
  const d21 = model.days.find(d => d.dayNum === 21)!;
  assert.equal(d21.segments.length, 2);
  assert.equal(d21.total, 370_000);
  assert.equal(model.yMax, 500_000);
});

test('model picker groups by provider priority, extracts favorites, filters multi-token queries, and formats context windows', () => {
  assert.equal(providerDisplayName({ provider: 'ollama', provider_label: '' }), 'Ollama Cloud');
  assert.equal(providerDisplayName({ provider: 'openrouter', provider_label: '' }), 'OpenRouter');
  assert.equal(providerDisplayName({ provider: 'ollama', provider_label: 'Custom Ollama' }), 'Custom Ollama');

  assert.equal(formatContextWindow(null), '');
  assert.equal(formatContextWindow(0), '');
  assert.equal(formatContextWindow(128_000), '128k context');
  assert.equal(formatContextWindow(131_072), '128k context');
  assert.equal(formatContextWindow(1_000_000), '1M context');

  const catalog = [
    { id: 'ollama:kimi-k2.7-code', name: 'kimi-k2.7-code', provider: 'ollama', provider_label: 'Ollama Cloud', tools: true, context_window: 131_072 },
    { id: 'ollama:deepseek-v4', name: 'deepseek-v4', provider: 'ollama', provider_label: 'Ollama Cloud', tools: true, context_window: 200_000 },
    { id: 'openrouter:claude-sonnet', name: 'Claude Sonnet 4', provider: 'openrouter', provider_label: 'OpenRouter', tools: true, context_window: 200_000, key_source: 'byok' },
    { id: 'openrouter:no-tools', name: 'No Tools Model', provider: 'openrouter', provider_label: 'OpenRouter', tools: false },
  ];

  const ollamaFirst = groupModelsForPicker(catalog, {
    favorites: new Set(['openrouter:claude-sonnet']),
    providerPriority: 'ollama_first',
  });
  assert.equal(ollamaFirst.totalAvailable, 3);
  assert.equal(ollamaFirst.totalMatched, 3);
  assert.deepEqual(ollamaFirst.groups.map(g => g.provider), ['ollama', 'openrouter']);
  assert.deepEqual(ollamaFirst.favorites.map(m => m.id), ['openrouter:claude-sonnet']);

  const openrouterFirst = groupModelsForPicker(catalog, {
    favorites: ['ollama:deepseek-v4'],
    providerPriority: 'openrouter_first',
  });
  assert.deepEqual(openrouterFirst.groups.map(g => g.provider), ['openrouter', 'ollama']);
  assert.deepEqual(openrouterFirst.favorites.map(m => m.id), ['ollama:deepseek-v4']);

  const filtered = groupModelsForPicker(catalog, {
    query: 'openrouter claude',
    favorites: new Set(['openrouter:claude-sonnet', 'ollama:deepseek-v4']),
  });
  assert.equal(filtered.totalMatched, 1);
  assert.deepEqual(filtered.groups.map(g => g.provider), ['openrouter']);
  assert.deepEqual(filtered.favorites.map(m => m.id), ['openrouter:claude-sonnet']);

  // In Node without localStorage, favorite helpers normalize cleanly and do not throw.
  assert.deepEqual(loadFavoriteModels(), []);
  assert.deepEqual(saveFavoriteModels(['  a ', 'a', '', 'b']), ['a', 'b']);
  assert.deepEqual(toggleFavoriteModel('b', ['a', 'b']), ['a']);
  assert.deepEqual(toggleFavoriteModel('c', ['a']), ['a', 'c']);
});

test('storage breakdown groups CFR and U.S.C. titles without double-counting and shortens schedule labels', () => {
  assert.equal(shortScheduleLabel('auto', 'As soon as it is published'), 'On publish');
  assert.equal(shortScheduleLabel('daily', 'Once a day'), 'Daily');
  assert.equal(shortScheduleLabel('weekly', 'Once a week'), 'Weekly');
  assert.equal(shortScheduleLabel('manual', 'Only when I ask'), 'Manual');
  assert.equal(shortScheduleLabel('custom', 'Custom label'), 'Custom label');

  const bd = buildStorageBreakdown({
    storage: {
      titles: [
        { title: 8, bytes: 20_000_000 },
        { title: 29, bytes: 100_000_000 },
      ],
      usc: [
        { title: 29, bytes: 50_000_000 },
        { title: 42, bytes: 150_000_000 },
      ],
      legacy_bytes: 5_000_000,
      temp_files: 2,
      temp_bytes: 1_000_000,
      total_bytes: 326_000_000,
    },
    sources: [
      { id: 'cfr', label: 'Code of Federal Regulations', status: { installed: true, bytes: 120_000_000 } },
      { id: 'usc', label: 'United States Code', status: { installed: true, bytes: 200_000_000 } },
      { id: 'fr', label: 'Federal Register archive', status: { installed: true, bytes: 700_000_000, documents: 4200 } },
      { id: 'constitution', label: 'U.S. Constitution', status: { installed: true, bytes: 950_000 } },
    ],
    cfrMeta: [{ title: 8, name: 'Aliens' }, { title: 29, name: 'Labor' }],
    uscMeta: [{ title: 29, name: 'Labor' }, { title: 42, name: 'Public Health' }],
  });

  // Total sums each group exactly once (no double counting CFR/USC from sources[]).
  assert.equal(bd.totalBytes, 700_000_000 + 200_000_000 + 125_000_000 + 950_000 + 1_000_000);
  assert.equal(bd.collectionCount, 4);
  assert.deepEqual(bd.groups.map(g => g.id), ['fr', 'usc', 'cfr', 'temp', 'constitution']);
  const cfr = bd.groups.find(g => g.id === 'cfr')!;
  assert.equal(cfr.countLabel, '2 titles');
  assert.equal(cfr.children.length, 3);
  assert.equal(cfr.children[0]!.label, 'Title 29 — Labor');
  assert.equal(cfr.children[0]!.shareWithinGroup, 1);
  const constGrp = bd.groups.find(g => g.id === 'constitution')!;
  assert.equal(constGrp.pctLabel, '<1%');
});

test('transfer dock offers Open downloads link instead of Cancel, and downloads helpers format job routes', () => {
  const job = {
    id: 42,
    title: 5,
    kind: 'title' as const,
    label: 'Title 5',
    state: 'running' as const,
    phase: 'Downloading contents',
    done: null,
    total: null,
  };
  const html = dockHtml(job, dockModel(job));
  assert.ok(html.includes('href="#/settings/downloads"'));
  assert.ok(html.includes('data-dock="open"'));
  assert.ok(html.includes('Open downloads'));
  assert.ok(!html.includes('data-dock="cancel"'));

  assert.equal(jobFrameworkLabel(job), 'Code of Federal Regulations');
  assert.equal(jobOperationLabel(job), 'Full framework');
  assert.equal(jobOpenHref(job), '#/title/5/');

  assert.equal(jobFrameworkLabel({ kind: 'usc-update', title: 1029 }), 'U.S. Code');
  assert.equal(jobOperationLabel({ kind: 'usc-update' }), 'Edition update');
  assert.equal(jobOpenHref({ kind: 'usc-title', title: 1029, target: { usc_title: 29 } }), '#/usc/29/');

  assert.equal(jobFrameworkLabel({ kind: 'fr-build', title: 0 }), 'Federal Register');
  assert.equal(jobOpenHref({ kind: 'fr-build', title: 0 }), '#/news');
  assert.equal(jobOpenHref({ kind: 'constitution-build', title: 2000 }), '#/constitution');
  assert.equal(jobOpenHref({ kind: 'plaw-build', title: 3000 }), '#/library/plaw');
  assert.equal(jobOpenHref({ kind: 'agenda-build', title: 4000 }), '#/news?cat=agenda');
  assert.equal(jobOpenHref({ kind: 'section', title: 29, target: { id: '1910.134' } }), '#/title/29/section/1910.134');
});

test('framework switcher drops linked U.S.C. stubs when installed, collapses >5 groups, tracks recent, and auto-expands on search', () => {
  assert.deepEqual(pushRecentFramework(['cfr:29', 'usc:5'], 'cfr:29'), ['cfr:29', 'usc:5']);
  assert.deepEqual(pushRecentFramework(['a', 'b', 'c', 'd'], 'e'), ['e', 'a', 'b', 'c']);
  assert.equal(activeFrameworkKey({ route: '/constitution/art1', currentTitle: 29, currentUscTitle: null, activeCorpus: null, noTitles: false }), 'const');
  assert.equal(activeFrameworkKey({ route: '/news', query: 'cat=agenda', currentTitle: 29, currentUscTitle: null, activeCorpus: null, noTitles: false }), 'agenda');
  assert.equal(activeFrameworkKey({ route: '/section/1910.1200', currentTitle: 29, currentUscTitle: null, activeCorpus: null, noTitles: false }), 'cfr:29');

  const cfrTitles = [1, 5, 12, 29, 40, 49].map(n => ({
    corpus_id: `us:cfr:${n}`,
    tier: 'federal-reg' as const,
    jurisdiction: 'US',
    jurisdiction_label: 'Federal',
    code: String(n),
    title_num: n,
    name: n === 29 ? 'Labor' : `Title ${n}`,
    desk: 'all' as const,
    agencies: n === 29 ? ['OSHA'] : [],
    installed: true,
  }));
  const mixedUsc = [
    {
      corpus_id: 'us:usc:5-u.s.c.',
      tier: 'federal-statute' as const,
      jurisdiction: 'US',
      code: '5 U.S.C.',
      title_num: 5,
      name: 'Government Organization',
      desk: 'all' as const,
      agencies: ['U.S. Congress'],
      installed: true,
    },
    {
      corpus_id: 'us:usc:21-u.s.c.',
      tier: 'federal-statute' as const,
      jurisdiction: 'US',
      code: '21 U.S.C. §§ 301–399i',
      name: 'FD&C Act',
      desk: 'all' as const,
      agencies: ['U.S. Congress'],
      installed: false,
    },
  ];
  const groupsInstalled = buildSwitcherGroups({
    corpora: [...cfrTitles, ...mixedUsc],
    installedFrameworks: { cfr: 6, usc: 1, constitution: true, plaw: false, agenda: true, fr: true },
    installedUscCount: 1,
    activeKey: 'cfr:29',
    recentKeys: ['usc:5', 'const'],
    expandedMap: {},
    query: '',
  });
  assert.deepEqual(groupsInstalled.map(g => g.id), ['recent', 'const', 'usc', 'cfr', 'fr']);
  assert.deepEqual(groupsInstalled[0]!.items.map(i => i.key), ['cfr:29', 'usc:5', 'const']);
  assert.equal(groupsInstalled.find(g => g.id === 'usc')!.items.length, 1);
  assert.equal(groupsInstalled.find(g => g.id === 'cfr')!.expanded, false);
  assert.equal(groupsInstalled.find(g => g.id === 'fr')!.items.length, 2);

  // Fallback reference stubs remain when 0 U.S.C. titles are installed
  const fallback = buildSwitcherGroups({
    corpora: [cfrTitles[3]!, mixedUsc[1]!],
    installedFrameworks: { cfr: 1, usc: 0, constitution: false, plaw: false, agenda: false, fr: true },
    installedUscCount: 0,
    activeKey: null,
    recentKeys: [],
    expandedMap: {},
    query: '',
  });
  assert.equal(fallback.find(g => g.id === 'usc')!.items[0]!.meta, 'Reference');

  // Multi-token search filters across code + agency and auto-expands collapsed groups
  const searched = buildSwitcherGroups({
    corpora: [...cfrTitles, ...mixedUsc],
    installedFrameworks: { cfr: 6, usc: 1, constitution: true, plaw: false, agenda: true, fr: true },
    installedUscCount: 1,
    activeKey: 'cfr:29',
    recentKeys: [],
    expandedMap: {},
    query: '29 osha',
  });
  assert.equal(searched.length, 1);
  assert.equal(searched[0]!.id, 'cfr');
  assert.equal(searched[0]!.expanded, true);
  assert.equal(searched[0]!.items[0]!.code, '29 CFR');
});

test('mergedRecentProvisions combines cross-framework history newest-first and hides uninstalled frameworks', () => {
  const merged = mergedRecentProvisions({
    recent: [
      { key: 'const:art1-s8', refTier: 'const', frameworkLabel: 'U.S. Constitution', label: 'Art. I, § 8', heading: 'Powers of Congress', href: '#/constitution/art1-s8', visitedAt: 4000 },
      { key: 'usc:42:6921', refTier: 'usc', frameworkLabel: '42 U.S.C.', label: '§ 6921', heading: 'Hazardous waste', href: '#/usc/42/section/6921', visitedAt: 3000 },
      { key: 'usc:99:1', refTier: 'usc', frameworkLabel: '99 U.S.C.', label: '§ 1', heading: 'Removed title', href: '#/usc/99/section/1', visitedAt: 9000 },
      { key: 'fr:2026-100', refTier: 'fr', frameworkLabel: 'Federal Register', label: '91 FR 100', heading: 'Final rule', href: '#/news/fr/2026-100', visitedAt: 2000 },
      { key: 'cfr:29:1910.1200', refTier: 'cfr', frameworkLabel: '29 CFR', label: '§ 1910.1200', heading: 'HazCom', href: '#/title/29/section/1910.1200', visitedAt: 1000, cfrTitle: 29, cfrSection: '1910.1200' },
    ],
    usage: {
      v: 1,
      since: 0,
      p: {},
      s: {
        '29|1910.1200': { n: 2, t: 5000, l: '§ 1910.1200', h: 'Hazard communication', p: '1910' },
        '40|261.3': { n: 1, t: 1500, l: '§ 261.3', h: 'Definition of hazardous waste', p: '261' },
        '12|1.1': { n: 1, t: 9999, l: '§ 1.1', h: 'Not installed', p: '1' },
      },
    },
    installedCfr: new Set([29, 40]),
    installedUsc: new Set([42]),
    constInstalled: true,
    plawInstalled: false,
  });
  assert.deepEqual(merged.map(m => m.key), ['cfr:29:1910.1200', 'const:art1-s8', 'usc:42:6921', 'fr:2026-100', 'cfr:40:261.3']);
  assert.equal(merged[0]!.heading, 'Hazard communication');
});

test('multi-section Constitution amendments have distinct section headings while keeping amendment names', () => {
  assert.equal(amendmentName(14), 'Citizenship, due process and equal protection');
  const s1 = constUnitName({ id: 'amdt14-s1', kind: 'amendment', article: null, amendment: 14 });
  const s2 = constUnitName({ id: 'amdt14-s2', kind: 'amendment', article: null, amendment: 14 });
  const s5 = constUnitName({ id: 'amdt14-s5', kind: 'amendment', article: null, amendment: 14 });
  assert.ok(s1.toLowerCase().includes('due process'));
  assert.notEqual(s1, s2);
  assert.notEqual(s2, s5);
  assert.notEqual(s1, s5);
  assert.notEqual(
    constUnitName({ id: 'amdt25-s1', kind: 'amendment', article: null, amendment: 25 }),
    constUnitName({ id: 'amdt25-s4', kind: 'amendment', article: null, amendment: 25 }),
  );
});

test('Constitution landing metadata covers Preamble + 7 Articles and all 27 Amendments without gaps, and frameworkLandingHtml escapes safely', () => {
  assert.equal(CONST_CHARTER_PARTS.length, 8);
  assert.equal(CONST_CHARTER_PARTS[0]!.key, 'preamble');
  assert.deepEqual(
    CONST_CHARTER_PARTS.slice(1).map(p => p.article),
    [1, 2, 3, 4, 5, 6, 7],
  );
  const eraNums = CONST_AMENDMENT_ERAS.flatMap(e => [...e.numbers]);
  assert.deepEqual(eraNums, Array.from({ length: 27 }, (_, i) => i + 1));

  const html = frameworkLandingHtml({
    id: 'test-landing',
    refTier: 'const',
    kickerLeftHtml: '<span>U.S. Constitution</span>',
    title: 'Title <script>',
    historyText: 'History & <b>notes</b>',
    actionsHtml: '<a class="btn" href="#/library/constitution">Open</a>',
    briefColumns: [
      { heading: 'Who relies on it', items: [{ lead: 'Courts', body: 'Interpret <text>.' }] },
      { heading: 'How it is structured', items: [{ lead: 'Articles', body: 'Seven.' }] },
      { heading: 'How to read & cite it', items: [{ lead: 'Bluebook', body: 'Standard.' }] },
    ],
    bodyHtml: '<section>Body</section>',
  });
  assert.ok(html.includes('id="test-landing"'));
  assert.ok(html.includes('Title &lt;script&gt;'));
  assert.ok(html.includes('History &amp; &lt;b&gt;notes&lt;/b&gt;'));
  assert.ok(html.includes('Interpret &lt;text&gt;.'));
  assert.equal((html.match(/class="fw-brief-col"/g) || []).length, 3);
});

test('U.S. Code, Public Laws, and CFR landing builders render safely for empty and populated data', () => {
  for (const [id, html] of [
    ['usc-landing', uscLandingHtml(null)],
    ['plaw-landing', plawLandingHtml(null)],
    ['cfr-landing', cfrLandingHtml(null)],
  ] as const) {
    assert.ok(html.includes(`id="${id}"`), `missing id ${id}`);
    assert.equal((html.match(/class="fw-brief-col"/g) || []).length, 3);
    assert.ok(html.includes('fw-history'));
  }

  const uscPop = uscLandingHtml({
    release: { release_point: '119-162', current_through: 'December 17, 2026' },
    desks: ['Labor'],
    titles: [
      { title: 29, name: 'Labor', reserved: false, positive_law: false, desk: 'Labor', cfr: [29], installed: { release_point: '119-162', section_count: 100, note_count: 10, bytes: 1000, stale: false } },
    ],
  });
  assert.ok(uscPop.includes('Current through December 17, 2026'));
  assert.ok(uscPop.includes('href="#/usc/29/"'));

  const plawPop = plawLandingHtml({
    installed: true,
    law_count: 10,
    usc_link_count: 5,
    meta: {},
    congresses: [{ congress: 119, law_type: 'public', laws: 10 }],
    first_congress: 113,
    current_congress: 119,
  });
  assert.ok(plawPop.includes('10 laws installed'));
  assert.ok(plawPop.includes('href="#/library/plaw/119"'));

  const cfrPop = cfrLandingHtml({
    titles: [
      { title: 29, name: 'Labor', latest: '2026-12-22', reserved: false, installed: { whole: true, edition: '2026-12-22', section_count: 7000, bytes: 99_000_000 } },
      { title: 35, name: 'Reserved', reserved: true },
    ],
    desks: ['Workplace & Labor'],
    suites: [],
  });
  assert.ok(cfrPop.includes('href="#/title/29/"'));
  assert.ok(cfrPop.includes('class="fw-amdt-chip is-static" title="Title 35 CFR — Reserved"'));
});

test('Constitution Preamble, landmark clauses, clause aliases, section short labels, and repealed status', () => {
  assert.equal(CONST_FULL_HREF, '#/constitution/full');
  assert.ok(CONST_PREAMBLE_TEXT.startsWith('We the People of the United States'));
  assert.ok(CONST_LANDMARK_CLAUSES.some(c => c.label === 'Commerce Clause' && c.unitId === 'art1-s8' && c.clause === 3));
  for (const lm of CONST_LANDMARK_CLAUSES) {
    assert.ok(lm.why.trim().length > 0, `missing why for ${lm.label}`);
    assert.ok(lm.cite.trim().length > 0, `missing cite for ${lm.label}`);
    assert.ok(lm.unitId.trim().length > 0, `missing unitId for ${lm.label}`);
  }
  assert.ok(constUnitClauses('art1-s8').includes('Commerce'));
  assert.ok(constUnitClauses('art6').includes('Supremacy'));
  assert.equal(constSectionShortName({ id: 'amdt14-s1', kind: 'amendment', article: null, amendment: 14 }), 'Citizenship, due process & equal protection');
  assert.equal(constAmendmentStatusNote(18), 'Repealed by Amdt. XXI');
  assert.equal(constAmendmentStatusNote(14), '');

  const s8 = splitClauses('The Congress shall have Power 1 To lay taxes; 2 To borrow money: 3 To regulate Commerce;—And 4 To make all Laws.');
  assert.deepEqual(s8.map(c => c.n), [null, 1, 2, 3, 4]);
  assert.equal(s8[0]!.text, 'The Congress shall have Power');
  assert.equal(s8[3]!.text, 'To regulate Commerce;—And');
  assert.equal(s8[4]!.text, 'To make all Laws.');
});

test('Editorial Constitution chapters render aligned kickers, summaries, de-duplicated § labels, and jump pills', () => {
  assert.ok(constArticleSummary(1).includes('bicameral Congress'));
  assert.equal(constArticleSummary(99), '');
  assert.ok(CONST_SINGLE_ARTICLES_SUMMARY.includes('Art. V'));

  const html = constContentsHtml({
    installed: true,
    unit_count: 5,
    note_count: 3,
    meta: {},
    outline: [
      { id: 'preamble', kind: 'preamble', article: null, amendment: null, section: null, label: 'Preamble', chars: 100, note_count: 1 },
      { id: 'art1-s1', kind: 'section', article: 1, amendment: null, section: 1, label: 'Art. I, § 1', chars: 100, note_count: 0 },
      { id: 'art1-s2', kind: 'section', article: 1, amendment: null, section: 2, label: 'Art. I, § 2', chars: 100, note_count: 1 },
      { id: 'art5', kind: 'article', article: 5, amendment: null, section: null, label: 'Art. V', chars: 100, note_count: 1 },
      { id: 'amdt1', kind: 'amendment', article: null, amendment: 1, section: null, label: 'Amdt. I', chars: 100, note_count: 0 },
    ],
  });
  assert.ok(html.includes('lib-desk is-chapter'));
  assert.ok(html.includes('<span class="const-ch-kicker">Article I</span>'));
  assert.ok(html.includes('<h3 class="lib-desk-name const-ch-title">The Legislative Branch</h3>'));
  assert.ok(html.includes('<span class="lib-num">§ 1</span>'));
  assert.ok(html.includes('<span class="lib-num">§ 2</span>'));
  assert.ok(html.includes('data-hay="art. i, § 2'));
  assert.ok(html.includes('data-const-jump="#/constitution/art1-s2"'));
  assert.ok(html.includes('lib-desk-panel'));
  assert.ok(html.includes('const-ch-summary'));
});

test('U.S. Code landmarks, domain summaries, title blurbs (no CFR substring), and tab rendering', () => {
  assert.equal(USC_LANDMARK_STATUTES.length, 12);
  for (const lm of USC_LANDMARK_STATUTES) {
    assert.ok(lm.why.trim().length > 0, `missing why for ${lm.label}`);
    assert.ok(lm.cite.trim().length > 0, `missing cite for ${lm.label}`);
    assert.ok(lm.label.length <= 26, `label too long for ${lm.label}`);
  }
  const apa = USC_LANDMARK_STATUTES[0]!;
  assert.equal(uscLandmarkHref(apa, new Set([5])), '#/usc/5/section/553');
  assert.equal(uscLandmarkHref(apa, new Set()), '#/library/usc/5');

  for (let t = 1; t <= 54; t++) {
    const s = uscTitleSummary(t);
    assert.ok(s.length > 0, `missing summary for Title ${t}`);
    assert.equal(s.toLowerCase().includes('cfr'), false, `Title ${t} blurb must not contain CFR`);
  }
  for (const app of [105, 111, 118, 128, 150]) {
    const s = uscTitleSummary(app);
    assert.ok(s.length > 0, `missing summary for Appendix ${app}`);
    assert.equal(s.toLowerCase().includes('cfr'), false, `Appendix ${app} blurb must not contain CFR`);
  }
  for (const desk of [
    'Labor, Health & Safety',
    'Environment, Energy & Land',
    'Transportation & Space',
    'Commerce, Finance & Trade',
    'Government & Administration',
    'Defense & Security',
    'Agriculture, Education & People',
    'Appendices',
    'Reserved',
  ]) {
    assert.ok(uscDeskSummary(desk).length > 0, `missing desk summary for ${desk}`);
  }

  const catalog = {
    release: { release_point: '119-162', current_through: 'December 17, 2026' },
    desks: ['Government & Administration'],
    titles: [
      { title: 5, name: 'Government Organization and Employees', reserved: false, positive_law: true, desk: 'Government & Administration', cfr: [5], installed: { release_point: '119-162', section_count: 100, note_count: 10, bytes: 1000, stale: false } },
      { title: 1, name: 'General Provisions', reserved: false, positive_law: true, desk: 'Government & Administration', cfr: [], installed: null },
      { title: 105, name: 'Government Organization — Appendix', reserved: false, positive_law: false, desk: 'Government & Administration', cfr: [5], installed: null },
    ],
  };
  const allHtml = uscTabHtml(catalog, '', new Set([5]), 'desk', new Set(), false);
  assert.ok(allHtml.includes('id="usc-landmarks"'));
  assert.ok(allHtml.includes('lib-desk is-chapter'));
  assert.ok(allHtml.includes('aria-label="Appendices"'));
  assert.ok(allHtml.includes('FOIA'));
  assert.ok(allHtml.includes('data-usc-filter="installed"'));
  assert.ok(allHtml.includes('href="#/usc/5/">Read</a>'));
  assert.ok(allHtml.includes('data-const-jump="#/usc/5/"'));

  const onlyInstHtml = uscTabHtml(catalog, '', new Set([5]), 'desk', new Set(), true);
  assert.ok(onlyInstHtml.includes('5 U.S.C.'));
  assert.equal(onlyInstHtml.includes('Dictionary Act'), false);
});

test('Public Laws landmarks, popular names, date guards, session grouping, and tab rendering', () => {
  assert.equal(PLAW_LANDMARK_LAWS.length, 12);
  for (const lm of PLAW_LANDMARK_LAWS) {
    assert.ok(lm.why.trim().length > 0, `missing why for ${lm.label}`);
    assert.ok(lm.cite.trim().length > 0, `missing cite for ${lm.label}`);
    assert.ok(lm.label.length <= 26, `label too long for ${lm.label}`);
  }
  const ira = PLAW_LANDMARK_LAWS.find(l => l.lawId === '117-169')!;
  assert.equal(plawLandmarkHref(ira, new Set([117])), '#/law/117-169');
  assert.equal(plawLandmarkHref(ira, new Set([118])), '#/library/plaw/117');
  assert.equal(plawPopularName('117-169'), 'Inflation Reduction Act of 2022');
  assert.equal(validPlawDate('0001-01-01'), '');
  assert.equal(validPlawDate('2024-12-20'), '2024-12-20');

  const groups118 = groupCongressLawsByPeriod(118, [
    { id: '118-274', congress: 118, number: 274, approved_date: '2025-01-04' },
    { id: '118-200', congress: 118, number: 200, approved_date: '2024-12-10' },
    { id: '118-199', congress: 118, number: 199, approved_date: '0001-01-01' },
    { id: '118-50', congress: 118, number: 50, approved_date: '2024-04-24' },
    { id: '118-20', congress: 118, number: 20, approved_date: '2023-10-15' },
    { id: '118-5', congress: 118, number: 5, approved_date: '2023-06-03' },
  ]);
  assert.deepEqual(groups118.map(g => g.title), ['Jul 2024 – Jan 2025', 'Jan–Jun 2024', 'Jul–Dec 2023', 'Jan–Jun 2023']);
  assert.deepEqual(groups118[0]!.laws.map(l => l.id), ['118-274', '118-200', '118-199']);

  // Synthetic out-of-term fixture dates keep their real calendar half-year label.
  const synth = groupCongressLawsByPeriod(114, [
    { id: '114-2', congress: 114, number: 2, approved_date: '2023-03-02' },
    { id: '114-1', congress: 114, number: 1, approved_date: '2023-03-01' },
  ]);
  assert.equal(synth.length, 1);
  assert.equal(synth[0]!.title, 'Jan–Jun 2023');

  const tabHtml = plawTabHtml(
    {
      installed: true,
      law_count: 2,
      usc_link_count: 1,
      meta: {},
      congresses: [{ congress: 117, law_type: 'public', laws: 2 }],
      first_congress: 113,
      current_congress: 119,
    },
    117,
    [
      { id: '117-169', congress: 117, law_type: 'public', number: 169, citation: 'Public Law 117-169', statute: '136 Stat. 1818', title: 'To provide for reconciliation.', approved_date: '2022-08-16', bill: 'H.R. 5376' },
    ],
    '',
  );
  assert.ok(tabHtml.includes('id="plaw-landmarks"'));
  assert.ok(tabHtml.includes('class="plaw-cong-years"'));
  assert.ok(tabHtml.includes('lib-desk is-chapter'));
  assert.ok(tabHtml.includes('Inflation Reduction Act of 2022'));
  assert.ok(tabHtml.includes('data-const-fold-all'));
  assert.ok(tabHtml.includes('id="plaw-fts-box"'));
});

test('CFR landmarks, desk summaries, search aliases, and tab rendering', () => {
  assert.equal(CFR_LANDMARK_REGULATIONS.length, 12);
  for (const lm of CFR_LANDMARK_REGULATIONS) {
    assert.ok(lm.why.trim().length > 0, `missing why for ${lm.label}`);
    assert.ok(lm.cite.trim().length > 0, `missing cite for ${lm.label}`);
    assert.ok(lm.label.length <= 26, `label too long for ${lm.label}`);
  }
  const osha = CFR_LANDMARK_REGULATIONS.find(l => l.cfrTitle === 29)!;
  assert.equal(cfrLandmarkHref(osha, new Set([29])), '#/title/29/part/1910');
  assert.equal(cfrLandmarkHref(osha, new Set()), '#/library/cfr/29/part/1910');

  for (const desk of [
    'Workplace & Labor',
    'Environment & Energy',
    'Transportation',
    'Health, Education & Welfare',
    'Agriculture & Natural Resources',
    'Business, Finance & Trade',
    'Security & Foreign Affairs',
    'Government & Law',
    'Reserved',
  ]) {
    assert.ok(cfrDeskSummary(desk).length > 0, `missing desk summary for ${desk}`);
  }
  assert.ok(cfrTitleSearchTerms(40).includes('rcra'));
  assert.ok(cfrTitleSearchTerms(34).includes('ferpa'));
  assert.equal(cfrTitleSearchTerms(999), '');

  const html = libFrontHtml(
    {
      desks: ['Workplace & Labor', 'Environment & Energy'],
      suites: [],
      titles: [
        {
          title: 29,
          name: 'Labor',
          summary: 'OSHA workplace safety.',
          agencies: ['OSHA'],
          desk: 'Workplace & Labor',
          reserved: false,
          latest: '2026-12-22',
          installed: { whole: true, edition: '2026-12-22', section_count: 7000, bytes: 99_000_000 },
        },
        {
          title: 40,
          name: 'Protection of Environment',
          summary: 'EPA rules.',
          agencies: ['EPA'],
          desk: 'Environment & Energy',
          reserved: false,
          latest: '2026-12-22',
          installed: null,
        },
        { title: 35, name: 'Reserved', reserved: true },
      ],
    },
    null,
    'cfr',
  );
  assert.ok(html.includes('id="cfr-landmarks"'));
  assert.ok(html.includes('id="lib-list" data-ref-tier="cfr"'));
  assert.ok(html.includes('lib-desk is-chapter'));
  assert.ok(html.includes('data-const-fold-all'));
  assert.ok(html.includes('data-cfr-filter="installed"'));
  assert.ok(html.includes('href="#/title/29/">Read</a>'));
  assert.ok(html.includes('rcra'));
  assert.ok(html.includes('data-const-jump="#/title/29/"'));
});

test('Constitution reader splits bracketed clauses, cleans amendments, and formats Parliamentarian notes', () => {
  // Art. I, § 3 style: period inside closing bracket before Clause 2.
  const art1s3 = '1 [The Senate shall have one Vote.] 2 Immediately after they shall be assembled. 3 No Person shall be a Senator.';
  assert.deepEqual(splitClauses(art1s3).map(c => c.n), [1, 2, 3]);

  // Art. I, § 9 style: Clauses 4 -> 5 after "taken.]".
  const art1s9 = '1 First clause. 2 Second clause. 3 Third clause. 4 [No Capitation shall be laid, unless to be taken.] 5 No Tax shall be laid.';
  assert.deepEqual(splitClauses(art1s9).map(c => c.n), [1, 2, 3, 4, 5]);

  // Art. II, § 1 style: Clauses 3 -> 4 after "-President.]".
  const art2s1 = '1 Executive power. 2 Each State appoints. 3 [The Electors vote for Vice-President.] 4 The Congress may determine.';
  assert.deepEqual(splitClauses(art2s1).map(c => c.n), [1, 2, 3, 4]);

  // Stray leading footnote numbers, orphan Amdt. XVIII brackets, and House Manual asterisk runs.
  assert.equal(cleanConstUnitText('amdt17', '8 The Senate of the United States.'), 'The Senate of the United States.');
  assert.equal(cleanConstUnitText('amdt18-s1', '[After one year prohibited.'), 'After one year prohibited.');
  assert.equal(cleanConstUnitText('amdt18-s3', 'Seven years from submission.]'), 'Seven years from submission.');
  assert.equal(cleanConstUnitText('art1-s3', '1 [The Senate.] 2 Next.'), '1 [The Senate.] 2 Next.');
  assert.equal(
    cleanConstUnitText('art1-s2', 'the several States, * * * * * * and the Electors'),
    'the several States, and the Electors',
  );

  // Multi-paragraph restoration on unnumbered amendments XII, XVII, and XXV § 4.
  const amdt17 = splitConstParagraphs(
    'amdt17',
    'The Senate shall be composed. When vacancies happen in the representation of any State. This amendment shall not be so construed.',
  );
  assert.equal(amdt17.length, 3);
  assert.equal(amdt17[0]!.n, null);
  assert.ok(amdt17[1]!.text.startsWith('When vacancies happen'));
  assert.ok(amdt17[2]!.text.startsWith('This amendment shall not'));

  const amdt25s4 = splitConstParagraphs(
    'amdt25-s4',
    'Whenever the Vice President transmits. Thereafter, when the President transmits his declaration.',
  );
  assert.equal(amdt25s4.length, 2);
  assert.ok(amdt25s4[1]!.text.startsWith('Thereafter, when the President transmits'));

  const amdt12 = splitConstParagraphs(
    'amdt12',
    'The Electors shall meet. The person having the greatest number of votes as Vice-President shall serve. But no person constitutionally ineligible to the Office of President shall serve.',
  );
  assert.equal(amdt12.length, 3);

  // Superseded long bracket vs short editorial clarification.
  const supText = '[The Senate of the United States shall be composed of two Senators from each State, chosen by the Legislature thereof, for six Years; and each Senator shall have one Vote.]';
  const supHtml = formatConstClauseHtml('art1-s3', supText);
  assert.ok(supHtml.includes('class="const-superseded"'));
  assert.ok(supHtml.includes('href="#/constitution/amdt17"'));
  assert.ok(supHtml.includes('Changed by Amdt. XVII'));

  const interpHtml = formatConstClauseHtml('art1-s5', 'Each [House] may determine rules.');
  assert.ok(interpHtml.includes('class="const-interp"'));
  assert.equal(interpHtml.includes('const-superseded'), false);

  // Note normalization & smart sentence paragraph splitting (respecting U.S., U.S.C., Pa.).
  assert.equal(normalizeConstNoteText('see §1106 , infra .  Next'), 'see § 1106, infra. Next');
  assert.equal(normalizeConstNoteText('8 See article I, section 3.'), 'See article I, section 3.');
  assert.equal(normalizeConstNoteText('2 U.S.C. 2a applies.'), '2 U.S.C. 2a applies.');
  const longNote = [
    'This clause requires election by the people and State authority may not determine a tie by lot (I, 775).',
    'The phrase means one person’s vote is worth as much as another’s in Wesberry v. Sanders, 376 U.S. 1 (1964).',
    'Henry Ellenbogen, Pa., had not been a citizen for seven years under 2 U.S.C. 2a when elected to Congress.',
    'For more detail on elections and congressional qualifications across the States, see Deschler, ch. 8.',
    'The term of a Congress, before ratification of the 20th amendment to the Constitution, began on March 4 of odd-numbered years and ran two years.',
    'Soon after the first Congress assembled a joint committee determined when terms commenced under the charter (I, 3).',
  ].join(' ');
  const paras = splitConstNoteParagraphs(longNote);
  assert.ok(paras.length >= 2, `expected multi-paragraph split, got ${paras.length}`);
  assert.ok(paras[0]!.includes('Wesberry v. Sanders, 376 U.S. 1 (1964).'));
  assert.ok(paras.every(p => !p.endsWith('U.S.')));

  const noteHtml = formatConstNoteParagraphHtml(
    'See Wesberry v. Sanders, 376 U.S. 1 (1964); 2 U.S.C. 2a; the 20th amendment; article I, section 3; amendment XXI; (I, 775); see § 1106, infra.',
    { installedUsc: new Set([2]), validConstUnits: new Set(['amdt20-s1', 'art1-s3', 'amdt21-s1']) },
  );
  assert.ok(noteHtml.includes('<em class="const-case">Wesberry v. Sanders</em>'));
  assert.ok(noteHtml.includes('href="#/usc/2/section/2a"'));
  assert.ok(noteHtml.includes('href="#/constitution/amdt20-s1"'));
  assert.ok(noteHtml.includes('href="#/constitution/art1-s3"'));
  assert.ok(noteHtml.includes('href="#/constitution/amdt21-s1"'));
  assert.ok(noteHtml.includes('<span class="const-precedent">(I, 775)</span>'));
  assert.ok(noteHtml.includes('<span class="const-precedent">see § 1106, infra</span>'));
  // Ensure raw script payloads are always escaped.
  const xssHtml = formatConstNoteParagraphHtml('<img src=x onerror=alert(1)>');
  assert.equal(xssHtml.includes('<img'), false);
  assert.ok(xssHtml.includes('&lt;img'));

  // Uninstalled U.S.C. citations in Parliamentarian annotations still emit an anchor so hover/click offers Download.
  const uninstalledNote = formatConstNoteParagraphHtml(
    'See 28 U.S.C. 2284.',
    { installedUsc: new Set([2]) },
  );
  assert.ok(uninstalledNote.includes('<a class="xref xref-usc"'));
  assert.ok(uninstalledNote.includes('uscode/text/28/2284'));

  // Editorial display hierarchy helpers.
  assert.equal(constAmendmentYear(1), 1791);
  assert.equal(constAmendmentYear(14), 1868);
  assert.equal(constAmendmentYear(27), 1992);
  assert.equal(constAmendmentYear(99), null);

  assert.equal(constUnitEyebrow({ kind: 'preamble', article: null, amendment: null, section: null }), 'Preamble');
  assert.equal(constUnitEyebrow({ kind: 'section', article: 1, amendment: null, section: 2 }), 'Article I · Section 2');
  assert.equal(constUnitEyebrow({ kind: 'article', article: 5, amendment: null, section: null }), 'Article V');
  assert.equal(constUnitEyebrow({ kind: 'amendment', article: null, amendment: 17, section: null }), 'Amendment XVII');
  assert.equal(constUnitEyebrow({ kind: 'section', article: null, amendment: 25, section: 4 }), 'Amendment XXV · Section 4');

  const s8Deck = constUnitSubhead(
    { id: 'art1-s8', kind: 'section', article: 1, amendment: null, section: 8, label: 'Art. I, § 8' },
    18,
  );
  assert.ok(s8Deck.includes('Commerce'));
  assert.ok(s8Deck.includes('Ratified 1788'));
  assert.ok(s8Deck.includes('18 clauses'));

  const amdt25s4Deck = constUnitSubhead(
    { id: 'amdt25-s4', kind: 'section', article: null, amendment: 25, section: 4, label: 'Amdt. XXV, § 4' },
    0,
  );
  assert.ok(amdt25s4Deck.includes('Cabinet & Vice-Presidential written inability declaration'));
  assert.ok(amdt25s4Deck.includes('Ratified 1967'));
  assert.equal(amdt25s4Deck.includes('clauses'), false);

  const fallbackDeck = constUnitSubhead(
    { id: 'amdt25-s99', kind: 'section', article: null, amendment: 25, section: 99, label: 'Amdt. XXV, § 99' },
    0,
  );
  assert.ok(fallbackDeck.includes('Part of Amendment XXV'));
  assert.ok(fallbackDeck.includes('Ratified 1967'));
});

test('U.S. Code reader helpers de-shout divisions, preserve section case, and tidy note headings', () => {
  assert.equal(formatUscDivisionText('CHAPTER 1'), 'Chapter 1');
  assert.equal(formatUscDivisionText('PART I'), 'Part I');
  assert.equal(formatUscDivisionText('SUBCHAPTER II-A'), 'Subchapter II-A');
  assert.equal(formatUscDivisionText('CIVIL SERVICE FUNCTIONS AND RESPONSIBILITIES'), 'Civil Service Functions and Responsibilities');
  assert.equal(formatUscDivisionText('HOMELAND SECURITY ORGANIZATION'), 'Homeland Security Organization');
  assert.equal(formatUscDivisionText('OCCUPATIONAL SAFETY AND HEALTH'), 'Occupational Safety and Health');
  assert.equal(formatUscDivisionText('THE AGENCIES OF THE U.S. GOVERNMENT'), 'The Agencies of the U.S. Government');
  assert.equal(formatUscDivisionText('Already Mixed Case'), 'Already Mixed Case');

  assert.equal(uscSectionEyebrow(6, '§ 103a.'), 'TITLE 6 · SECTION 103a');
  assert.equal(uscSectionEyebrow(26, '§ 409A'), 'TITLE 26 · SECTION 409A');
  assert.equal(uscSectionEyebrow(105, '§ 3'), 'TITLE 5 APPENDIX · SECTION 3');

  const deck = uscSectionSubhead({
    titleNum: 5,
    titleName: 'Government Organization and Employees',
    path: [
      { t: 'part', l: 'PART I', d: 'THE AGENCIES GENERALLY' },
      { t: 'chapter', l: 'CHAPTER 5', d: 'ADMINISTRATIVE PROCEDURE' },
      { t: 'subchapter', l: 'SUBCHAPTER II', d: 'ADMINISTRATIVE PROCEDURE' },
    ],
    positiveLaw: true,
    unitCount: 13,
  });
  assert.equal(
    deck,
    'Part I: The Agencies Generally · Chapter 5: Administrative Procedure · Subchapter II: Administrative Procedure — Positive law · 13 subsections',
  );

  assert.equal(uscNoteDisplayHeading({ category: 'editorial', topic: 'historicalAndRevision', heading: '' }), 'Historical and Revision Notes');
  assert.equal(uscNoteDisplayHeading({ category: 'statutory', topic: 'effectiveDateOfAmendment', heading: '' }), 'Effective Date of Amendment');
  assert.equal(uscNoteDisplayHeading({ category: 'statutory', topic: 'customNoteTopic', heading: '' }), 'Custom Note Topic');
  assert.equal(uscNoteDisplayHeading({ category: 'statutory', topic: 'miscellaneous', heading: 'Transfer of Funds' }), 'Transfer of Funds');

  const stripped = stripDuplicateUscNoteHeading(
    '<section class="usc-note-codification"><span class="usc-heading">Codification</span> \n<p class="usc-p">Text.</p></section>',
    'Codification',
  );
  assert.equal(stripped.includes('usc-heading'), false);
  assert.ok(stripped.includes('<p class="usc-p">Text.</p>'));

  const kept = stripDuplicateUscNoteHeading(
    '<section class="usc-note-miscellaneous"><span class="usc-heading">Other Heading</span> <p>Body.</p></section>',
    'Codification',
  );
  assert.ok(kept.includes('Other Heading'));
});

test('Public Law reader helpers resolve short titles, eyebrows, division paths, and section labels', () => {
  assert.equal(plawEyebrow({ congress: 119, number: 143, law_type: 'public' }), 'PUBLIC LAW 119-143');
  assert.equal(plawEyebrow({ congress: 118, number: 1, law_type: 'private' }), 'PRIVATE LAW 118-1');

  const popular = plawDisplayHeadings({
    lawId: '117-169',
    officialTitle: 'To provide for reconciliation pursuant to title II of S. Con. Res. 14.',
    xmlShortTitle: null,
  });
  assert.equal(popular.title, 'Inflation Reduction Act of 2022');
  assert.ok(popular.officialDeck.startsWith('To provide for reconciliation'));

  const fromXml = plawDisplayHeadings({
    lawId: '119-143',
    officialTitle: 'To direct the Secretary of the Treasury to stop minting the penny.',
    xmlShortTitle: 'Common Cents Act',
  });
  assert.equal(fromXml.title, 'Common Cents Act');
  assert.ok(fromXml.officialDeck.includes('stop minting the penny'));

  const fallback = plawDisplayHeadings({
    lawId: '119-999',
    officialTitle: 'To transfer federal land.',
    xmlShortTitle: null,
  });
  assert.equal(fallback.title, 'To transfer federal land.');
  assert.equal(fallback.officialDeck, '');

  assert.equal(
    formatPlawGroupLabel('TITLE I— COMMITTEE ON FINANCE · Subtitle A— Deficit Reduction · PART 1— CORPORATE TAX REFORM'),
    'Title I: Committee on Finance · Subtitle A: Deficit Reduction · Part 1: Corporate Tax Reform',
  );
  assert.equal(formatPlawSectionLabel('SEC. 2'), 'SECTION 2');
  assert.equal(formatPlawSectionLabel('SECTION 10001.'), 'SECTION 10001');
});

test('CFR reader helpers clean headings, build eyebrows/decks, and preserve MA-PD / CHIP acronyms', () => {
  assert.equal(formatUscDivisionText('MA-PD AND CHIP PLANS'), 'MA-PD and CHIP Plans');
  assert.equal(formatUscDivisionText('MA–PD COVERAGE'), 'MA–PD Coverage');

  assert.equal(cleanCfrHeading('PART 1910 — OCCUPATIONAL SAFETY AND HEALTH STANDARDS.', '1910'), 'Occupational Safety and Health Standards');
  assert.equal(cleanCfrHeading('Respiratory protection.'), 'Respiratory protection');
  assert.equal(cleanCfrHeading('Definitions.'), 'Definitions');

  assert.equal(cfrSectionEyebrow(29, '§ 1910.134', '1910', 'section'), 'TITLE 29 · SECTION 1910.134');
  assert.equal(cfrSectionEyebrow(29, '§ 1910.1000a', '1910', 'section'), 'TITLE 29 · SECTION 1910.1000a');
  assert.equal(cfrSectionEyebrow(29, 'Appendix A to § 1910.134', '1910', 'appendix'), 'TITLE 29 · PART 1910 · Appendix A to § 1910.134');

  const deck = cfrSectionSubhead({
    titleNum: 29,
    titleName: 'Labor',
    part: '1910',
    path: [
      { t: 'subtitle', l: 'Subtitle B', d: 'Regulations Relating to Labor' },
      { t: 'chapter', l: 'Chapter XVII', d: 'Occupational Safety and Health Administration' },
      { t: 'part', l: 'Part 1910', d: 'Occupational Safety and Health Standards' },
      { t: 'subpart', l: 'Subpart I', d: 'Personal Protective Equipment' },
    ],
    unitCount: 15,
  });
  assert.equal(
    deck,
    'Subtitle B: Regulations Relating to Labor · Chapter XVII: Occupational Safety and Health Administration · Part 1910: Occupational Safety and Health Standards · Subpart I: Personal Protective Equipment — 15 units',
  );

  // Part TOC subpart headers & deduplicated items.
  assert.deepEqual(
    formatCfrSubpartHeader('Subpart C', 'Subpart C [Reserved]'),
    { kicker: 'Subpart C', title: 'Reserved', reserved: true },
  );
  assert.deepEqual(
    formatCfrSubpartHeader('Subparts V-Y', 'Subparts V-Y [Reserved]'),
    { kicker: 'Subparts V–Y', title: 'Reserved', reserved: true },
  );
  assert.deepEqual(
    formatCfrSubpartHeader('Subpart D', 'Walking-Working Surfaces'),
    { kicker: 'Subpart D', title: 'Walking-Working Surfaces', reserved: false },
  );

  assert.deepEqual(
    formatCfrTocItem({ t: 'section', id: '1910.134', l: '§ 1910.134', d: 'Respiratory protection.' }),
    { code: '§ 1910.134', title: 'Respiratory protection', subtitle: '', reserved: false, isAppendix: false },
  );
  assert.deepEqual(
    formatCfrTocItem({
      t: 'appendix',
      id: 'Appendix to Subpart E of Part 1910',
      l: 'Appendix to Subpart E of Part 1910',
      d: 'Exit Routes, Emergency Action Plans, and Fire Prevention Plans',
    }),
    {
      code: 'Appendix',
      title: 'Exit Routes, Emergency Action Plans, and Fire Prevention Plans',
      subtitle: 'Appendix to Subpart E',
      reserved: false,
      isAppendix: true,
    },
  );
  assert.deepEqual(
    formatCfrTocItem({
      t: 'appendix',
      id: 'Appendix A to Subpart I of Part 1910',
      l: 'Appendix A to Subpart I of Part 1910',
      d: 'References for Further Information (Non-mandatory)',
    }),
    {
      code: 'App. A',
      title: 'References for Further Information (Non-mandatory)',
      subtitle: 'Appendix A to Subpart I',
      reserved: false,
      isAppendix: true,
    },
  );
  assert.deepEqual(
    formatCfrTocItem({
      t: 'section',
      id: '1910.901-1910.999',
      l: '§§ 1910.901-1910.999',
      d: '§§ 1910.901-1910.999 [Reserved]',
      r: 1,
    }),
    {
      code: '§§ 1910.901–1910.999',
      title: 'Reserved',
      subtitle: '',
      reserved: true,
      isAppendix: false,
    },
  );

  // Deduplicate exact repeated <aside> blocks while keeping distinct notes.
  const deduped = dedupeCfrFrontHtml(
    '<aside class="reg-callout reg-ednote"><p class="reg-label">Editorial Note:</p><p class="reg-p">Note A.</p></aside>'
    + ' <aside class="reg-callout reg-source"><p class="reg-label">Source:</p><p class="reg-p">39 FR 23502, June 27, 1974.</p></aside>'
    + ' <aside class="reg-callout reg-source"><p class="reg-label">Source:</p><p class="reg-p">39 FR 23502, June 27, 1974.</p></aside>'
    + ' <aside class="reg-callout reg-auth"><p class="reg-label">Authority:</p><p class="reg-p">29 U.S.C. 653.</p></aside>',
  );
  assert.equal((deduped.match(/39 FR 23502/g) || []).length, 1);
  assert.ok(deduped.includes('Note A.'));
  assert.ok(deduped.includes('29 U.S.C. 653.'));
});

test('Public Laws workspace refs (PLAW_TIER) and cross-framework reader tabs stay isolated', () => {
  const plawRef = plawSectionRef({
    id: '119-143',
    congress: 119,
    label: 'Pub. L. 119-143',
    title: 'Common Cents Act',
    edition: '119th Congress',
  });
  assert.equal(plawRef.tier, PLAW_TIER);
  assert.equal(plawRef.title, 119);
  assert.equal(plawRef.id, '119-143');
  assert.equal(secKey(plawRef.title, plawRef.id, plawRef.tier), 'federal-plaw|119|119-143');

  const cfrTab = { kind: 'section' as const, tier: 'cfr' as const, title: 29, sectionId: '655', href: '#/title/29/section/655' };
  const uscTab = { kind: 'section' as const, tier: 'usc' as const, title: 29, sectionId: '655', href: '#/usc/29/section/655' };
  const constTab = { kind: 'section' as const, tier: 'const' as const, title: 0, sectionId: 'art1-s8', href: '#/constitution/art1-s8' };
  const plawTab = { kind: 'section' as const, tier: 'plaw' as const, title: 119, sectionId: '119-143', href: '#/law/119-143' };

  assert.equal(tabIdentityMatch(cfrTab, uscTab), false);
  assert.equal(tabIdentityMatch(uscTab, plawTab), false);
  assert.equal(tabIdentityMatch(constTab, { ...constTab }), true);
  assert.equal(tabIdentityMatch(plawTab, { ...plawTab }), true);
  assert.equal(buildReaderHref(uscTab), '#/usc/29/section/655');
  assert.equal(buildReaderHref(constTab), '#/constitution/art1-s8');
  assert.equal(buildReaderHref(plawTab), '#/law/119-143');
  assert.equal(formatTabLabel({ kind: 'section', tier: 'usc', title: 2, sectionId: '7' }), '2 U.S.C. § 7');
  assert.equal(formatTabLabel({ kind: 'section', tier: 'const', title: 0, sectionId: 'art1-s4' }), 'U.S. Const.');
  assert.equal(formatTabLabel({ kind: 'section', tier: 'plaw', title: 119, sectionId: '119-143' }), 'Pub. L. 119-143');
});

test('parseLegalRefHref resolves U.S.C. (in-app, local, Cornell), Constitution, and Public Law links', () => {
  // In-app hash link from Constitution Parliamentarian annotations (#/usc/2/section/7)
  assert.deepEqual(
    parseLegalRefHref('#/usc/2/section/7'),
    {
      kind: 'usc',
      title: 2,
      section: '7',
      para: null,
      installed: true,
      href: '#/usc/2/section/7',
      externalUrl: 'https://www.law.cornell.edu/uscode/text/2/7',
    },
  );

  // Backend standalone local U.S.C. link (/usc/29/653) maps into the in-app reader
  assert.deepEqual(
    parseLegalRefHref('/usc/29/653'),
    {
      kind: 'usc',
      title: 29,
      section: '653',
      para: null,
      installed: true,
      href: '#/usc/29/section/653',
      externalUrl: 'https://www.law.cornell.edu/uscode/text/29/653',
    },
  );

  // Cornell link when Title 2 IS installed locally -> resolves locally, not external
  const cornellLocal = parseLegalRefHref('https://www.law.cornell.edu/uscode/text/2/7', { installedUscTitles: [2, 29] });
  assert.equal(cornellLocal?.kind, 'usc');
  if (cornellLocal?.kind === 'usc') {
    assert.equal(cornellLocal.installed, true);
    assert.equal(cornellLocal.href, '#/usc/2/section/7');
  }

  // Cornell link when Title 99 is NOT installed -> stays uninstalled with Cornell fallback URL
  const cornellRemote = parseLegalRefHref('https://www.law.cornell.edu/uscode/text/99/123', { installedUscTitles: [2, 29] });
  assert.equal(cornellRemote?.kind, 'usc');
  if (cornellRemote?.kind === 'usc') {
    assert.equal(cornellRemote.installed, false);
    assert.equal(cornellRemote.href, 'https://www.law.cornell.edu/uscode/text/99/123');
  }

  // Constitution unit link resolves; landing and /full return null
  assert.deepEqual(
    parseLegalRefHref('#/constitution/amdt20-s2', { constitutionInstalled: true }),
    { kind: 'const', unitId: 'amdt20-s2', installed: true, href: '#/constitution/amdt20-s2' },
  );
  assert.equal(parseLegalRefHref('#/constitution/'), null);
  assert.equal(parseLegalRefHref('#/constitution/full'), null);

  // Public Law link
  assert.deepEqual(
    parseLegalRefHref('#/law/119-143/s2'),
    { kind: 'plaw', lawId: '119-143', unit: 's2', installed: true, href: '#/law/119-143/s2' },
  );

  // Uninstalled Library U.S.C. chip extracts optional section number from linkText
  const libUsc = parseLegalRefHref('#/library/usc/28', { linkText: '28 U.S.C. § 2284', installedUscTitles: [2, 42] });
  assert.deepEqual(libUsc, {
    kind: 'usc',
    title: 28,
    section: '2284',
    para: null,
    installed: false,
    href: 'https://www.law.cornell.edu/uscode/text/28/2284',
    externalUrl: 'https://www.law.cornell.edu/uscode/text/28/2284',
  });

  // Uninstalled Library CFR chip resolves to cfr-uninstalled
  assert.deepEqual(
    parseLegalRefHref('#/library/cfr/40/part/261', { installedCfrTitles: [29] }),
    { kind: 'cfr-uninstalled', title: 40, part: '261' },
  );
});

test('extractUscStatusAndNotePreview enriches transferred U.S.C. sections with codification note text', () => {
  const res = extractUscStatusAndNotePreview({
    heading: 'Transferred',
    status: 'transferred',
    source_credit: '',
    path: [
      { l: 'CHAPTER 20', d: 'ELECTIVE FRANCHISE' },
      { l: 'SUBCHAPTER I–A', d: 'ENFORCEMENT OF VOTING RIGHTS' },
    ],
    notes: [
      {
        category: 'editorial',
        topic: 'codification',
        heading: 'Codification',
        text: 'Codification Section 1973 was editorially reclassified as section 10301 of Title 52 , Voting and Elections.',
      },
    ],
  });
  assert.equal(res.heading, 'Transferred — Enforcement of Voting Rights');
  assert.equal(
    res.noteSnippet,
    'Section 1973 was editorially reclassified as section 10301 of Title 52, Voting and Elections.',
  );
});

test('figures-sync job labels, open href, and dock telemetry match offline figure sync', () => {
  const job = {
    id: 42,
    title: 5000,
    kind: 'figures-sync' as const,
    target: null,
    label: 'Offline regulatory figures',
    state: 'running' as const,
    phase: 'Downloading figures',
    done: 120,
    total: 500,
    error: null,
    queued_at: 0,
    finished_at: null,
  };
  assert.equal(jobFrameworkLabel(job), 'Code of Federal Regulations');
  assert.equal(jobOperationLabel(job), 'Offline figures cache');
  assert.equal(jobOpenHref(job), '#/settings/sources');
  const m = dockModel(job);
  assert.equal(m.pct, 24);
  assert.equal(m.left, '120 of 500 figures');
});
