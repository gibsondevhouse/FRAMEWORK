// Shared mutable app state + strict TypeScript DTO boundaries.
// Zero `any` fields: every API response and UI state container carries a typed shape.

import type { CalendarFilters, CalendarPreset, CalendarView, CalendarViewState } from './core/calendar_model';

import type { IntegrityReport } from './core/integrity';

export type AuthorityTier =
  | 'federal-constitution'
  | 'federal-statute'
  | 'federal-reg'
  | 'federal-register'
  | 'state'
  | 'county'
  | 'standard';

export type HomeTab = 'overview' | 'usc' | 'cfr' | 'fr';

export type TickerTabId = 'overview' | 'usc' | 'cfr' | 'fr' | 'pulse';

export type HomeFrCat = 'all' | 'rules' | 'rulemaking' | 'notices' | 'public_inspection';

export type RefTier =
  | 'local'
  | 'cfr'
  | 'cross'
  | 'uninstalled'
  | 'const'
  | 'usc'
  | 'plaw'
  | 'fr'
  | 'ibr'
  | 'state'
  | 'county'
  | 'web';

export type MotionLevel = 'none' | 'less' | 'full';

export type DeskId =
  | 'all'
  | 'ehs'
  | 'env'
  | 'transport'
  | 'fire-building'
  | 'labor-employment'
  | 'commerce-govcon';

export interface CorpusSummary {
  corpus_id: string;
  tier: AuthorityTier;
  jurisdiction: string;
  jurisdiction_label: string;
  code: string;
  title_num?: number;
  name: string;
  desk: DeskId;
  agencies: string[];
  edition?: string | null;
  section_count?: number;
  partial?: boolean;
  summary?: string;
  installed?: boolean;
  linked_titles?: number[];
  external_url?: string;
  status_label?: string;
  update_available?: boolean;
}

export interface JurisdictionStackNode {
  tier: AuthorityTier;
  ref_tier: RefTier;
  code: string;
  label: string;
  href?: string;
  installed?: boolean;
  meta?: string;
}

export interface JurisdictionStack {
  corpus_id: string;
  nodes: JurisdictionStackNode[];
}

export interface ActionProjectItem {
  id: string;
  title: string;
  status: 'open' | 'in_progress' | 'done';
  due?: string;
  linked_sections?: string[];
  created_at?: string;
}

export interface InstalledTitleMeta {
  title: number;
  name: string;
  edition?: string | null;
  built_at?: string | null;
  section_count?: number;
  partial?: boolean;
  ai_configured?: boolean;
  /** Sections eCFR's table of contents listed that had no text in the download (FT-08); null = not recorded. */
  missing_sections?: number | null;
  missing_sample?: string[];
}

export interface TitleSnapshotRow extends InstalledTitleMeta {
  unreadable?: boolean;
  scope_parts?: string[] | null;
  scope_sections_count?: number;
  desk?: string;
  agencies?: string[];
  summary?: string;
  news?: { count: number; latest_title?: string | null; latest_date?: string | null };
}

export interface HomeSnapshot {
  ai_configured: boolean;
  titles: TitleSnapshotRow[];
}

export interface ProfileInfo {
  id: string;
  name: string;
  description?: string;
  titles?: number[];
}

export interface TreeNode {
  t?: string;
  id?: string;
  l?: string;
  d?: string;
  r?: boolean;
  range?: string;
  k?: number;
  n?: number;
  partCount?: number;
  hay?: string;
  c?: TreeNode[];
}

export interface SectionOutlineItem {
  key: string;
  label?: string | null;
  title?: string | null;
  kind?: string;
  group?: string | null;
  group_label?: string | null;
  group_title?: string | null;
  chars?: number;
}

export interface SectionNeighbor {
  id: string;
  label?: string;
  title?: string;
}

export interface SectionDocData {
  id: string;
  title: number;
  kind: string;
  part: string | null;
  label: string;
  section_title?: string;
  title_label?: string;
  reserved?: boolean;
  edition?: string | null;
  fetched_at?: string | null;
  source_status?: string | null;
  unknown_tags?: Record<string, number> | null;
  path?: Array<Record<string, unknown>>;
  ecfr_url?: string;
  html: string;
  mode: 'units' | 'page';
  outline: SectionOutlineItem[];
  unit: string | null;
  unit_prev?: SectionOutlineItem | null;
  unit_next?: SectionOutlineItem | null;
  prev?: SectionNeighbor | null;
  next?: SectionNeighbor | null;
}

export interface ChatModelOption {
  id: string;
  name: string;
  provider?: string;
  provider_label?: string;
  tools?: boolean;
  streaming?: boolean;
  context_window?: number | null;
  key_source?: 'byok' | 'platform' | string;
}

export interface ChatProviderStatus {
  provider: string;
  label: string;
  configured: boolean;
  source: string;
}

export interface AccountKeyStatus {
  provider: string;
  label: string;
  has_key: boolean;
  key_hint: string;
  source: 'byok' | 'platform' | 'none' | string;
  platform_configured: boolean;
  created_at: string;
  updated_at: string;
}

export interface AccountKeysResponse {
  keys: AccountKeyStatus[];
  encryption_configured: boolean;
}

export interface ResearchCitation {
  title: string;
  url: string;
}

export interface ResearchStatus {
  enabled: boolean;
  configured: boolean;
  available: boolean;
  daily_limit: number;
  used: number;
  remaining: number | null;
  day: string;
  cache_ttl_sec: number;
  provenance: string;
  provenance_label: string;
}

export interface ResearchResult {
  provenance: string;
  provenance_label: string;
  kind: string;
  query: string;
  answer: string;
  citations: ResearchCitation[];
  cached: boolean;
  model?: string;
  url?: string;
  task?: string;
}

export interface AssistantSettings {
  provider_priority: 'ollama_first' | 'openrouter_first';
  default_model: string;
  auto_fallback: boolean;
  max_tool_rounds: number;
  max_output_tokens: number;
  max_context_chars: number;
  max_history_turns: number;
  overflow_strategy: 'compact' | 'sliding_window';
  include_open_document: boolean;
  include_workspace_pins: boolean;
  daily_token_cap: number;
  monthly_token_cap: number;
  cap_mode: 'soft' | 'hard';
}

export interface AssistantUsageBucket {
  requests: number;
  tool_calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface AssistantUsageProviderRow extends AssistantUsageBucket {
  provider: string;
}

export interface AssistantUsageModelRow extends AssistantUsageBucket {
  provider: string;
  model: string;
  key_source: string;
}

export interface AssistantUsageDailyRow extends AssistantUsageBucket {
  day: string;
}

export interface AssistantUsageDailyModelRow extends AssistantUsageBucket {
  day: string;
  provider: string;
  model: string;
}

export type UsageSubTab = 'models' | 'services' | 'limits';
export type PreferencesSection = 'appearance' | 'assistant' | 'calendar' | 'notifications' | 'keyboard';
export type ConnectionsSection = 'assistant' | 'web' | 'newsroom' | 'official' | 'integrations';
export type SourcesSection = 'laws' | 'rulemaking' | 'presets' | 'storage';
export type VerificationSection = 'overview' | 'cfr' | 'usc' | 'fr' | 'constitution' | 'plaw' | 'agenda';

export interface AssistantUsageSnapshot {
  day: string;
  month_key: string;
  today: AssistantUsageBucket;
  month: AssistantUsageBucket;
  all_time: AssistantUsageBucket;
  by_provider: AssistantUsageProviderRow[];
  by_model: AssistantUsageModelRow[];
  month_by_model?: AssistantUsageModelRow[];
  daily: AssistantUsageDailyRow[];
  daily_by_model?: AssistantUsageDailyModelRow[];
  threads_count: number;
  research: ResearchStatus & { cached_entries?: number; billable_30d?: number };
  settings: AssistantSettings;
  budget: {
    daily_cap: number;
    daily_used: number;
    daily_pct: number;
    daily_exceeded: boolean;
    monthly_cap: number;
    monthly_used: number;
    monthly_pct: number;
    monthly_exceeded: boolean;
    cap_mode: 'soft' | 'hard';
    hosted_platform_cap: number;
  };
}

export interface ChatConfig {
  configured: boolean;
  models: ChatModelOption[];
  default: string | null;
  selected?: string | null;
  error?: string;
  providers?: ChatProviderStatus[];
  controller?: AssistantSettings;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  kind: string;
  pinned: boolean;
  context: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ChatCard {
  v: number;
  corpus: string;
  kind: string;
  title: string;
  subtitle?: string;
  citation?: string;
  route: string;
  excerpt?: string;
  meta?: Record<string, unknown>;
}

export interface ChatThreadMessage {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  created_at?: string;
  meta?: Record<string, unknown>;
}

export interface ChatShellState {
  loaded: boolean;
  threads: ChatThreadSummary[];
  activeId: string | null;
  messages: ChatThreadMessage[];
  streaming: boolean;
  error: string | null;
  notice: string | null;
  configured: boolean;
  defaultModel: string | null;
  models: ChatModelOption[];
  model: string | null;
  provider: string | null;
  research: ResearchStatus | null;
  researchMode: 'web' | 'url';
  researchQuery: string;
  researchUrl: string;
  researchQuestion: string;
  researchBusy: boolean;
  researchResult: ResearchResult | null;
  researchError: string | null;
  draft: string;
  frame: number;
  abort: AbortController | null;
  digest: DigestResponse | null;
}

export interface FollowItem {
  corpus: string;
  unit: string;
  label: string;
  created_at: string;
  seen_change_id: number;
  unread_count?: number;
  latest_at?: string | null;
}

export interface FeedItem {
  id: number;
  corpus: string;
  unit: string;
  section_id: string;
  part_id: string;
  kind: string;
  edition_from: string;
  edition_to: string;
  source_corpus: string;
  source_id: string;
  route: string;
  summary: string;
  detected_at: string;
  unread: boolean;
  follow_label: string;
  part_label: string;
}

export interface FeedPart {
  label: string;
  items: FeedItem[];
}

export interface FeedDay {
  date: string;
  parts: FeedPart[];
}

export interface FeedResponse {
  follows: FollowItem[];
  days: FeedDay[];
  count: number;
  unread: number;
  window_days: number;
  generated_at: string;
}

export interface DigestResponse {
  date: string;
  generated_at: string;
  follows: FollowItem[];
  follows_count: number;
  unread: number;
  item_count: number;
  days: FeedDay[];
}

export interface FeedViewState {
  data: FeedResponse | null;
  loading: boolean;
  error: string | null;
  unreadOnly: boolean;
  days: number;
}

export interface SearchResultItem {
  id: string;
  kind?: string;
  part?: string;
  label?: string;
  title: number;
  title_label?: string;
  snippet?: string;
  exact?: boolean;
  score?: number;
}

/** One optional corpus block of `GET /api/search?include=…`. */
export interface SearchBlock<T> { installed: boolean; total: number; results: T[] }
export interface UscSearchHit { id: string; label?: string; heading?: string; status?: string | null; usc_title: number; snippet?: string; exact?: boolean }
export interface FrSearchHit { document_number: string; type?: string | null; title?: string; abstract?: string | null; publication_date?: string | null; citation?: string | null; snippet?: string }
export interface ConstSearchHit { id: string; label?: string | null; snippet?: string; kind?: 'text' | 'annotation' }
export interface PlawSearchHit { id: string; congress: number; law_type: 'public' | 'private'; number: number; statute?: string | null; title?: string | null; approved_date?: string | null; snippet?: string | null }
export interface AgendaSearchHit { rin: string; edition: string; title?: string | null; stage?: string | null; parent_acronym?: string | null; snippet?: string }

export interface SearchCoverage {
  searched: string[];
  installed: Record<string, boolean>;
  cfr_titles: number[];
  editions: Record<string, string | null>;
  notes: string[];
  official_sources: Array<{ label: string; url: string }>;
}

export interface SearchResponse {
  query: string;
  title: number | string;
  total: number;
  results: SearchResultItem[];
  ms: number;
  coverage?: SearchCoverage;
  usc?: SearchBlock<UscSearchHit>;
  fr?: SearchBlock<FrSearchHit>;
  constitution?: SearchBlock<ConstSearchHit>;
  plaw?: SearchBlock<PlawSearchHit>;
  agenda?: SearchBlock<AgendaSearchHit>;
}

export interface SearchViewState {
  query: string;
  allTitles: boolean;
  data: SearchResponse;
  view: 'compact' | 'grouped';
  /** Which framework's results are on screen; 'all' previews each one. */
  framework: 'all' | 'cfr' | 'const' | 'usc' | 'plaw' | 'fr' | 'agenda';
  filters: {
    title: number | null;
    part: string | null;
    kind: 'all' | 'section' | 'appendix';
    text: string;
  };
  collapsed: Set<number>;
}

export interface NewsArticle {
  guid?: string;
  category: string;
  title: string;
  link: string;
  published_at: string;
  source?: string;
  agency?: string;
  pdf_url?: string | null;
  doc_type?: string | null;
  citation?: string | null;
  action?: string | null;
  effective_on?: string | null;
  effective_status?: string | null;
  comments_close_on?: string | null;
  scheduled_on?: string | null;
  docket_ids?: string[];
  penalty_usd?: number;
  company?: string;
  city?: string;
  state?: string;
  snippet?: string;
  takeaways?: Array<{ label: string; text: string }>;
  cfr_parts?: Array<{ title: number; part: string | number }>;
  sections?: string[];
  title_num?: number;
}

export interface FrBodyResponse {
  document_number: string;
  article: NewsArticle | null;
  body_html: string | null;
  fetched_at: string | null;
  cached: boolean;
  offline?: boolean;
}

export interface EnforcementParaHotspot {
  para: string;
  count: number;
  share_pct?: number | null;
}

export interface EnforcementStats {
  case_count: number;
  citation_count: number;
  avg_penalty: number;
  fta_count: number;
  top_paragraphs?: EnforcementParaHotspot[];
}

export interface NewsActivityCtx {
  title?: number;
  kind: 'section' | 'part';
  id: string;
  data: { count: number; articles: NewsArticle[]; stats?: EnforcementStats };
}

export interface TransferJob {
  id: number;
  /** CFR titles 1–50; Federal Register corpus 0; U.S. Code title N is 1000 + N; the Constitution 2000. */
  title: number;
  kind: 'title' | 'part' | 'section' | 'update' | 'usc-title' | 'usc-update' | 'fr-build' | 'fr-update'
    | 'constitution-build' | 'constitution-update' | 'plaw-build' | 'plaw-update' | 'agenda-build' | 'agenda-update' | 'figures-sync';
  target?: { t?: string; id?: string; part?: string; usc_title?: number } | null;
  label: string;
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  phase?: string;
  done?: number | null;
  total?: number | null;
  error?: string | null;
  cancelling?: boolean;
  queued_at?: number | null;
  started_at?: number | null;
  finished_at?: number | null;
}

export interface JobsSnapshot {
  current: TransferJob | null;
  queued: TransferJob[];
  recent: TransferJob[];
}

export interface SplitState {
  id?: string;
  kind?: 'section' | 'part' | 'empty';
  tier?: RefTier;
  href?: string;
  title: number;
  sectionId?: string;
  partId?: string;
  full?: boolean;
  para?: string | null;
  unit?: string | null;
  label?: string;
  heading?: string;
  history?: SplitState[];
}

export interface ReaderTabEntry {
  id: string;
  kind: 'section' | 'part' | 'empty';
  title: number;
  sectionId?: string;
  partId?: string;
  unit?: string | null;
  full?: boolean;
  para?: string | null;
  label: string;
  heading?: string;
  tier?: RefTier;
  href: string;
}

export interface TabGroupRecord {
  id: string;
  name: string;
  saved_at: string;
  mainTabs: ReaderTabEntry[];
  activeMainIdx: number;
  splitTabs: SplitState[];
  activeSplitIdx: number;
  splitWide?: boolean;
}

export interface PendingDownloadEntry {
  title: number;
  part?: string | null;
  section?: string | null;
  kind?: 'section' | 'part' | 'title' | 'appendix';
  para?: string | null;
  openInSplit?: boolean;
  fromHash?: string;
}

export interface LegacyRefHint {
  replacement_url: string;
  replacement_label: string;
  note: string;
}

export interface RefCiter {
  id: string;
  part: string;
  label: string;
  title: string;
}

export interface ReferenceItem {
  url: string;
  display: string;
  host: string;
  category: 'standards' | 'portals' | 'agencies' | 'technical';
  legacy: LegacyRefHint | null;
  cite_count: number;
  cited_in: RefCiter[];
}

export interface ReferencesResponse {
  title: number;
  total: number;
  category_counts: Record<string, number>;
  items: ReferenceItem[];
}

export interface IbrCatalogEntry {
  code: string;
  base_code: string;
  org: string;
  section_id: string;
  part: string;
  label: string;
  para: string;
  excerpt: string;
  urls: string[];
}

export interface IbrMatch {
  code: string;
  match_text: string;
  org: string;
  org_name: string;
  org_url: string;
  exact: boolean;
  ambiguous?: boolean;
  approved_in: IbrCatalogEntry | null;
}

export interface SectionGraphData {
  title: number;
  section_id: string;
  cited_by_count: number;
  cited_by: RefCiter[];
  ibr: IbrMatch[];
}

export interface TreeFilterState {
  q: string;
  re: RegExp;
  results: number[];
}

export interface StorageSnapshot {
  titles: Array<{ title: number; bytes: number }>;
  usc?: Array<{ title: number; bytes: number }>;
  figures_bytes?: number;
  legacy_bytes: number;
  temp_files: number;
  temp_bytes: number;
  resumable_files?: number;
  resumable_bytes?: number;
  total_bytes: number;
}

export interface FiguresCoverageStatus {
  installed: boolean;
  count: number;
  rotated_count: number;
  bytes: number;
  payload_bytes?: number;
  referenced_total?: number;
  cached_referenced?: number;
  missing_referenced?: number;
  legacy_count?: number;
  job?: TransferJob | null;
}

export interface NewsSourceStatus {
  enabled: boolean;
  last_ok_at?: string | null;
  next_due_at?: string | null;
  retry_after?: string | null;
  last_error?: string | null;
}

export interface NewsStatusSnapshot {
  sync_enabled: boolean;
  syncing?: boolean;
  sources: Record<string, NewsSourceStatus>;
  dol_configured: boolean;
  articles?: number;
  last_ok_at?: string | null;
}

/** `GET /api/calendar/summary`: the nav pill and Home card's one payload. */
export interface CalendarSummaryItem {
  id: string;
  date: string;
  title: string;
  agency: string | null;
  document_number: string;
  citation: string | null;
}

export interface CalendarSummary {
  reference_date: string;
  closing_7d: number;
  closing_30d: number;
  upcoming: CalendarSummaryItem[];
}

export interface EnvKeyEntry {
  configured?: boolean;
  masked?: string;
  value?: string | number | boolean;
  default?: string;
}

export interface EnvStatusSnapshot {
  env_exists: boolean;
  env_file: string;
  keys: {
    DOL_API_KEY?: EnvKeyEntry;
    OLLAMA_API_KEY?: EnvKeyEntry;
    OPENROUTER_API_KEY?: EnvKeyEntry;
    PERPLEXITY_API_KEY?: EnvKeyEntry;
    PERPLEXITY_ENABLED?: EnvKeyEntry;
    ANTHROPIC_API_KEY?: EnvKeyEntry;
    ANTHROPIC_MODEL?: EnvKeyEntry;
    NEWS_SYNC?: EnvKeyEntry;
    NEWS_RETENTION_DAYS?: EnvKeyEntry;
    [k: string]: EnvKeyEntry | undefined;
  };
}

/** `GET /api/frameworks`: which federal frameworks are installed (file presence only). */
export interface InstalledFrameworks {
  cfr: number;
  usc: number;
  constitution: boolean;
  plaw: boolean;
  agenda: boolean;
  fr: boolean;
}

export interface UscTitleSummary {
  title: number;
  title_name?: string;
  positive_law?: boolean;
  release_point?: string | null;
  current_through?: string | null;
  built_at?: string | null;
  section_count?: number;
  note_count?: number;
  bytes?: number;
}

export interface UscTreeNodeData {
  t: string;
  id: string;
  l?: string;
  d?: string;
  s?: string | null;
  c?: UscTreeNodeData[];
}

export interface UscNoteItem {
  category: string;
  topic?: string;
  heading?: string;
  html: string;
  text?: string;
}

export interface UscSectionData {
  id: string;
  title: number;
  label: string;
  heading: string;
  status?: string | null;
  citation: string;
  edition?: string | null;
  fetched_at?: string | null;
  source_status?: string | null;
  html: string;
  source_credit?: string | null;
  path: Array<{ t?: string; id?: string; l?: string; d?: string }>;
  notes: UscNoteItem[];
  prev?: { id: string; label: string; heading?: string } | null;
  next?: { id: string; label: string; heading?: string } | null;
  /** "units" for a long section read one top-level subsection at a time, else "page". */
  mode?: 'units' | 'page';
  outline?: SectionOutlineItem[];
  unit?: string | null;
  unit_prev?: SectionOutlineItem | null;
  unit_next?: SectionOutlineItem | null;
}

/** One row of `GET /api/constitution`'s outline (the Preamble, an article section, an amendment…). */
export interface ConstitutionOutlineItem {
  id: string;
  kind: 'preamble' | 'section' | 'article' | 'amendment';
  article: number | null;
  amendment: number | null;
  section: number | null;
  label: string;
  chars: number;
  note_count: number;
}

export interface ConstitutionStatus {
  installed: boolean;
  unit_count: number;
  note_count: number;
  bytes?: number;
  meta: Record<string, string>;
  outline: ConstitutionOutlineItem[];
}

/** `GET /api/constitution/unit/{id}`: the text, the House Parliamentarian's annotations, prev/next ids. */
export interface ConstitutionUnitData extends Omit<ConstitutionOutlineItem, 'chars'> {
  ord: number;
  text: string;
  notes: string[];
  prev: string | null;
  next: string | null;
}

/** One row of `GET /api/constitution?full=true`'s `units` array. */
export interface ConstitutionFullUnit extends Omit<ConstitutionOutlineItem, 'chars'> {
  ord: number;
  text: string;
  notes: string[];
}

export interface ConstitutionFullStatus extends ConstitutionStatus {
  units: ConstitutionFullUnit[];
}

export interface UscCitedBy {
  title: number;
  section_id: string;
  citation: string;
  usc: Array<{ title: number; id: string; label: string; heading: string }>;
  cfr: Array<{ title: number; id: string; part: string; label: string; heading: string; paragraphs: string[] }>;
  authority: Array<{ title: number; part: string }>;
  count: number;
}

export interface HostedUser {
  id: number;
  email: string;
  role: 'admin' | 'subscriber';
  status: string;
  email_verified: boolean;
  comp_access: boolean;
  created_at: string;
  last_login_at: string;
  subscription_status: string;
  current_period_end: string | null;
  trial_ends_at: string | null;
}

export interface HostedUsage {
  month: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  requests: number;
  cap: number;
  remaining: number | null;
  byok_input_tokens?: number;
  byok_output_tokens?: number;
  byok_total_tokens?: number;
  all_total_tokens?: number;
}

export interface HostedBilling {
  billing_enabled: boolean;
  invite_required: boolean;
  mail_configured: boolean;
  trial_days: number;
  first_user: boolean;
  portal_available?: boolean;
  legal?: { terms: boolean; privacy: boolean };
}

export interface HostedEntitlement {
  entitled: boolean;
  code: string;
  reason: string;
}

export interface HostedSession {
  hosted: boolean;
  authenticated: boolean;
  user: HostedUser | null;
  csrf: string | null;
  entitlement: HostedEntitlement | null;
  usage: HostedUsage | null;
  billing: HostedBilling | null;
  verification_sent?: boolean;
  message?: string;
}

export interface HostedAdminUser extends HostedUser {
  usage: HostedUsage;
  stripe_customer_id: string | null;
}

export interface HostedAdminUsersResponse {
  month: string;
  users: HostedAdminUser[];
  count: number;
  cap: number;
  billing_enabled: boolean;
  invite_required: boolean;
}

export interface HostedInvite {
  id: string;
  email: string;
  note: string;
  created_at: string;
  created_by: number;
  used_by: number;
  used_at: string;
  expires_at: string;
  revoked: boolean;
}

export type SettingsTab = 'general' | 'keys' | 'usage' | 'sources' | 'downloads' | 'integrity';
export type DownloadsSubTab = 'queued' | 'recent';

export interface CurrentPlawRef {
  id: string;
  congress: number;
  label: string;
  title: string;
  cite: string;
  edition?: string | null;
  fetched_at?: string | null;
}

export interface AppState {
  currentTitle: number;
  activeCorpusId: string;
  activeCorpus: CorpusSummary | null;
  activeDesk: DeskId;
  homeTab: HomeTab;
  homeTickerTab: TickerTabId;
  homeTickerSlide: number;
  homeFrCat: HomeFrCat;
  homeTierFilter: 'all' | AuthorityTier;
  homeHistoryExpanded: boolean;
  homeSyncToken: number;
  homeHeroMode: 'search' | 'ask';
  homeHeroQuery: string;
  switcherExpandedGroups: Record<string, boolean>;
  recentFrameworks: string[];
  corpora: CorpusSummary[];
  extraCorpora: CorpusSummary[];
  installedTitles: InstalledTitleMeta[];
  installedUscTitles: UscTitleSummary[];
  /** Every framework's install state; `noTitles` only means "no CFR title". */
  installedFrameworks: InstalledFrameworks;
  currentUscTitle: number | null;
  currentUscSection: UscSectionData | null;
  currentUscNode: string | null;
  /** The Constitution unit on screen (`#/constitution/{id}`), so Pin, ⌘D and Clip cite it. */
  currentConstUnit: ConstitutionUnitData | null;
  /** The Public Law on screen (`#/law/{id}`), so Pin, ⌘D, Clip, and tabs cite it. */
  currentPlaw: CurrentPlawRef | null;
  uscTrees: Map<number, UscTreeNodeData>;
  homeSnapshot: HomeSnapshot | undefined;
  noTitles: boolean;
  profilesData: { profiles: ProfileInfo[]; title_names: Record<string, string> } | undefined;
  treeData: TreeNode | null;
  currentSection: SectionDocData | null;
  currentPart: string | null;
  activeRoute: string;
  metaInfo: Partial<InstalledTitleMeta> & { scope?: string };
  chatConfig: ChatConfig;
  chatHistory: ChatMessage[];
  isGenerating: boolean;
  chatShell: ChatShellState;
  follows: FollowItem[] | null;
  feed: FeedViewState;
  routeSeq: number;
  jobs: JobsSnapshot;
  jobsTimer: ReturnType<typeof setTimeout> | null | undefined;
  jobsSeenActive: Set<number>;
  lastJobsKey: string;
  railObserver: IntersectionObserver | { disconnect: () => void } | null;
  searchState: SearchViewState | null;
  searchTimer: ReturnType<typeof setTimeout> | null | undefined;
  sdActive: number | undefined;
  visited: Set<string>;
  treePromise: Promise<void> | null;
  currentTreeKey: number | null | undefined;
  currentPartKey: number | null | undefined;
  currentAgencyKey: number | null | undefined;
  rootViewMode: 'agencies' | 'all-parts' | undefined;
  sideView: 'agencies' | 'all-parts' | number | undefined;
  treeFilterState: TreeFilterState | null | undefined;
  foldedGroups: Set<string> | undefined;
  filterTimer: ReturnType<typeof setTimeout> | null | undefined;
  newProjectOpen: boolean | undefined;
  projEditT: ReturnType<typeof setTimeout> | null | undefined;
  newsQTimer: ReturnType<typeof setTimeout> | null | undefined;
  newsActivityCtx: NewsActivityCtx | null;
  navRetracted: boolean | undefined;
  historyFor: string | undefined;
  goPending: number;
  navTransferKey: string | undefined;
  navStorage: StorageSnapshot | null | undefined;
  figuresStatus: FiguresCoverageStatus | null;
  navNewsStatus: NewsStatusSnapshot | null | undefined;
  navEnvStatus: EnvStatusSnapshot | null | undefined;
  navLibData: { titles?: Array<{ title: number; name?: string; reserved?: boolean; latest?: string | null; amended?: string | null; installed?: { whole?: boolean; edition?: string | null } | null }> } | null;
  envModalReturnFocus: Element | null | undefined;
  envModalSnapshot: EnvStatusSnapshot | null | undefined;
  selectedText: string;
  motionLevel: MotionLevel;
  routeAbort: AbortController | null;
  splitState: SplitState | null;
  mainTabs: ReaderTabEntry[];
  activeMainTabId: string | null;
  splitTabs: SplitState[];
  activeSplitTabId: string | null;
  splitWide: boolean;
  pendingNewMainTab: boolean;
  currentEmptyMainTab: boolean;
  swapMotionX: number;
  pendingDownloads: Map<number, PendingDownloadEntry>;
  peekCache: Map<string, SectionDocData>;
  graphCache: Map<string, SectionGraphData>;
  /** Month grid, selected/focused day and the load in flight (`#/calendar`). */
  calendar: CalendarViewState;
  /** Month grid or upcoming radar, and the filters/preset narrowing what it shows. */
  calendarView: CalendarView;
  calendarFilters: CalendarFilters;
  calendarPreset: CalendarPreset | null;
  calendarSummary: CalendarSummary | null;
  refsCache: Map<number, ReferencesResponse>;
  /** Hosted mode (FRAMEWORK_HOSTED=1) session snapshot; null until fetched, hosted=false locally. */
  hostedSession: HostedSession | null;
  /** The invitation code just created on the admin page, shown once until dismissed. */
  hostedInviteCode: string | null;
  /** Active tab inside `#/settings` so the persistent shell stays mounted without jumpiness. */
  settingsTab: SettingsTab;
  /** Active category inside `#/settings` Preferences two-column view. */
  preferencesSection: PreferencesSection;
  /** Active category inside `#/settings/keys` Connections two-column view. */
  connectionsSection: ConnectionsSection;
  /** Active category inside `#/settings/sources` Library & storage two-column view. */
  sourcesSection: SourcesSection;
  /** Expanded collection group IDs inside the Disk space storage map (`components/storage_meter.ts`). */
  storageExpandedGroups: string[];
  /** Verification workbench state (`views/integrity.ts`). */
  integrityReport: IntegrityReport | null;
  integrityLoading: boolean;
  integrityVerifyingCorpus: string | null;
  integrityError: string;
  verificationSection: VerificationSection;
  integrityFilter: string;
  integrityOnlyIssues: boolean;
  /** Whether the Settings contextual help popover is pinned open by click. */
  settingsHelpPinned: boolean;
  /** Expanded notification delivery channel editor on `#/settings`. */
  settingsOpenNotif: 'email' | 'sms' | 'push' | null;
  /** Connected service key id currently open for inline replacement on `#/settings/keys`. */
  settingsEditingKey: string | null;
  /** Hosted BYOK account keys rendered inline on `#/settings/keys`. */
  settingsAccountKeys: AccountKeyStatus[] | null;
  settingsKeysEncryption: boolean;
  settingsKeysLoading: boolean;
  /** True while the first overview fetch on `#/settings` is in flight. */
  settingsBooting: boolean;
  /** Server-persisted Assistant controller & context settings (`GET /api/assistant/settings`). */
  assistantSettings: AssistantSettings | null;
  /** Server-persisted Assistant usage ledger (`GET /api/assistant/usage`). */
  assistantUsage: AssistantUsageSnapshot | null;
  assistantUsageLoading: boolean;
  usageSubTab: UsageSubTab;
  downloadsSubTab: DownloadsSubTab;
  downloadsFilter: string;
  chatControllerOpen: boolean;
  /** Overlay model picker dialog state and local starred favorites (`components/model_modal.ts`). */
  modelPickerOpen: boolean;
  modelPickerQuery: string;
  modelPickerCollapsed: string[];
  favoriteModels: string[];
  modelPickerReturnFocus: Element | null;
}

export const state: AppState = {
  currentTitle: 0,
  activeCorpusId: '',
  activeCorpus: null,
  activeDesk: 'all',
  homeTab: 'overview',
  homeTickerTab: 'overview',
  homeTickerSlide: 0,
  homeFrCat: 'all',
  homeTierFilter: 'all',
  homeHistoryExpanded: false,
  homeSyncToken: 0,
  homeHeroMode: 'search',
  homeHeroQuery: '',
  switcherExpandedGroups: {},
  recentFrameworks: [],
  corpora: [],
  extraCorpora: [],
  installedTitles: [],
  installedUscTitles: [],
  installedFrameworks: { cfr: 0, usc: 0, constitution: false, plaw: false, agenda: false, fr: false },
  currentUscTitle: null,
  currentUscSection: null,
  currentUscNode: null,
  currentConstUnit: null,
  currentPlaw: null,
  uscTrees: new Map(),
  homeSnapshot: undefined,
  noTitles: false,
  profilesData: undefined,
  treeData: null,
  currentSection: null,
  currentPart: null,
  activeRoute: '',
  metaInfo: {},
  chatConfig: { configured: false, models: [], default: null },
  chatHistory: [],
  isGenerating: false,
  chatShell: {
    loaded: false, threads: [], activeId: null, messages: [], streaming: false,
    error: null, notice: null, configured: false, defaultModel: null,
    models: [], model: null, provider: null, research: null, researchMode: 'web', researchQuery: '',
    researchUrl: '', researchQuestion: '', researchBusy: false, researchResult: null, researchError: null,
    draft: '', frame: 0, abort: null, digest: null,
  },
  follows: null,
  feed: { data: null, loading: false, error: null, unreadOnly: false, days: 30 },
  routeSeq: 0,
  jobs: { current: null, queued: [], recent: [] },
  jobsTimer: undefined,
  jobsSeenActive: new Set(),
  lastJobsKey: '',
  railObserver: null,
  searchState: null,
  searchTimer: undefined,
  sdActive: undefined,
  visited: new Set(),
  treePromise: null,
  currentTreeKey: undefined,
  currentPartKey: undefined,
  currentAgencyKey: undefined,
  rootViewMode: undefined,
  sideView: undefined,
  treeFilterState: undefined,
  foldedGroups: undefined,
  filterTimer: undefined,
  newProjectOpen: undefined,
  projEditT: undefined,
  newsQTimer: undefined,
  newsActivityCtx: null,
  navRetracted: undefined,
  historyFor: undefined,
  goPending: 0,
  navTransferKey: undefined,
  navStorage: undefined,
  figuresStatus: null,
  navNewsStatus: undefined,
  navEnvStatus: undefined,
  navLibData: null,
  envModalReturnFocus: undefined,
  envModalSnapshot: undefined,
  selectedText: '',
  motionLevel: 'full',
  routeAbort: null,
  splitState: null,
  mainTabs: [],
  activeMainTabId: null,
  splitTabs: [],
  activeSplitTabId: null,
  splitWide: false,
  pendingNewMainTab: false,
  currentEmptyMainTab: false,
  swapMotionX: 0,
  pendingDownloads: new Map(),
  peekCache: new Map(),
  graphCache: new Map(),
  calendar: { data: null, month: '', selected: '', focused: '', loading: false, error: '', token: 0, pins: [] },
  calendarView: 'month',
  calendarFilters: {
    types: ['comment_deadline', 'effective_date', 'scheduled_pi'],
    sources: ['fr', 'pi'],
    agency: '',
    title: '',
    part: '',
    doctype: '',
  },
  calendarPreset: null,
  calendarSummary: null,
  refsCache: new Map(),
  hostedSession: null,
  hostedInviteCode: null,
  settingsTab: 'general',
  preferencesSection: 'appearance',
  connectionsSection: 'assistant',
  sourcesSection: 'laws',
  storageExpandedGroups: [],
  integrityReport: null,
  integrityLoading: false,
  integrityVerifyingCorpus: null,
  integrityError: '',
  verificationSection: 'overview',
  integrityFilter: '',
  integrityOnlyIssues: false,
  settingsHelpPinned: false,
  settingsOpenNotif: null,
  settingsEditingKey: null,
  settingsAccountKeys: null,
  settingsKeysEncryption: true,
  settingsKeysLoading: false,
  settingsBooting: false,
  assistantSettings: null,
  assistantUsage: null,
  assistantUsageLoading: false,
  usageSubTab: 'models',
  downloadsSubTab: 'queued',
  downloadsFilter: '',
  chatControllerOpen: false,
  modelPickerOpen: false,
  modelPickerQuery: '',
  modelPickerCollapsed: [],
  favoriteModels: [],
  modelPickerReturnFocus: null,
};
