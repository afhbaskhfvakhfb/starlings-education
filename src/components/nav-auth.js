/* Navbar account area: "Log in" or avatar menu + notification bell */
import { supabase, isConfigured, getSession, getProfile, isAdmin, accounts, logout, switchAccount, addAccount, loginUrl } from '../lib/auth.js';
import { escapeHtml, initials, formatDate } from '../lib/format.js';

function avatarHtml(name, email, url, cls = 'avatar') {
  return url
    ? `<img class="${cls}" src="${escapeHtml(url)}" alt="" />`
    : `<span class="${cls} ${cls}--initials">${escapeHtml(initials(name, email))}</span>`;
}

function closeAll(except) {
  document.querySelectorAll('.nav-auth__menu.open').forEach((m) => { if (m !== except) m.classList.remove('open'); });
}

export async function initNavAuth() {
  const links = document.querySelector('.navbar__links');
  if (!links) return;

  const wrap = document.createElement('div');
  wrap.className = 'nav-auth';
  const cta = links.querySelector('.navbar__cta');
  links.insertBefore(wrap, cta || null);

  if (!isConfigured) {
    wrap.innerHTML = `<a href="login.html" class="navbar__link nav-auth__login">Log in</a>`;
    return;
  }

  const session = await getSession();
  if (!session) {
    wrap.innerHTML = `<a href="${loginUrl()}" class="navbar__link nav-auth__login">Log in</a>`;
    return;
  }

  const profile = await getProfile();
  const name = profile?.full_name || session.user.email;
  const others = accounts.list().filter((a) => a.id !== session.user.id);

  wrap.innerHTML = `
    <div class="nav-auth__item">
      <button type="button" class="nav-auth__bell" aria-label="Notifications" data-toggle="bell">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>
        <span class="nav-auth__badge" hidden></span>
        <span class="nav-auth__mobile-label">Notifications</span>
      </button>
      <div class="nav-auth__menu nav-auth__menu--bell" data-menu="bell">
        <div class="nav-auth__menu-head">
          <strong>Notifications</strong>
          <button type="button" class="link-btn" data-act="read-all">Mark all read</button>
        </div>
        <div class="nav-auth__notes"><p class="nav-auth__empty">Loading…</p></div>
        <a href="account.html#notifications" class="nav-auth__menu-foot">See all notifications</a>
      </div>
    </div>
    <div class="nav-auth__item">
      <button type="button" class="nav-auth__avatar-btn" aria-label="Account menu" data-toggle="user">
        ${avatarHtml(name, session.user.email, profile?.avatar_url)}
        <span class="nav-auth__mobile-label">${escapeHtml(name)}</span>
      </button>
      <div class="nav-auth__menu nav-auth__menu--user" data-menu="user">
        <div class="nav-auth__who">
          ${avatarHtml(name, session.user.email, profile?.avatar_url)}
          <div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(session.user.email)}</small></div>
        </div>
        <a href="account.html" class="nav-auth__menu-link">My account</a>
        ${isAdmin(profile) ? '<a href="admin.html" class="nav-auth__menu-link">Admin dashboard</a>' : ''}
        ${others.length ? `<div class="nav-auth__menu-label">Switch account</div>` : ''}
        ${others.map((a) => `
          <button type="button" class="nav-auth__menu-link nav-auth__switch" data-switch="${escapeHtml(a.id)}">
            ${avatarHtml(a.name, a.email, a.avatar, 'avatar avatar--sm')}
            <span>${escapeHtml(a.name || a.email)}<small>${escapeHtml(a.email)}</small></span>
          </button>`).join('')}
        <button type="button" class="nav-auth__menu-link" data-act="add-account">+ Add another account</button>
        <button type="button" class="nav-auth__menu-link nav-auth__logout" data-act="logout">Log out</button>
      </div>
    </div>`;

  wrap.addEventListener('click', async (e) => {
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      e.stopPropagation();
      const menu = wrap.querySelector(`[data-menu="${toggle.dataset.toggle}"]`);
      closeAll(menu);
      menu.classList.toggle('open');
      return;
    }
    const sw = e.target.closest('[data-switch]');
    if (sw) return switchAccount(sw.dataset.switch);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'logout') return logout();
    if (act === 'add-account') return addAccount();
    if (act === 'read-all') {
      await supabase.from('notifications').update({ read: true }).eq('user_id', session.user.id).eq('read', false);
      loadNotifications();
    }
  });
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) closeAll(); });

  async function loadNotifications() {
    const { data } = await supabase
      .from('notifications')
      .select('id, message, link, read, created_at')
      .order('created_at', { ascending: false })
      .limit(8);
    const { count } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('read', false);

    const badge = wrap.querySelector('.nav-auth__badge');
    badge.hidden = !count;
    badge.textContent = count > 9 ? '9+' : String(count || '');

    const list = wrap.querySelector('.nav-auth__notes');
    if (!data || !data.length) {
      list.innerHTML = '<p class="nav-auth__empty">No notifications yet.</p>';
      return;
    }
    list.innerHTML = data.map((n) => `
      <a href="${escapeHtml(n.link || 'account.html#notifications')}" class="nav-auth__note ${n.read ? '' : 'is-unread'}" data-note="${n.id}">
        <span>${escapeHtml(n.message)}</span>
        <small>${formatDate(n.created_at)}</small>
      </a>`).join('');
  }

  wrap.querySelector('.nav-auth__notes').addEventListener('click', async (e) => {
    const note = e.target.closest('[data-note]');
    if (!note) return;
    e.preventDefault();
    await supabase.from('notifications').update({ read: true }).eq('id', note.dataset.note);
    window.location.href = note.getAttribute('href');
  });

  loadNotifications();
}
