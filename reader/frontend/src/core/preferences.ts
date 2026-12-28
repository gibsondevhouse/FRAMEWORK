import type { CalendarPreset, CalendarSource, CalendarView } from './calendar_model';
import { DEFAULT_CALENDAR_SOURCES, defaultKindsForSources, exportHref } from './calendar_model';
import { lsGet, lsGetJSON, lsSetJSON } from '../dom';

// Pure, typed local preferences for Calendar defaults and Notification channels (Email, SMS, Push).
// Persisted in localStorage so untouched installs keep FRAMEWORK's exact built-in defaults, and
// Notification dispatch activates cleanly once the notifications branch connects its backend routes.

export const CALENDAR_PREFS_KEY = 'fw.calendarPrefs';
export const NOTIFICATION_PREFS_KEY = 'fw.notificationPrefs';
export const FAVORITE_MODELS_KEY = 'fw.favoriteModels';

export type CalendarDefaultPreset = 'all' | CalendarPreset;
export type CalendarLeadDays = 0 | 3 | 7 | 14;

export interface CalendarPrefs {
  defaultView: CalendarView;
  defaultPreset: CalendarDefaultPreset;
  defaultSources: CalendarSource[];
  reminderLeadDays: CalendarLeadDays;
}

export type EmailCadence = 'immediate' | 'daily' | 'weekly';
export type SmsScope = 'urgent' | 'all';
export type PushScope = 'all' | 'deadlines';

export interface NotificationPrefs {
  triggers: {
    followedUpdates: boolean;
    commentDeadlines: boolean;
    effectiveDates: boolean;
  };
  email: {
    enabled: boolean;
    address: string;
    cadence: EmailCadence;
  };
  sms: {
    enabled: boolean;
    phone: string;
    scope: SmsScope;
    quietHours: boolean;
  };
  push: {
    enabled: boolean;
    scope: PushScope;
  };
}

const VALID_SOURCES: readonly CalendarSource[] = ['fr', 'pi', 'agenda', 'plaw'];
const VALID_LEAD_DAYS: readonly CalendarLeadDays[] = [0, 3, 7, 14];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function defaultCalendarPrefs(): CalendarPrefs {
  return {
    defaultView: 'month',
    defaultPreset: 'all',
    defaultSources: [...DEFAULT_CALENDAR_SOURCES],
    reminderLeadDays: 7,
  };
}

export function defaultNotificationPrefs(fallbackEmail = ''): NotificationPrefs {
  return {
    triggers: {
      followedUpdates: true,
      commentDeadlines: true,
      effectiveDates: true,
    },
    email: {
      enabled: false,
      address: fallbackEmail.trim(),
      cadence: 'daily',
    },
    sms: {
      enabled: false,
      phone: '',
      scope: 'urgent',
      quietHours: true,
    },
    push: {
      enabled: false,
      scope: 'deadlines',
    },
  };
}

function normalizeSources(raw: unknown): CalendarSource[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CALENDAR_SOURCES];
  const out = new Set<CalendarSource>();
  for (const item of raw) {
    if (typeof item === 'string' && (VALID_SOURCES as readonly string[]).includes(item)) {
      out.add(item as CalendarSource);
    }
  }
  if (!out.size) return [...DEFAULT_CALENDAR_SOURCES];
  // Federal Register and Public Inspection are one source pair in the calendar toolbar.
  if (out.has('fr') && !out.has('pi')) out.add('pi');
  if (out.has('pi') && !out.has('fr')) out.add('fr');
  return VALID_SOURCES.filter(s => out.has(s));
}

export function hasSavedCalendarPrefs(): boolean {
  return lsGet(CALENDAR_PREFS_KEY) !== null;
}

export function loadCalendarPrefs(): CalendarPrefs {
  const base = defaultCalendarPrefs();
  const raw = lsGetJSON<Partial<CalendarPrefs> | null>(CALENDAR_PREFS_KEY, null);
  if (!raw || typeof raw !== 'object') return base;
  const defaultView: CalendarView = raw.defaultView === 'radar' ? 'radar' : 'month';
  const defaultPreset: CalendarDefaultPreset =
    raw.defaultPreset === 'installed' || raw.defaultPreset === 'workspaces' ? raw.defaultPreset : 'all';
  const lead = Number(raw.reminderLeadDays);
  const reminderLeadDays: CalendarLeadDays = (VALID_LEAD_DAYS as readonly number[]).includes(lead)
    ? (lead as CalendarLeadDays)
    : base.reminderLeadDays;
  return {
    defaultView,
    defaultPreset,
    defaultSources: normalizeSources(raw.defaultSources),
    reminderLeadDays,
  };
}

export function saveCalendarPrefs(patch: Partial<CalendarPrefs>): CalendarPrefs {
  const cur = loadCalendarPrefs();
  const next: CalendarPrefs = {
    defaultView: patch.defaultView === 'radar' ? 'radar' : patch.defaultView === 'month' ? 'month' : cur.defaultView,
    defaultPreset: patch.defaultPreset === 'all' || patch.defaultPreset === 'installed' || patch.defaultPreset === 'workspaces'
      ? patch.defaultPreset
      : cur.defaultPreset,
    defaultSources: patch.defaultSources ? normalizeSources(patch.defaultSources) : cur.defaultSources,
    reminderLeadDays: patch.reminderLeadDays !== undefined && (VALID_LEAD_DAYS as readonly number[]).includes(patch.reminderLeadDays)
      ? patch.reminderLeadDays
      : cur.reminderLeadDays,
  };
  lsSetJSON(CALENDAR_PREFS_KEY, next);
  return next;
}

/**
 * Fill calendar URL defaults from saved preferences only when the query omits each key,
 * so deep links and explicit toolbar filters always win over saved defaults.
 */
export function applyCalendarPrefsToParams(params: URLSearchParams, prefs = loadCalendarPrefs()): URLSearchParams {
  const next = new URLSearchParams(params);
  if (!next.has('view') && prefs.defaultView !== 'month') {
    next.set('view', prefs.defaultView);
  }
  if (!next.has('preset') && prefs.defaultPreset !== 'all') {
    next.set('preset', prefs.defaultPreset);
  }
  if (!next.has('source')) {
    const isDefault = prefs.defaultSources.length === DEFAULT_CALENDAR_SOURCES.length
      && DEFAULT_CALENDAR_SOURCES.every(s => prefs.defaultSources.includes(s));
    if (!isDefault) next.set('source', prefs.defaultSources.join(','));
  }
  return next;
}

/** Export link for the next 90 days using the user's preferred calendar sources. */
export function calendarPrefsExportHref(prefs = loadCalendarPrefs(), now = new Date()): string {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const start = iso(now);
  const endDate = new Date(now.getTime() + 90 * 86_400_000);
  const end = iso(endDate);
  const sources = prefs.defaultSources.length ? prefs.defaultSources : [...DEFAULT_CALENDAR_SOURCES];
  return exportHref({
    start,
    end,
    filters: {
      types: defaultKindsForSources(sources),
      sources,
      agency: '',
      title: '',
      part: '',
      doctype: '',
    },
  });
}

export function loadNotificationPrefs(fallbackEmail = ''): NotificationPrefs {
  const base = defaultNotificationPrefs(fallbackEmail);
  const raw = lsGetJSON<Partial<NotificationPrefs> | null>(NOTIFICATION_PREFS_KEY, null);
  if (!raw || typeof raw !== 'object') return base;
  const triggers = raw.triggers && typeof raw.triggers === 'object' ? raw.triggers : undefined;
  const email = raw.email && typeof raw.email === 'object' ? raw.email : undefined;
  const sms = raw.sms && typeof raw.sms === 'object' ? raw.sms : undefined;
  const push = raw.push && typeof raw.push === 'object' ? raw.push : undefined;
  const emailAddress = typeof email?.address === 'string' && email.address.trim()
    ? email.address.trim()
    : base.email.address;
  return {
    triggers: {
      followedUpdates: triggers?.followedUpdates !== undefined ? Boolean(triggers.followedUpdates) : base.triggers.followedUpdates,
      commentDeadlines: triggers?.commentDeadlines !== undefined ? Boolean(triggers.commentDeadlines) : base.triggers.commentDeadlines,
      effectiveDates: triggers?.effectiveDates !== undefined ? Boolean(triggers.effectiveDates) : base.triggers.effectiveDates,
    },
    email: {
      enabled: Boolean(email?.enabled),
      address: emailAddress,
      cadence: email?.cadence === 'immediate' || email?.cadence === 'weekly' ? email.cadence : 'daily',
    },
    sms: {
      enabled: Boolean(sms?.enabled),
      phone: typeof sms?.phone === 'string' ? sms.phone.trim() : '',
      scope: sms?.scope === 'all' ? 'all' : 'urgent',
      quietHours: sms?.quietHours !== undefined ? Boolean(sms.quietHours) : base.sms.quietHours,
    },
    push: {
      enabled: Boolean(push?.enabled),
      scope: push?.scope === 'all' ? 'all' : 'deadlines',
    },
  };
}

export function saveNotificationPrefs(prefs: NotificationPrefs): NotificationPrefs {
  lsSetJSON(NOTIFICATION_PREFS_KEY, prefs);
  return prefs;
}

export function validateNotificationEmail(raw: string): string {
  const value = raw.trim();
  if (!value) return 'Enter an email address, for example name@example.com.';
  if (!EMAIL_RE.test(value)) return 'That email address looks incomplete. Write it as name@example.com.';
  return '';
}

export function validateNotificationPhone(raw: string): string {
  const value = raw.trim();
  if (!value) return 'Enter a mobile number with area code, for example +1 202 555 0143.';
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return 'Enter a valid phone number (7 to 15 digits, including country code if outside the U.S.).';
  }
  if (!/^[+\d().\s-]+$/.test(value)) {
    return 'Use only digits, spaces, parentheses, hyphens, or a leading +.';
  }
  return '';
}

function normalizeFavoriteModelIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function loadFavoriteModels(): string[] {
  return normalizeFavoriteModelIds(lsGetJSON<unknown>(FAVORITE_MODELS_KEY, []));
}

export function saveFavoriteModels(ids: readonly string[]): string[] {
  const normalized = normalizeFavoriteModelIds(ids);
  lsSetJSON(FAVORITE_MODELS_KEY, normalized);
  return normalized;
}

export function toggleFavoriteModel(id: string, current = loadFavoriteModels()): string[] {
  const trimmed = id.trim();
  if (!trimmed) return normalizeFavoriteModelIds(current);
  const normalized = normalizeFavoriteModelIds(current);
  const idx = normalized.indexOf(trimmed);
  if (idx >= 0) normalized.splice(idx, 1);
  else normalized.push(trimmed);
  return saveFavoriteModels(normalized);
}
