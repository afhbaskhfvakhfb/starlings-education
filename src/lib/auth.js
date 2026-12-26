/* Session, profile and account-switching helpers */
import { supabase, isConfigured } from './supabase.js';
import { createAccountsStore } from './accounts-store.js';

export const accounts = createAccountsStore(window.localStorage);

let profileCache = null;
let profilePromise = null;

// Keep saved accounts' tokens fresh so switching back always works.
if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (session && ['SIGNED_IN', 'TOKEN_REFRESHED', 'INITIAL_SESSION', 'USER_UPDATED'].includes(event)) {
      accounts.save(session);
    }
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') {
      profileCache = null;
      profilePromise = null;
    }
  });
}

export async function getSession() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function getProfile({ fresh = false } = {}) {
  if (!supabase) return null;
  if (fresh) { profileCache = null; profilePromise = null; }
  if (profileCache) return profileCache;
  if (!profilePromise) {
    profilePromise = (async () => {
      const session = await getSession();
      if (!session) return null;
      const { data, error } = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
      if (error) { console.error(error); return null; }
      profileCache = data;
      if (data) accounts.updateProfile(data.id, { name: data.full_name, avatar: data.avatar_url });
      return data;
    })();
  }
  return profilePromise;
}

export const isAdmin = (p) => Boolean(p && p.role === 'admin' && !p.suspended);
export const canWrite = (p) =>
  Boolean(p && !p.suspended && (p.role === 'admin' || (p.role === 'blogger' && p.blogger_status === 'approved')));

export function loginUrl(next = window.location.pathname.replace(/^\//, '') + window.location.search + window.location.hash) {
  return `login.html?next=${encodeURIComponent(next || 'account.html')}`;
}

/** Safe redirect target from ?next= (same-site relative paths only). */
export function nextUrl(fallback = 'account.html') {
  const next = new URLSearchParams(window.location.search).get('next');
  // Only allow plain relative paths: no scheme (javascript:, https:), no protocol-relative //, no backslashes.
  if (!next || /^[a-z][a-z0-9+.-]*:/i.test(next) || next.startsWith('//') || next.includes('\\')) return fallback;
  return next;
}

/**
 * Ensures a logged-in user (optionally an admin). Redirects to login otherwise.
 * Resolves to { session, profile } or never resolves (while redirecting).
 */
export async function requireUser({ admin = false } = {}) {
  const session = await getSession();
  if (!session) {
    window.location.replace(loginUrl());
    return new Promise(() => {});
  }
  const profile = await getProfile();
  if (admin && !isAdmin(profile)) {
    window.location.replace('account.html');
    return new Promise(() => {});
  }
  return { session, profile };
}

/** Log out the active account only (other saved accounts stay available). */
export async function logout() {
  const session = await getSession();
  if (session) accounts.remove(session.user.id);
  await supabase.auth.signOut({ scope: 'local' });
  const next = accounts.list()[0];
  if (next) {
    const ok = await switchAccount(next.id);
    if (ok) return;
  }
  window.location.href = 'index.html';
}

/** Switch the active session to another saved account. */
export async function switchAccount(id) {
  const acc = accounts.get(id);
  if (!acc) return false;
  const { error } = await supabase.auth.setSession({
    access_token: acc.access_token,
    refresh_token: acc.refresh_token,
  });
  if (error) {
    accounts.remove(id);
    alert(`Your session for ${acc.email} has expired. Please log in again.`);
    window.location.href = `login.html?email=${encodeURIComponent(acc.email)}`;
    return false;
  }
  window.location.reload();
  return true;
}

/** Keep the current account saved, then go to login to add another. */
export async function addAccount() {
  const session = await getSession();
  if (session) accounts.save(session);
  await supabase.auth.signOut({ scope: 'local' });
  window.location.href = 'login.html?add=1';
}

export { supabase, isConfigured };
