/* Upload / edit a PDF resource (bloggers → pending review, admins → published) */
import { supabase } from '../lib/supabase.js';
import { escapeHtml } from '../lib/format.js';
import { uploadPdf, formatBytes } from '../lib/content.js';
import { toast, withBusy, friendlyError } from '../lib/ui.js';

export function renderResourceForm({ mount: container, resource = null, mode = 'author', onDone }) {
  const mount = document.createElement('div');
  container.replaceChildren(mount);
  const isAdmin = mode === 'admin';

  mount.innerHTML = `
    <div class="dash__panel-head">
      <h2>${resource ? 'Edit resource' : 'Add a resource'}</h2>
      <button type="button" class="btn btn--outline btn--sm" data-act="cancel">← Back</button>
    </div>
    ${!isAdmin ? '<div class="auth-card__notice">Resources you submit are reviewed by an admin before they appear on the Resources page.</div>' : ''}
    ${resource?.status === 'declined' && resource.decline_reason ? `<div class="auth-card__notice"><strong>Admin feedback:</strong> ${escapeHtml(resource.decline_reason)}</div>` : ''}
    <form class="card" id="resForm" novalidate>
      <div class="form-group">
        <label for="resTitle">Title *</label>
        <input id="resTitle" maxlength="150" required value="${escapeHtml(resource?.title || '')}" />
      </div>
      <div class="form-group">
        <label for="resDesc">Description</label>
        <textarea id="resDesc" rows="3" maxlength="600" placeholder="What is this resource and who is it for?">${escapeHtml(resource?.description || '')}</textarea>
      </div>
      <div class="form-group">
        <label for="resFile">PDF file ${resource ? '(leave empty to keep the current file)' : '*'}</label>
        <input id="resFile" type="file" accept="application/pdf,.pdf" ${resource ? '' : 'required'} />
        <p class="form-hint">PDF only, up to 20 MB.${resource?.file_size ? ` Current file: ${formatBytes(resource.file_size)}.` : ''}</p>
      </div>
      <p class="form-status" id="resStatus"></p>
      <div class="editor__actions">
        <button type="submit" class="btn btn--primary btn--sm">${isAdmin ? (resource ? 'Save changes' : 'Publish resource') : (resource ? 'Resubmit for review' : 'Submit for review')}</button>
      </div>
    </form>`;

  mount.querySelector('[data-act="cancel"]').addEventListener('click', () => onDone?.());

  const form = mount.querySelector('#resForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const statusEl = mount.querySelector('#resStatus');
    const fail = (msg) => { statusEl.textContent = msg; statusEl.className = 'form-status form-status--error'; };
    const title = mount.querySelector('#resTitle').value.trim();
    const description = mount.querySelector('#resDesc').value.trim();
    const file = mount.querySelector('#resFile').files[0];
    if (!title) return fail('Please add a title.');
    if (!resource && !file) return fail('Please choose a PDF file.');

    await withBusy(form.querySelector('button[type="submit"]'), 'Uploading…', async () => {
      try {
        const row = { title, description };
        if (file) {
          row.file_path = await uploadPdf(file, title);
          row.file_size = file.size;
        }
        let error;
        if (resource) {
          ({ error } = await supabase.from('resources').update(row).eq('id', resource.id));
          if (!error && file && resource.file_path) {
            await supabase.storage.from('resources').remove([resource.file_path]);
          }
        } else {
          if (isAdmin) row.status = 'published';
          ({ error } = await supabase.from('resources').insert(row));
        }
        if (error) throw error;
        toast(isAdmin ? 'Resource saved.' : 'Resource submitted for review.');
        onDone?.();
      } catch (err) {
        fail(friendlyError(err));
      }
    });
  });
}
