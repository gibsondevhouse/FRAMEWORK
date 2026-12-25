import { HostedSession, HostedUser, state } from '../state';
import { fetchHostedSession } from '../api/client';

// Small pure helpers over `state.hostedSession` (hosted multi-subscriber mode). Local mode
// has `hostedSession.hosted === false` (or null before the session fetch), and every helper
// below keeps the local single-person app fully enabled.

export function isHosted(): boolean {
  return Boolean(state.hostedSession?.hosted);
}

export function hostedUser(): HostedUser | null {
  return state.hostedSession?.user ?? null;
}

export function isHostedAdmin(): boolean {
  return isHosted() && hostedUser()?.role === 'admin';
}

/** True when the UI may show global data management (library downloads, sources, jobs). */
export function canManage(): boolean {
  return !isHosted() || isHostedAdmin();
}

export function isEntitled(): boolean {
  return !isHosted() || Boolean(state.hostedSession?.entitlement?.entitled);
}

export function hostedEntitlementCode(): string {
  return state.hostedSession?.entitlement?.code || '';
}

/** Unhide/rename the hosted-only navigation links (Account, Administrator console). */
export function syncHostedChrome(): void {
  if (typeof document === 'undefined') return;
  const account = document.getElementById('ar-account');
  const admin = document.getElementById('ar-admin');
  const user = hostedUser();
  const signedIn = isHosted() && Boolean(state.hostedSession?.authenticated) && user !== null;
  if (account) {
    account.hidden = !signedIn;
    if (signedIn && user) {
      account.setAttribute('data-tip', `Account — ${user.email}`);
      account.setAttribute('aria-label', `Account: ${user.email}`);
    }
  }
  if (admin) admin.hidden = !(signedIn && user?.role === 'admin');
}

export async function refreshHostedSession(): Promise<HostedSession | null> {
  try {
    state.hostedSession = await fetchHostedSession();
  } catch {
    return state.hostedSession;
  }
  syncHostedChrome();
  return state.hostedSession;
}
