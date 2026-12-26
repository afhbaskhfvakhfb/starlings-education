/* Article editor (rich text) used by bloggers (account page) and admins (admin page) */
import Quill from 'quill';
import 'quill/dist/quill.snow.css';
import { supabase } from '../lib/supabase.js';
import { escapeHtml } from '../lib/format.js';
import { loadCategories, uploadImage, makeSlug, parseTags, sanitizeHtml, REVISION_FIELDS } from '../lib/content.js';
import { toast, withBusy, friendlyError, confirmDialog } from '../lib/ui.js';

const TOOLBAR = [
  [{ header: [2, 3, false] }],
  ['bold', 'italic', 'underline', 'strike'],
  [{ list: 'ordered' }, { list: 'bullet' }],
  ['blockquote', 'link', 'image'],
  [{ align: [] }],
  ['clean'],
];

/**
 * Render the editor into `mount`.
 * @param {object} opts
 * @param {HTMLElement} opts.mount
 * @param {object|null} opts.article  existing article row (with content) or null for new
 * @param {'author'|'admin'} opts.mode
 * @param {Function} opts.onDone  called after a successful save/submit or cancel
 */
export async function renderArticleEditor({ mount: container, article = null, mode = 'author', onDone }) {
  // Fresh element per render so event listeners never stack up.
  const mount = document.createElement('div');
  container.replaceChildren(mount);
  const categories = await loadCategories();
  const isAdmin = mode === 'admin';
  const isPublished = article?.status === 'published';
  const editingRevision = !isAdmin && isPublished;
  // Bloggers editing a live article work on the pending revision (if any) or a copy of the live version.
  const src = editingRevision && article.pending_revision ? { ...article, ...article.pending_revision } : (article || {});

  let coverUrl = src.cover_image_url || '';

  mount.innerHTML = `
    <div class="dash__panel-head">
      <h2>${article ? 'Edit article' : 'New article'}</h2>
      <button type="button" class="btn btn--outline btn--sm" data-act="cancel">← Back</button>
    </div>
    ${editingRevision ? `<div class="auth-card__notice">This article is live. Your changes will be sent to an admin for review — the current version stays published until they're approved.${article.pending_revision ? ' <strong>You already have changes waiting for review; saving will replace them.</strong>' : ''}</div>` : ''}
    ${article?.status === 'declined' && article.decline_reason ? `<div class="auth-card__notice"><strong>Admin feedback:</strong> ${escapeHtml(article.decline_reason)}</div>` : ''}
    <form class="card editor" id="articleForm" novalidate>
      <div class="form-group">
        <label for="artTitle">Title *</label>
        <input id="artTitle" maxlength="150" required value="${escapeHtml(src.title || '')}" />
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label for="artCategory">Category</label>
          <select id="artCategory">
            <option value="">— None —</option>
            ${categories.map((c) => `<option value="${c.id}" ${c.id === src.category_id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="artTags">Tags</label>
          <input id="artTags" placeholder="e.g. reading, grade 5, tips" value="${escapeHtml((src.tags || []).join(', '))}" />
          <p class="form-hint">Separate with commas (up to 8).</p>
        </div>
      </div>
      <div class="form-group">
        <label for="artExcerpt">Short summary</label>
        <textarea id="artExcerpt" maxlength="300" rows="2" placeholder="One or two sentences shown on the blog page">${escapeHtml(src.excerpt || '')}</textarea>
      </div>
      <div class="form-group">
        <label for="artCover">Cover image</label>
        <input id="artCover" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
        <div id="coverWrap">${coverUrl ? `<img class="cover-preview" src="${escapeHtml(coverUrl)}" alt="" /><button type="button" class="link-btn" data-act="remove-cover">Remove cover</button>` : ''}</div>
      </div>
      <div class="form-group">
        <label>Article *</label>
        <div id="artContent"></div>
      </div>
      <p class="form-status" id="artStatus"></p>
      <div class="editor__actions" id="artActions"></div>
    </form>`;

  const quill = new Quill(mount.querySelector('#artContent'), {
    theme: 'snow',
    placeholder: 'Write your article here…',
    modules: { toolbar: TOOLBAR },
  });
  if (src.content) quill.clipboard.dangerouslyPasteHTML(sanitizeHtml(src.content));

  quill.getModule('toolbar').addHandler('image', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        toast('Uploading image…');
        const url = await uploadImage(file);
        const range = quill.getSelection(true);
        quill.insertEmbed(range ? range.index : quill.getLength(), 'image', url, 'user');
      } catch (err) {
        toast(friendlyError(err), 'error');
      }
    };
    input.click();
  });

  const coverWrap = mount.querySelector('#coverWrap');
  mount.querySelector('#artCover').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      coverWrap.innerHTML = '<p class="muted">Uploading…</p>';
      coverUrl = await uploadImage(file);
      coverWrap.innerHTML = `<img class="cover-preview" src="${escapeHtml(coverUrl)}" alt="" /><button type="button" class="link-btn" data-act="remove-cover">Remove cover</button>`;
    } catch (err) {
      coverWrap.innerHTML = '';
      toast(friendlyError(err), 'error');
    }
  });

  // Which buttons to show
  const actions = [];
  if (isAdmin) {
    actions.push(['save', 'Save changes', 'btn--outline']);
    if (!isPublished) actions.push(['publish', article ? 'Save & publish' : 'Publish now', 'btn--primary']);
  } else if (editingRevision) {
    actions.push(['revision', 'Submit changes for review', 'btn--primary']);
  } else if (article?.status === 'pending') {
    actions.push(['draft', 'Move back to drafts', 'btn--outline']);
    actions.push(['pending', 'Save (stays in review)', 'btn--primary']);
  } else {
    actions.push(['draft', 'Save draft', 'btn--outline']);
    actions.push(['pending', 'Submit for review', 'btn--primary']);
  }
  mount.querySelector('#artActions').innerHTML = actions
    .map(([act, label, cls]) => `<button type="submit" class="btn btn--sm ${cls}" data-submit="${act}">${label}</button>`)
    .join('');

  mount.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'remove-cover') { coverUrl = ''; coverWrap.innerHTML = ''; }
    if (act === 'cancel') {
      if (await confirmDialog({ title: 'Leave the editor?', message: 'Unsaved changes will be lost.', confirmText: 'Leave' })) onDone?.();
    }
  });

  const form = mount.querySelector('#articleForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    const intent = btn?.dataset.submit || 'draft';
    const statusEl = mount.querySelector('#artStatus');
    statusEl.textContent = '';

    const fields = {
      title: mount.querySelector('#artTitle').value.trim(),
      excerpt: mount.querySelector('#artExcerpt').value.trim(),
      category_id: mount.querySelector('#artCategory').value || null,
      tags: parseTags(mount.querySelector('#artTags').value),
      cover_image_url: coverUrl || null,
      content: sanitizeHtml(quill.root.innerHTML),
    };
    const textLength = quill.getText().trim().length;
    if (!fields.title) { statusEl.textContent = 'Please add a title.'; statusEl.className = 'form-status form-status--error'; return; }
    if (intent !== 'draft' && textLength < 50) {
      statusEl.textContent = 'Your article is very short — please write at least a few sentences before submitting.';
      statusEl.className = 'form-status form-status--error';
      return;
    }
    if (!fields.excerpt) fields.excerpt = quill.getText().trim().slice(0, 200);

    await withBusy(btn, 'Saving…', async () => {
      let error;
      if (intent === 'revision') {
        const revision = Object.fromEntries(REVISION_FIELDS.map((k) => [k, fields[k]]));
        ({ error } = await supabase.from('articles').update({ pending_revision: revision }).eq('id', article.id));
      } else {
        const row = { ...fields };
        if (isAdmin) {
          if (intent === 'publish') row.status = 'published';
          else if (!article) row.status = 'draft';
        } else {
          row.status = intent === 'pending' ? 'pending' : 'draft';
        }
        if (article) {
          ({ error } = await supabase.from('articles').update(row).eq('id', article.id));
        } else {
          row.slug = makeSlug(fields.title);
          ({ error } = await supabase.from('articles').insert(row));
        }
      }
      if (error) {
        statusEl.textContent = friendlyError(error);
        statusEl.className = 'form-status form-status--error';
        return;
      }
      const messages = {
        draft: 'Draft saved.',
        pending: 'Submitted for review — we\'ll notify you once an admin has looked at it.',
        revision: 'Changes submitted for review.',
        save: 'Changes saved.',
        publish: 'Article published.',
      };
      toast(messages[intent]);
      onDone?.();
    });
  });
}
