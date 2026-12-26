-- =====================================================================
-- STARLINGS EDUCATION — Supabase schema
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Safe to re-run: objects are created with IF NOT EXISTS / OR REPLACE.
-- =====================================================================

create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------
-- TABLES
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '',
  avatar_url text,
  bio text,
  role text not null default 'visitor' check (role in ('visitor', 'blogger', 'admin')),
  blogger_status text not null default 'none' check (blogger_status in ('none', 'pending', 'approved', 'rejected')),
  blogger_application text,
  suspended boolean not null default false,
  email_confirmed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  excerpt text not null default '',
  cover_image_url text,
  content text not null default '',
  category_id uuid references public.categories (id) on delete set null,
  tags text[] not null default '{}',
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'pending', 'published', 'declined', 'archived')),
  decline_reason text,
  pending_revision jsonb,
  published_at timestamptz,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists articles_status_idx on public.articles (status, published_at desc);
create index if not exists articles_author_idx on public.articles (author_id);

create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  file_path text not null,
  file_size bigint,
  uploader_id uuid default auth.uid() references public.profiles (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'published', 'declined', 'archived')),
  decline_reason text,
  download_count integer not null default 0,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists resources_status_idx on public.resources (status, published_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  message text not null,
  link text,
  email boolean not null default false,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

create table if not exists public.article_views (
  id bigserial primary key,
  article_id uuid not null references public.articles (id) on delete cascade,
  viewed_at timestamptz not null default now()
);

create table if not exists public.resource_downloads (
  id bigserial primary key,
  resource_id uuid not null references public.resources (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  downloaded_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- PERMISSION HELPERS
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and not suspended);
$$;

create or replace function public.can_write()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and not suspended
      and (role = 'admin' or (role = 'blogger' and blogger_status = 'approved'))
  );
$$;

-- True while a trusted internal function (view/download counting, account deletion) is running.
create or replace function public.bypassing()
returns boolean language sql stable as $$
  select coalesce(current_setting('starlings.bypass', true), 'off') = 'on';
$$;

-- Logged in, email verified, not suspended.
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (
    select 1 from profiles p join auth.users u on u.id = p.id
    where p.id = auth.uid() and not p.suspended and u.email_confirmed_at is not null
  );
$$;

-- ---------------------------------------------------------------------
-- NOTIFICATION HELPERS (internal — not callable from the browser)
-- ---------------------------------------------------------------------

create or replace function public.notify(p_user uuid, p_type text, p_message text, p_link text, p_email boolean)
returns void language sql security definer set search_path = public as $$
  insert into notifications (user_id, type, message, link, email)
  values (p_user, p_type, p_message, p_link, p_email);
$$;

create or replace function public.notify_admins(p_message text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notifications (user_id, type, message, link, email)
  select id, 'admin_queue', p_message, p_link, false
  from profiles
  where role = 'admin' and not suspended and id is distinct from auth.uid();
$$;

revoke execute on function public.notify(uuid, text, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.notify_admins(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- PROFILES: creation, sync, protection
-- ---------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  wants_blogger boolean := coalesce((new.raw_user_meta_data ->> 'wants_blogger')::boolean, false);
begin
  insert into profiles (id, email, full_name, bio, role, blogger_status, blogger_application, email_confirmed)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.raw_user_meta_data ->> 'bio',
    case when wants_blogger then 'blogger' else 'visitor' end,
    case when wants_blogger then 'pending' else 'none' end,
    new.raw_user_meta_data ->> 'application',
    new.email_confirmed_at is not null
  )
  on conflict (id) do nothing;

  if wants_blogger then
    perform notify_admins(
      'New blogger application from ' || coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.email),
      'admin.html#users'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep email + verification flag in sync when they change in auth.
create or replace function public.sync_user_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email or new.email_confirmed_at is distinct from old.email_confirmed_at then
    perform set_config('starlings.bypass', 'on', true);
    update profiles
       set email = new.email, email_confirmed = new.email_confirmed_at is not null
     where id = new.id;
    perform set_config('starlings.bypass', 'off', true);
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update on auth.users
  for each row execute function public.sync_user_email();

-- Non-admins may only edit their own name/avatar/bio, and may apply to be a blogger.
create or replace function public.protect_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('starlings.bypass', true), 'off') = 'on' or auth.uid() is null then
    return new; -- internal sync or SQL editor
  end if;

  new.id := old.id;
  new.created_at := old.created_at;
  new.email := old.email;
  new.email_confirmed := old.email_confirmed;

  if is_admin() then
    if new.id = auth.uid() and (new.role <> 'admin' or new.suspended) then
      raise exception 'You cannot remove your own admin access or suspend yourself.';
    end if;
    if new.blogger_status = 'approved' and new.role = 'visitor' then
      new.role := 'blogger';
    end if;
    return new;
  end if;

  new.suspended := old.suspended;

  if new.role is distinct from old.role or new.blogger_status is distinct from old.blogger_status then
    if old.role <> 'admin'
       and old.blogger_status in ('none', 'rejected')
       and new.blogger_status = 'pending'
       and new.role = 'blogger' then
      perform notify_admins(
        'New blogger application from ' || coalesce(nullif(new.full_name, ''), new.email),
        'admin.html#users'
      );
    else
      new.role := old.role;
      new.blogger_status := old.blogger_status;
      new.blogger_application := old.blogger_application;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile on public.profiles;
create trigger protect_profile
  before update on public.profiles
  for each row execute function public.protect_profile();

-- Tell the applicant when their blogger application is decided.
create or replace function public.notify_profile_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.blogger_status is distinct from old.blogger_status and auth.uid() is distinct from new.id then
    if new.blogger_status = 'approved' then
      perform notify(new.id, 'blogger_approved',
        'Your blogger application was approved! You can now write articles and submit resources.',
        'account.html#articles', true);
    elsif new.blogger_status = 'rejected' then
      perform notify(new.id, 'blogger_rejected',
        'Your blogger application was not approved this time. You can update your application and apply again from your account page.',
        'account.html', true);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_profile_change on public.profiles;
create trigger notify_profile_change
  after update on public.profiles
  for each row execute function public.notify_profile_change();

-- Public, read-only author info (names on articles).
create or replace view public.author_profiles as
  select id, full_name, avatar_url, bio from public.profiles where role in ('blogger', 'admin');
grant select on public.author_profiles to anon, authenticated;

-- ---------------------------------------------------------------------
-- ARTICLES: guard + notifications
-- ---------------------------------------------------------------------

create or replace function public.guard_article()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();

  if bypassing() or auth.uid() is null or is_admin() then
    if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
      new.published_at := coalesce(new.published_at, now());
    end if;
    if new.status in ('published', 'pending', 'draft') and (tg_op = 'INSERT' or new.status <> old.status) then
      new.decline_reason := null;
    end if;
    return new;
  end if;

  -- Author (approved blogger) path
  if tg_op = 'INSERT' then
    new.author_id := auth.uid();
    if new.status not in ('draft', 'pending') then new.status := 'draft'; end if;
    new.view_count := 0;
    new.published_at := null;
    new.decline_reason := null;
    new.pending_revision := null;
    return new;
  end if;

  new.author_id := old.author_id;
  new.view_count := old.view_count;
  new.published_at := old.published_at;
  new.created_at := old.created_at;

  if old.status = 'archived' then
    raise exception 'Archived articles cannot be edited.';
  end if;

  if old.status = 'published' then
    -- The live copy stays untouched; changes go into pending_revision for review.
    new.title := old.title;
    new.slug := old.slug;
    new.excerpt := old.excerpt;
    new.cover_image_url := old.cover_image_url;
    new.content := old.content;
    new.category_id := old.category_id;
    new.tags := old.tags;
    new.status := 'published';
    if new.pending_revision is not null and new.pending_revision is distinct from old.pending_revision then
      new.decline_reason := null;
    else
      new.decline_reason := old.decline_reason;
    end if;
    return new;
  end if;

  -- draft / pending / declined: author may save as draft or submit for review
  if new.status not in ('draft', 'pending') then new.status := old.status; end if;
  new.pending_revision := null;
  new.decline_reason := case when new.status = 'declined' then old.decline_reason else null end;
  return new;
end;
$$;

drop trigger if exists guard_article on public.articles;
create trigger guard_article
  before insert or update on public.articles
  for each row execute function public.guard_article();

create or replace function public.notify_article_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
  t text := '"' || new.title || '"';
  live_link text := 'article.html?slug=' || new.slug;
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      perform notify_admins('New article awaiting review: ' || t, 'admin.html#review');
    end if;
    return new;
  end if;

  -- Submitted for review (new article or changes to a published one)
  if (new.status = 'pending' and old.status <> 'pending')
     or (new.pending_revision is not null and new.pending_revision is distinct from old.pending_revision) then
    perform notify_admins(
      case when new.status = 'published' then 'Changes submitted for review on ' else 'New article awaiting review: ' end || t,
      'admin.html#review');
  end if;

  -- Everything below = someone other than the author acted on it
  if new.author_id is null or actor is null or actor = new.author_id then
    return new;
  end if;

  if new.status <> old.status then
    if new.status = 'published' and old.status = 'archived' then
      perform notify(new.author_id, 'article_restored', 'Your article ' || t || ' was restored and is live again.', live_link, true);
    elsif new.status = 'published' then
      perform notify(new.author_id, 'article_approved', 'Your article ' || t || ' was approved and is now live.', live_link, true);
    elsif new.status = 'declined' then
      perform notify(new.author_id, 'article_declined',
        'Your article ' || t || ' was declined. Reason: ' || coalesce(nullif(new.decline_reason, ''), 'no reason given') ||
        '. You can edit it and submit it again.', 'account.html#articles', true);
    elsif new.status = 'archived' then
      perform notify(new.author_id, 'article_archived', 'Your article ' || t || ' was archived by an admin and is no longer public.', 'account.html#articles', true);
    end if;
  elsif old.pending_revision is not null and new.pending_revision is null then
    if new.decline_reason is not null and new.decline_reason is distinct from old.decline_reason then
      perform notify(new.author_id, 'revision_declined',
        'Your changes to ' || t || ' were declined. Reason: ' || new.decline_reason || '. The original version is still live.',
        'account.html#articles', true);
    else
      perform notify(new.author_id, 'revision_approved', 'Your changes to ' || t || ' were approved and are now live.', live_link, true);
    end if;
  elsif (new.title, new.excerpt, new.content, new.cover_image_url, new.category_id, new.tags)
        is distinct from (old.title, old.excerpt, old.content, old.cover_image_url, old.category_id, old.tags) then
    perform notify(new.author_id, 'article_edited', 'An admin made edits to your article ' || t || '.',
      case when new.status = 'published' then live_link else 'account.html#articles' end, true);
  end if;
  return new;
end;
$$;

drop trigger if exists notify_article_change on public.articles;
create trigger notify_article_change
  after insert or update on public.articles
  for each row execute function public.notify_article_change();

-- ---------------------------------------------------------------------
-- RESOURCES: guard + notifications
-- ---------------------------------------------------------------------

create or replace function public.guard_resource()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();

  if bypassing() or auth.uid() is null or is_admin() then
    if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
      new.published_at := coalesce(new.published_at, now());
      new.decline_reason := null;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.uploader_id := auth.uid();
    new.status := 'pending';
    new.download_count := 0;
    new.published_at := null;
    new.decline_reason := null;
    return new;
  end if;

  -- Uploader editing a pending/declined resource = resubmit
  new.uploader_id := old.uploader_id;
  new.download_count := old.download_count;
  new.published_at := old.published_at;
  new.created_at := old.created_at;
  new.status := 'pending';
  new.decline_reason := null;
  return new;
end;
$$;

drop trigger if exists guard_resource on public.resources;
create trigger guard_resource
  before insert or update on public.resources
  for each row execute function public.guard_resource();

create or replace function public.notify_resource_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
  t text := '"' || new.title || '"';
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status <> 'pending') then
    perform notify_admins('New resource awaiting review: ' || t, 'admin.html#review');
  end if;

  if tg_op = 'INSERT' or new.uploader_id is null or actor is null or actor = new.uploader_id then
    return new;
  end if;

  if new.status <> old.status then
    if new.status = 'published' then
      perform notify(new.uploader_id, 'resource_approved', 'Your resource ' || t || ' was approved and is now available to download.', 'resources.html', true);
    elsif new.status = 'declined' then
      perform notify(new.uploader_id, 'resource_declined',
        'Your resource ' || t || ' was declined. Reason: ' || coalesce(nullif(new.decline_reason, ''), 'no reason given') || '.',
        'account.html#resources', true);
    elsif new.status = 'archived' then
      perform notify(new.uploader_id, 'resource_archived', 'Your resource ' || t || ' was archived by an admin.', 'account.html#resources', true);
    end if;
  elsif (new.title, new.description, new.file_path) is distinct from (old.title, old.description, old.file_path) then
    perform notify(new.uploader_id, 'resource_edited', 'An admin made edits to your resource ' || t || '.', 'account.html#resources', true);
  end if;
  return new;
end;
$$;

drop trigger if exists notify_resource_change on public.resources;
create trigger notify_resource_change
  after insert or update on public.resources
  for each row execute function public.notify_resource_change();

-- ---------------------------------------------------------------------
-- NOTIFICATION EMAILS (Resend via pg_net)
-- Needs Vault secrets: resend_api_key, email_from, site_url (see SETUP.md).
-- If they are missing, emails are skipped silently; on-site notifications still work.
-- ---------------------------------------------------------------------

create or replace function public.html_escape(t text)
returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;');
$$;

create or replace function public.send_notification_email()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text; v_from text; v_site text; v_to text; v_name text; v_url text; v_html text;
begin
  if not new.email then return new; end if;
  begin
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'resend_api_key';
    select decrypted_secret into v_from from vault.decrypted_secrets where name = 'email_from';
    select decrypted_secret into v_site from vault.decrypted_secrets where name = 'site_url';
    if v_key is null or v_from is null then return new; end if;

    select email, full_name into v_to, v_name from profiles where id = new.user_id;
    if v_to is null then return new; end if;

    v_url := rtrim(coalesce(v_site, ''), '/') || '/' || coalesce(new.link, 'account.html');
    v_html :=
      '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1a1a1a">'
      || '<div style="background:#800020;color:#fff;padding:20px 24px;border-radius:8px 8px 0 0">'
      || '<strong style="font-size:18px">Starlings Education</strong></div>'
      || '<div style="border:1px solid #e8e0dc;border-top:0;padding:24px;border-radius:0 0 8px 8px">'
      || '<p>Hi ' || html_escape(coalesce(nullif(v_name, ''), 'there')) || ',</p>'
      || '<p>' || html_escape(new.message) || '</p>'
      || '<p><a href="' || html_escape(v_url) || '" style="display:inline-block;background:#800020;color:#fff;'
      || 'padding:10px 22px;border-radius:999px;text-decoration:none">View details</a></p>'
      || '<p style="color:#555;font-size:12px">You are receiving this because you have an account on Starlings Education.</p>'
      || '</div></div>';

    perform net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
      body := jsonb_build_object(
        'from', v_from,
        'to', jsonb_build_array(v_to),
        'subject', 'Starlings Education — ' || left(new.message, 70),
        'html', v_html
      )
    );
  exception when others then
    raise warning 'Notification email failed: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists send_notification_email on public.notifications;
create trigger send_notification_email
  after insert on public.notifications
  for each row execute function public.send_notification_email();

-- ---------------------------------------------------------------------
-- RPCs CALLED FROM THE BROWSER
-- ---------------------------------------------------------------------

create or replace function public.record_article_view(p_slug text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform set_config('starlings.bypass', 'on', true);
  update articles set view_count = view_count + 1
   where slug = p_slug and status = 'published'
   returning id into v_id;
  if v_id is not null then
    insert into article_views (article_id) values (v_id);
  end if;
  perform set_config('starlings.bypass', 'off', true);
end;
$$;
grant execute on function public.record_article_view(text) to anon, authenticated;

create or replace function public.log_resource_download(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_path text;
begin
  if not is_active_user() then
    raise exception 'Please log in with a verified account to download resources.';
  end if;
  perform set_config('starlings.bypass', 'on', true);
  update resources set download_count = download_count + 1
   where id = p_id and status = 'published'
   returning file_path into v_path;
  perform set_config('starlings.bypass', 'off', true);
  if v_path is null then
    raise exception 'This resource is not available.';
  end if;
  insert into resource_downloads (resource_id, user_id) values (p_id, auth.uid());
  return v_path;
end;
$$;
grant execute on function public.log_resource_download(uuid) to authenticated;

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'Not logged in.'; end if;
  if exists (select 1 from profiles where id = auth.uid() and role = 'admin')
     and (select count(*) from profiles where role = 'admin') <= 1 then
    raise exception 'You are the only admin. Make someone else an admin before deleting your account.';
  end if;
  perform set_config('starlings.bypass', 'on', true);
  delete from auth.users where id = auth.uid();
  perform set_config('starlings.bypass', 'off', true);
end;
$$;
grant execute on function public.delete_my_account() to authenticated;

create or replace function public.admin_delete_user(p_user uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if p_user = auth.uid() then raise exception 'Use the account page to delete your own account.'; end if;
  perform set_config('starlings.bypass', 'on', true);
  delete from auth.users where id = p_user;
  perform set_config('starlings.bypass', 'off', true);
end;
$$;
grant execute on function public.admin_delete_user(uuid) to authenticated;

create or replace function public.admin_stats()
returns json language plpgsql stable security definer set search_path = public as $$
declare result json;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;

  with months as (
    select generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') as m
  )
  select json_build_object(
    'users', (select json_build_object(
        'total', count(*),
        'visitors', count(*) filter (where role = 'visitor'),
        'bloggers', count(*) filter (where role = 'blogger' and blogger_status = 'approved'),
        'admins', count(*) filter (where role = 'admin'),
        'pending_bloggers', count(*) filter (where blogger_status = 'pending'),
        'suspended', count(*) filter (where suspended)
      ) from profiles),
    'articles', (select json_build_object(
        'draft', count(*) filter (where status = 'draft'),
        'pending', count(*) filter (where status = 'pending'),
        'published', count(*) filter (where status = 'published'),
        'declined', count(*) filter (where status = 'declined'),
        'archived', count(*) filter (where status = 'archived'),
        'revisions', count(*) filter (where pending_revision is not null)
      ) from articles),
    'resources', (select json_build_object(
        'pending', count(*) filter (where status = 'pending'),
        'published', count(*) filter (where status = 'published'),
        'declined', count(*) filter (where status = 'declined'),
        'archived', count(*) filter (where status = 'archived')
      ) from resources),
    'views_total', (select coalesce(sum(view_count), 0) from articles),
    'downloads_total', (select coalesce(sum(download_count), 0) from resources),
    'months', (select json_agg(to_char(m, 'Mon YY') order by m) from months),
    'signups_by_month', (select json_agg((select count(*) from profiles p where date_trunc('month', p.created_at) = m) order by m) from months),
    'published_by_month', (select json_agg((select count(*) from articles a where a.published_at is not null and date_trunc('month', a.published_at) = m) order by m) from months),
    'views_by_month', (select json_agg((select count(*) from article_views v where date_trunc('month', v.viewed_at) = m) order by m) from months),
    'downloads_by_month', (select json_agg((select count(*) from resource_downloads d where date_trunc('month', d.downloaded_at) = m) order by m) from months),
    'top_articles', (select coalesce(json_agg(t), '[]'::json) from (
        select title, slug, view_count from articles where status = 'published' order by view_count desc, published_at desc limit 5) t),
    'top_resources', (select coalesce(json_agg(t), '[]'::json) from (
        select title, download_count from resources where status = 'published' order by download_count desc, published_at desc limit 5) t)
  ) into result;
  return result;
end;
$$;
grant execute on function public.admin_stats() to authenticated;

-- ---------------------------------------------------------------------
-- ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.articles enable row level security;
alter table public.resources enable row level security;
alter table public.notifications enable row level security;
alter table public.article_views enable row level security;
alter table public.resource_downloads enable row level security;

-- profiles
drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select using (id = auth.uid() or is_admin());
drop policy if exists "profiles: update own or admin" on public.profiles;
create policy "profiles: update own or admin" on public.profiles
  for update using (id = auth.uid() or is_admin()) with check (id = auth.uid() or is_admin());

-- categories
drop policy if exists "categories: public read" on public.categories;
create policy "categories: public read" on public.categories for select using (true);
drop policy if exists "categories: admin write" on public.categories;
create policy "categories: admin write" on public.categories
  for all using (is_admin()) with check (is_admin());

-- articles
drop policy if exists "articles: read" on public.articles;
create policy "articles: read" on public.articles
  for select using (status = 'published' or author_id = auth.uid() or is_admin());
drop policy if exists "articles: insert" on public.articles;
create policy "articles: insert" on public.articles
  for insert with check (can_write() and (author_id = auth.uid() or is_admin()));
drop policy if exists "articles: update" on public.articles;
create policy "articles: update" on public.articles
  for update using (is_admin() or (author_id = auth.uid() and can_write()))
  with check (is_admin() or (author_id = auth.uid() and can_write()));
drop policy if exists "articles: delete" on public.articles;
create policy "articles: delete" on public.articles
  for delete using (is_admin() or (author_id = auth.uid() and status in ('draft', 'declined')));

-- resources
drop policy if exists "resources: read" on public.resources;
create policy "resources: read" on public.resources
  for select using (status = 'published' or uploader_id = auth.uid() or is_admin());
drop policy if exists "resources: insert" on public.resources;
create policy "resources: insert" on public.resources
  for insert with check (can_write() and (uploader_id = auth.uid() or is_admin()));
drop policy if exists "resources: update" on public.resources;
create policy "resources: update" on public.resources
  for update using (is_admin() or (uploader_id = auth.uid() and can_write() and status in ('pending', 'declined')))
  with check (is_admin() or (uploader_id = auth.uid() and can_write()));
drop policy if exists "resources: delete" on public.resources;
create policy "resources: delete" on public.resources
  for delete using (is_admin() or (uploader_id = auth.uid() and status in ('pending', 'declined')));

-- notifications
drop policy if exists "notifications: own" on public.notifications;
create policy "notifications: own" on public.notifications
  for select using (user_id = auth.uid());
drop policy if exists "notifications: mark read" on public.notifications;
create policy "notifications: mark read" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notifications: delete own" on public.notifications;
create policy "notifications: delete own" on public.notifications
  for delete using (user_id = auth.uid());

-- analytics logs (written only by RPCs)
drop policy if exists "views: admin read" on public.article_views;
create policy "views: admin read" on public.article_views for select using (is_admin());
drop policy if exists "downloads: admin read" on public.resource_downloads;
create policy "downloads: admin read" on public.resource_downloads for select using (is_admin());

-- ---------------------------------------------------------------------
-- STORAGE
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('resources', 'resources', false, 20971520, array['application/pdf']),
  ('article-images', 'article-images', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Uploads go into a folder named after the uploader's user id.
drop policy if exists "article-images: writers upload" on storage.objects;
create policy "article-images: writers upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'article-images' and public.can_write() and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "article-images: owner or admin delete" on storage.objects;
create policy "article-images: owner or admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'article-images' and (owner_id = auth.uid()::text or public.is_admin()));

drop policy if exists "avatars: own upload" on storage.objects;
create policy "avatars: own upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "avatars: own delete" on storage.objects;
create policy "avatars: own delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and owner_id = auth.uid()::text);

drop policy if exists "resources: writers upload" on storage.objects;
create policy "resources: writers upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'resources' and public.can_write() and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "resources: read published or own" on storage.objects;
create policy "resources: read published or own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'resources' and (
      public.is_admin()
      or owner_id = auth.uid()::text
      or (public.is_active_user() and exists (
            select 1 from public.resources r where r.file_path = objects.name and r.status = 'published'))
    )
  );
drop policy if exists "resources: owner or admin delete" on storage.objects;
create policy "resources: owner or admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'resources' and (owner_id = auth.uid()::text or public.is_admin()));

-- ---------------------------------------------------------------------
-- SEED
-- ---------------------------------------------------------------------

insert into public.categories (name, slug) values
  ('Homeschooling', 'homeschooling'),
  ('Parenting', 'parenting'),
  ('Study Tips', 'study-tips'),
  ('Values & Character', 'values-character'),
  ('News & Updates', 'news-updates')
on conflict (slug) do nothing;
