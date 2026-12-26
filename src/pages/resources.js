import { supabase, isConfigured, getSession, getProfile, loginUrl } from '../lib/auth.js';
import { escapeHtml, formatDate } from '../lib/format.js';
import { $, toast, friendlyError, withBusy } from '../lib/ui.js';
import { downloadResource, formatBytes } from '../lib/content.js';

const grid = $('#resourceGrid');
const PDF_ICON = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/><text x="7" y="18" font-size="6" fill="currentColor" stroke="none" font-family="Arial" font-weight="700">PDF</text></svg>';

async function init() {
  if (!isConfigured) {
    grid.outerHTML = '<div class="empty-state"><h3>Resources are coming soon</h3><p>Free downloadable PDFs for families will appear here shortly.</p></div>';
    return;
  }

  const session = await getSession();
  const profile = session ? await getProfile() : null;
  const banner = $('#resourceBanner');
  if (!session) {
    banner.hidden = false;
    banner.innerHTML = `Resources are free to download for members. <a href="signup.html?next=resources.html">Create a free account</a> or <a href="${loginUrl()}">log in</a> to download.`;
  } else if (profile?.suspended) {
    banner.hidden = false;
    banner.textContent = 'Your account is suspended, so downloads are disabled. Please contact us if you think this is a mistake.';
  }

  const { data, error } = await supabase
    .from('resources')
    .select('id, title, description, file_size, published_at, download_count')
    .eq('status', 'published')
    .order('published_at', { ascending: false });

  if (error) { grid.innerHTML = '<div class="empty-state"><p>Could not load resources. Please refresh.</p></div>'; return; }
  if (!data.length) { grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><h3>No resources yet</h3><p>Check back soon!</p></div>'; return; }

  grid.innerHTML = data.map((r) => `
    <div class="resource-card">
      <div class="resource-card__icon">${PDF_ICON}</div>
      <div class="resource-card__body">
        <h3>${escapeHtml(r.title)}</h3>
        ${r.description ? `<p>${escapeHtml(r.description)}</p>` : ''}
        <div class="resource-card__foot">
          <span class="muted">PDF${r.file_size ? ` · ${formatBytes(r.file_size)}` : ''} · ${formatDate(r.published_at)}</span>
          <button type="button" class="btn btn--primary btn--sm" data-id="${r.id}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>
            Download
          </button>
        </div>
      </div>
    </div>`).join('');

  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-id]');
    if (!btn) return;
    if (!session) { window.location.href = loginUrl(); return; }
    const r = data.find((x) => x.id === btn.dataset.id);
    await withBusy(btn, 'Preparing…', async () => {
      try { await downloadResource(r); } catch (err) { toast(friendlyError(err), 'error'); }
    });
  });
}

init();
