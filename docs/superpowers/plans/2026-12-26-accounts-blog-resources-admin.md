# Accounts, Blog, Resources & Admin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Supabase-backed accounts, a reviewed blog, gated PDF resources and an admin dashboard to the Vite multi-page site.

**Architecture:** Plain-JS Vite pages call Supabase directly with the anon key. All permissions are enforced in Postgres (RLS plus triggers). Privileged actions (account deletion, stats, download logging, notification emails) are `security definer` SQL functions, and emails go through `pg_net` → Resend, so the owner deploys **one SQL file** and no Edge Functions.

**Tech Stack:** Vite 6, @supabase/supabase-js v2, Quill 2, Chart.js 4, DOMPurify, Vitest (pure-logic tests).

**Spec:** `docs/superpowers/specs/2026-12-26-accounts-blog-resources-admin-design.md`

## Global Constraints

- Existing pages keep their content and look; only the navbar gains Blog / Resources links and the account widget.
- No secrets in client code: only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- The site must still build and render if the env vars are missing; auth UI then shows "accounts coming soon".
- Work on branch `feature/accounts-blog-resources`; do not merge to `main` until the owner has created Supabase and reviewed.
- PDF uploads only, at most 20 MB.

## Deviation from the spec

The spec listed three Edge Functions. They are replaced by SQL equivalents so setup is a single SQL paste:
- `delete-account` → `delete_my_account()` / `admin_delete_user(uuid)`
- `resource-download` → `log_resource_download(uuid)`, plus a storage RLS policy and a client `createSignedUrl(path, 60)`
- `send-notification-email` → a trigger on `notifications` that calls Resend via `pg_net`, with the key in Vault

## File map

| File | Responsibility |
|---|---|
| `supabase/schema.sql` | Tables, RLS, triggers, RPCs, buckets, storage policies, seed categories |
| `src/lib/supabase.js` | `supabase` client (or `null`), `isConfigured` |
| `src/lib/format.js` | `escapeHtml`, `slugify`, `formatDate`, `statusLabel` (pure, tested) |
| `src/lib/accounts-store.js` | Saved accounts for switching (pure, storage injected, tested) |
| `src/lib/auth.js` | `getSession`, `getProfile`, `requireUser({role})`, `switchAccount`, `addAccount`, `logout`, session sync |
| `src/lib/ui.js` | `toast`, `confirmDialog`, `setLoading`, `renderNotConfigured` |
| `src/components/nav-auth.js` | Navbar login / avatar menu / notification bell |
| `src/styles/app.css` | Styles for all new UI, plus navbar breakpoint tweaks |
| `src/pages/*.js` | One module per new page |
| `*.html` (new) | blog, article, resources, login, signup, signup-blogger, reset-password, account, admin |
| `vite.config.js` | Register new entries |
| `.env.example`, `SETUP.md` | Owner setup guide |
| `tests/*.test.js` | Vitest unit tests |

## Tasks

- [ ] **1. Tooling:** branch; install deps (npm cache on D:); add vitest and a `test` script; `.env.example`.
- [ ] **2. Pure libs (TDD):** `format.js` and `accounts-store.js`, tests first.
- [ ] **3. Database:** `supabase/schema.sql` covering everything in the spec, as adjusted above.
- [ ] **4. Client core:** `supabase.js`, `auth.js`, `ui.js`, `nav-auth.js`, `app.css`; wire into `main.js`; add nav links to all existing pages; remove the overflow diagnostic.
- [ ] **5. Auth pages:** login, signup, signup-blogger, reset-password.
- [ ] **6. Account page:** profile, email, password, avatar, notifications, switch, delete; blogger tabs, editor, resource submit.
- [ ] **7. Public blog and resources pages:** blog, article, resources.
- [ ] **8. Admin page:** dashboard with charts, review queue, articles, resources, users, categories.
- [ ] **9. Verify:** `npm test`, `npm run build`, run the dev server and smoke-check the pages render; write `SETUP.md`; commit and push the branch.

## Key interfaces

- `supabase` — `SupabaseClient | null`; `isConfigured: boolean`.
- `getProfile(): Promise<Profile|null>`, where `Profile = {id,email,full_name,avatar_url,bio,role,blogger_status,suspended,email_confirmed}`.
- `requireUser({ admin?:bool, writer?:bool }): Promise<{session, profile}>` — redirects to `login.html?next=…` when logged out.
- `canWrite(profile)`: admin, or an approved blogger who isn't suspended.
- RPCs: `record_article_view(p_slug text)`, `log_resource_download(p_id uuid)`, `delete_my_account()`, `admin_delete_user(p_user uuid)`, `admin_stats() → json`, `mark_notifications_read(p_ids uuid[])`.
