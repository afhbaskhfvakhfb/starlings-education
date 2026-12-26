/* Used by both signup.html (visitor) and signup-blogger.html (blogger application) */
import { supabase, isConfigured, getSession } from '../lib/auth.js';
import { $, showFormMessage, friendlyError, withBusy, notConfiguredHtml } from '../lib/ui.js';
import { escapeHtml } from '../lib/format.js';

const card = $('#authCard');
const form = $('#signupForm');
const isBlogger = form?.dataset.blogger === 'true';

async function init() {
  if (!isConfigured) { card.innerHTML = notConfiguredHtml(); return; }

  const session = await getSession();
  if (session) {
    $('#loginNotice').hidden = false;
    $('#loginNotice').innerHTML = isBlogger
      ? 'You are already logged in. You can apply to become a blogger from <a href="account.html">your account page</a>.'
      : 'You are already logged in. <a href="account.html">Go to your account</a>.';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#signupStatus');
    showFormMessage(status, '');

    const password = $('#signupPassword').value;
    if (password.length < 8) return showFormMessage(status, 'Your password must be at least 8 characters.');
    if (password !== $('#signupPassword2').value) return showFormMessage(status, 'The two passwords do not match.');
    if (!$('#signupTerms').checked) return showFormMessage(status, 'Please accept the Terms & Conditions and Privacy Policy.');

    const email = $('#signupEmail').value.trim();
    const data = { full_name: $('#signupName').value.trim() };
    if (isBlogger) {
      data.wants_blogger = true;
      data.bio = $('#signupBio').value.trim();
      const why = $('#signupWhy').value.trim();
      const sample = $('#signupSample').value.trim();
      data.application = sample ? `${why}\n\nWriting sample / portfolio: ${sample}` : why;
    }

    const btn = form.querySelector('button[type="submit"]');
    await withBusy(btn, 'Creating account…', async () => {
      const { data: res, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data, emailRedirectTo: `${window.location.origin}/login.html?verified=1` },
      });
      if (error) return showFormMessage(status, friendlyError(error));
      // Supabase returns a user with no identities when the email is already registered.
      if (res.user && Array.isArray(res.user.identities) && res.user.identities.length === 0) {
        return showFormMessage(status, 'An account with this email already exists. Try logging in instead.');
      }
      card.innerHTML = `
        <div class="auth-card__success">
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#800020" stroke-width="1.6"><path d="M4 4h16v16H4z" opacity=".15" fill="#800020" stroke="none"/><path d="M22 6l-10 7L2 6"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg>
          <h1>Check your email</h1>
          <p>We sent a verification link to <strong>${escapeHtml(email)}</strong>. Click it to activate your account.</p>
          ${isBlogger ? '<p class="auth-card__notice">Once your email is verified, our team will review your blogger application. We\'ll notify you by email as soon as it\'s approved.</p>' : ''}
          <p class="muted">Didn't get it? Check your spam folder, or <a href="login.html?email=${encodeURIComponent(email)}">log in</a> to resend it.</p>
        </div>`;
    });
  });
}

init();
