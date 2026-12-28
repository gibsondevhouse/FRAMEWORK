import { AccountKeyStatus, HostedAdminUser, HostedInvite, HostedSession, HostedUsage, HostedUser, ResearchStatus, state } from '../state';
import {
  ApiError,
  createAdminInvite,
  deleteAccountKey,
  fetchAccountKeys,
  fetchAdminInvites,
  fetchAdminUsers,
  getJSON,
  hostedChangePassword,
  hostedDeleteAccount,
  hostedLogin,
  hostedLogout,
  hostedRequestReset,
  hostedResendVerification,
  hostedReset,
  hostedSignup,
  hostedVerify,
  openBillingPortal,
  patchAdminUser,
  revokeAdminInvite,
  runAdminResearch,
  saveAccountKey,
  startCheckout,
} from '../api/client';
import { onView } from '../core/view_dispatch';
import { emit } from '../core/events';
import { isHostedAdmin } from '../core/hosted';
import { escapeHtml, icon, showToast, enterView } from '../dom';
import { legalNoticeHtml } from '../components/legal_notice';
import { EXTERNAL_WEB_LABEL, externalWebResultHtml } from '../components/external_web';
import { dom } from '../state_init';
import { hideMainTabs } from '../components/reader_tabs';
import { setViewHead } from '../components/view_head';
import { pageMastheadHtml } from '../components/page_shell';
import { SEP } from '../components/ui';

// --- Hosted accounts UI: sign-in / sign-up / reset / verify, account & billing, admin ------.
// Routed from router.ts when state.hostedSession says the server is in hosted mode
// (FRAMEWORK_HOSTED=1). Local mode never renders these views.

function errText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.';
}

function fmtInt(n: number): string {
  return Math.max(0, Math.round(Number(n) || 0)).toLocaleString('en-US');
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function fieldVal(form: HTMLFormElement, name: string): string {
  const el = form.elements.namedItem(name);
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return el.value;
  return '';
}

function setFormMessage(form: HTMLFormElement, kind: 'error' | 'ok', message: string): void {
  const slot = form.querySelector<HTMLElement>(kind === 'error' ? '.hg-error' : '.hg-ok');
  if (!slot) return;
  slot.textContent = message;
  slot.hidden = !message;
}

function setFormBusy(form: HTMLFormElement, busy: boolean): void {
  const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (btn) btn.disabled = busy;
  form.classList.toggle('is-busy', busy);
}

function gateHtml(title: string, sub: string, card: string, links = ''): string {
  return `<div class="hosted-gate pg">
    <div class="hg-brand" aria-hidden="true">FRAMEWORK</div>
    <h1 class="hg-title">${escapeHtml(title)}</h1>
    <p class="hg-sub">${escapeHtml(sub)}</p>
    <div class="hg-card">${card}</div>
    ${links ? `<div class="hg-links">${links}</div>` : ''}
  </div>`;
}

function loginCard(): string {
  return `<form class="hg-form" data-hosted-form="login" novalidate>
      <label class="hg-field"><span>Email</span><input type="email" name="email" autocomplete="email" required autofocus></label>
      <label class="hg-field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
      <p class="hg-error" role="alert" hidden></p>
      <button type="submit" class="btn btn-accent hg-submit">${icon('arrowRight')} Sign in</button>
    </form>`;
}

function signupCard(billingRequired: boolean, billingEnabled: boolean, firstUser: boolean,
  termsConfigured: boolean): string {
  const needInvite = billingRequired && !firstUser;
  const notes: string[] = [];
  if (firstUser) notes.push('This is the first account on this server, so it will be the administrator.');
  if (needInvite) notes.push('An invitation code is required to create an account on this server.');
  if (billingEnabled) notes.push('After creating your account you will choose a subscription plan.');
  notes.push(legalNoticeHtml('hg-hint'));
  return `<form class="hg-form" data-hosted-form="signup" novalidate>
      <label class="hg-field"><span>Email</span><input type="email" name="email" autocomplete="email" required autofocus></label>
      <label class="hg-field"><span>Password <span class="hg-hint">at least 10 characters</span></span>
        <input type="password" name="password" autocomplete="new-password" minlength="10" required></label>
      ${needInvite ? `<label class="hg-field"><span>Invitation code</span>
        <input type="text" name="invite_code" autocomplete="off" spellcheck="false" required></label>` : ''}
      <p class="hg-error" role="alert" hidden></p>
      <div class="hg-note">
        ${notes.map(n => `<p class="hg-hint">${n}</p>`).join('')}
      </div>
      ${termsConfigured ? `<label class="hg-field hg-check"><input type="checkbox" name="accept_terms" required>
        <span>I agree to the <a href="#/terms">Terms of Service</a> and <a href="#/privacy">Privacy Policy</a></span></label>` : ''}
      <button type="submit" class="btn btn-accent hg-submit">${icon('arrowRight')} Create account</button>
    </form>`;
}

function forgotCard(): string {
  return `<form class="hg-form" data-hosted-form="forgot" novalidate>
      <label class="hg-field"><span>Email</span><input type="email" name="email" autocomplete="email" required autofocus></label>
      <p class="hg-error" role="alert" hidden></p>
      <p class="hg-ok" role="status" hidden></p>
      <button type="submit" class="btn btn-accent hg-submit">${icon('arrowRight')} Send reset link</button>
    </form>`;
}

function resetCard(token: string): string {
  if (!token) {
    return `<p class="hg-error" role="alert">This reset link is missing its token.</p>
      <p><a href="#/forgot">Request a new reset link</a></p>`;
  }
  return `<form class="hg-form" data-hosted-form="reset" novalidate>
      <input type="hidden" name="token" value="${escapeHtml(token)}">
      <label class="hg-field"><span>New password <span class="hg-hint">at least 10 characters</span></span>
        <input type="password" name="new_password" autocomplete="new-password" minlength="10" required autofocus></label>
      <p class="hg-error" role="alert" hidden></p>
      <button type="submit" class="btn btn-accent hg-submit">${icon('arrowRight')} Set new password</button>
    </form>`;
}

function verifyCard(token: string): string {
  if (!token) {
    return `<p class="hg-error" role="alert">This verification link is missing its token.</p>`;
  }
  return `<div id="hosted-verify-slot"><div class="loading">Verifying your email address…</div></div>`;
}

function paintVerifyResult(ok: boolean, message: string): void {
  const slot = document.getElementById('hosted-verify-slot');
  if (!slot) return;
  slot.innerHTML = ok
    ? `<p class="hg-ok" role="status">Your email address is verified. You can continue to FRAMEWORK.</p>
       <div class="hg-actions"><button type="button" class="btn btn-accent" data-hosted-act="continue-app">${icon('arrowRight')} Continue</button></div>`
    : `<p class="hg-error" role="alert">${escapeHtml(message)}</p>
       <div class="hg-actions"><a class="btn btn-sm" href="#/login">Back to sign in</a></div>`;
}

export function renderAuthPage(path: string, params: URLSearchParams): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.add('hosted-auth');
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  const clean = (path || '/login').replace(/\/+$/, '') || '/login';
  const session = state.hostedSession;
  const billing = session?.billing;
  const legalLinks = '<a href="#/terms">Terms of Service</a><a href="#/privacy">Privacy Policy</a>';
  let html = '';
  if (clean === '/signup') {
    document.title = 'Create account — FRAMEWORK';
    html = gateHtml('Create your account', 'One account for this FRAMEWORK server.',
      signupCard(Boolean(billing?.invite_required), Boolean(billing?.billing_enabled),
                 Boolean(billing?.first_user), Boolean(billing?.legal?.terms)),
      `<a href="#/login">Already have an account? Sign in</a>${legalLinks}`);
  } else if (clean === '/forgot') {
    document.title = 'Reset password — FRAMEWORK';
    html = gateHtml('Reset your password', 'We will email you a link to choose a new password.',
      forgotCard(), `<a href="#/login">Back to sign in</a>${legalLinks}`);
  } else if (clean === '/reset') {
    document.title = 'Choose a new password — FRAMEWORK';
    html = gateHtml('Choose a new password', 'Your new password should be at least 10 characters.',
      resetCard(params.get('token') || ''), `<a href="#/login">Back to sign in</a>${legalLinks}`);
  } else if (clean === '/verify') {
    document.title = 'Verify email — FRAMEWORK';
    const token = params.get('token') || '';
    html = gateHtml('Verify your email', 'Confirming the email address on your account.',
      verifyCard(token), legalLinks);
    dom.view.innerHTML = html;
    if (token) {
      void (async () => {
        try {
          await hostedVerify(token);
          paintVerifyResult(true, '');
        } catch (err) {
          paintVerifyResult(false, errText(err));
        }
      })();
    }
    enterView();
    emit('route:changed', { path });
    return;
  } else {
    document.title = 'Sign in — FRAMEWORK';
    html = gateHtml('Sign in', 'Sign in with the email and password for your FRAMEWORK account.',
      loginCard(), `<a href="#/signup">Create an account</a><a href="#/forgot">Forgot password?</a>${legalLinks}`);
  }
  dom.view.innerHTML = html;
  enterView();
  emit('route:changed', { path });
}

// --- Account, plan and usage ---------------------------------------------------------------

function subscriptionLabel(status: string): string {
  switch (status) {
    case 'active': return 'Active';
    case 'trialing': return 'Trialing';
    case 'past_due': return 'Payment past due';
    case 'canceled': return 'Canceled';
    case 'unpaid': return 'Unpaid';
    case 'incomplete': return 'Incomplete';
    case 'incomplete_expired': return 'Expired';
    case 'paused': return 'Paused';
    default: return 'No subscription';
  }
}

function bannerHtml(kind: 'warn' | 'danger' | 'info', title: string, bodyHtml: string): string {
  return `<div class="hg-banner is-${kind}" role="note">
      <div class="hg-banner-title">${escapeHtml(title)}</div>
      <div class="hg-banner-body">${bodyHtml}</div>
    </div>`;
}

function usageCard(usage: HostedUsage | null): string {
  if (!usage) return '<section class="hg-card"><h2 class="hg-card-label">Assistant usage</h2><p class="hg-hint">No usage recorded.</p></section>';
  const capped = usage.cap > 0;
  const pct = capped ? Math.min(100, Math.round((usage.total_tokens / usage.cap) * 100)) : 0;
  return `<section class="hg-card">
    <h2 class="hg-card-label">Assistant usage — ${escapeHtml(usage.month)}</h2>
    <div class="hg-usage-head">
      <span class="hg-usage-total">${fmtInt(usage.total_tokens)}<span class="hg-usage-cap">${capped ? ` / ${fmtInt(usage.cap)} tokens` : ' tokens'}</span></span>
      <span class="hg-hint">${capped ? `${pct}% used` : 'Unlimited'}</span>
    </div>
    <div class="hg-usage-bar" role="img" aria-label="${capped ? `${pct}% of the monthly assistant limit used` : 'No monthly limit'}">
      <div class="hg-usage-fill" style="width:${capped ? pct : 100}%"></div>
    </div>
    <dl class="hg-dl">
      <dt>Input / output</dt><dd>${fmtInt(usage.input_tokens)} in — ${fmtInt(usage.output_tokens)} out</dd>
      <dt>Assistant requests</dt><dd>${fmtInt(usage.requests)}</dd>
      ${usage.byok_total_tokens ? `<dt>BYOK (uncapped)</dt><dd>${fmtInt(usage.byok_total_tokens)} tokens</dd>` : ''}
      <dt>Resets</dt><dd>1st of each month (UTC)</dd>
    </dl>
  </section>`;
}

function planCard(session: HostedSession, user: HostedUser): string {
  const billing = session.billing;
  const ent = session.entitlement;
  const status = subscriptionLabel(user.subscription_status);
  const activeSub = user.subscription_status === 'active' || user.subscription_status === 'trialing';
  const parts: string[] = [];
  if (!billing?.billing_enabled) {
    parts.push('<p class="hg-hint">Online billing is not configured on this server. Access is managed by the administrator.</p>');
  } else {
    parts.push(`<dl class="hg-dl">
        <dt>Subscription</dt><dd>${escapeHtml(status)}</dd>
        ${user.current_period_end ? `<dt>Renews / ends</dt><dd>${escapeHtml(fmtDate(user.current_period_end))}</dd>` : ''}
        ${user.trial_ends_at ? `<dt>Trial ends</dt><dd>${escapeHtml(fmtDate(user.trial_ends_at))}</dd>` : ''}
        <dt>This month's chat usage</dt><dd>${session.usage ? `${fmtInt(session.usage.total_tokens)} tokens` : '—'}</dd>
      </dl>`);
  }
  if (user.comp_access) parts.push('<p class="hg-hint">Complimentary access has been granted to this account.</p>');
  if (user.trial_ends_at && !activeSub && user.trial_ends_at > new Date().toISOString()) {
    parts.push(`<p class="hg-hint">Your trial is active until ${escapeHtml(fmtDate(user.trial_ends_at))}.</p>`);
  }
  const actions: string[] = [];
  if (billing?.billing_enabled) {
    if (billing.portal_available) {
      actions.push(`<button type="button" class="btn" data-hosted-act="portal">${icon('external')} Manage billing</button>`);
    }
    if (!activeSub) {
      actions.push(`<button type="button" class="btn btn-accent" data-hosted-act="checkout">${icon('arrowRight')} Subscribe</button>`);
    }
  }
  if (ent && !ent.entitled && ent.code === 'subscription_required' && actions.length === 0) {
    actions.push('<span class="hg-hint">Ask the administrator to enable your account.</span>');
  }
  return `<section class="hg-card">
    <h2 class="hg-card-label">Plan</h2>
    ${parts.join('')}
    ${actions.length ? `<div class="hg-actions">${actions.join('')}</div>` : ''}
  </section>`;
}

function keyStatusLabel(k: AccountKeyStatus): string {
  if (k.has_key) return `BYOK · ${k.key_hint}`;
  if (k.platform_configured) return 'Platform key available';
  return 'No key saved';
}

function keyRowHtml(k: AccountKeyStatus, encryption: boolean): string {
  const provider = escapeHtml(k.provider);
  const label = escapeHtml(k.label);
  const status = keyStatusLabel(k);
  const statusClass = k.has_key ? 'is-byok' : (k.platform_configured ? 'is-platform' : 'is-none');
  const disabled = encryption ? '' : ' disabled';
  const inputName = `key-${provider}`;
  return `<form class="hg-form hg-key-form" data-hosted-form="byok-key" data-provider="${provider}" novalidate>
    <div class="hg-key-head">
      <span class="hg-key-name">${label}</span>
      <span class="hg-key-status ${statusClass}">${escapeHtml(status)}</span>
    </div>
    <label class="hg-field" for="${inputName}"><span>${k.has_key ? 'Replace key' : 'Paste API key'}</span>
      <input id="${inputName}" type="password" name="key" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste your ${label} API key"${disabled}></label>
    <p class="hg-error" role="alert" hidden></p>
    <p class="hg-ok" role="status" hidden></p>
    <div class="hg-actions">
      <button type="submit" class="btn btn-sm"${disabled}>${icon('key')} ${k.has_key ? 'Rotate key' : 'Save key'}</button>
      ${k.has_key ? `<button type="button" class="btn btn-sm is-danger" data-hosted-act="byok-delete" data-provider="${provider}">${icon('close')} Remove key</button>` : ''}
    </div>
  </form>`;
}

function keysCard(keys: AccountKeyStatus[] | null, encryption: boolean): string {
  const note = '<p class="hg-hint">Use your own Ollama Cloud or OpenRouter key for the assistant. BYOK usage does not count against the monthly limit; keys are encrypted at rest and only the last four characters are shown.</p>';
  const visible = keys ? keys.filter(k => k.provider !== 'anthropic') : null;
  if (!visible) {
    return `<section class="hg-card" data-byok-card><h2 class="hg-card-label">API keys (BYOK)</h2>${note}<p class="hg-hint">Key settings are unavailable right now. Refresh to try again.</p></section>`;
  }
  const warning = encryption ? '' : '<p class="hg-key-warn">BYOK key storage is not configured on this server yet. Ask the administrator to set <code>BYOK_ENCRYPTION_KEY</code>.</p>';
  return `<section class="hg-card" data-byok-card>
    <h2 class="hg-card-label">API keys (BYOK)</h2>
    ${note}${warning}
    <div class="hg-key-list">${visible.map(k => keyRowHtml(k, encryption)).join('')}</div>
  </section>`;
}

export async function renderHostedAccount(params?: URLSearchParams): Promise<void> {
  if (typeof document === 'undefined') return;
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  document.title = 'Account — FRAMEWORK';
  dom.view.innerHTML = '<div class="hosted-gate is-account pg"><div class="loading">Loading your account…</div></div>';
  try {
    const fresh = await getJSON<HostedSession>('/api/account');
    state.hostedSession = fresh;
  } catch {
    /* keep the session snapshot fetched at start-up */
  }
  let keysData: AccountKeyStatus[] | null = null;
  let keysEncryption = true;
  try {
    const keysRes = await fetchAccountKeys();
    keysData = keysRes.keys || [];
    keysEncryption = Boolean(keysRes.encryption_configured);
  } catch {
    keysData = null;
  }
  if (state.activeRoute !== '/account' && state.activeRoute !== '/account/') return;
  const session = state.hostedSession;
  const user = session?.user;
  if (!session || !user) {
    renderAuthPage('/login', new URLSearchParams());
    return;
  }
  const ent = session.entitlement;
  const billing = session.billing;
  const banners: string[] = [];
  if (ent && !ent.entitled) {
    if (ent.code === 'verify_email') {
      const mailNote = billing?.mail_configured
        ? 'Open the link in the email we sent you.'
        : 'Email delivery is not configured on this server; ask the administrator to verify your account.';
      banners.push(bannerHtml('warn', 'Verify your email address',
        `<p>${escapeHtml(mailNote)}</p>
         <div class="hg-actions">
           ${billing?.mail_configured ? `<button type="button" class="btn btn-sm" data-hosted-act="resend-verify">${icon('refresh')} Resend verification email</button>` : ''}
         </div>`));
    } else if (ent.code === 'subscription_required') {
      banners.push(bannerHtml('warn', 'Subscription required',
        `<p>Choose a subscription below to unlock the reader, search and assistant.</p>
         ${billing?.billing_enabled ? `<div class="hg-actions"><button type="button" class="btn btn-accent btn-sm" data-hosted-act="checkout">${icon('arrowRight')} Subscribe</button></div>` : ''}`));
    } else if (ent.code === 'account_disabled') {
      banners.push(bannerHtml('danger', 'Account disabled', '<p>This account has been disabled. Contact the administrator.</p>'));
    }
  } else if (ent?.entitled && session.billing?.billing_enabled && user.subscription_status === 'none' && user.comp_access) {
    banners.push(bannerHtml('info', 'Complimentary access', '<p>Your account has full access without a subscription.</p>'));
  }
  const checkout = params?.get('checkout') || '';
  if (checkout === 'success' && ent && !ent.entitled) {
    banners.push(bannerHtml('info', 'Payment received',
      '<p>Your subscription is being activated. Use Refresh in a moment if the plan still shows as inactive.</p>'));
  } else if (checkout === 'cancel') {
    banners.push(bannerHtml('info', 'Checkout canceled', '<p>No changes were made to your subscription.</p>'));
  }
  const headerActions = `<button type="button" class="btn" data-hosted-act="refresh">${icon('refresh')} Refresh</button>
    <button type="button" class="btn" data-hosted-act="signout">${icon('external')} Sign out</button>`;
  const adminCard = isHostedAdmin()
    ? `<section class="hg-card"><h2 class="hg-card-label">Administration</h2>
        <p class="hg-hint">Manage subscribers, invitations and usage for this server.</p>
        <div class="hg-actions"><a class="btn" href="#/admin">${icon('folder')} Subscribers</a></div></section>` : '';
  const planBanner = !ent?.entitled && user.role === 'admin' ? '' : '';
  dom.view.innerHTML = `<div class="hosted-gate is-account pg">
    ${pageMastheadHtml({
      folioLeftHtml: `<a href="#/">${escapeHtml('Home')}</a>${SEP}<span>Account</span>`,
      folioRightHtml: escapeHtml(user.email),
      title: 'Account',
      subHtml: `Signed in as <strong>${escapeHtml(user.email)}</strong> — ${escapeHtml(user.role === 'admin' ? 'Administrator' : 'Subscriber')}`,
      actionsHtml: headerActions,
    })}
    ${banners.join('')}
    ${planBanner}
    <div class="hg-grid">
      ${planCard(session, user)}
      ${usageCard(session.usage)}
      ${keysCard(keysData, keysEncryption)}
      <section class="hg-card">
        <h2 class="hg-card-label">Change password</h2>
        <form class="hg-form" data-hosted-form="change-password" novalidate>
          <label class="hg-field"><span>Current password</span><input type="password" name="current_password" autocomplete="current-password" required></label>
          <label class="hg-field"><span>New password <span class="hg-hint">at least 10 characters</span></span><input type="password" name="new_password" autocomplete="new-password" minlength="10" required></label>
          <p class="hg-error" role="alert" hidden></p>
          <p class="hg-ok" role="status" hidden></p>
          <div class="hg-actions"><button type="submit" class="btn btn-sm">Update password</button></div>
        </form>
      </section>
      <section class="hg-card">
        <h2 class="hg-card-label">Delete account</h2>
        <p class="hg-hint">Deletes your account, active sessions and workspaces on this server. This cannot be undone.</p>
        <form class="hg-form" data-hosted-form="delete-account" novalidate>
          <label class="hg-field"><span>Confirm your password</span><input type="password" name="password" autocomplete="current-password" required></label>
          <p class="hg-error" role="alert" hidden></p>
          <div class="hg-actions"><button type="submit" class="btn btn-sm is-danger">${icon('close')} Delete account</button></div>
        </form>
      </section>
      ${adminCard}
      <div class="hg-links"><a href="#/terms">Terms of Service</a><a href="#/privacy">Privacy Policy</a></div>
      ${legalNoticeHtml('legal-note')}
    </div>
  </div>`;
  enterView();
  emit('route:changed', { path: '/account' });
}

// --- Administrator console: subscribers, usage, invitations -------------------------------

function inviteStatus(invite: HostedInvite): string {
  if (invite.revoked) return 'Revoked';
  if (invite.used_at) return 'Used';
  if (invite.expires_at && invite.expires_at <= new Date().toISOString()) return 'Expired';
  return 'Active';
}

function adminUserRow(u: HostedAdminUser): string {
  const usage = u.usage;
  const capText = usage.cap > 0 ? fmtInt(usage.cap) : 'Unlimited';
  const roleNext = u.role === 'admin' ? 'subscriber' : 'admin';
  const statusNext = u.status === 'active' ? 'disabled' : 'active';
  return `<tr data-user-row="${u.id}">
    <td><span class="hg-email">${escapeHtml(u.email)}</span>${u.comp_access ? ' <span class="hg-pill">comp</span>' : ''}</td>
    <td>${escapeHtml(u.role)}</td>
    <td><span class="hg-pill${u.status === 'active' ? '' : ' is-danger'}">${escapeHtml(u.status)}</span></td>
    <td>${u.email_verified ? 'Yes' : 'No'}</td>
    <td>${escapeHtml(subscriptionLabel(u.subscription_status))}</td>
    <td class="hg-num">${fmtInt(usage.total_tokens)} / ${capText}</td>
    <td>
      <div class="hg-row-acts">
        <button type="button" class="btn btn-sm" data-hosted-act="admin-user" data-user-id="${u.id}" data-field="role" data-next="${roleNext}">${u.role === 'admin' ? 'Make subscriber' : 'Make admin'}</button>
        <button type="button" class="btn btn-sm" data-hosted-act="admin-user" data-user-id="${u.id}" data-field="status" data-next="${statusNext}">${u.status === 'active' ? 'Disable' : 'Enable'}</button>
        <button type="button" class="btn btn-sm" data-hosted-act="admin-user" data-user-id="${u.id}" data-field="email_verified" data-next="${u.email_verified ? '0' : '1'}">${u.email_verified ? 'Unverify' : 'Verify'}</button>
        <button type="button" class="btn btn-sm" data-hosted-act="admin-user" data-user-id="${u.id}" data-field="comp_access" data-next="${u.comp_access ? '0' : '1'}">${u.comp_access ? 'Remove comp' : 'Grant comp'}</button>
      </div>
    </td>
  </tr>`;
}

function adminInviteRow(invite: HostedInvite): string {
  const status = inviteStatus(invite);
  const active = status === 'Active';
  return `<tr>
    <td>${escapeHtml(invite.email || 'Any email')}</td>
    <td>${escapeHtml(invite.note || '—')}</td>
    <td>${escapeHtml(fmtDate(invite.created_at))}</td>
    <td>${escapeHtml(fmtDate(invite.expires_at))}</td>
    <td><span class="hg-pill${active ? '' : ' is-danger'}">${status}</span></td>
    <td>${active ? `<button type="button" class="btn btn-sm is-danger" data-hosted-act="admin-revoke" data-invite-id="${escapeHtml(invite.id)}">Revoke</button>` : ''}</td>
  </tr>`;
}

function adminResearchCard(status: ResearchStatus | null): string {
  const disabled = !status || !status.enabled || !status.configured;
  const note = disabled
    ? '<p class="hg-key-warn">Web research is disabled on this server. Set <code>PERPLEXITY_ENABLED=1</code> and <code>PERPLEXITY_API_KEY</code> in the deployment environment.</p>'
    : '<p class="hg-hint">Admin research is cached and does not use the subscriber daily quota.</p>';
  return `<section class="hg-card" data-research-console>
      <h2 class="hg-card-label">Research Console</h2>
      <p class="hg-hint">Operator-only external web research for official URL lookup, title blurb drafts and source verification. Every result is <strong>${escapeHtml(EXTERNAL_WEB_LABEL)}</strong> and never corpus evidence.</p>
      ${note}
      <form class="hg-form" data-hosted-form="admin-research" novalidate>
        <label class="hg-field"><span>Task</span>
          <select name="task"${disabled ? ' disabled' : ''}>
            <option value="lookup">Official URL lookup</option>
            <option value="blurb">Title blurb draft</option>
            <option value="verify">Source verification</option>
          </select></label>
        <label class="hg-field"><span>Query</span><input type="text" name="query" maxlength="1000" autocomplete="off" placeholder="e.g. 29 CFR 1910 — official eCFR title page" required${disabled ? ' disabled' : ''}></label>
        <p class="hg-error" role="alert" hidden></p>
        <div class="hg-actions"><button type="submit" class="btn btn-sm"${disabled ? ' disabled' : ''}>${icon('search')} Run research</button></div>
      </form>
      <div class="hg-research-result" data-admin-research-result hidden></div>
    </section>`;
}

function adminHtml(users: Awaited<ReturnType<typeof fetchAdminUsers>>, invites: HostedInvite[],
                   researchStatus: ResearchStatus | null): string {
  const code = state.hostedInviteCode;
  return `<div class="hosted-gate is-account pg">
    ${pageMastheadHtml({
      folioLeftHtml: `<a href="#/">Home</a>${SEP}<span>Administrator</span>`,
      folioRightHtml: `${users.count} account${users.count === 1 ? '' : 's'} — ${escapeHtml(users.month)}`,
      title: 'Subscribers',
      subHtml: `Usage month ${escapeHtml(users.month)} — per-account assistant cap ${users.cap > 0 ? fmtInt(users.cap) + ' tokens' : 'unlimited'} — billing ${users.billing_enabled ? 'on' : 'off'} — invitations ${users.invite_required ? 'required' : 'optional'}.`,
      actionsHtml: `<a class="btn" href="#/account">${icon('external')} My account</a>
        <button type="button" class="btn" data-hosted-act="refresh">${icon('refresh')} Refresh</button>`,
    })}
    <section class="hg-card">
      <h2 class="hg-card-label">Create an invitation</h2>
      <form class="hg-form hg-form-inline" data-hosted-form="admin-invite" novalidate>
        <label class="hg-field"><span>Email (optional)</span><input type="email" name="email" autocomplete="off" placeholder="any email address"></label>
        <label class="hg-field"><span>Note (optional)</span><input type="text" name="note" autocomplete="off" placeholder="e.g. pilot reviewer"></label>
        <label class="hg-field"><span>Expires in</span>
          <select name="days"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option><option value="90">90 days</option></select>
        </label>
        <p class="hg-error" role="alert" hidden></p>
        <div class="hg-actions"><button type="submit" class="btn btn-sm">${icon('plus')} Create invite</button></div>
      </form>
      ${code ? `<div class="hg-codebox">
          <p class="hg-hint">Invitation code (shown once):</p>
          <p class="hg-code" id="hosted-invite-code">${escapeHtml(code)}</p>
          <div class="hg-actions">
            <button type="button" class="btn btn-sm" data-hosted-act="admin-copy-code">${icon('copy')} Copy code</button>
            <button type="button" class="btn btn-sm" data-hosted-act="admin-dismiss-code">Dismiss</button>
          </div>
        </div>` : ''}
    </section>
    <section class="hg-card">
      <h2 class="hg-card-label">Accounts</h2>
      <div class="hg-table-wrap">
        <table class="hg-table">
          <thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Verified</th><th>Subscription</th><th>Assistant usage</th><th>Actions</th></tr></thead>
          <tbody>${users.users.map(adminUserRow).join('')}</tbody>
        </table>
      </div>
    </section>
    ${adminResearchCard(researchStatus)}
    <section class="hg-card">
      <h2 class="hg-card-label">Invitations</h2>
      ${invites.length ? `<div class="hg-table-wrap"><table class="hg-table">
          <thead><tr><th>Email</th><th>Note</th><th>Created</th><th>Expires</th><th>Status</th><th></th></tr></thead>
          <tbody>${invites.map(adminInviteRow).join('')}</tbody>
        </table></div>` : '<p class="hg-hint">No invitations yet.</p>'}
    </section>
  </div>`;
}

export async function renderHostedAdmin(): Promise<void> {
  if (typeof document === 'undefined' || !isHostedAdmin()) return;
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  document.title = 'Subscribers — FRAMEWORK';
  dom.view.innerHTML = '<div class="hosted-gate is-account pg"><div class="loading">Loading subscribers…</div></div>';
  let usersRes: Awaited<ReturnType<typeof fetchAdminUsers>>;
  let invitesRes: { invites: HostedInvite[] };
  let researchStatus: ResearchStatus | null = null;
  try {
    [usersRes, invitesRes, researchStatus] = await Promise.all([
      fetchAdminUsers(),
      fetchAdminInvites(),
      getJSON<ResearchStatus>('/api/research/status').catch(() => null),
    ]);
  } catch (err) {
    dom.view.innerHTML = `<div class="hosted-gate is-account pg"><div class="hg-card">
      <h2 class="hg-card-label">Could not load accounts</h2>
      <p class="hg-error" role="alert">${escapeHtml(errText(err))}</p>
      <div class="hg-actions"><button type="button" class="btn btn-sm" data-hosted-act="refresh">${icon('refresh')} Try again</button></div>
    </div></div>`;
    return;
  }
  if (state.activeRoute !== '/admin' && state.activeRoute !== '/admin/') return;
  const legal = state.hostedSession?.billing?.legal;
  const missingLegal = !legal?.terms || !legal?.privacy;
  const legalWarning = missingLegal
    ? `<div class="hg-card"><h2 class="hg-card-label">Legal pages</h2>
         <p class="hg-error" role="alert">${legal?.terms ? '' : 'TERMS_PATH'}${!legal?.terms && !legal?.privacy ? ' and ' : ''}${legal?.privacy ? '' : 'PRIVACY_PATH'} point at no readable Markdown file. The signup pages link to #/terms and #/privacy, which answer 404 until you supply counsel-reviewed documents (see hosted/legal/*.example.md).</p>
       </div>` : '';
  dom.view.innerHTML = `${legalWarning}${adminHtml(usersRes, invitesRes.invites, researchStatus)}`;
  enterView();
  emit('route:changed', { path: '/admin' });
}

// --- Form submissions (delegated on #view) --------------------------------------------------

function handleHostedSubmit(ev: Event): void {
  const e = ev as SubmitEvent;
  const form = (e.target as Element | null)?.closest<HTMLFormElement>('form[data-hosted-form]');
  if (!form) return;
  const kind = form.dataset.hostedForm;
  if (!kind) return;
  e.preventDefault();
  setFormMessage(form, 'error', '');
  setFormMessage(form, 'ok', '');
  if (kind === 'login') {
    const email = fieldVal(form, 'email').trim();
    const password = fieldVal(form, 'password');
    setFormBusy(form, true);
    void (async () => {
      try {
        await hostedLogin(email, password);
        window.location.hash = '#/';
        window.location.reload();
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'signup') {
    const email = fieldVal(form, 'email').trim();
    const password = fieldVal(form, 'password');
    const invite = fieldVal(form, 'invite_code').trim();
    const acceptTerms = (form.querySelector<HTMLInputElement>('input[name="accept_terms"]')?.checked) ?? false;
    setFormBusy(form, true);
    void (async () => {
      try {
        const res = await hostedSignup(email, password, invite || undefined, acceptTerms);
        window.location.hash = res.authenticated && res.entitlement?.entitled ? '#/' : '#/account';
        window.location.reload();
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'forgot') {
    const email = fieldVal(form, 'email').trim();
    setFormBusy(form, true);
    void (async () => {
      try {
        const res = await hostedRequestReset(email);
        setFormMessage(form, 'ok', res.message);
        setFormBusy(form, false);
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'reset') {
    const token = fieldVal(form, 'token');
    const password = fieldVal(form, 'new_password');
    setFormBusy(form, true);
    void (async () => {
      try {
        await hostedReset(token, password);
        window.location.hash = '#/';
        window.location.reload();
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'byok-key') {
    const provider = form.dataset.provider || '';
    const input = form.elements.namedItem('key');
    let raw = input instanceof HTMLInputElement ? input.value.trim() : '';
    if (input instanceof HTMLInputElement) input.value = '';
    if (!raw) {
      setFormMessage(form, 'error', 'Paste an API key first.');
      return;
    }
    setFormBusy(form, true);
    void (async () => {
      try {
        await saveAccountKey(provider, raw);
        raw = '';
        showToast('API key saved');
        if (state.activeRoute === '/account' || state.activeRoute === '/account/') {
          void renderHostedAccount(new URLSearchParams());
        }
      } catch (err) {
        raw = '';
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'change-password') {
    const current = fieldVal(form, 'current_password');
    const next = fieldVal(form, 'new_password');
    setFormBusy(form, true);
    void (async () => {
      try {
        const res = await hostedChangePassword(current, next);
        form.reset();
        setFormMessage(form, 'ok', res.message);
        showToast('Password updated');
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
      }
      setFormBusy(form, false);
    })();
  } else if (kind === 'delete-account') {
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (form.dataset.armed !== '1') {
      form.dataset.armed = '1';
      if (btn) btn.classList.add('is-armed');
      setFormMessage(form, 'error', 'Click Delete account again to confirm this permanent deletion.');
      return;
    }
    const password = fieldVal(form, 'password');
    setFormBusy(form, true);
    void (async () => {
      try {
        await hostedDeleteAccount(password);
        window.location.hash = '#/login';
        window.location.reload();
      } catch (err) {
        form.dataset.armed = '';
        if (btn) btn.classList.remove('is-armed');
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'admin-research') {
    const task = fieldVal(form, 'task') || 'lookup';
    const query = fieldVal(form, 'query').trim();
    if (!query) {
      setFormMessage(form, 'error', 'Enter a research query.');
      return;
    }
    setFormBusy(form, true);
    void (async () => {
      try {
        const result = await runAdminResearch(query, task);
        const box = document.querySelector<HTMLElement>('[data-admin-research-result]');
        if (box) {
          box.hidden = false;
          box.innerHTML = externalWebResultHtml(result);
        }
        setFormBusy(form, false);
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  } else if (kind === 'admin-invite') {
    const email = fieldVal(form, 'email').trim();
    const note = fieldVal(form, 'note').trim();
    const days = parseInt(fieldVal(form, 'days'), 10) || 14;
    setFormBusy(form, true);
    void (async () => {
      try {
        const res = await createAdminInvite({ email, note, days });
        state.hostedInviteCode = res.code;
        await renderHostedAdmin();
      } catch (err) {
        setFormMessage(form, 'error', errText(err));
        setFormBusy(form, false);
      }
    })();
  }
}

// --- Click actions (delegated on #view) -----------------------------------------------------

function handleHostedClick(ev: Event): void {
  const btn = (ev.target as Element | null)?.closest<HTMLElement>('[data-hosted-act]');
  if (!btn) return;
  const act = btn.dataset.hostedAct || '';
  if (act === 'signout') {
    btn.setAttribute('aria-busy', 'true');
    void (async () => {
      try {
        await hostedLogout();
      } catch {
        /* a signed-out session still lands on the sign-in screen */
      }
      window.location.hash = '#/login';
      window.location.reload();
    })();
  } else if (act === 'refresh') {
    if (state.activeRoute === '/admin' || state.activeRoute === '/admin/') void renderHostedAdmin();
    else void renderHostedAccount(new URLSearchParams());
  } else if (act === 'resend-verify') {
    const el = btn as HTMLButtonElement;
    el.disabled = true;
    void (async () => {
      try {
        const res = await hostedResendVerification();
        showToast(res.message, 5000);
      } catch (err) {
        showToast(errText(err), 5000);
      }
      el.disabled = false;
    })();
  } else if (act === 'byok-delete') {
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.classList.add('is-armed');
      btn.textContent = 'Click again to remove';
      return;
    }
    const provider = btn.dataset.provider || '';
    btn.setAttribute('aria-busy', 'true');
    void (async () => {
      try {
        await deleteAccountKey(provider);
        showToast('API key removed');
        if (state.activeRoute === '/account' || state.activeRoute === '/account/') {
          void renderHostedAccount(new URLSearchParams());
        }
      } catch (err) {
        btn.removeAttribute('aria-busy');
        btn.dataset.armed = '';
        btn.classList.remove('is-armed');
        showToast(errText(err), 5000);
      }
    })();
  } else if (act === 'checkout') {
    const el = btn as HTMLButtonElement;
    el.disabled = true;
    void (async () => {
      try {
        const res = await startCheckout();
        window.location.assign(res.url);
      } catch (err) {
        showToast(errText(err), 6000);
        el.disabled = false;
      }
    })();
  } else if (act === 'portal') {
    const el = btn as HTMLButtonElement;
    el.disabled = true;
    void (async () => {
      try {
        const res = await openBillingPortal();
        window.location.assign(res.url);
      } catch (err) {
        showToast(errText(err), 6000);
        el.disabled = false;
      }
    })();
  } else if (act === 'continue-app') {
    window.location.hash = '#/';
    window.location.reload();
  } else if (act === 'admin-user') {
    const id = parseInt(btn.dataset.userId || '0', 10);
    const field = btn.dataset.field || '';
    const next = btn.dataset.next || '';
    if (!id || !field) return;
    const patch: { role?: string; status?: string; email_verified?: boolean; comp_access?: boolean } = {};
    if (field === 'role') patch.role = next;
    else if (field === 'status') patch.status = next;
    else if (field === 'email_verified') patch.email_verified = next === '1';
    else if (field === 'comp_access') patch.comp_access = next === '1';
    else return;
    btn.setAttribute('aria-busy', 'true');
    void (async () => {
      try {
        await patchAdminUser(id, patch);
        showToast('Account updated');
        await renderHostedAdmin();
      } catch (err) {
        showToast(errText(err), 6000);
        btn.removeAttribute('aria-busy');
      }
    })();
  } else if (act === 'admin-revoke') {
    const id = btn.dataset.inviteId || '';
    if (!id) return;
    btn.setAttribute('aria-busy', 'true');
    void (async () => {
      try {
        await revokeAdminInvite(id);
        showToast('Invitation revoked');
        await renderHostedAdmin();
      } catch (err) {
        showToast(errText(err), 6000);
        btn.removeAttribute('aria-busy');
      }
    })();
  } else if (act === 'admin-copy-code') {
    const code = state.hostedInviteCode || '';
    if (!code) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(() => showToast('Invitation code copied')).catch(() => showToast(code, 6000));
    } else {
      showToast(code, 6000);
    }
  } else if (act === 'admin-dismiss-code') {
    state.hostedInviteCode = null;
    void renderHostedAdmin();
  }
}

onView('submit', handleHostedSubmit);
onView('click', handleHostedClick);

// Kept for type-only narrowing in tests and callers that want the current account.
export function hostedAccountFromSession(): HostedUser | null {
  const session = state.hostedSession;
  if (!session?.authenticated || !session.user) return null;
  return session.user;
}

// ApiError is re-exported so callers can narrow hosted error codes without a deep import.
export { ApiError };
