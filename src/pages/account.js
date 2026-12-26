import { supabase, isConfigured, requireUser, getProfile, canWrite, isAdmin, accounts, switchAccount, addAccount } from '../lib/auth.js';
import { escapeHtml, formatDate, statusLabel, initials } from '../lib/format.js';
import { $, $$, toast, confirmDialog, promptDialog, withBusy, friendlyError, showFormMessage, notConfiguredHtml } from '../lib/ui.js';
import { ARTICLE_LIST_FIELDS, uploadImage, previewResourceUrl, formatBytes } from '../lib/content.js';
import { renderArticleEditor } from '../components/article-editor.js';
import { renderResourceForm } from '../components/resource-form.js';

const root = $('#accountRoot');
let session;
let profile;

const TABS = [
  { id: 'profile', label: 'Profile & security', show: () => true },
  { id: 'articles', label: 'My articles', show: () => canWrite(profile) },
  { id: 'resources', label: 'My resources', show: () => canWrite(profile) },
  { id: 'blogger', label: 'Become a blogger', show: () => !isAdmin(profile) && profile.blogger_status !== 'approved' },
  { id: 'notifications', label: 'Notifications', show: () => true },
  { id: 'switch', label: 'Switch account', show: () => true },
  { id: 'delete', label: 'Delete account', show: () => true },
];

async function init() {
  if (!isConfigured) { root.innerHTML = notConfiguredHtml(); return; }
  ({ session, profile } = await requireUser());
  if (!profile) {
    root.innerHTML = '<div class="empty-state"><h3>We could not load your profile</h3><p>Please refresh the page. If this keeps happening, contact us.</p></div>';
    return;
  }

  $('#accountGreeting').textContent = `Hi, ${profile.full_name || session.user.email}`;
  $('#accountSub').textContent = isAdmin(profile)
    ? 'Admin account'
    : canWrite(profile) ? 'Blogger account' : profile.blogger_status === 'pending' ? 'Blogger application under review' : 'Member account';

  root.innerHTML = `
    ${profile.suspended ? '<div class="auth-card__notice"><strong>Your account is suspended.</strong> You can still view your account, but you cannot write, submit or download. Please contact us if you think this is a mistake.</div>' : ''}
    <div class="dash">
      <nav class="dash__nav" id="accountNav">
        ${TABS.filter((t) => t.show()).map((t) => `
          ${t.id === 'delete' ? '<div class="dash__nav-sep"></div>' : ''}
          <button type="button" class="dash__tab" data-tab="${t.id}">${t.label}${t.id === 'notifications' ? '<span class="count" id="unreadCount" hidden></span>' : ''}</button>`).join('')}
        ${isAdmin(profile) ? '<div class="dash__nav-sep"></div><a class="dash__tab" href="admin.html">Admin dashboard →</a>' : ''}
      </nav>
      <section class="dash__panel" id="panel"></section>
    </div>`;

  $('#accountNav').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) window.location.hash = tab.dataset.tab;
  });
  window.addEventListener('hashchange', route);
  route();
  refreshUnread();
}

function route() {
  const visible = TABS.filter((t) => t.show()).map((t) => t.id);
  let id = window.location.hash.slice(1);
  if (!visible.includes(id)) id = 'profile';
  $$('#accountNav [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  const panel = $('#panel');
  panel.onclick = null;
  panel.innerHTML = '<div class="loader"></div>';
  ({ profile: renderProfile, articles: renderArticles, resources: renderResources, blogger: renderBlogger,
     notifications: renderNotifications, switch: renderSwitch, delete: renderDelete })[id](panel);
}

async function refreshProfile() {
  profile = await getProfile({ fresh: true });
}

async function refreshUnread() {
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('read', false);
  const el = $('#unreadCount');
  if (el) { el.hidden = !count; el.textContent = count; }
}

function avatar(url, name, cls = 'avatar avatar--lg') {
  return url ? `<img class="${cls}" src="${escapeHtml(url)}" alt="" />` : `<span class="${cls} avatar--initials">${escapeHtml(initials(name, session.user.email))}</span>`;
}

/* ---------------- Profile & security ---------------- */
function renderProfile(panel) {
  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Profile & security</h2></div>
    <div class="card">
      <h3>Your profile</h3>
      <div class="profile-avatar">
        <div id="avatarPreview">${avatar(profile.avatar_url, profile.full_name)}</div>
        <div>
          <label class="btn btn--ghost btn--sm" for="avatarInput">Change photo</label>
          <input id="avatarInput" type="file" accept="image/png,image/jpeg,image/webp" hidden />
          <p class="form-hint">PNG, JPG or WEBP, up to 2 MB.</p>
        </div>
      </div>
      <form id="profileForm">
        <div class="form-group"><label for="pfName">Full name</label><input id="pfName" maxlength="80" value="${escapeHtml(profile.full_name)}" required /></div>
        <div class="form-group"><label for="pfBio">Short bio ${canWrite(profile) ? '(shown on your articles)' : ''}</label><textarea id="pfBio" rows="3" maxlength="400">${escapeHtml(profile.bio || '')}</textarea></div>
        <p class="form-status" id="pfStatus"></p>
        <button class="btn btn--primary btn--sm" type="submit">Save profile</button>
      </form>
    </div>
    <div class="card">
      <h3>Email address</h3>
      <p class="muted">Current: <strong>${escapeHtml(session.user.email)}</strong>${profile.email_confirmed ? ' <span class="pill pill--approved">Verified</span>' : ''}</p>
      <form id="emailForm" style="margin-top:1rem">
        <div class="form-group"><label for="emNew">New email address</label><input id="emNew" type="email" required /></div>
        <p class="form-status" id="emStatus"></p>
        <button class="btn btn--outline btn--sm" type="submit">Change email</button>
      </form>
    </div>
    <div class="card">
      <h3>Change password</h3>
      <form id="pwForm">
        <div class="form-group"><label for="pwCurrent">Current password</label><input id="pwCurrent" type="password" autocomplete="current-password" required /></div>
        <div class="form-grid">
          <div class="form-group"><label for="pwNew">New password</label><input id="pwNew" type="password" autocomplete="new-password" minlength="8" required /></div>
          <div class="form-group"><label for="pwNew2">Confirm new password</label><input id="pwNew2" type="password" autocomplete="new-password" minlength="8" required /></div>
        </div>
        <p class="form-status" id="pwStatus"></p>
        <button class="btn btn--outline btn--sm" type="submit">Update password</button>
      </form>
    </div>`;

  $('#avatarInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const url = await uploadImage(file, 'avatars');
      const { error } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', profile.id);
      if (error) throw error;
      await refreshProfile();
      $('#avatarPreview').innerHTML = avatar(profile.avatar_url, profile.full_name);
      toast('Photo updated.');
    } catch (err) { toast(friendlyError(err), 'error'); }
  });

  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await withBusy(e.submitter, 'Saving…', async () => {
      const { error } = await supabase.from('profiles')
        .update({ full_name: $('#pfName').value.trim(), bio: $('#pfBio').value.trim() || null })
        .eq('id', profile.id);
      if (error) return showFormMessage($('#pfStatus'), friendlyError(error));
      await supabase.auth.updateUser({ data: { full_name: $('#pfName').value.trim() } });
      await refreshProfile();
      showFormMessage($('#pfStatus'), 'Profile saved.', 'success');
    });
  });

  $('#emailForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#emNew').value.trim();
    await withBusy(e.submitter, 'Sending…', async () => {
      const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: `${window.location.origin}/account.html` });
      showFormMessage($('#emStatus'),
        error ? friendlyError(error) : `Almost done! We sent confirmation links to ${email} (and your current address). Your email changes once you confirm.`,
        error ? 'error' : 'success');
    });
  });

  $('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#pwStatus');
    const pw = $('#pwNew').value;
    if (pw.length < 8) return showFormMessage(status, 'Your new password must be at least 8 characters.');
    if (pw !== $('#pwNew2').value) return showFormMessage(status, 'The new passwords do not match.');
    await withBusy(e.submitter, 'Updating…', async () => {
      const check = await supabase.auth.signInWithPassword({ email: session.user.email, password: $('#pwCurrent').value });
      if (check.error) return showFormMessage(status, 'Your current password is incorrect.');
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) return showFormMessage(status, friendlyError(error));
      e.target.reset();
      showFormMessage(status, 'Password updated.', 'success');
    });
  });
}

/* ---------------- My articles ---------------- */
const ARTICLE_TABS = ['draft', 'pending', 'published', 'declined', 'archived'];

async function renderArticles(panel, activeStatus = 'draft') {
  const { data: rows, error } = await supabase
    .from('articles').select(ARTICLE_LIST_FIELDS).eq('author_id', profile.id).order('updated_at', { ascending: false });
  if (error) { panel.innerHTML = `<div class="empty-state"><p>${escapeHtml(friendlyError(error))}</p></div>`; return; }

  const counts = Object.fromEntries(ARTICLE_TABS.map((s) => [s, rows.filter((r) => r.status === s).length]));
  if (!counts[activeStatus] && activeStatus === 'draft') {
    activeStatus = ARTICLE_TABS.find((s) => counts[s]) || 'draft';
  }
  const list = rows.filter((r) => r.status === activeStatus);

  panel.innerHTML = `
    <div class="dash__panel-head">
      <h2>My articles</h2>
      <button type="button" class="btn btn--primary btn--sm" data-act="new" ${profile.suspended ? 'disabled' : ''}>+ New article</button>
    </div>
    <div class="subtabs">
      ${ARTICLE_TABS.map((s) => `<button type="button" class="subtab ${s === activeStatus ? 'active' : ''}" data-status="${s}">${statusLabel(s)} (${counts[s]})</button>`).join('')}
    </div>
    <div class="rows">
      ${list.length ? list.map(articleRow).join('') : `<div class="empty-state"><p>No ${statusLabel(activeStatus).toLowerCase()} articles.</p></div>`}
    </div>`;

  panel.onclick = async (e) => {
    const st = e.target.closest('[data-status]');
    if (st) return renderArticles(panel, st.dataset.status);
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.act === 'new') return openEditor(panel, null);
    if (btn.dataset.act === 'edit') {
      const { data } = await supabase.from('articles').select('*').eq('id', id).single();
      return openEditor(panel, data);
    }
    if (btn.dataset.act === 'delete') {
      if (!(await confirmDialog({ title: 'Delete this article?', message: 'This cannot be undone.', confirmText: 'Delete', danger: true }))) return;
      const { error: delErr } = await supabase.from('articles').delete().eq('id', id);
      if (delErr) return toast(friendlyError(delErr), 'error');
      toast('Article deleted.');
      renderArticles(panel, activeStatus);
    }
    if (btn.dataset.act === 'withdraw-revision') {
      const { error: wErr } = await supabase.from('articles').update({ pending_revision: null }).eq('id', id);
      if (wErr) return toast(friendlyError(wErr), 'error');
      toast('Pending changes withdrawn.');
      renderArticles(panel, activeStatus);
    }
  };
}

function articleRow(a) {
  const link = a.status === 'published' ? `article.html?slug=${encodeURIComponent(a.slug)}` : `article.html?slug=${encodeURIComponent(a.slug)}&preview=1`;
  const actions = [];
  if (a.status === 'published') {
    actions.push(`<a class="btn btn--ghost btn--xs" href="${link}" target="_blank">View</a>`);
    if (a.pending_revision) {
      actions.push(`<a class="btn btn--ghost btn--xs" href="article.html?slug=${encodeURIComponent(a.slug)}&preview=1&revision=1" target="_blank">Preview changes</a>`);
      actions.push(`<button class="btn btn--outline btn--xs" data-act="withdraw-revision" data-id="${a.id}">Withdraw changes</button>`);
    }
    if (!profile.suspended) actions.push(`<button class="btn btn--outline btn--xs" data-act="edit" data-id="${a.id}">Edit</button>`);
  } else {
    actions.push(`<a class="btn btn--ghost btn--xs" href="${link}" target="_blank">Preview</a>`);
    if (a.status !== 'archived' && !profile.suspended) actions.push(`<button class="btn btn--outline btn--xs" data-act="edit" data-id="${a.id}">${a.status === 'declined' ? 'Edit & resubmit' : 'Edit'}</button>`);
    if (['draft', 'declined'].includes(a.status)) actions.push(`<button class="btn btn--danger btn--xs" data-act="delete" data-id="${a.id}">Delete</button>`);
  }
  return `
    <div class="row">
      ${a.cover_image_url ? `<img class="row__thumb" src="${escapeHtml(a.cover_image_url)}" alt="" />` : '<span class="row__thumb"></span>'}
      <div class="row__main">
        <span class="row__title">${escapeHtml(a.title)}</span>
        <div class="row__meta">
          <span class="pill pill--${a.status}">${statusLabel(a.status)}</span>
          ${a.pending_revision ? '<span class="pill pill--revision">Changes in review</span>' : ''}
          ${a.categories ? `<span>${escapeHtml(a.categories.name)}</span>` : ''}
          <span>Updated ${formatDate(a.updated_at)}</span>
          ${a.status === 'published' ? `<span>${a.view_count} views</span>` : ''}
        </div>
        ${a.decline_reason ? `<div class="row__note">Admin feedback: ${escapeHtml(a.decline_reason)}</div>` : ''}
      </div>
      <div class="row__actions">${actions.join('')}</div>
    </div>`;
}

function openEditor(panel, article) {
  panel.onclick = null;
  renderArticleEditor({ mount: panel, article, mode: isAdmin(profile) ? 'admin' : 'author', onDone: () => renderArticles(panel) });
}

/* ---------------- My resources ---------------- */
async function renderResources(panel) {
  const { data: rows, error } = await supabase
    .from('resources').select('*').eq('uploader_id', profile.id).order('created_at', { ascending: false });
  if (error) { panel.innerHTML = `<div class="empty-state"><p>${escapeHtml(friendlyError(error))}</p></div>`; return; }

  panel.innerHTML = `
    <div class="dash__panel-head">
      <h2>My resources</h2>
      <button type="button" class="btn btn--primary btn--sm" data-act="new" ${profile.suspended ? 'disabled' : ''}>+ Add resource</button>
    </div>
    <div class="rows">
      ${rows.length ? rows.map((r) => `
        <div class="row">
          <div class="row__main">
            <span class="row__title">${escapeHtml(r.title)}</span>
            <div class="row__meta">
              <span class="pill pill--${r.status}">${statusLabel(r.status)}</span>
              <span>${formatDate(r.created_at)}</span>
              ${r.file_size ? `<span>${formatBytes(r.file_size)}</span>` : ''}
              ${r.status === 'published' ? `<span>${r.download_count} downloads</span>` : ''}
            </div>
            ${r.decline_reason ? `<div class="row__note">Admin feedback: ${escapeHtml(r.decline_reason)}</div>` : ''}
          </div>
          <div class="row__actions">
            <button class="btn btn--ghost btn--xs" data-act="preview" data-id="${r.id}">Open PDF</button>
            ${['pending', 'declined'].includes(r.status) && !profile.suspended ? `<button class="btn btn--outline btn--xs" data-act="edit" data-id="${r.id}">Edit</button>
              <button class="btn btn--danger btn--xs" data-act="delete" data-id="${r.id}">Delete</button>` : ''}
          </div>
        </div>`).join('') : '<div class="empty-state"><p>You have not submitted any resources yet.</p></div>'}
    </div>`;

  panel.onclick = async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const r = rows.find((x) => x.id === btn.dataset.id);
    if (btn.dataset.act === 'new' || btn.dataset.act === 'edit') {
      panel.onclick = null;
      return renderResourceForm({ mount: panel, resource: r || null, mode: isAdmin(profile) ? 'admin' : 'author', onDone: () => renderResources(panel) });
    }
    if (btn.dataset.act === 'preview') {
      try { window.open(await previewResourceUrl(r.file_path), '_blank'); } catch (err) { toast(friendlyError(err), 'error'); }
    }
    if (btn.dataset.act === 'delete') {
      if (!(await confirmDialog({ title: 'Delete this resource?', message: 'This cannot be undone.', confirmText: 'Delete', danger: true }))) return;
      const { error: delErr } = await supabase.from('resources').delete().eq('id', r.id);
      if (delErr) return toast(friendlyError(delErr), 'error');
      await supabase.storage.from('resources').remove([r.file_path]);
      toast('Resource deleted.');
      renderResources(panel);
    }
  };
}

/* ---------------- Become a blogger ---------------- */
function renderBlogger(panel) {
  if (profile.blogger_status === 'pending') {
    panel.innerHTML = `
      <div class="dash__panel-head"><h2>Become a blogger</h2></div>
      <div class="card"><h3>Your application is under review</h3>
      <p>Thanks for applying! An admin will review your application soon and you'll be notified by email and here on the site.</p></div>`;
    return;
  }
  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Become a blogger</h2></div>
    ${profile.blogger_status === 'rejected' ? '<div class="auth-card__notice">Your previous application was not approved. You are welcome to update it and apply again.</div>' : ''}
    <form class="card" id="applyForm">
      <p style="margin-bottom:1rem">Share your knowledge with Starlings families. Bloggers can write articles and submit resources, which our team reviews before publishing.</p>
      <div class="form-group"><label for="apBio">Short bio *</label><textarea id="apBio" rows="3" maxlength="400" required>${escapeHtml(profile.bio || '')}</textarea></div>
      <div class="form-group"><label for="apWhy">Why do you want to write for Starlings? *</label><textarea id="apWhy" rows="4" maxlength="1500" required></textarea></div>
      <p class="form-status" id="apStatus"></p>
      <button class="btn btn--primary btn--sm" type="submit">Submit application</button>
    </form>`;
  $('#applyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bio = $('#apBio').value.trim();
    const why = $('#apWhy').value.trim();
    if (!bio || !why) return showFormMessage($('#apStatus'), 'Please fill in both fields.');
    await withBusy(e.submitter, 'Submitting…', async () => {
      const { error } = await supabase.from('profiles')
        .update({ bio, blogger_application: why, role: 'blogger', blogger_status: 'pending' })
        .eq('id', profile.id);
      if (error) return showFormMessage($('#apStatus'), friendlyError(error));
      await refreshProfile();
      toast('Application submitted!');
      renderBlogger(panel);
    });
  });
}

/* ---------------- Notifications ---------------- */
async function renderNotifications(panel) {
  const { data: rows } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100);
  panel.innerHTML = `
    <div class="dash__panel-head">
      <h2>Notifications</h2>
      ${rows?.some((n) => !n.read) ? '<button type="button" class="btn btn--outline btn--sm" data-act="read-all">Mark all as read</button>' : ''}
    </div>
    <div class="rows">
      ${rows?.length ? rows.map((n) => `
        <div class="row ${n.read ? '' : 'is-unread'}">
          <div class="row__main">
            <span>${escapeHtml(n.message)}</span>
            <div class="row__meta"><span>${formatDate(n.created_at)}</span></div>
          </div>
          <div class="row__actions">
            ${n.link ? `<a class="btn btn--ghost btn--xs" href="${escapeHtml(n.link)}" data-open="${n.id}">Open</a>` : ''}
            ${!n.read ? `<button class="btn btn--outline btn--xs" data-act="read" data-id="${n.id}">Mark read</button>` : ''}
            <button class="btn btn--outline btn--xs" data-act="del" data-id="${n.id}" aria-label="Delete notification">✕</button>
          </div>
        </div>`).join('') : '<div class="empty-state"><p>No notifications yet. You\'ll be notified here when your articles or resources are reviewed.</p></div>'}
    </div>`;

  panel.onclick = async (e) => {
    const open = e.target.closest('[data-open]');
    if (open) { await supabase.from('notifications').update({ read: true }).eq('id', open.dataset.open); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'read-all') await supabase.from('notifications').update({ read: true }).eq('user_id', profile.id).eq('read', false);
    if (btn.dataset.act === 'read') await supabase.from('notifications').update({ read: true }).eq('id', btn.dataset.id);
    if (btn.dataset.act === 'del') await supabase.from('notifications').delete().eq('id', btn.dataset.id);
    refreshUnread();
    renderNotifications(panel);
  };
}

/* ---------------- Switch account ---------------- */
function renderSwitch(panel) {
  const list = accounts.list();
  panel.innerHTML = `
    <div class="dash__panel-head">
      <h2>Switch account</h2>
      <button type="button" class="btn btn--primary btn--sm" data-act="add">+ Add another account</button>
    </div>
    <p class="muted" style="margin-bottom:1rem">Accounts you've logged into on this browser. Switch between them without logging out.</p>
    <div class="rows">
      ${list.map((a) => `
        <div class="row">
          ${a.avatar ? `<img class="avatar" src="${escapeHtml(a.avatar)}" alt="" />` : `<span class="avatar avatar--initials">${escapeHtml(initials(a.name, a.email))}</span>`}
          <div class="row__main">
            <span class="row__title">${escapeHtml(a.name || a.email)}</span>
            <div class="row__meta"><span>${escapeHtml(a.email)}</span></div>
          </div>
          <div class="row__actions">
            ${a.id === session.user.id
              ? '<span class="pill pill--approved">Current</span>'
              : `<button class="btn btn--outline btn--xs" data-act="switch" data-id="${a.id}">Switch</button>
                 <button class="btn btn--ghost btn--xs" data-act="forget" data-id="${a.id}">Remove</button>`}
          </div>
        </div>`).join('')}
    </div>`;
  panel.onclick = (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'add') addAccount();
    if (btn.dataset.act === 'switch') switchAccount(btn.dataset.id);
    if (btn.dataset.act === 'forget') { accounts.remove(btn.dataset.id); renderSwitch(panel); }
  };
}

/* ---------------- Delete account ---------------- */
function renderDelete(panel) {
  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Delete account</h2></div>
    <div class="card card--danger">
      <h3>Permanently delete your account</h3>
      <p>This removes your login, profile and notifications. ${canWrite(profile) ? 'Articles you published stay on the blog but will show "Former writer" instead of your name.' : ''} This cannot be undone.</p>
      <button type="button" class="btn btn--danger btn--sm" data-act="delete" style="margin-top:1rem">Delete my account</button>
    </div>`;
  panel.onclick = async (e) => {
    if (!e.target.closest('[data-act="delete"]')) return;
    const typed = await promptDialog({
      title: 'Are you absolutely sure?',
      message: 'Type DELETE to confirm.',
      confirmText: 'Delete forever',
      danger: true,
      input: { label: 'Confirmation', placeholder: 'DELETE', required: true },
    });
    if (typed === null) return;
    if (typed !== 'DELETE') return toast('Please type DELETE exactly to confirm.', 'error');
    const { error } = await supabase.rpc('delete_my_account');
    if (error) return toast(friendlyError(error), 'error');
    accounts.remove(session.user.id);
    await supabase.auth.signOut({ scope: 'local' });
    alert('Your account has been deleted.');
    window.location.href = 'index.html';
  };
}

init();
