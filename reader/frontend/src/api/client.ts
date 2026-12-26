import { state } from '../state';
import type {
  AccountKeysResponse,
  AccountKeyStatus,
  ChatConfig,
  EnvStatusSnapshot,
  HomeSnapshot,
  HostedAdminUser,
  HostedAdminUsersResponse,
  HostedInvite,
  HostedSession,
  InstalledFrameworks,
  InstalledTitleMeta,
  JobsSnapshot,
  NewsArticle,
  ProfileInfo,
  ReferencesResponse,
  ResearchResult,
  SearchResponse,
  SectionDocData,
  SectionGraphData,
  StorageSnapshot,
  TreeNode,
  UscCitedBy,
  UscNoteItem,
  UscSectionData,
  UscTitleSummary,
  UscTreeNodeData,
} from '../state';

// Centralized HTTP client, bounded LRU caches, and cache invalidation.

const MAX_PEEK_CACHE = 40;
const MAX_GRAPH_CACHE = 80;
const MAX_REFS_CACHE = 24;
const MAX_TREE_CACHE = 16;

export const titleTreeCache = new Map<number, TreeNode>();

export function setBoundedCache<K, V>(cache: Map<K, V>, key: K, val: V, max: number): V {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, val);
  while (cache.size > max) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return val;
}

export function cachePeekSection(key: string, data: SectionDocData): SectionDocData {
  return setBoundedCache(state.peekCache, key, data, MAX_PEEK_CACHE);
}

export function cacheSectionGraph(key: string, data: SectionGraphData): SectionGraphData {
  return setBoundedCache(state.graphCache, key, data, MAX_GRAPH_CACHE);
}

export function cacheTitleRefs(titleNum: number, data: ReferencesResponse): ReferencesResponse {
  return setBoundedCache(state.refsCache, titleNum, data, MAX_REFS_CACHE);
}

export function cacheTitleTree(titleNum: number, tree: TreeNode): TreeNode {
  return setBoundedCache(titleTreeCache, titleNum, tree, MAX_TREE_CACHE);
}

export function invalidateTitleCaches(titles?: Iterable<number>): void {
  if (!titles) {
    state.peekCache.clear();
    state.graphCache.clear();
    state.refsCache.clear();
    titleTreeCache.clear();
    return;
  }
  const set = new Set<number>();
  for (const t of titles) {
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) set.add(n);
  }
  if (!set.size) return;

  for (const key of [...state.peekCache.keys()]) {
    if (set.has(Number(key.split('|', 1)[0]))) state.peekCache.delete(key);
  }
  for (const key of [...state.graphCache.keys()]) {
    if (set.has(Number(key.split('|', 1)[0]))) state.graphCache.delete(key);
  }
  for (const t of set) {
    state.refsCache.delete(t);
    titleTreeCache.delete(t);
  }
}

export class ApiError extends Error {
  status: number;
  code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function getJSON<T = unknown>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(url, opts);
  let body: { detail?: unknown; code?: unknown } | null = null;
  try {
    body = await res.json() as { detail?: unknown; code?: unknown };
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    const detail = body && typeof body.detail === 'string' ? body.detail : '';
    const code = body && typeof body.code === 'string' ? body.code : undefined;
    throw new ApiError(detail || `Request failed (${res.status})`, res.status, code);
  }
  return body as T;
}

export async function tryGetJSON<T = unknown>(url: string, opts?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(url, opts);
    if (!res.ok) return null;
    return await res.json() as T;
  } catch {
    return null;
  }
}

export function fetchInstalledTitles(opts?: RequestInit): Promise<InstalledTitleMeta[]> {
  return getJSON<InstalledTitleMeta[]>('/api/titles', opts);
}

/** Which frameworks are installed. Never throws: a failed request reads as "nothing besides
 *  what the caller already knows", so start-up never stalls on it. */
export async function fetchInstalledFrameworks(opts?: RequestInit): Promise<InstalledFrameworks | null> {
  return tryGetJSON<InstalledFrameworks>('/api/frameworks', opts);
}

export async function fetchInstalledUscTitles(opts?: RequestInit): Promise<UscTitleSummary[]> {
  const res = await getJSON<{ titles?: UscTitleSummary[] }>('/api/usc/titles', opts);
  return res.titles || [];
}

export function fetchUscMeta(titleNum: number, opts?: RequestInit): Promise<UscTitleSummary | null> {
  return tryGetJSON<UscTitleSummary>(`/api/usc/${titleNum}/meta`, opts);
}

export function fetchUscTree(titleNum: number, opts?: RequestInit): Promise<UscTreeNodeData | null> {
  return tryGetJSON<UscTreeNodeData>(`/api/usc/${titleNum}/tree`, opts);
}

/** `unit`: null = the whole section; '' = the first unit of a long section; else that unit. */
export function fetchUscSection(titleNum: number, sectionId: string, opts?: RequestInit, unit: string | null = null): Promise<UscSectionData> {
  const qs = unit === null ? '' : `?unit=${encodeURIComponent(unit)}`;
  return getJSON<UscSectionData>(`/api/usc/${titleNum}/section/${encodeURIComponent(sectionId)}${qs}`, opts);
}

/** Notes attached to a U.S.C. title (`path` empty) or to one chapter / subchapter (its tree ids from the title down). */
export function fetchUscLevelNotes(titleNum: number, path: string[], opts?: RequestInit): Promise<{ notes: UscNoteItem[] } | null> {
  return tryGetJSON<{ notes: UscNoteItem[] }>(`/api/usc/${titleNum}/notes?node=${encodeURIComponent(path.join('/'))}`, opts);
}

export function fetchUscCitations(titleNum: number, sectionId: string, opts?: RequestInit): Promise<UscCitedBy | null> {
  return tryGetJSON<UscCitedBy>(`/api/usc/${titleNum}/citations/${encodeURIComponent(sectionId)}`, opts);
}

export function fetchTitlesSnapshot(opts?: RequestInit): Promise<HomeSnapshot | null> {
  return tryGetJSON<HomeSnapshot>('/api/titles/snapshot', opts);
}

export function fetchProfiles(opts?: RequestInit): Promise<{ profiles: ProfileInfo[]; title_names: Record<string, string> }> {
  return getJSON('/api/profiles', opts);
}

export function fetchTitleMeta(titleNum: number, opts?: RequestInit): Promise<InstalledTitleMeta> {
  return getJSON(`/api/${titleNum}/meta`, opts);
}

export async function fetchTitleTree(titleNum: number, opts?: RequestInit): Promise<TreeNode> {
  const res = await fetch(`/api/${titleNum}/tree`, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const tree = await res.json() as TreeNode;
  cacheTitleTree(titleNum, tree);
  return tree;
}

export function fetchSectionRaw(titleNum: number, sectionId: string, unitQs = '', opts?: RequestInit): Promise<Response> {
  return fetch(`/api/${titleNum}/section/${encodeURIComponent(sectionId)}${unitQs}`, opts);
}

export async function fetchSectionCached(
  titleNum: number,
  sectionId: string,
  unitQs = '?unit=',
  cacheKey?: string,
  opts?: RequestInit,
): Promise<SectionDocData | null> {
  const key = cacheKey ?? `${titleNum}|${sectionId}|${unitQs === '' ? 'full' : unitQs.replace(/^\?unit=/, '')}`;
  const hit = state.peekCache.get(key);
  if (hit) return hit;
  const res = await fetchSectionRaw(titleNum, sectionId, unitQs, opts);
  if (!res.ok) return null;
  const data = await res.json() as SectionDocData;
  cachePeekSection(key, data);
  return data;
}

export async function fetchSectionGraph(titleNum: number, sectionId: string, opts?: RequestInit): Promise<SectionGraphData | null> {
  const key = `${titleNum}|${sectionId}`;
  const hit = state.graphCache.get(key);
  if (hit) return hit;
  const data = await tryGetJSON<SectionGraphData>(`/api/${titleNum}/citations/${encodeURIComponent(sectionId)}`, opts);
  if (data) cacheSectionGraph(key, data);
  return data;
}

export async function fetchTitleReferences(titleNum: number, opts?: RequestInit): Promise<ReferencesResponse | null> {
  const hit = state.refsCache.get(titleNum);
  if (hit) return hit;
  const data = await tryGetJSON<ReferencesResponse>(`/api/${titleNum}/references`, opts);
  if (data) cacheTitleRefs(titleNum, data);
  return data;
}

export function fetchPartFront(titleNum: number, partId: string, opts?: RequestInit): Promise<Response> {
  return fetch(`/api/${titleNum}/part/${encodeURIComponent(partId)}`, opts);
}

export function fetchPartFull(titleNum: number, partId: string, opts?: RequestInit): Promise<Response> {
  return fetch(`/api/${titleNum}/part/${encodeURIComponent(partId)}/full`, opts);
}

export function fetchSearchResults(
  titleNum: number | 'all',
  query: string,
  limit = 100,
  opts?: RequestInit,
  include?: string,
): Promise<SearchResponse> {
  // `include` (other federal frameworks as extra blocks) only exists on the global route.
  const url = titleNum === 'all' || include
    ? `/api/search?q=${encodeURIComponent(query)}&title=${titleNum}&limit=${limit}${include ? `&include=${include}` : ''}`
    : `/api/${titleNum}/search?q=${encodeURIComponent(query)}&limit=${limit}`;
  return getJSON<SearchResponse>(url, opts);
}

export function fetchLibraryCatalog(title?: number | null, part?: string | null, opts?: RequestInit): Promise<unknown> {
  const url = part && title
    ? `/api/library/${title}/part/${encodeURIComponent(part)}`
    : title
      ? `/api/library/${title}`
      : '/api/library';
  return getJSON(url, opts);
}

export function fetchLibraryJobs(opts?: RequestInit): Promise<JobsSnapshot> {
  return getJSON<JobsSnapshot>('/api/library/jobs', opts);
}

export function fetchLibraryStorage(opts?: RequestInit): Promise<StorageSnapshot> {
  return getJSON<StorageSnapshot>('/api/library/storage', opts);
}

export function fetchEnvSettings(opts?: RequestInit): Promise<EnvStatusSnapshot> {
  return getJSON<EnvStatusSnapshot>('/api/settings/env', opts);
}

export function fetchTitleModels(titleNum: number, opts?: RequestInit): Promise<ChatConfig | null> {
  return tryGetJSON<ChatConfig>(`/api/${titleNum}/models`, opts);
}

export function fetchNewsPreview(limit = 3, opts?: RequestInit): Promise<{ articles?: NewsArticle[] } | null> {
  return tryGetJSON<{ articles?: NewsArticle[] }>(`/api/news?limit=${limit}`, opts);
}

// --- Citation resolver (the strict union of `GET /api/resolve`) -----------------

export interface ResolveCandidate {
  urri: string;
  citation: string;
  route: string | null;
  part?: string | null;
  label?: string | null;
}

export interface ResolveResult {
  query: string;
  outcome: 'resolved' | 'ambiguous' | 'not_installed' | 'not_found';
  urri?: string | null;
  corpus?: string | null;
  citation?: string | null;
  route?: string | null;
  url?: string | null;
  installed?: boolean;
  edition?: string | null;
  fetched_at?: string | null;
  candidates?: ResolveCandidate[];
}

/** Resolve a citation (or `reg://federal/…` id) to its canonical route, install status and
 *  edition, through the shared `/api/resolve` contract. `null` when the request fails; the
 *  caller treats that as "not resolved" rather than guessing. */
export async function resolveCitation(
  q: string,
  defaultTitle?: number | null,
  opts?: RequestInit,
): Promise<ResolveResult | null> {
  const qs = `q=${encodeURIComponent(q)}${defaultTitle ? `&default_title=${defaultTitle}` : ''}`;
  return tryGetJSON<ResolveResult>(`/api/resolve?${qs}`, opts);
}

// --- Federal Register by CFR part -----------------------------------------------

export interface FrPartDocSummary {
  document_number: string;
  type?: string | null;
  title?: string | null;
  publication_date?: string | null;
  effective_on?: string | null;
  comments_close_on?: string | null;
  citation?: string | null;
  html_url?: string | null;
}

export interface FrByCfrResponse {
  installed: boolean;
  total: number;
  results: FrPartDocSummary[];
}

export async function fetchFrByCfrPart(
  title: number,
  part: string,
  limit = 4,
  opts?: RequestInit,
): Promise<FrByCfrResponse | null> {
  return tryGetJSON<FrByCfrResponse>(
    `/api/fr/by-cfr/${title}/${encodeURIComponent(part)}?limit=${limit}`,
    opts,
  );
}

// --- Hosted accounts, billing and administration ---------------------------------

function postBody<T>(url: string, payload?: unknown, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'POST'): Promise<T> {
  const init: RequestInit = { method };
  if (payload !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(payload);
  }
  return getJSON<T>(url, init);
}

export function fetchHostedSession(opts?: RequestInit): Promise<HostedSession> {
  return getJSON<HostedSession>('/api/auth/session', opts);
}

export function hostedSignup(email: string, password: string, inviteCode?: string,
  acceptTerms = false): Promise<HostedSession> {
  const body: { email: string; password: string; invite_code?: string; accept_terms?: boolean } = {
    email, password,
  };
  if (inviteCode) body.invite_code = inviteCode;
  if (acceptTerms) body.accept_terms = true;
  return postBody<HostedSession>('/api/auth/signup', body);
}

export function hostedLogin(email: string, password: string): Promise<HostedSession> {
  return postBody<HostedSession>('/api/auth/login', { email, password });
}

export function hostedLogout(): Promise<{ ok: boolean }> {
  return postBody<{ ok: boolean }>('/api/auth/logout');
}

export function hostedVerify(token: string): Promise<{ ok: boolean; verified: boolean }> {
  return postBody<{ ok: boolean; verified: boolean }>('/api/auth/verify', { token });
}

export function hostedResendVerification(): Promise<{ sent: boolean; message: string }> {
  return postBody<{ sent: boolean; message: string }>('/api/auth/resend-verification');
}

export function hostedRequestReset(email: string): Promise<{ ok: boolean; message: string }> {
  return postBody<{ ok: boolean; message: string }>('/api/auth/request-reset', { email });
}

export function hostedReset(token: string, newPassword: string): Promise<HostedSession> {
  return postBody<HostedSession>('/api/auth/reset', { token, new_password: newPassword });
}

export function hostedChangePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean; message: string }> {
  return postBody<{ ok: boolean; message: string }>('/api/auth/change-password', {
    current_password: currentPassword,
    new_password: newPassword,
  });
}

export function hostedDeleteAccount(password: string): Promise<{ ok: boolean }> {
  return postBody<{ ok: boolean }>('/api/account/delete', { password });
}

export function fetchAccountKeys(opts?: RequestInit): Promise<AccountKeysResponse> {
  return getJSON<AccountKeysResponse>('/api/account/keys', opts);
}

export function saveAccountKey(provider: string, key: string): Promise<{ key: AccountKeyStatus; encryption_configured: boolean }> {
  return postBody<{ key: AccountKeyStatus; encryption_configured: boolean }>(
    `/api/account/keys/${encodeURIComponent(provider)}`, { key }, 'PUT');
}

export function deleteAccountKey(provider: string): Promise<{ key: AccountKeyStatus; deleted: boolean; encryption_configured: boolean }> {
  return postBody<{ key: AccountKeyStatus; deleted: boolean; encryption_configured: boolean }>(
    `/api/account/keys/${encodeURIComponent(provider)}`, undefined, 'DELETE');
}

export function startCheckout(): Promise<{ url: string; id?: string }> {
  return postBody<{ url: string; id?: string }>('/api/billing/checkout');
}

export function openBillingPortal(): Promise<{ url: string }> {
  return postBody<{ url: string }>('/api/billing/portal');
}

export function fetchAdminUsers(): Promise<HostedAdminUsersResponse> {
  return getJSON<HostedAdminUsersResponse>('/api/admin/users');
}

export function patchAdminUser(
  id: number,
  patch: { role?: string; status?: string; email_verified?: boolean; comp_access?: boolean },
): Promise<{ user: HostedAdminUser }> {
  return postBody<{ user: HostedAdminUser }>(`/api/admin/users/${id}`, patch, 'PATCH');
}

export function fetchAdminInvites(): Promise<{ invites: HostedInvite[] }> {
  return getJSON<{ invites: HostedInvite[] }>('/api/admin/invites');
}

export function runAdminResearch(query: string, task: string): Promise<ResearchResult> {
  return postBody<ResearchResult>('/api/admin/research', { query, task });
}

export function createAdminInvite(body: { email?: string; note?: string; days?: number }): Promise<{ invite: HostedInvite; code: string }> {
  return postBody<{ invite: HostedInvite; code: string }>('/api/admin/invites', body);
}

export function revokeAdminInvite(id: string): Promise<{ revoked: string }> {
  return postBody<{ revoked: string }>(`/api/admin/invites/${encodeURIComponent(id)}`, undefined, 'DELETE');
}
