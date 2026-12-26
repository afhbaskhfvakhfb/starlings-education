import { supabase, isConfigured, getSession, nextUrl, accounts } from '../lib/auth.js';
import { $, showFormMessage, friendlyError, withBusy, notConfiguredHtml } from '../lib/ui.js';

const params = new URLSearchParams(window.location.search);
const card = $('#authCard');

async function init() {
  if (!isConfigured) { card.innerHTML = notConfiguredHtml(); return; }

  const notice = $('#loginNotice');
  const session = await getSession();

  if (params.get('verified') && session) {
    notice.hidden = false;
    notice.textContent = 'Your email is verified — welcome to Starlings Education! Redirecting to your account…';
    setTimeout(() => window.location.replace('account.html'), 1500);
    return;
  }
  if (session && !params.get('add')) {
    window.location.replace(nextUrl());
    return;
  }
  if (params.get('add')) {
    notice.hidden = false;
    notice.textContent = accounts.list().length
      ? 'Log in to another account. Your other accounts stay signed in — switch between them from the account menu.'
      : 'Log in to add another account.';
  }
  if (params.get('email')) $('#loginEmail').value = params.get('email');

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginStatus');
    showFormMessage(status, '');
    const btn = e.submitter || $('#loginForm button[type="submit"]');
    await withBusy(btn, 'Logging in…', async () => {
      const { error } = await supabase.auth.signInWithPassword({
        email: $('#loginEmail').value.trim(),
        password: $('#loginPassword').value,
      });
      if (error) {
        showFormMessage(status, friendlyError(error));
        if (/not confirmed/i.test(error.message)) $('#resendWrap').hidden = false;
        return;
      }
      window.location.replace(nextUrl());
    });
  });

  $('#resendBtn').addEventListener('click', async () => {
    const email = $('#loginEmail').value.trim();
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: `${window.location.origin}/login.html?verified=1` },
    });
    showFormMessage($('#loginStatus'), error ? friendlyError(error) : `Verification email sent to ${email}.`, error ? 'error' : 'success');
  });

  // Forgot password
  $('#forgotLink').addEventListener('click', (e) => {
    e.preventDefault();
    $('#loginForm').hidden = true;
    $('#forgotForm').hidden = false;
    $('#forgotEmail').value = $('#loginEmail').value;
    $('#authTitle').textContent = 'Reset your password';
    $('#authSubtitle').textContent = "Enter your email and we'll send you a link to choose a new password.";
  });
  $('#backToLogin').addEventListener('click', (e) => {
    e.preventDefault();
    $('#forgotForm').hidden = true;
    $('#loginForm').hidden = false;
    $('#authTitle').textContent = 'Welcome back';
    $('#authSubtitle').textContent = 'Log in to your Starlings Education account.';
  });
  $('#forgotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#forgotForm button[type="submit"]');
    await withBusy(btn, 'Sending…', async () => {
      const { error } = await supabase.auth.resetPasswordForEmail($('#forgotEmail').value.trim(), {
        redirectTo: `${window.location.origin}/reset-password.html`,
      });
      showFormMessage(
        $('#forgotStatus'),
        error ? friendlyError(error) : 'If an account exists for that email, a reset link is on its way. Check your inbox (and spam folder).',
        error ? 'error' : 'success'
      );
    });
  });
}

init();
