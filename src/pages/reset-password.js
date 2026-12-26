import { supabase, isConfigured, getSession } from '../lib/auth.js';
import { $, showFormMessage, friendlyError, withBusy, notConfiguredHtml } from '../lib/ui.js';

const card = $('#authCard');

async function init() {
  if (!isConfigured) { card.innerHTML = notConfiguredHtml(); return; }

  // The reset link logs the user in with a recovery session (handled by supabase-js from the URL).
  let ready = Boolean(await getSession());
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' || session) {
      ready = true;
      $('#resetInvalid').hidden = true;
      $('#resetForm').hidden = false;
    }
  });

  setTimeout(() => {
    if (!ready) { $('#resetForm').hidden = true; $('#resetInvalid').hidden = false; }
  }, 1500);

  $('#resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#resetStatus');
    const pw = $('#resetPassword').value;
    if (pw.length < 8) return showFormMessage(status, 'Your password must be at least 8 characters.');
    if (pw !== $('#resetPassword2').value) return showFormMessage(status, 'The two passwords do not match.');
    await withBusy($('#resetForm button[type="submit"]'), 'Saving…', async () => {
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) return showFormMessage(status, friendlyError(error));
      showFormMessage(status, 'Password updated! Taking you to your account…', 'success');
      setTimeout(() => window.location.replace('account.html'), 1200);
    });
  });
}

init();
