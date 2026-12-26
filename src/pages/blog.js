import { supabase, isConfigured } from '../lib/auth.js';
import { escapeHtml, formatDate } from '../lib/format.js';
import { $ } from '../lib/ui.js';
import { loadCategories } from '../lib/content.js';

const PAGE_SIZE = 12;
const params = new URLSearchParams(window.location.search);
let category = params.get('category') || '';
const tag = params.get('tag') || '';
let page = 0;
let categories = [];

const grid = $('#postGrid');
const more = $('#loadMore');

async function init() {
  if (!isConfigured) {
    grid.outerHTML = '<div class="empty-state"><h3>Our blog is coming soon</h3><p>Articles from our teachers and writers will appear here shortly.</p></div>';
    return;
  }
  categories = await loadCategories();
  renderFilters();
  load(true);
  more.addEventListener('click', () => load(false));
}

function renderFilters() {
  const bar = $('#filterBar');
  bar.innerHTML = [
    `<button type="button" class="subtab ${!category ? 'active' : ''}" data-cat="">All</button>`,
    ...categories.map((c) => `<button type="button" class="subtab ${category === c.slug ? 'active' : ''}" data-cat="${escapeHtml(c.slug)}">${escapeHtml(c.name)}</button>`),
  ].join('') + (tag ? `<span class="tag" style="align-self:center">#${escapeHtml(tag)} <a href="blog.html" aria-label="Clear tag">✕</a></span>` : '');
  bar.onclick = (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    category = b.dataset.cat;
    const url = new URL(window.location.href);
    if (category) url.searchParams.set('category', category); else url.searchParams.delete('category');
    history.replaceState(null, '', url);
    renderFilters();
    load(true);
  };
}

async function load(reset) {
  if (reset) { page = 0; grid.innerHTML = '<div class="loader" style="grid-column:1/-1"></div>'; }
  let q = supabase
    .from('articles')
    .select('id, slug, title, excerpt, cover_image_url, published_at, author_id, category_id, tags')
    .eq('status', 'published')
    .order('published_at', { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const cat = categories.find((c) => c.slug === category);
  if (cat) q = q.eq('category_id', cat.id);
  if (tag) q = q.contains('tags', [tag]);

  const { data, error } = await q;
  if (reset) grid.innerHTML = '';
  if (error) { grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>Could not load articles. Please refresh.</p></div>'; return; }

  const hasMore = data.length > PAGE_SIZE;
  const rows = data.slice(0, PAGE_SIZE);

  const authorIds = [...new Set(rows.map((r) => r.author_id).filter(Boolean))];
  const authors = {};
  if (authorIds.length) {
    const { data: a } = await supabase.from('author_profiles').select('id, full_name').in('id', authorIds);
    (a || []).forEach((x) => { authors[x.id] = x.full_name; });
  }

  if (reset && !rows.length) {
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><h3>No articles yet</h3><p>Check back soon for new articles.</p></div>';
  }
  grid.insertAdjacentHTML('beforeend', rows.map((r) => {
    const c = categories.find((x) => x.id === r.category_id);
    return `
      <a class="post-card" href="article.html?slug=${encodeURIComponent(r.slug)}">
        ${r.cover_image_url ? `<img class="post-card__img" src="${escapeHtml(r.cover_image_url)}" alt="" loading="lazy" />` : '<div class="post-card__img"></div>'}
        <div class="post-card__body">
          ${c ? `<span class="post-card__cat">${escapeHtml(c.name)}</span>` : ''}
          <h3>${escapeHtml(r.title)}</h3>
          <p>${escapeHtml(r.excerpt)}</p>
          <span class="post-card__meta">${escapeHtml(r.author_id ? authors[r.author_id] || 'Starlings Education' : 'Former writer')} · ${formatDate(r.published_at)}</span>
        </div>
      </a>`;
  }).join(''));

  more.hidden = !hasMore;
  page += 1;
}

init();
