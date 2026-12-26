/* Small DOM/UI helpers shared by the new pages */
import { escapeHtml } from './format.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function toast(message, type = 'success') {
  let wrap = $('.toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => el.classList.add('toast--hide'), 3800);
  setTimeout(() => el.remove(), 4300);
}

/** Modal dialog. Returns a promise resolving to the input text (prompt mode), true (confirm) or null (cancel). */
export function dialog({ title, message = '', confirmText = 'Confirm', danger = false, input = null }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <h3 id="modalTitle">${escapeHtml(title)}</h3>
        ${message ? `<p>${escapeHtml(message)}</p>` : ''}
        ${input ? `<div class="form-group"><label for="modalInput">${escapeHtml(input.label)}</label>
          <textarea id="modalInput" rows="3" placeholder="${escapeHtml(input.placeholder || '')}"></textarea></div>` : ''}
        <div class="modal__actions">
          <button type="button" class="btn btn--outline btn--sm" data-act="cancel">Cancel</button>
          <button type="button" class="btn btn--sm ${danger ? 'btn--danger' : 'btn--primary'}" data-act="ok">${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const field = $('#modalInput', overlay);
    (field || $('[data-act="ok"]', overlay)).focus();

    function close(value) {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(value);
    }
    function onKey(e) { if (e.key === 'Escape') close(null); }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(null);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'cancel') close(null);
      if (act === 'ok') {
        if (input) {
          const v = field.value.trim();
          if (input.required && !v) { field.focus(); field.classList.add('is-invalid'); return; }
          close(v);
        } else close(true);
      }
    });
  });
}

export const confirmDialog = (opts) => dialog(opts).then(Boolean);
export const promptDialog = (opts) => dialog({ ...opts, input: opts.input || { label: 'Details' } });

/** Disable a button and show a busy label while an async action runs. */
export async function withBusy(button, label, fn) {
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = label;
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

export function showFormMessage(el, message, type = 'error') {
  if (!el) return;
  el.textContent = message;
  el.className = `form-status form-status--${type}`;
}

export function notConfiguredHtml() {
  return `<div class="empty-state">
    <h3>Accounts are coming soon</h3>
    <p>This part of the site is being set up. Please check back shortly, or contact us on
    <a href="https://wa.me/923329991061" target="_blank" rel="noopener">WhatsApp</a>.</p>
  </div>`;
}

/** Friendlier wording for common Supabase auth errors. */
export function friendlyError(error) {
  const msg = (error && (error.message || error.error_description)) || String(error || 'Something went wrong');
  if (/invalid login credentials/i.test(msg)) return 'Incorrect email or password.';
  if (/email not confirmed/i.test(msg)) return 'Please verify your email first — check your inbox for the verification link.';
  if (/user already registered/i.test(msg)) return 'An account with this email already exists. Try logging in instead.';
  if (/password should be at least/i.test(msg)) return 'Your password must be at least 8 characters.';
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Please wait a minute and try again.';
  if (/row-level security|permission denied/i.test(msg)) return "You don't have permission to do that.";
  return msg;
}
