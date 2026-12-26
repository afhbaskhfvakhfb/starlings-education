import { supabase, isConfigured } from '../lib/auth.js';
import { escapeHtml, formatDate, initials } from '../lib/format.js';
import { $ } from '../lib/ui.js';
import { sanitizeHtml } from '../lib/content.js';

const params = new URLSearchParams(window.location.search);
const slug = params.get('slug');
const preview = params.get('preview') === '1';
const showRevision = params.get('revision') === '1';
const root = $('#articleRoot');

function notFound() {
  document.title = 'Article not found — Starlings Education';
  root.innerHTML = `
    <section class="article-hero"><div class="container"><div class="article-hero__inner">
      <h1>Article not found</h1>
      <p>This article may have been moved or is no longer available.</p>
      <a class="btn btn--primary btn--sm" href="blog.html" style="margin-top:1rem">Back to the blog</a>
    </div></div></section>`;
}

async function init() {
  if (!isConfigured || !slug) return notFound();

  // RLS only returns non-published articles to their author or an admin, so previews are safe.
  const { data: article } = await supabase
    .from('articles')
    .select('*, categories(name, slug)')
    .eq('slug', slug)
    .maybeSingle();
  if (!article) return notFound();

  const a = showRevision && article.pending_revision ? { ...article, ...article.pending_revision } : article;
  let categoryName = article.categories?.name;
  if (showRevision && article.pending_revision && a.category_id !== article.category_id) {
    const { data: c } = await supabase.from('categories').select('name').eq('id', a.category_id).maybeSingle();
    categoryName = c?.name;
  }

  let author = null;
  if (article.author_id) {
    const { data } = await supabase.from('author_profiles').select('full_name, avatar_url, bio').eq('id', article.author_id).maybeSingle();
    author = data;
  }
  const authorName = article.author_id ? author?.full_name || 'Starlings Education' : 'Former writer';

  document.title = `${a.title} — Starlings Education`;
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute('content', a.excerpt || a.title);

  const banner = article.status !== 'published' || showRevision
    ? `<div class="preview-banner">Preview — ${showRevision ? 'proposed changes, not yet live' : `this article is ${escapeHtml(article.status)} and not visible to the public`}</div>`
    : '';

  root.innerHTML = `
    ${banner}
    <section class="article-hero">
      <div class="container"><div class="article-hero__inner">
        <a href="blog.html" class="link-btn">← All articles</a>
        ${categoryName ? `<div class="post-card__cat" style="margin-top:1rem">${escapeHtml(categoryName)}</div>` : ''}
        <h1>${escapeHtml(a.title)}</h1>
        <div class="article-hero__meta">
          ${author?.avatar_url ? `<img class="avatar" src="${escapeHtml(author.avatar_url)}" alt="" />` : `<span class="avatar avatar--initials">${escapeHtml(initials(authorName))}</span>`}
          <span><strong>${escapeHtml(authorName)}</strong></span>
          ${article.published_at ? `<span>${formatDate(article.published_at)}</span>` : ''}
        </div>
      </div></div>
    </section>
    <div class="container">
      ${a.cover_image_url ? `<img class="article-cover" src="${escapeHtml(a.cover_image_url)}" alt="" />` : ''}
      <article class="article-body">
        ${sanitizeHtml(a.content)}
        ${a.tags?.length ? `<div class="article-tags">${a.tags.map((t) => `<a class="tag" href="blog.html?tag=${encodeURIComponent(t)}">#${escapeHtml(t)}</a>`).join('')}</div>` : ''}
        ${author ? `<div class="author-box">
          ${author.avatar_url ? `<img class="avatar avatar--lg" src="${escapeHtml(author.avatar_url)}" alt="" />` : `<span class="avatar avatar--lg avatar--initials">${escapeHtml(initials(authorName))}</span>`}
          <div><strong>Written by ${escapeHtml(authorName)}</strong>${author.bio ? `<p>${escapeHtml(author.bio)}</p>` : ''}</div>
        </div>` : ''}
      </article>
    </div>`;

  if (article.status === 'published' && !preview) {
    const key = `viewed_${article.id}`;
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      supabase.rpc('record_article_view', { p_slug: slug });
    }
  }
}

init();
