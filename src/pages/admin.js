import Chart from 'chart.js/auto';
import { supabase, isConfigured, requireUser } from '../lib/auth.js';
import { escapeHtml, formatDate, statusLabel, initials, slugify } from '../lib/format.js';
import { $, $$, toast, confirmDialog, promptDialog, friendlyError, notConfiguredHtml } from '../lib/ui.js';
import { ARTICLE_LIST_FIELDS, previewResourceUrl, formatBytes, loadCategories } from '../lib/content.js';
import { renderArticleEditor } from '../components/article-editor.js';
import { renderResourceForm } from '../components/resource-form.js';

const root = $('#adminRoot');
let me;
let charts = [];

const TABS = [
  ['dashboard', 'Dashboard'],
  ['review', 'Review queue'],
  ['articles', 'Articles'],
  ['resources', 'Resources'],
  ['users', 'Users'],
  ['categories', 'Categories'],
];

async function init() {
  if (!isConfigured) { root.innerHTML = notConfiguredHtml(); return; }
  ({ profile: me } = await requireUser({ admin: true }));

  root.innerHTML = `
    <div class="dash">
      <nav class="dash__nav" id="adminNav">
        ${TABS.map(([id, label]) => `<button type="button" class="dash__tab" data-tab="${id}">${label}${id === 'review' ? '<span class="count" id="queueCount" hidden></span>' : ''}</button>`).join('')}
        <div class="dash__nav-sep"></div>
        <a class="dash__tab" href="account.html">My account →</a>
      </nav>
      <section class="dash__panel" id="panel"></section>
    </div>`;

  $('#adminNav').addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) window.location.hash = t.dataset.tab;
  });
  window.addEventListener('hashchange', route);
  route();
  refreshQueueCount();
}

function route() {
  let id = window.location.hash.slice(1);
  if (!TABS.some(([t]) => t === id)) id = 'dashboard';
  $$('#adminNav [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  charts.forEach((c) => c.destroy());
  charts = [];
  const panel = $('#panel');
  panel.onclick = null;
  panel.onchange = null;
  panel.innerHTML = '<div class="loader"></div>';
  ({ dashboard: renderDashboard, review: renderReview, articles: renderArticles, resources: renderResources,
     users: renderUsers, categories: renderCategories })[id](panel);
}

async function refreshQueueCount() {
  const [a, r, rv, u] = await Promise.all([
    supabase.from('articles').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('resources').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('articles').select('id', { count: 'exact', head: true }).not('pending_revision', 'is', null),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('blogger_status', 'pending'),
  ]);
  const total = (a.count || 0) + (r.count || 0) + (rv.count || 0) + (u.count || 0);
  const el = $('#queueCount');
  if (el) { el.hidden = !total; el.textContent = total; }
}

const errorBox = (error) => `<div class="empty-state"><p>${escapeHtml(friendlyError(error))}</p></div>`;

/* ======================= DASHBOARD ======================= */
const ICONS = {
  users: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg>',
  articles: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>',
  views: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  downloads: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
};

const BRAND = '#800020';
const BRAND_SOFT = 'rgba(128, 0, 32, 0.12)';
const GRID = 'rgba(0, 0, 0, 0.06)';
const INK = '#555555';
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.color = INK;

function statCard(icon, value, label, sub, accent = false) {
  return `<div class="stat-card ${accent ? 'stat-card--accent' : ''}">
    <div class="stat-card__icon">${ICONS[icon]}</div>
    <div class="stat-card__value">${Number(value || 0).toLocaleString()}</div>
    <div class="stat-card__label">${label}</div>
    ${sub ? `<div class="stat-card__sub">${sub}</div>` : ''}
  </div>`;
}

function rankList(items, labelKey, valueKey, unit, linkFn) {
  if (!items.length) return '<p class="muted">Nothing yet.</p>';
  const max = Math.max(1, ...items.map((i) => i[valueKey]));
  return `<div class="rank-list">${items.map((i) => `
    <div class="rank-item">
      <div class="rank-item__top">
        <span>${linkFn ? `<a href="${linkFn(i)}" target="_blank">${escapeHtml(i[labelKey])}</a>` : escapeHtml(i[labelKey])}</span>
        <strong>${i[valueKey].toLocaleString()} ${unit}</strong>
      </div>
      <div class="rank-item__bar"><span style="width:${Math.max(3, (i[valueKey] / max) * 100)}%"></span></div>
    </div>`).join('')}</div>`;
}

function barChart(canvas, labels, data, { horizontal = false, label = '' } = {}) {
  charts.push(new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ label, data, backgroundColor: BRAND, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 28 }] },
    options: {
      indexAxis: horizontal ? 'y' : 'x',
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { backgroundColor: '#1a1a1a', padding: 10, displayColors: false } },
      scales: {
        x: { grid: { display: horizontal, color: GRID }, border: { display: false }, ticks: { precision: 0 }, beginAtZero: true },
        y: { grid: { display: !horizontal, color: GRID }, border: { display: false }, ticks: { precision: 0 }, beginAtZero: true },
      },
    },
  }));
}

function lineChart(canvas, labels, data, label) {
  charts.push(new Chart(canvas, {
    type: 'line',
    data: { labels, datasets: [{ label, data, borderColor: BRAND, backgroundColor: BRAND_SOFT, fill: true, tension: 0.3, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: BRAND }] },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { backgroundColor: '#1a1a1a', padding: 10, displayColors: false } },
      scales: {
        x: { grid: { display: false }, border: { display: false } },
        y: { grid: { color: GRID }, border: { display: false }, ticks: { precision: 0 }, beginAtZero: true },
      },
    },
  }));
}

async function renderDashboard(panel) {
  const { data: s, error } = await supabase.rpc('admin_stats');
  if (error) { panel.innerHTML = errorBox(error); return; }

  const thisMonthSignups = s.signups_by_month?.at(-1) || 0;
  const queue = [
    ['Articles to review', s.articles.pending, 'review'],
    ['Article changes to review', s.articles.revisions, 'review'],
    ['Resources to review', s.resources.pending, 'review'],
    ['Blogger applications', s.users.pending_bloggers, 'users'],
  ].filter(([, n]) => n > 0);

  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Dashboard</h2><span class="muted">Last 12 months</span></div>
    ${queue.length ? `<div class="action-strip">${queue.map(([label, n, tab]) => `<button type="button" class="action-chip" data-goto="${tab}"><strong>${n}</strong> ${label}</button>`).join('')}</div>` : ''}
    <div class="stat-grid">
      ${statCard('users', s.users.total, 'Total users', `+${thisMonthSignups} this month`, true)}
      ${statCard('articles', s.articles.published, 'Published articles', `${s.articles.pending} awaiting review`)}
      ${statCard('views', s.views_total, 'Article views', `${(s.views_by_month?.at(-1) || 0).toLocaleString()} this month`)}
      ${statCard('downloads', s.downloads_total, 'Resource downloads', `${s.resources.published} resources live`)}
    </div>
    <div class="chart-grid">
      <div class="chart-card"><h3>Users by role</h3><div class="chart-box" style="height:200px"><canvas id="chRoles" aria-label="Users by role: ${s.users.visitors} members, ${s.users.bloggers} bloggers, ${s.users.admins} admins, ${s.users.pending_bloggers} pending bloggers"></canvas></div></div>
      <div class="chart-card"><h3>Articles by status</h3><div class="chart-box" style="height:200px"><canvas id="chStatus" aria-label="Articles by status"></canvas></div></div>
      <div class="chart-card"><h3>New sign-ups per month</h3><div class="chart-box"><canvas id="chSignups" aria-label="New sign-ups per month"></canvas></div></div>
      <div class="chart-card"><h3>Articles published per month</h3><div class="chart-box"><canvas id="chPublished" aria-label="Articles published per month"></canvas></div></div>
      <div class="chart-card"><h3>Article views per month</h3><div class="chart-box"><canvas id="chViews" aria-label="Article views per month"></canvas></div></div>
      <div class="chart-card"><h3>Resource downloads per month</h3><div class="chart-box"><canvas id="chDownloads" aria-label="Resource downloads per month"></canvas></div></div>
      <div class="chart-card"><h3>Most-read articles</h3>${rankList(s.top_articles, 'title', 'view_count', 'views', (i) => `article.html?slug=${encodeURIComponent(i.slug)}`)}</div>
      <div class="chart-card"><h3>Most-downloaded resources</h3>${rankList(s.top_resources, 'title', 'download_count', 'downloads')}</div>
    </div>`;

  barChart($('#chRoles'), ['Members', 'Bloggers', 'Pending bloggers', 'Admins'],
    [s.users.visitors, s.users.bloggers, s.users.pending_bloggers, s.users.admins], { horizontal: true, label: 'Users' });
  barChart($('#chStatus'), ['Published', 'Pending', 'Draft', 'Declined', 'Archived'],
    [s.articles.published, s.articles.pending, s.articles.draft, s.articles.declined, s.articles.archived], { horizontal: true, label: 'Articles' });
  barChart($('#chSignups'), s.months, s.signups_by_month, { label: 'Sign-ups' });
  barChart($('#chPublished'), s.months, s.published_by_month, { label: 'Published' });
  lineChart($('#chViews'), s.months, s.views_by_month, 'Views');
  lineChart($('#chDownloads'), s.months, s.downloads_by_month, 'Downloads');

  panel.onclick = (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) window.location.hash = g.dataset.goto;
  };
}

/* ======================= SHARED ACTIONS ======================= */
async function articleAction(act, a, rerender) {
  let update = null;
  if (act === 'approve') update = { status: 'published' };
  if (act === 'archive') update = { status: 'archived' };
  if (act === 'unarchive') update = { status: 'published' };
  if (act === 'decline' || act === 'decline-revision') {
    const reason = await promptDialog({
      title: act === 'decline' ? 'Decline article' : 'Decline changes',
      message: 'The writer will see this reason and can edit and resubmit.',
      confirmText: 'Decline',
      danger: true,
      input: { label: 'Reason for declining', placeholder: 'e.g. Please add sources for the statistics in paragraph 2.', required: true },
    });
    if (!reason) return;
    update = act === 'decline' ? { status: 'declined', decline_reason: reason } : { pending_revision: null, decline_reason: reason };
  }
  if (act === 'approve-revision') {
    const { data: full } = await supabase.from('articles').select('pending_revision').eq('id', a.id).single();
    if (!full?.pending_revision) return toast('No pending changes found.', 'error');
    update = { ...full.pending_revision, pending_revision: null, decline_reason: null };
  }
  if (act === 'edit') {
    const { data: full } = await supabase.from('articles').select('*').eq('id', a.id).single();
    const panel = $('#panel');
    panel.onclick = null;
    return renderArticleEditor({ mount: panel, article: full, mode: 'admin', onDone: rerender });
  }
  if (act === 'delete') {
    if (!(await confirmDialog({ title: 'Delete this article permanently?', message: `"${a.title}" will be removed for good. Consider archiving instead.`, confirmText: 'Delete', danger: true }))) return;
    const { error } = await supabase.from('articles').delete().eq('id', a.id);
    if (error) return toast(friendlyError(error), 'error');
    toast('Article deleted.');
    refreshQueueCount();
    return rerender();
  }
  if (!update) return;
  const { error } = await supabase.from('articles').update(update).eq('id', a.id);
  if (error) return toast(friendlyError(error), 'error');
  toast({ approve: 'Article approved and published.', archive: 'Article archived.', unarchive: 'Article restored.', decline: 'Article declined.', 'decline-revision': 'Changes declined.', 'approve-revision': 'Changes approved and live.' }[act]);
  refreshQueueCount();
  rerender();
}

async function resourceAction(act, r, rerender) {
  let update = null;
  if (act === 'open') {
    try { window.open(await previewResourceUrl(r.file_path), '_blank'); } catch (err) { toast(friendlyError(err), 'error'); }
    return;
  }
  if (act === 'approve' || act === 'unarchive') update = { status: 'published' };
  if (act === 'archive') update = { status: 'archived' };
  if (act === 'decline') {
    const reason = await promptDialog({
      title: 'Decline resource', message: 'The uploader will see this reason.', confirmText: 'Decline', danger: true,
      input: { label: 'Reason for declining', required: true },
    });
    if (!reason) return;
    update = { status: 'declined', decline_reason: reason };
  }
  if (act === 'edit') {
    const panel = $('#panel');
    panel.onclick = null;
    return renderResourceForm({ mount: panel, resource: r, mode: 'admin', onDone: rerender });
  }
  if (act === 'delete') {
    if (!(await confirmDialog({ title: 'Delete this resource permanently?', message: `"${r.title}" and its PDF will be removed.`, confirmText: 'Delete', danger: true }))) return;
    const { error } = await supabase.from('resources').delete().eq('id', r.id);
    if (error) return toast(friendlyError(error), 'error');
    await supabase.storage.from('resources').remove([r.file_path]);
    toast('Resource deleted.');
    refreshQueueCount();
    return rerender();
  }
  if (!update) return;
  const { error } = await supabase.from('resources').update(update).eq('id', r.id);
  if (error) return toast(friendlyError(error), 'error');
  toast({ approve: 'Resource approved and published.', unarchive: 'Resource restored.', archive: 'Resource archived.', decline: 'Resource declined.' }[act]);
  refreshQueueCount();
  rerender();
}

async function authorNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', unique);
  return Object.fromEntries((data || []).map((p) => [p.id, p.full_name || p.email]));
}

function articleRow(a, names, actions) {
  return `
    <div class="row">
      ${a.cover_image_url ? `<img class="row__thumb" src="${escapeHtml(a.cover_image_url)}" alt="" />` : '<span class="row__thumb"></span>'}
      <div class="row__main">
        <span class="row__title">${escapeHtml(a.title)}</span>
        <div class="row__meta">
          <span class="pill pill--${a.status}">${statusLabel(a.status)}</span>
          ${a.pending_revision ? '<span class="pill pill--revision">Changes pending</span>' : ''}
          <span>by ${escapeHtml(a.author_id ? names[a.author_id] || 'Unknown' : 'Former writer')}</span>
          ${a.categories ? `<span>${escapeHtml(a.categories.name)}</span>` : ''}
          <span>${formatDate(a.updated_at)}</span>
          ${a.status === 'published' ? `<span>${a.view_count} views</span>` : ''}
        </div>
        ${a.decline_reason ? `<div class="row__note">Decline reason: ${escapeHtml(a.decline_reason)}</div>` : ''}
      </div>
      <div class="row__actions">${actions(a)}</div>
    </div>`;
}

const btn = (act, label, id, cls = 'btn--outline') => `<button type="button" class="btn ${cls} btn--xs" data-act="${act}" data-id="${id}">${label}</button>`;
const previewLink = (a, revision = false) =>
  `<a class="btn btn--ghost btn--xs" target="_blank" href="article.html?slug=${encodeURIComponent(a.slug)}${a.status !== 'published' || revision ? '&preview=1' : ''}${revision ? '&revision=1' : ''}">${revision ? 'Preview changes' : a.status === 'published' ? 'View' : 'Preview'}</a>`;

function resourceRow(r, names, actions) {
  return `
    <div class="row">
      <div class="row__main">
        <span class="row__title">${escapeHtml(r.title)}</span>
        <div class="row__meta">
          <span class="pill pill--${r.status}">${statusLabel(r.status)}</span>
          <span>by ${escapeHtml(r.uploader_id ? names[r.uploader_id] || 'Unknown' : 'Former member')}</span>
          <span>${formatDate(r.created_at)}</span>
          ${r.file_size ? `<span>${formatBytes(r.file_size)}</span>` : ''}
          ${r.status === 'published' ? `<span>${r.download_count} downloads</span>` : ''}
        </div>
        ${r.description ? `<div class="muted" style="margin-top:4px">${escapeHtml(r.description)}</div>` : ''}
        ${r.decline_reason ? `<div class="row__note">Decline reason: ${escapeHtml(r.decline_reason)}</div>` : ''}
      </div>
      <div class="row__actions">${actions(r)}</div>
    </div>`;
}

/* ======================= REVIEW QUEUE ======================= */
async function renderReview(panel) {
  const [arts, revs, res, apps] = await Promise.all([
    supabase.from('articles').select(ARTICLE_LIST_FIELDS).eq('status', 'pending').order('updated_at'),
    supabase.from('articles').select(ARTICLE_LIST_FIELDS).not('pending_revision', 'is', null).order('updated_at'),
    supabase.from('resources').select('*').eq('status', 'pending').order('created_at'),
    supabase.from('profiles').select('*').eq('blogger_status', 'pending').order('created_at'),
  ]);
  const err = arts.error || revs.error || res.error || apps.error;
  if (err) { panel.innerHTML = errorBox(err); return; }

  const names = await authorNames([...arts.data, ...revs.data].map((a) => a.author_id).concat(res.data.map((r) => r.uploader_id)));
  const section = (title, items, html) => `
    <div class="card"><h3>${title} <span class="pill">${items.length}</span></h3>
      <div class="rows">${items.length ? items.map(html).join('') : '<p class="muted">Nothing waiting. 🎉</p>'}</div>
    </div>`;

  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Review queue</h2></div>
    ${section('New articles', arts.data, (a) => articleRow(a, names, (x) =>
      previewLink(x) + btn('edit', 'Edit', x.id) + btn('decline', 'Decline', x.id, 'btn--danger') + btn('approve', 'Approve', x.id, 'btn--primary')))}
    ${section('Changes to published articles', revs.data, (a) => articleRow(a, names, (x) =>
      previewLink(x) + previewLink(x, true) + btn('decline-revision', 'Decline changes', x.id, 'btn--danger') + btn('approve-revision', 'Approve changes', x.id, 'btn--primary')))}
    ${section('Resources', res.data, (r) => resourceRow(r, names, (x) =>
      btn('open', 'Open PDF', x.id, 'btn--ghost') + btn('edit', 'Edit', x.id) + btn('decline', 'Decline', x.id, 'btn--danger') + btn('approve', 'Approve', x.id, 'btn--primary')))}
    ${section('Blogger applications', apps.data, userRow)}`;

  const rerender = () => renderReview(panel);
  panel.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    // IDs are UUIDs, unique across tables.
    const id = b.dataset.id;
    const u = apps.data.find((x) => x.id === id);
    if (u) return userAction(b.dataset.act, u, rerender);
    const r = res.data.find((x) => x.id === id);
    if (r) return resourceAction(b.dataset.act, r, rerender);
    const a = [...arts.data, ...revs.data].find((x) => x.id === id);
    if (a) return articleAction(b.dataset.act, a, rerender);
  };
}

/* ======================= ARTICLES ======================= */
async function renderArticles(panel, filter = { status: '', q: '' }) {
  let query = supabase.from('articles').select(ARTICLE_LIST_FIELDS).order('updated_at', { ascending: false }).limit(200);
  if (filter.status) query = query.eq('status', filter.status);
  if (filter.q) query = query.ilike('title', `%${filter.q}%`);
  const { data, error } = await query;
  if (error) { panel.innerHTML = errorBox(error); return; }
  const names = await authorNames(data.map((a) => a.author_id));

  panel.innerHTML = `
    <div class="dash__panel-head"><h2>All articles</h2><button type="button" class="btn btn--primary btn--sm" data-act="new">+ Write article</button></div>
    <form class="toolbar" id="artFilter">
      <input type="search" id="artQ" placeholder="Search by title…" value="${escapeHtml(filter.q)}" />
      <select id="artStatus">
        <option value="">All statuses</option>
        ${['published', 'pending', 'draft', 'declined', 'archived'].map((s) => `<option value="${s}" ${filter.status === s ? 'selected' : ''}>${statusLabel(s)}</option>`).join('')}
      </select>
      <button class="btn btn--outline btn--sm" type="submit">Filter</button>
    </form>
    <div class="rows">
      ${data.length ? data.map((a) => articleRow(a, names, (x) => {
        const out = [previewLink(x), btn('edit', 'Edit', x.id)];
        if (x.status === 'pending') out.push(btn('decline', 'Decline', x.id, 'btn--danger'), btn('approve', 'Approve', x.id, 'btn--primary'));
        if (x.status === 'published') out.push(btn('archive', 'Archive', x.id));
        if (x.status === 'archived') out.push(btn('unarchive', 'Unarchive', x.id));
        if (x.status === 'declined' || x.status === 'draft') out.push(btn('approve', 'Publish', x.id));
        out.push(btn('delete', 'Delete', x.id, 'btn--danger'));
        return out.join('');
      })).join('') : '<div class="empty-state"><p>No articles match.</p></div>'}
    </div>`;

  const rerender = () => renderArticles(panel, filter);
  $('#artFilter').addEventListener('submit', (e) => {
    e.preventDefault();
    renderArticles(panel, { status: $('#artStatus').value, q: $('#artQ').value.trim() });
  });
  panel.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'new') {
      panel.onclick = null;
      return renderArticleEditor({ mount: panel, article: null, mode: 'admin', onDone: rerender });
    }
    const a = data.find((x) => x.id === b.dataset.id);
    if (a) articleAction(b.dataset.act, a, rerender);
  };
}

/* ======================= RESOURCES ======================= */
async function renderResources(panel, filter = { status: '' }) {
  let query = supabase.from('resources').select('*').order('created_at', { ascending: false }).limit(200);
  if (filter.status) query = query.eq('status', filter.status);
  const { data, error } = await query;
  if (error) { panel.innerHTML = errorBox(error); return; }
  const names = await authorNames(data.map((r) => r.uploader_id));

  panel.innerHTML = `
    <div class="dash__panel-head"><h2>All resources</h2><button type="button" class="btn btn--primary btn--sm" data-act="new">+ Add resource</button></div>
    <div class="subtabs">
      ${['', 'published', 'pending', 'declined', 'archived'].map((s) => `<button type="button" class="subtab ${filter.status === s ? 'active' : ''}" data-status="${s}">${s ? statusLabel(s) : 'All'}</button>`).join('')}
    </div>
    <div class="rows">
      ${data.length ? data.map((r) => resourceRow(r, names, (x) => {
        const out = [btn('open', 'Open PDF', x.id, 'btn--ghost'), btn('edit', 'Edit', x.id)];
        if (x.status === 'pending' || x.status === 'declined') out.push(btn('approve', 'Approve', x.id, 'btn--primary'));
        if (x.status === 'pending') out.push(btn('decline', 'Decline', x.id, 'btn--danger'));
        if (x.status === 'published') out.push(btn('archive', 'Archive', x.id));
        if (x.status === 'archived') out.push(btn('unarchive', 'Unarchive', x.id));
        out.push(btn('delete', 'Delete', x.id, 'btn--danger'));
        return out.join('');
      })).join('') : '<div class="empty-state"><p>No resources here yet.</p></div>'}
    </div>`;

  const rerender = () => renderResources(panel, filter);
  panel.onclick = (e) => {
    const st = e.target.closest('[data-status]');
    if (st) return renderResources(panel, { status: st.dataset.status });
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'new') {
      panel.onclick = null;
      return renderResourceForm({ mount: panel, resource: null, mode: 'admin', onDone: rerender });
    }
    const r = data.find((x) => x.id === b.dataset.id);
    if (r) resourceAction(b.dataset.act, r, rerender);
  };
}

/* ======================= USERS ======================= */
function userRow(u) {
  const roleLabel = u.role === 'blogger' && u.blogger_status !== 'approved' ? 'blogger applicant' : u.role;
  const actions = [];
  if (u.blogger_status === 'pending') {
    actions.push(btn('reject', 'Reject', u.id, 'btn--danger'), btn('approve-blogger', 'Approve blogger', u.id, 'btn--primary'));
  }
  if (u.id !== me.id) {
    actions.push(`<select class="btn btn--outline btn--xs" data-role="${u.id}" aria-label="Change role">
      <option value="" selected disabled>Change role…</option>
      ${['visitor', 'blogger', 'admin'].filter((r) => r !== u.role || u.blogger_status === 'pending').map((r) => `<option value="${r}">${r === 'visitor' ? 'Member' : r === 'blogger' ? 'Blogger' : 'Admin'}</option>`).join('')}
    </select>`);
    actions.push(u.suspended ? btn('unsuspend', 'Unsuspend', u.id) : btn('suspend', 'Suspend', u.id));
    if (!u.email_confirmed) actions.push(btn('resend', 'Resend verification', u.id));
    actions.push(btn('delete-user', 'Delete', u.id, 'btn--danger'));
  }
  return `
    <div class="row">
      ${u.avatar_url ? `<img class="avatar" src="${escapeHtml(u.avatar_url)}" alt="" />` : `<span class="avatar avatar--initials">${escapeHtml(initials(u.full_name, u.email))}</span>`}
      <div class="row__main">
        <span class="row__title">${escapeHtml(u.full_name || '(no name)')}${u.id === me.id ? ' <span class="muted">(you)</span>' : ''}</span>
        <div class="row__meta">
          <span>${escapeHtml(u.email || '')}</span>
          <span class="pill pill--${u.role}">${escapeHtml(roleLabel)}</span>
          ${u.blogger_status === 'pending' ? '<span class="pill pill--pending">Application pending</span>' : ''}
          ${u.blogger_status === 'rejected' ? '<span class="pill pill--rejected">Application rejected</span>' : ''}
          ${u.suspended ? '<span class="pill pill--suspended">Suspended</span>' : ''}
          ${u.email_confirmed ? '' : '<span class="pill pill--draft">Email not verified</span>'}
          <span>Joined ${formatDate(u.created_at)}</span>
        </div>
        ${u.blogger_application && u.blogger_status === 'pending' ? `<details style="margin-top:6px"><summary class="link-btn">Read application</summary>
          ${u.bio ? `<p class="muted" style="margin-top:6px"><strong>Bio:</strong> ${escapeHtml(u.bio)}</p>` : ''}
          <p class="muted" style="white-space:pre-line;margin-top:6px">${escapeHtml(u.blogger_application)}</p></details>` : ''}
      </div>
      <div class="row__actions">${actions.join('')}</div>
    </div>`;
}

async function userAction(act, u, rerender, extra) {
  let update = null;
  if (act === 'approve-blogger') update = { role: 'blogger', blogger_status: 'approved' };
  if (act === 'reject') update = { blogger_status: 'rejected' };
  if (act === 'suspend') {
    if (!(await confirmDialog({ title: `Suspend ${u.full_name || u.email}?`, message: 'They will not be able to write, submit or download until unsuspended.', confirmText: 'Suspend', danger: true }))) return;
    update = { suspended: true };
  }
  if (act === 'unsuspend') update = { suspended: false };
  if (act === 'role') {
    const role = extra;
    if (role === 'admin' && !(await confirmDialog({ title: `Make ${u.full_name || u.email} an admin?`, message: 'Admins have full control: they can approve, delete and manage all users.', confirmText: 'Make admin' }))) return rerender();
    update = { role, blogger_status: role === 'visitor' ? 'none' : 'approved' };
  }
  if (act === 'resend') {
    const { error } = await supabase.auth.resend({ type: 'signup', email: u.email, options: { emailRedirectTo: `${window.location.origin}/login.html?verified=1` } });
    return toast(error ? friendlyError(error) : `Verification email re-sent to ${u.email}.`, error ? 'error' : 'success');
  }
  if (act === 'delete-user') {
    const typed = await promptDialog({
      title: `Delete ${u.full_name || u.email}?`,
      message: 'Their login and profile are removed permanently. Their published articles stay up as "Former writer". Type DELETE to confirm.',
      confirmText: 'Delete user', danger: true, input: { label: 'Confirmation', placeholder: 'DELETE', required: true },
    });
    if (typed === null) return;
    if (typed !== 'DELETE') return toast('Please type DELETE exactly.', 'error');
    const { error } = await supabase.rpc('admin_delete_user', { p_user: u.id });
    if (error) return toast(friendlyError(error), 'error');
    toast('User deleted.');
    return rerender();
  }
  if (!update) return;
  const { error } = await supabase.from('profiles').update(update).eq('id', u.id);
  if (error) return toast(friendlyError(error), 'error');
  toast('User updated.');
  refreshQueueCount();
  rerender();
}

async function renderUsers(panel, filter = { q: '', role: '' }) {
  let query = supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(300);
  if (filter.role === 'pending') query = query.eq('blogger_status', 'pending');
  else if (filter.role === 'suspended') query = query.eq('suspended', true);
  else if (filter.role) query = query.eq('role', filter.role);
  if (filter.q) {
    const q = filter.q.replace(/[%,()]/g, ' ');
    query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
  }
  const { data, error } = await query;
  if (error) { panel.innerHTML = errorBox(error); return; }

  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Users</h2><span class="muted">${data.length} shown</span></div>
    <form class="toolbar" id="userFilter">
      <input type="search" id="userQ" placeholder="Search name or email…" value="${escapeHtml(filter.q)}" />
      <select id="userRole">
        ${[['', 'Everyone'], ['visitor', 'Members'], ['blogger', 'Bloggers'], ['admin', 'Admins'], ['pending', 'Pending applications'], ['suspended', 'Suspended']]
          .map(([v, l]) => `<option value="${v}" ${filter.role === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <button class="btn btn--outline btn--sm" type="submit">Filter</button>
    </form>
    <div class="rows">${data.length ? data.map(userRow).join('') : '<div class="empty-state"><p>No users match.</p></div>'}</div>`;

  const rerender = () => renderUsers(panel, filter);
  $('#userFilter').addEventListener('submit', (e) => {
    e.preventDefault();
    renderUsers(panel, { q: $('#userQ').value.trim(), role: $('#userRole').value });
  });
  panel.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const u = data.find((x) => x.id === b.dataset.id);
    if (u) userAction(b.dataset.act, u, rerender);
  };
  panel.onchange = (e) => {
    const sel = e.target.closest('[data-role]');
    if (!sel) return;
    const u = data.find((x) => x.id === sel.dataset.role);
    if (u) userAction('role', u, rerender, sel.value);
  };
}

/* ======================= CATEGORIES ======================= */
async function renderCategories(panel) {
  const cats = await loadCategories({ fresh: true });
  panel.innerHTML = `
    <div class="dash__panel-head"><h2>Categories</h2></div>
    <form class="toolbar" id="catForm">
      <input id="catName" placeholder="New category name" maxlength="40" required />
      <button class="btn btn--primary btn--sm" type="submit">Add category</button>
    </form>
    <div class="rows">
      ${cats.map((c) => `
        <div class="row">
          <div class="row__main"><span class="row__title">${escapeHtml(c.name)}</span><div class="row__meta"><span>/${escapeHtml(c.slug)}</span></div></div>
          <div class="row__actions">${btn('rename', 'Rename', c.id)}${btn('delete', 'Delete', c.id, 'btn--danger')}</div>
        </div>`).join('') || '<div class="empty-state"><p>No categories yet.</p></div>'}
    </div>`;

  $('#catForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#catName').value.trim();
    const { error } = await supabase.from('categories').insert({ name, slug: slugify(name) });
    if (error) return toast(friendlyError(error), 'error');
    toast('Category added.');
    renderCategories(panel);
  });
  panel.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const c = cats.find((x) => x.id === b.dataset.id);
    if (b.dataset.act === 'rename') {
      const name = await promptDialog({ title: 'Rename category', confirmText: 'Save', input: { label: 'Name', required: true } });
      if (!name) return;
      const { error } = await supabase.from('categories').update({ name, slug: slugify(name) }).eq('id', c.id);
      if (error) return toast(friendlyError(error), 'error');
    }
    if (b.dataset.act === 'delete') {
      if (!(await confirmDialog({ title: `Delete "${c.name}"?`, message: 'Articles in this category will become uncategorised.', confirmText: 'Delete', danger: true }))) return;
      const { error } = await supabase.from('categories').delete().eq('id', c.id);
      if (error) return toast(friendlyError(error), 'error');
    }
    renderCategories(panel);
  };
}

init();
