import { AssistantSettings, AssistantUsageSnapshot, state, UsageSubTab } from '../state';
import { getJSON } from '../api/client';
import { canManage } from '../core/hosted';
import { onView } from '../core/view_dispatch';
import { escapeHtml, icon, showToast, skeletonHtml } from '../dom';
import { helpTipBtn } from '../components/ui';

// Settings -> Usage (#/settings/usage).
// Clean single-column analytics matching the reference Usage layout:
// Activity header -> optional status callout -> 3 open hero figures -> color-coded model
// legend & stacked daily SVG bar chart -> underline sub-tabs (Models | Services | Limits).

export type ResearchDepth = 'brief' | 'balanced' | 'thorough';

export const DEPTH_LABELS: Record<ResearchDepth, string> = {
  brief: 'Brief',
  balanced: 'Balanced',
  thorough: 'Thorough',
};

export const DEPTH_DESCRIPTIONS: Record<ResearchDepth, string> = {
  brief: 'Quick, focused answers with fewer cross-reference checks and shorter replies.',
  balanced: 'Solid citation checks and clear explanations for everyday statutory reading.',
  thorough: 'Deep multi-step cross-referencing, longer reading context, and fuller briefings.',
};

const DAILY_PRESETS: Array<[number, string]> = [[0, 'No limit'], [100_000, 'Light'], [500_000, 'Standard'], [1_000_000, 'Heavy']];
const MONTHLY_PRESETS: Array<[number, string]> = [[0, 'No limit'], [1_000_000, 'Light'], [5_000_000, 'Standard'], [10_000_000, 'Heavy']];

const PROVIDER_LABELS: Record<string, string> = {
  ollama: 'Ollama Cloud',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
};

/** Classify raw assistant limits into one plain-language research depth preset. */
export function researchDepthFor(
  s: Pick<AssistantSettings, 'max_tool_rounds' | 'max_output_tokens' | 'max_context_chars'>,
): ResearchDepth {
  if (s.max_tool_rounds <= 6 && s.max_output_tokens <= 4096) return 'brief';
  if (s.max_tool_rounds >= 15 || s.max_output_tokens >= 12000 || s.max_context_chars >= 180000) return 'thorough';
  return 'balanced';
}

/** Expand a plain-language research depth preset into backend assistant settings fields. */
export function researchDepthPatch(depth: ResearchDepth): Partial<AssistantSettings> {
  if (depth === 'brief') {
    return { max_tool_rounds: 5, max_output_tokens: 4096, max_context_chars: 60000, max_history_turns: 12, overflow_strategy: 'compact' };
  }
  if (depth === 'thorough') {
    return { max_tool_rounds: 18, max_output_tokens: 16000, max_context_chars: 200000, max_history_turns: 40, overflow_strategy: 'compact' };
  }
  return { max_tool_rounds: 10, max_output_tokens: 8000, max_context_chars: 120000, max_history_turns: 20, overflow_strategy: 'compact' };
}

function providerName(id: string): string {
  return PROVIDER_LABELS[id] || id;
}

function fmtInt(n: number | undefined): string {
  return Number(n || 0).toLocaleString('en-US');
}

function trimFixed(val: number): string {
  const s = val.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

/** Format token counts in the compact style of the reference Usage page (229, 2,061, 577.5M, 1.4B). */
export function fmtUsageTokens(n: number | undefined): string {
  const v = Math.max(0, Math.round(Number(n || 0)));
  if (v < 10_000) return v.toLocaleString('en-US');
  if (v < 1_000_000) return `${trimFixed(v / 1_000)}K`;
  if (v < 1_000_000_000) return `${trimFixed(v / 1_000_000)}M`;
  return `${trimFixed(v / 1_000_000_000)}B`;
}

/** Turn `YYYY-MM` into `Since December 1`. */
export function sinceMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!m) return 'This month';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  if (Number.isNaN(d.getTime())) return 'This month';
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);
  return `Since ${monthName} 1`;
}

/** Pick a clean 1 / 2 / 5 × 10^k ceiling >= `maxVal`. */
export function niceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 100_000;
  const exp = Math.floor(Math.log10(maxVal));
  const base = 10 ** exp;
  const f = maxVal / base;
  if (f <= 1) return base;
  if (f <= 2) return 2 * base;
  if (f <= 5) return 5 * base;
  return 10 * base;
}

function daysInMonth(monthKey: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!m) return 30;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
}

export interface UsageChartSeries {
  key: string;
  label: string;
  colorIdx: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface UsageChartSegment {
  seriesKey: string;
  label: string;
  colorIdx: number;
  tokens: number;
}

export interface UsageChartDay {
  dayNum: number;
  iso: string;
  total: number;
  segments: UsageChartSegment[];
}

export interface UsageChartModel {
  spanDays: number;
  ticks: number[];
  yMax: number;
  series: UsageChartSeries[];
  days: UsageChartDay[];
  colorByModel: Map<string, number>;
}

type ChartInput = Pick<
  AssistantUsageSnapshot,
  'day' | 'month_key' | 'month_by_model' | 'by_model' | 'daily_by_model' | 'daily'
>;

/** Pure chart model builder for the monthly stacked daily bar chart and Models table. */
export function buildMonthlyChartModel(u: ChartInput): UsageChartModel {
  const monthDays = daysInMonth(u.month_key);
  let todayDay = monthDays;
  if (u.day && u.day.startsWith(`${u.month_key}-`)) {
    const parsed = Number(u.day.slice(8, 10));
    if (Number.isFinite(parsed) && parsed >= 1) todayDay = Math.min(monthDays, parsed);
  }
  const spanDays = Math.min(monthDays, Math.max(todayDay, 16));

  // Aggregate active models across key sources/providers.
  const modelSource = u.month_by_model ?? u.by_model ?? [];
  const agg = new Map<string, { label: string; requests: number; inputTokens: number; outputTokens: number; totalTokens: number }>();
  for (const r of modelSource) {
    const k = r.model || 'unknown';
    const cur = agg.get(k) || { label: k, requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    cur.requests += Number(r.requests || 0);
    cur.inputTokens += Number(r.input_tokens || 0);
    cur.outputTokens += Number(r.output_tokens || 0);
    cur.totalTokens += Number(r.total_tokens || 0);
    agg.set(k, cur);
  }

  const ranked = [...agg.values()].sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
  const series: UsageChartSeries[] = [];
  const colorByModel = new Map<string, number>();

  if (ranked.length <= 6) {
    ranked.forEach((m, i) => {
      series.push({ key: m.label, colorIdx: i, ...m });
      colorByModel.set(m.label, i);
    });
  } else {
    ranked.slice(0, 5).forEach((m, i) => {
      series.push({ key: m.label, colorIdx: i, ...m });
      colorByModel.set(m.label, i);
    });
    const rest = ranked.slice(5);
    const other = rest.reduce(
      (acc, m) => ({
        requests: acc.requests + m.requests,
        inputTokens: acc.inputTokens + m.inputTokens,
        outputTokens: acc.outputTokens + m.outputTokens,
        totalTokens: acc.totalTokens + m.totalTokens,
      }),
      { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    );
    series.push({ key: '__other__', label: 'Other', colorIdx: 5, ...other });
    for (const m of rest) colorByModel.set(m.label, 5);
  }

  const dayMap = new Map<number, Map<string, number>>();
  if (Array.isArray(u.daily_by_model)) {
    for (const row of u.daily_by_model) {
      if (!row.day || !row.day.startsWith(`${u.month_key}-`)) continue;
      const dn = Number(row.day.slice(8, 10));
      if (!Number.isFinite(dn) || dn < 1 || dn > spanDays) continue;
      const tok = Number(row.total_tokens || 0);
      if (tok <= 0) continue;
      const mKey = colorByModel.has(row.model)
        ? (colorByModel.get(row.model) === 5 && ranked.length > 6 ? '__other__' : row.model)
        : (series[0]?.key || row.model);
      if (!dayMap.has(dn)) dayMap.set(dn, new Map());
      const bucket = dayMap.get(dn)!;
      bucket.set(mKey, (bucket.get(mKey) || 0) + tok);
    }
  } else if (Array.isArray(u.daily)) {
    // Graceful fallback when running against an older backend lacking `daily_by_model`.
    const fallbackKey = series[0]?.key || 'All models';
    for (const row of u.daily) {
      if (!row.day || !row.day.startsWith(`${u.month_key}-`)) continue;
      const dn = Number(row.day.slice(8, 10));
      if (!Number.isFinite(dn) || dn < 1 || dn > spanDays) continue;
      const tok = Number(row.total_tokens || 0);
      if (tok <= 0) continue;
      if (!dayMap.has(dn)) dayMap.set(dn, new Map());
      const bucket = dayMap.get(dn)!;
      bucket.set(fallbackKey, (bucket.get(fallbackKey) || 0) + tok);
    }
  }

  const labelByKey = new Map(series.map(s => [s.key, s]));
  const days: UsageChartDay[] = [];
  let maxDayTotal = 0;

  for (let d = 1; d <= spanDays; d++) {
    const iso = `${u.month_key}-${String(d).padStart(2, '0')}`;
    const bucket = dayMap.get(d);
    const segments: UsageChartSegment[] = [];
    let total = 0;
    if (bucket) {
      for (const s of series) {
        const tok = bucket.get(s.key) || 0;
        if (tok > 0) {
          segments.push({ seriesKey: s.key, label: s.label, colorIdx: s.colorIdx, tokens: tok });
          total += tok;
        }
      }
      // Include any stray key not present in `series` (fallback safety).
      for (const [k, tok] of bucket.entries()) {
        if (!labelByKey.has(k) && tok > 0) {
          segments.push({ seriesKey: k, label: k, colorIdx: 0, tokens: tok });
          total += tok;
        }
      }
    }
    if (total > maxDayTotal) maxDayTotal = total;
    days.push({ dayNum: d, iso, total, segments });
  }

  const baseTicks = [1, 6, 11, 16, 21, 26, 31].filter(t => t <= spanDays);
  const lastTick = baseTicks[baseTicks.length - 1] ?? 1;
  if (spanDays - lastTick >= 3) baseTicks.push(spanDays);

  return {
    spanDays,
    ticks: baseTicks,
    yMax: niceAxisMax(maxDayTotal),
    series,
    days,
    colorByModel,
  };
}

function setFeedback(id: string, msg: string, kind: 'ok' | 'err' | '' = ''): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('is-ok', kind === 'ok');
  el.classList.toggle('is-err', kind === 'err');
}

function calloutHtml(u: AssistantUsageSnapshot): string {
  const b = u.budget;
  if (b.daily_exceeded || b.monthly_exceeded) {
    const scope = b.daily_exceeded ? 'daily' : 'monthly';
    const copy = b.cap_mode === 'hard'
      ? `Your ${scope} token limit has been reached, so new assistant questions are paused until the next window.`
      : `You are above your ${scope} token reminder limit.`;
    return `<div class="usage-callout" role="status">${copy} <button type="button" class="dr-inline-btn" data-usage-subtab="limits">Adjust limits</button></div>`;
  }
  if (!state.chatConfig.configured) {
    return `<div class="usage-callout">No model service connected yet. Connect Ollama Cloud or OpenRouter in <a class="dr-inline-link" href="#/settings/keys">Connections</a> to begin tracking assistant usage.</div>`;
  }
  return '';
}

function chartHtml(u: AssistantUsageSnapshot, model: UsageChartModel): string {
  const legendItems = model.series.length
    ? model.series.map(s =>
      `<span class="usage-legend-item"><span class="usage-swatch usage-c-${s.colorIdx}" aria-hidden="true"></span><span>${escapeHtml(s.label)}</span></span>`).join('')
    : '<span class="usage-legend-item is-empty"><span class="usage-swatch usage-c-muted" aria-hidden="true"></span><span>No model activity recorded yet</span></span>';

  const plotLeft = 56;
  const plotRight = 872;
  const plotW = plotRight - plotLeft;
  const yTop = 16;
  const yMid = 104;
  const yBase = 192;
  const plotH = yBase - yTop;
  const slotW = plotW / Math.max(1, model.spanDays);
  const barW = Math.max(6, Math.min(22, Math.floor(slotW * 0.62)));
  const gap = 1.5;

  const bars: string[] = [];
  for (const day of model.days) {
    if (!day.segments.length) continue;
    const cx = plotLeft + (day.dayNum - 0.5) * slotW;
    const x = +(cx - barW / 2).toFixed(2);
    let cursorY = yBase;
    for (let i = 0; i < day.segments.length; i++) {
      const seg = day.segments[i]!;
      const rawH = (seg.tokens / model.yMax) * plotH;
      const h = Math.max(2, +(rawH - (i > 0 ? gap : 0)).toFixed(2));
      const y = +(cursorY - h).toFixed(2);
      cursorY = +(y - gap).toFixed(2);
      const tip = `${day.iso} — ${seg.label}: ${fmtUsageTokens(seg.tokens)} tokens`;
      bars.push(
        `<rect class="usage-bar-seg usage-c-${seg.colorIdx}" x="${x}" y="${y}" width="${barW}" height="${h}" rx="2"><title>${escapeHtml(tip)}</title></rect>`,
      );
    }
  }

  const xLabels = model.ticks.map(t => {
    const cx = +(plotLeft + (t - 0.5) * slotW).toFixed(2);
    return `<text class="usage-axis-lbl" x="${cx}" y="214" text-anchor="middle">${t}</text>`;
  }).join('');

  const periodText = sinceMonthLabel(u.month_key).replace(/^Since /, '');

  return `<div class="usage-viz">
      <div class="usage-legend" aria-label="Models shown in chart">${legendItems}</div>
      <div class="usage-chart-wrap">
        <svg class="usage-chart" viewBox="0 0 880 228" role="img" aria-label="Daily token usage since ${escapeHtml(periodText)}">
          <line class="usage-grid-line" x1="${plotLeft}" y1="${yTop}" x2="${plotRight}" y2="${yTop}" />
          <line class="usage-grid-line" x1="${plotLeft}" y1="${yMid}" x2="${plotRight}" y2="${yMid}" />
          <line class="usage-axis-base" x1="${plotLeft}" y1="${yBase}" x2="${plotRight}" y2="${yBase}" />
          <text class="usage-axis-lbl" x="46" y="${yTop + 4}" text-anchor="end">${escapeHtml(fmtUsageTokens(model.yMax))}</text>
          <text class="usage-axis-lbl" x="46" y="${yMid + 4}" text-anchor="end">${escapeHtml(fmtUsageTokens(model.yMax / 2))}</text>
          <text class="usage-axis-lbl" x="46" y="${yBase + 4}" text-anchor="end">0</text>
          ${bars.join('')}
          ${xLabels}
        </svg>
      </div>
    </div>`;
}

function modelsTabHtml(u: AssistantUsageSnapshot, model: UsageChartModel): string {
  const rows = u.month_by_model ?? u.by_model ?? [];
  const agg = new Map<string, { label: string; requests: number; inputTokens: number; outputTokens: number; totalTokens: number }>();
  for (const r of rows) {
    const k = r.model || 'unknown';
    const cur = agg.get(k) || { label: k, requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    cur.requests += Number(r.requests || 0);
    cur.inputTokens += Number(r.input_tokens || 0);
    cur.outputTokens += Number(r.output_tokens || 0);
    cur.totalTokens += Number(r.total_tokens || 0);
    agg.set(k, cur);
  }
  const list = [...agg.values()].sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
  return `<div class="usage-table-wrap">
      <table class="usage-table">
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col" class="num">Requests</th>
            <th scope="col" class="num">Input</th>
            <th scope="col" class="num">Output</th>
            <th scope="col" class="num">Total</th>
          </tr>
        </thead>
        <tbody>
          ${list.length
            ? list.map(m => {
                const cIdx = model.colorByModel.get(m.label) ?? 0;
                return `<tr>
                  <td><span class="usage-model-cell"><span class="usage-swatch usage-c-${cIdx}" aria-hidden="true"></span><span>${escapeHtml(m.label)}</span></span></td>
                  <td class="num">${fmtInt(m.requests)}</td>
                  <td class="num">${fmtUsageTokens(m.inputTokens)}</td>
                  <td class="num">${fmtUsageTokens(m.outputTokens)}</td>
                  <td class="num usage-total-cell">${fmtUsageTokens(m.totalTokens)}</td>
                </tr>`;
              }).join('')
            : `<tr><td colspan="5" class="usage-empty-row">No assistant usage recorded this month yet.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function servicesTabHtml(u: AssistantUsageSnapshot): string {
  const providers = u.by_provider || [];
  const r = u.research;
  const cached = Number(r.cached_entries || 0);
  const webValue = r.configured && r.enabled
    ? (r.daily_limit > 0 ? `${fmtInt(r.used)} of ${fmtInt(r.daily_limit)} today` : `${fmtInt(r.used)} today`)
    : (r.configured ? 'Paused' : 'Turned off');
  return `<div class="usage-services-panel">
      <div class="usage-table-wrap">
        <table class="usage-table">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col" class="num">Requests</th>
              <th scope="col" class="num">Input</th>
              <th scope="col" class="num">Output</th>
              <th scope="col" class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            ${providers.length
              ? providers.map(p => `<tr>
                  <td>${escapeHtml(providerName(p.provider))}</td>
                  <td class="num">${fmtInt(p.requests)}</td>
                  <td class="num">${fmtUsageTokens(p.input_tokens)}</td>
                  <td class="num">${fmtUsageTokens(p.output_tokens)}</td>
                  <td class="num usage-total-cell">${fmtUsageTokens(p.total_tokens)}</td>
                </tr>`).join('')
              : `<tr><td colspan="5" class="usage-empty-row">No service activity recorded yet.</td></tr>`}
          </tbody>
        </table>
      </div>
      <div class="set-status-list usage-research-list">
        <div class="set-status-row"><span class="set-control-label">Perplexity web research</span><span class="set-status-val">${escapeHtml(webValue)}</span></div>
        <div class="set-status-row"><span class="set-control-label">Lookups (last 30 days)</span><span class="set-status-val">${fmtInt(r.billable_30d)}</span></div>
        <div class="set-status-row"><span class="set-control-label">Saved web responses</span><span class="set-status-val">${fmtInt(cached)}</span></div>
      </div>
      <div class="set-inline-acts">
        ${canManage() && cached > 0 ? `<button type="button" class="btn btn-sm" data-usage-clear-cache>Clear saved lookups (${fmtInt(cached)})</button>` : ''}
        <a class="btn btn-sm" href="#/settings/keys">${icon('key')} Manage connections</a>
      </div>
      <p class="key-feedback" id="usage-cache-msg" aria-live="polite"></p>
    </div>`;
}

function limitsTabHtml(u: AssistantUsageSnapshot): string {
  const b = u.budget;
  const presets = (kind: 'daily' | 'monthly', items: Array<[number, string]>, cur: number) =>
    `<div class="usage-presets" role="group" aria-label="${kind} allowance presets">${items.map(([v, label]) =>
      `<button type="button" class="btn btn-sm${v === cur ? ' is-preset-on' : ''}" data-usage-preset="${kind}" data-val="${v}">${label}</button>`).join('')}</div>`;
  const hostedNote = b.hosted_platform_cap > 0
    ? `<p class="dr-note">Server allowance: ${fmtInt(b.hosted_platform_cap)} tokens per month (requests using your personal key are uncapped).</p>`
    : '';
  return `<div class="usage-limits-panel">
      <form class="key-form" data-usage-budget-form novalidate>
        <div class="key-field">
          <label class="key-label" for="usage-daily-cap">Daily allowance (tokens)</label>
          <div class="key-input-row">
            <input id="usage-daily-cap" name="daily_token_cap" class="key-input usage-cap-input" type="number" min="0" max="1000000000" step="1000" placeholder="No limit" value="${b.daily_cap > 0 ? b.daily_cap : ''}">
            ${presets('daily', DAILY_PRESETS, b.daily_cap)}
          </div>
          ${b.daily_cap > 0 ? `<div class="usage-meter" role="progressbar" aria-valuenow="${b.daily_pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Daily allowance used"><span style="width:${b.daily_pct}%"></span></div>` : ''}
        </div>
        <div class="key-field">
          <label class="key-label" for="usage-monthly-cap">Monthly allowance (tokens)</label>
          <div class="key-input-row">
            <input id="usage-monthly-cap" name="monthly_token_cap" class="key-input usage-cap-input" type="number" min="0" max="1000000000" step="10000" placeholder="No limit" value="${b.monthly_cap > 0 ? b.monthly_cap : ''}">
            ${presets('monthly', MONTHLY_PRESETS, b.monthly_cap)}
          </div>
          ${b.monthly_cap > 0 ? `<div class="usage-meter" role="progressbar" aria-valuenow="${b.monthly_pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Monthly allowance used"><span style="width:${b.monthly_pct}%"></span></div>` : ''}
        </div>
        <div class="set-control-row">
          <div class="set-control-copy">
            <span class="pref-label-wrap"><label class="set-control-label" for="usage-cap-mode">When an allowance is reached</label>${helpTipBtn('When an allowance is reached', 'A quiet reminder lets you keep asking questions with a small notice; pausing stops new questions until the next day or month begins.')}</span>
          </div>
          <select id="usage-cap-mode" name="cap_mode" class="key-select">
            <option value="soft"${b.cap_mode === 'soft' ? ' selected' : ''}>Show a quiet reminder</option>
            <option value="hard"${b.cap_mode === 'hard' ? ' selected' : ''}>Pause new questions until next period</option>
          </select>
        </div>
        ${hostedNote}
        <div class="set-inline-acts">
          <button type="submit" class="btn btn-accent">Save limits</button>
        </div>
        <p class="key-feedback" id="usage-budget-msg" aria-live="polite"></p>
      </form>
    </div>`;
}

export function settingsUsageHtml(): string {
  if (state.assistantUsageLoading && !state.assistantUsage) {
    return skeletonHtml('list', 'Loading usage…');
  }
  const u = state.assistantUsage;
  if (!u) {
    return `<div class="usage-page" id="usage-root">
        <p class="dr-note">Usage data could not be loaded right now. Try refreshing the page.</p>
      </div>`;
  }
  const hasRows = (u.all_time.requests || 0) > 0 || (u.all_time.total_tokens || 0) > 0;
  const chartModel = buildMonthlyChartModel(u);
  const tab: UsageSubTab = state.usageSubTab || 'models';

  const panelHtml = tab === 'services'
    ? servicesTabHtml(u)
    : tab === 'limits'
      ? limitsTabHtml(u)
      : modelsTabHtml(u, chartModel);

  return `<div class="usage-page" id="usage-root">
      <div class="usage-head">
        <div class="usage-head-left">
          <h2 class="usage-section-title">Activity</h2>
          <span class="usage-since">${escapeHtml(sinceMonthLabel(u.month_key))}</span>
        </div>
        <div class="usage-head-acts">
          <a class="btn btn-sm" href="/api/assistant/usage/export?format=csv" download>${icon('download')} Export CSV</a>
          <button type="button" class="btn btn-sm" data-usage-reset${hasRows ? '' : ' disabled'}>Clear history</button>
        </div>
      </div>
      <p class="key-feedback" id="usage-reset-msg" aria-live="polite"></p>
      ${calloutHtml(u)}
      <div class="usage-kpis" aria-label="Monthly usage totals">
        <div class="usage-kpi">
          <span class="pref-label-wrap"><span class="usage-kpi-label">Total tokens</span>${helpTipBtn('Total tokens', 'Tokens are small pieces of words — about 750 words equal 1,000 tokens. Both your question and the assistant’s reply count toward the total.')}</span>
          <span class="usage-kpi-val">${fmtUsageTokens(u.month.total_tokens)}</span>
        </div>
        <div class="usage-kpi">
          <span class="usage-kpi-label">Requests</span>
          <span class="usage-kpi-val">${fmtInt(u.month.requests)}</span>
        </div>
        <div class="usage-kpi">
          <span class="usage-kpi-label">Today</span>
          <span class="usage-kpi-val">${fmtUsageTokens(u.today.total_tokens)}</span>
        </div>
      </div>
      ${chartHtml(u, chartModel)}
      <div class="usage-sub-section">
        <div class="usage-subtabs" role="tablist" aria-label="Usage breakdown">
          <button type="button" role="tab" class="usage-subtab${tab === 'models' ? ' is-active' : ''}" aria-selected="${tab === 'models'}" data-usage-subtab="models">Models</button>
          <button type="button" role="tab" class="usage-subtab${tab === 'services' ? ' is-active' : ''}" aria-selected="${tab === 'services'}" data-usage-subtab="services">Services</button>
          <button type="button" role="tab" class="usage-subtab${tab === 'limits' ? ' is-active' : ''}" aria-selected="${tab === 'limits'}" data-usage-subtab="limits">Limits</button>
        </div>
        <div class="usage-subpanel" role="tabpanel">${panelHtml}</div>
      </div>
    </div>`;
}

export async function loadSettingsUsage(): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  state.assistantUsageLoading = true;
  try {
    const res = await getJSON<AssistantUsageSnapshot>('/api/assistant/usage', { signal });
    if (seq !== state.routeSeq) return;
    state.assistantUsage = res;
    if (res.settings) state.assistantSettings = res.settings;
  } catch {
    if (seq !== state.routeSeq) return;
  } finally {
    if (seq === state.routeSeq) state.assistantUsageLoading = false;
  }
}

function rerenderUsage(): void {
  const root = document.getElementById('usage-root');
  if (!root) return;
  root.outerHTML = settingsUsageHtml();
}

onView('click', (ev) => {
  const t = ev.target as Element | null;
  if (!t?.closest('#usage-root')) return;

  const subtab = t.closest<HTMLButtonElement>('[data-usage-subtab]');
  if (subtab?.dataset.usageSubtab) {
    const next = subtab.dataset.usageSubtab;
    if (next === 'models' || next === 'services' || next === 'limits') {
      state.usageSubTab = next;
      rerenderUsage();
    }
    return;
  }

  const preset = t.closest<HTMLButtonElement>('[data-usage-preset]');
  if (preset) {
    const kind = preset.dataset.usagePreset;
    const val = Number(preset.dataset.val || 0);
    const inp = document.getElementById(kind === 'daily' ? 'usage-daily-cap' : 'usage-monthly-cap') as HTMLInputElement | null;
    if (inp) inp.value = val > 0 ? String(val) : '';
    const group = preset.closest('.usage-presets');
    if (group) {
      for (const b of group.querySelectorAll('button')) b.classList.toggle('is-preset-on', b === preset);
    }
    return;
  }

  const clearBtn = t.closest<HTMLButtonElement>('[data-usage-clear-cache]');
  if (clearBtn) {
    clearBtn.disabled = true;
    void getJSON<{ cleared: boolean; removed: number }>('/api/assistant/research-cache', { method: 'DELETE' })
      .then(async (res) => {
        await loadSettingsUsage();
        rerenderUsage();
        setFeedback('usage-cache-msg', `Cleared ${res.removed} saved lookup${res.removed === 1 ? '' : 's'}.`, 'ok');
      }).catch((err: unknown) => {
        clearBtn.disabled = false;
        setFeedback('usage-cache-msg', err instanceof Error ? err.message : 'Could not clear saved lookups.', 'err');
      });
    return;
  }

  const resetBtn = t.closest<HTMLButtonElement>('[data-usage-reset]');
  if (resetBtn) {
    if (resetBtn.dataset.armed !== '1') {
      resetBtn.dataset.armed = '1';
      resetBtn.textContent = 'Click again to clear';
      return;
    }
    resetBtn.disabled = true;
    void getJSON<{ reset: boolean; removed: number }>('/api/assistant/usage', { method: 'DELETE' })
      .then(async () => {
        await loadSettingsUsage();
        rerenderUsage();
        setFeedback('usage-reset-msg', 'Activity history cleared.', 'ok');
      }).catch((err: unknown) => {
        resetBtn.disabled = false;
        delete resetBtn.dataset.armed;
        resetBtn.textContent = 'Clear history';
        showToast(err instanceof Error ? err.message : 'Could not clear activity history.', 5000);
      });
  }
});

onView('submit', (ev) => {
  const form = (ev.target as Element | null)?.closest<HTMLFormElement>('[data-usage-budget-form]');
  if (!form) return;
  ev.preventDefault();
  const dailyInp = form.querySelector<HTMLInputElement>('#usage-daily-cap');
  const monthlyInp = form.querySelector<HTMLInputElement>('#usage-monthly-cap');
  const modeSel = form.querySelector<HTMLSelectElement>('#usage-cap-mode');
  const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const patch: Partial<AssistantSettings> = {
    daily_token_cap: Math.max(0, Math.floor(Number(dailyInp?.value || 0))),
    monthly_token_cap: Math.max(0, Math.floor(Number(monthlyInp?.value || 0))),
    cap_mode: modeSel?.value === 'hard' ? 'hard' : 'soft',
  };
  if (btn) btn.disabled = true;
  setFeedback('usage-budget-msg', 'Saving limits…');
  void getJSON<{ settings: AssistantSettings }>('/api/assistant/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }).then(async (res) => {
    state.assistantSettings = res.settings;
    await loadSettingsUsage();
    rerenderUsage();
    setFeedback('usage-budget-msg', 'Limits saved.', 'ok');
  }).catch((err: unknown) => {
    setFeedback('usage-budget-msg', err instanceof Error ? err.message : 'Could not save limits.', 'err');
  }).finally(() => {
    if (btn) btn.disabled = false;
  });
});
