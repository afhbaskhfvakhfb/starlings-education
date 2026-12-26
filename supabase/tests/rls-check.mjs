// Runs supabase/schema.sql in an in-memory Postgres (PGlite) with stand-ins for Supabase's auth, storage, vault and pg_net,
// then checks every permission rule per role. Run: npm run test:db
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';

const schemaPath = process.argv[2] || new URL('../schema.sql', import.meta.url);
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name, extra); }
};

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema storage; create schema vault; create schema extensions; create schema net;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz,
    raw_user_meta_data jsonb not null default '{}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text default auth.uid()::text);
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  create table vault.secrets (name text, decrypted_secret text);
  create view vault.decrypted_secrets as select * from vault.secrets;
  create table net.calls (url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
    returns bigint language plpgsql as $$ begin insert into net.calls values (url, body, headers); return 1; end $$;
`);

let sql = fs.readFileSync(schemaPath, 'utf8').replace(/create extension[^;]*;/i, '');
await db.exec(sql);
// Run it twice: the file must be safely re-runnable.
await db.exec(sql);
console.log('schema applied twice OK');

await db.exec(`
  grant usage on schema public, auth, storage to anon, authenticated;
  grant all on all tables in schema public to anon, authenticated;
  grant all on all sequences in schema public to anon, authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant execute on function storage.foldername(text) to authenticated;
`);

async function as(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid || ''}', false);`);
  if (uid === 'anon') await db.exec(`select set_config('request.jwt.claim.sub', '', false); set role anon;`);
  else if (uid) await db.exec('set role authenticated;');
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const q = async (text, params) => (await db.query(text, params)).rows;
async function tryQ(text, params) {
  try { return { rows: await q(text, params) }; } catch (e) { return { error: e.message }; }
}
async function newUser(email, meta = {}, confirmed = true) {
  const [u] = await q(`insert into auth.users (email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3) returning id`,
    [email, JSON.stringify(meta), confirmed ? new Date().toISOString() : null]);
  return u.id;
}
const notes = async (uid) => q(`select type, email from notifications where user_id = $1 order by created_at, type`, [uid]);

console.log('\n-- profiles & roles');
const A = await newUser('admin@x.com', { full_name: 'Admin' });
await q(`update profiles set role = 'admin', blogger_status = 'approved' where id = $1`, [A]); // SQL editor bootstrap
const B = await newUser('blogger@x.com', { full_name: 'Bea', wants_blogger: true, application: 'I teach' });
const V = await newUser('visitor@x.com', { full_name: 'Vic' });
const U = await newUser('unverified@x.com', { full_name: 'Una' }, false);
let [pb] = await q(`select role, blogger_status, blogger_application, email_confirmed from profiles where id = $1`, [B]);
ok(pb.role === 'blogger' && pb.blogger_status === 'pending' && pb.blogger_application === 'I teach', 'blogger signup creates pending blogger profile');
ok((await notes(A)).some((n) => n.type === 'admin_queue'), 'admin notified of blogger application');

await as(V, () => tryQ(`update profiles set role = 'admin', suspended = false, full_name = 'Victor' where id = $1`, [V]));
let [pv] = await q(`select role, full_name from profiles where id = $1`, [V]);
ok(pv.role === 'visitor' && pv.full_name === 'Victor', 'visitor can rename self but cannot make self admin');

let r = await as(V, () => tryQ(`select id from profiles`));
ok(r.rows.length === 1, 'visitor only sees own profile');
r = await as('anon', () => tryQ(`select full_name from author_profiles`));
ok(r.rows && r.rows.some((x) => x.full_name === 'Bea') && !r.rows.some((x) => x.full_name === 'Victor'), 'anon sees author_profiles of bloggers only');

r = await as(B, () => tryQ(`insert into articles (slug, title, content) values ('b1', 'Bea draft', 'x')`));
ok(r.error, 'pending blogger cannot create article', JSON.stringify(r));

r = await as(V, () => tryQ(`update profiles set role = 'blogger', blogger_status = 'pending', blogger_application = 'pls' where id = $1`, [V]));
[pv] = await q(`select role, blogger_status from profiles where id = $1`, [V]);
ok(pv.blogger_status === 'pending', 'visitor can apply to become a blogger');
await q(`update profiles set role = 'visitor', blogger_status = 'none' where id = $1`, [V]); // reset

await as(A, () => q(`update profiles set blogger_status = 'approved' where id = $1`, [B]));
ok((await notes(B)).some((n) => n.type === 'blogger_approved' && n.email), 'blogger notified (with email) on approval');
r = await as(A, () => tryQ(`update profiles set role = 'visitor' where id = $1`, [A]));
ok(r.error && /own admin/.test(r.error), 'admin cannot demote themselves');

console.log('\n-- articles');
r = await as(B, () => tryQ(`insert into articles (slug, title, content, status, view_count) values ('b1', 'Bea post', 'hello', 'published', 999) returning status, view_count, author_id`));
ok(r.rows && r.rows[0].status === 'draft' && r.rows[0].view_count === 0 && r.rows[0].author_id === B, 'blogger insert as published is forced to draft', JSON.stringify(r));
r = await as(V, () => tryQ(`select id from articles`));
ok(r.rows.length === 0, 'visitor cannot see someone else\'s draft');
r = await as('anon', () => tryQ(`select id from articles`));
ok(r.rows.length === 0, 'anon cannot see drafts');

await as(B, () => q(`update articles set status = 'pending' where slug = 'b1'`));
ok((await notes(A)).filter((n) => n.type === 'admin_queue').length >= 2, 'admin notified when article submitted');
await as(B, () => tryQ(`update articles set status = 'published' where slug = 'b1'`));
let [art] = await q(`select status from articles where slug = 'b1'`);
ok(art.status === 'pending', 'blogger cannot publish own article');

await as(A, () => q(`update articles set status = 'declined', decline_reason = 'add sources' where slug = 'b1'`));
ok((await notes(B)).some((n) => n.type === 'article_declined'), 'author notified on decline');
await as(B, () => q(`update articles set content = 'better', status = 'pending' where slug = 'b1'`));
[art] = await q(`select status, decline_reason from articles where slug = 'b1'`);
ok(art.status === 'pending' && art.decline_reason === null, 'author can edit and resubmit declined article');

await as(A, () => q(`update articles set status = 'published' where slug = 'b1'`));
[art] = await q(`select status, published_at from articles where slug = 'b1'`);
ok(art.status === 'published' && art.published_at, 'admin approve publishes and stamps published_at');
ok((await notes(B)).some((n) => n.type === 'article_approved'), 'author notified on approval');
r = await as('anon', () => tryQ(`select title from articles`));
ok(r.rows.length === 1, 'anon can read published article');

await as(B, () => tryQ(`update articles set title = 'HACKED', view_count = 5000 where slug = 'b1'`));
[art] = await q(`select title, view_count from articles where slug = 'b1'`);
ok(art.title === 'Bea post' && art.view_count === 0, 'author cannot change live copy or view count directly');
await as(B, () => q(`update articles set pending_revision = '{"title":"Bea post v2","content":"v2","excerpt":"","tags":[]}' where slug = 'b1'`));
[art] = await q(`select title, pending_revision from articles where slug = 'b1'`);
ok(art.title === 'Bea post' && art.pending_revision, 'author edit of published article goes to pending_revision');
await as(A, () => q(`update articles set title = pending_revision->>'title', content = pending_revision->>'content', pending_revision = null, decline_reason = null where slug = 'b1'`));
[art] = await q(`select title from articles where slug = 'b1'`);
ok(art.title === 'Bea post v2', 'admin approving revision updates live copy');
ok((await notes(B)).some((n) => n.type === 'revision_approved'), 'author notified revision approved');

await as('anon', () => q(`select record_article_view('b1')`));
await as('anon', () => q(`select record_article_view('b1')`));
[art] = await q(`select view_count from articles where slug = 'b1'`);
ok(art.view_count === 2, 'anon can record views');
await as(V, () => q(`select record_article_view('b1')`));
[art] = await q(`select view_count, title, status from articles where slug = 'b1'`);
ok(art.view_count === 3 && art.status === 'published', 'logged-in reader view counted without altering article');

await as(A, () => q(`update articles set status = 'archived' where slug = 'b1'`));
r = await as('anon', () => tryQ(`select id from articles`));
ok(r.rows.length === 0, 'archived article hidden from public');
r = await as(B, () => tryQ(`update articles set title = 'x' where slug = 'b1'`));
ok(r.error && /Archived/.test(r.error), 'author cannot edit archived article');
await as(A, () => q(`update articles set status = 'published' where slug = 'b1'`));
ok((await notes(B)).some((n) => n.type === 'article_restored'), 'author notified on restore');

r = await as(B, () => tryQ(`delete from articles where slug = 'b1'`));
[art] = await q(`select count(*)::int c from articles`);
ok(art.c === 1, 'author cannot delete published article');

console.log('\n-- resources & downloads');
r = await as(B, () => tryQ(`insert into resources (title, file_path, status) values ('Worksheet', '${B}/w.pdf', 'published') returning id, status`));
ok(r.rows && r.rows[0].status === 'pending', 'blogger resource forced to pending', JSON.stringify(r));
const RID = r.rows[0].id;
r = await as(V, () => tryQ(`insert into resources (title, file_path) values ('nope', 'x.pdf')`));
ok(r.error, 'visitor cannot add resources');
r = await as(V, () => tryQ(`select log_resource_download($1)`, [RID]));
ok(r.error, 'cannot download pending resource');
await as(A, () => q(`update resources set status = 'published' where id = $1`, [RID]));
ok((await notes(B)).some((n) => n.type === 'resource_approved'), 'uploader notified on resource approval');

await as(B, () => q(`insert into storage.objects (bucket_id, name) values ('resources', '${B}/w.pdf')`));
r = await as(V, () => tryQ(`insert into storage.objects (bucket_id, name) values ('resources', '${V}/evil.pdf')`));
ok(r.error, 'visitor cannot upload to resources bucket');
r = await as(B, () => tryQ(`insert into storage.objects (bucket_id, name) values ('resources', '${V}/wrong-folder.pdf')`));
ok(r.error, 'blogger cannot upload into another user\'s folder');

r = await as(V, () => tryQ(`select log_resource_download($1) as path`, [RID]));
ok(r.rows && r.rows[0].path === `${B}/w.pdf`, 'verified visitor can download published resource', JSON.stringify(r));
r = await as(V, () => tryQ(`select name from storage.objects where bucket_id = 'resources'`));
ok(r.rows.length === 1, 'verified visitor can read published PDF object (for signed URL)');
r = await as('anon', () => tryQ(`select log_resource_download($1)`, [RID]));
ok(r.error, 'anon cannot download');
r = await as(U, () => tryQ(`select log_resource_download($1)`, [RID]));
ok(r.error, 'unverified user cannot download');
await as(A, () => q(`update profiles set suspended = true where id = $1`, [V]));
r = await as(V, () => tryQ(`select log_resource_download($1)`, [RID]));
ok(r.error, 'suspended user cannot download');
r = await as(V, () => tryQ(`update profiles set suspended = false where id = $1`, [V]));
[pv] = await q(`select suspended from profiles where id = $1`, [V]);
ok(pv.suspended === true, 'suspended user cannot unsuspend themselves');
await as(A, () => q(`update profiles set suspended = false where id = $1`, [V]));
const [res] = await q(`select download_count from resources where id = $1`, [RID]);
ok(res.download_count === 1, 'download counted once');

console.log('\n-- internal functions, stats, email, deletion');
r = await as(V, () => tryQ(`select notify($1, 'x', 'spam', null, true)`, [V]));
ok(r.error, 'browser users cannot call notify()');
r = await as(V, () => tryQ(`select admin_stats()`));
ok(r.error, 'visitor cannot read admin stats');
r = await as(A, () => tryQ(`select admin_stats() as s`));
const s = r.rows?.[0]?.s;
ok(s && s.users.total === 4 && s.articles.published === 1 && s.months.length === 12 && s.downloads_total === 1 && s.resources.published === 1, 'admin stats returns sensible numbers', JSON.stringify(r).slice(0, 300));

let [calls] = await q(`select count(*)::int c from net.calls`);
ok(calls.c === 0, 'no emails sent while Resend secrets are missing');
await q(`insert into vault.secrets values ('resend_api_key', 're_test'), ('email_from', 'Starlings <noreply@x.com>'), ('site_url', 'https://site.test')`);
await as(A, () => q(`update articles set status = 'archived' where slug = 'b1'`));
const mail = await q(`select url, body from net.calls`);
ok(mail.length === 1 && mail[0].body.to[0] === 'blogger@x.com' && mail[0].body.html.includes('https://site.test/account.html#articles'), 'notification email sent via Resend once secrets exist', JSON.stringify(mail).slice(0, 300));

r = await as(V, () => tryQ(`select admin_delete_user($1)`, [B]));
ok(r.error, 'visitor cannot delete other users');
r = await as(A, () => tryQ(`select delete_my_account()`));
ok(r.error && /only admin/.test(r.error), 'last admin cannot delete own account');
r = await as(B, () => tryQ(`select delete_my_account()`));
ok(!r.error, 'blogger can delete own account', JSON.stringify(r));
[art] = await q(`select author_id from articles where slug = 'b1'`);
ok(art && art.author_id === null, 'deleted author\'s article kept with author_id = null ("Former writer")');
r = await as(A, () => tryQ(`select admin_delete_user($1)`, [V]));
const [gone] = await q(`select count(*)::int c from profiles where id = $1`, [V]);
ok(!r.error && gone.c === 0, 'admin can delete a user');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
