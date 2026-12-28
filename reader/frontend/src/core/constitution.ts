import { ConstitutionStatus, state, TransferJob } from '../state';
import { getJSON } from '../api/client';
import { on } from './events';
import { upsertExtraCorpus } from '../components/corpora';

// --- The U.S. Constitution: shared data, names, links and citations ---
// One small corpus (`GET /api/constitution`): the Library tab, the reader (#/constitution/…),
// Home's framework strip and the rail all read the same cached status.

export const CONST_JOB_KEY = 2000;
export const CONST_START_HREF = '#/constitution/';
export const CONST_FULL_HREF = '#/constitution/full';
export const CONST_LIB_HREF = '#/library/constitution';
export const constHref = (id: string, clause?: number | null): string =>
  `#/constitution/${encodeURIComponent(id)}${clause ? `?cl=${clause}` : ''}`;

export * from './constitution_text';

let cache: { at: number; data: ConstitutionStatus } | null = null;
const TTL_MS = 60_000;

export const constCached = (): ConstitutionStatus | null => cache?.data || null;

/** Forget the cached Constitution status (after it is installed or removed). */
export function clearConstCache(): void {
  cache = null;
}

/** `GET /api/constitution` (status + outline), cached for a minute; `force` refetches. */
export async function fetchConstitution({ force = false } = {}): Promise<ConstitutionStatus | null> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  try {
    const data = await getJSON<ConstitutionStatus>('/api/constitution');
    cache = { at: Date.now(), data };
    // Keep the switcher, sidebar quick-jump and Home shelf in sync with the corpus.
    upsertExtraCorpus({
      corpus_id: 'us:constitution',
      tier: 'federal-constitution',
      jurisdiction: 'US',
      jurisdiction_label: 'Federal',
      code: 'U.S. Const.',
      name: 'Constitution of the United States',
      desk: 'all',
      agencies: [],
      edition: data.meta.edition || null,
      section_count: data.unit_count,
      installed: Boolean(data.installed),
      status_label: data.installed ? 'Installed' : 'Not installed',
    });
    return data;
  } catch {
    return cache?.data || null;
  }
}

export const isConstJob = (j: TransferJob | null | undefined): boolean =>
  Boolean(j && (j.title === CONST_JOB_KEY || String(j.kind || '').startsWith('constitution')));

export const constJob = (): TransferJob | null =>
  [state.jobs?.current, ...(state.jobs?.queued || [])].find(isConstJob) || null;

// A finished download or update changes the status; the next reader asks again.
on('jobs:finished', () => { cache = null; });
