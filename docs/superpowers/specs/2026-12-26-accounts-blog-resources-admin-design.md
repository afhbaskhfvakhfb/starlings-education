# Accounts, Blog, Resources & Admin Dashboard — Design

Date: 2026-12-26
Status: Approved in brainstorming, pending spec review

## Goal

Add user accounts, a blog with admin review, downloadable PDF resources, and an admin
dashboard with user management and infographic statistics to the existing Starlings
Education site (Vite + plain HTML/CSS/JS, deployed on Vercel). Existing pages and
styling stay unchanged; new pages match the current look.

## Decisions

| Topic | Decision |
|---|---|
| Backend | Supabase (Auth, Postgres, Storage, Edge Functions) |
| Frontend | Same stack: Vite multi-page, plain JS, new HTML pages |
| Roles | visitor, blogger, admin |
| Blogger onboarding | Separate "Sign up as a blogger" flow; account is `pending` until an admin approves |
| Visitor accounts | Yes; an account (verified email) is required to download resources |
| "Add account" | Account switching between multiple saved accounts in one browser |
| Notifications | On-site (bell + list) and email |
| Resource uploads | PDF only |
| Editor | Rich text (Quill) with images |
| Blog extras | Categories and tags (no comments or search for now) |
| Admins | Multiple; any admin can promote a user to admin |
| Account deletion | Articles stay published and are credited to "Former writer" |
| Email | Custom SMTP provider (e.g. Resend) sending from the user's own domain |

## Roles & permissions

- **Visitor:** reads published articles; after signing up and verifying email, can
  download published resources. Has the account page (profile, notifications, switch,
  delete).
- **Blogger:** everything a visitor can do. While `blogger_status = pending` or
  `rejected`, cannot create articles or resources. Once `approved`: create, edit and
  submit articles; submit PDF resources; sees their own items in every status.
- **Admin:** everything. Reviews, edits, approves, declines, archives and deletes
  articles and resources; manages users (approve or reject bloggers, change role,
  promote to admin, suspend, delete, resend verification); manages categories; views
  the dashboard.
- **Suspended** users (any role) can log in but cannot create, submit or download;
  they see a notice.

All rules are enforced with Supabase Row Level Security (RLS). The client is never
trusted.

## Data model (Postgres)

- `profiles` — `id` (= auth.users.id), `full_name`, `avatar_url`, `bio`,
  `role` (`visitor` | `blogger` | `admin`), `blogger_status` (`none` | `pending` |
  `approved` | `rejected`), `blogger_application` (text), `suspended` (bool),
  `created_at`. Created by a trigger on auth sign-up.
- `categories` — `id`, `name`, `slug`.
- `articles` — `id`, `slug` (unique), `title`, `excerpt`, `cover_image_url`,
  `content` (Quill HTML, sanitized on render), `category_id`, `tags` (text[]),
  `author_id` (nullable; set to null when the author is deleted → shown as
  "Former writer"), `status` (`draft` | `pending` | `published` | `declined` |
  `archived`), `decline_reason`, `pending_revision` (jsonb, see below),
  `published_at`, `created_at`, `updated_at`, `view_count`.
- `resources` — `id`, `title`, `description`, `file_path` (private storage),
  `uploader_id` (nullable), `status` (`pending` | `published` | `declined` |
  `archived`), `decline_reason`, `download_count`, `created_at`.
- `notifications` — `id`, `user_id`, `type`, `message`, `link`, `read`,
  `created_at`.
- `article_views` — `article_id`, `viewed_at` (for time-series stats).
- `resource_downloads` — `resource_id`, `user_id`, `downloaded_at`.

Storage buckets:
- `article-images` (public): covers and inline images.
- `avatars` (public).
- `resources` (private): PDFs, served only through short-lived signed URLs.

## Article lifecycle

`draft → pending → published | declined`; a declined article can be edited and
resubmitted (`→ pending`). Admin actions: approve, decline (reason required), edit,
archive (hidden from the public, restorable), unarchive, delete.

Editing a published article: the blogger's changes are saved to `pending_revision`
and the live version stays up. The admin approves the revision, which copies it into
the main fields, or declines it. Admin edits apply directly and notify the author.

Resources follow the same flow without revisions. Resources uploaded by an admin are
published immediately.

## Pages

New pages (each a Vite entry in `vite.config.js`):

- `blog.html` — published articles grid, category filter.
- `article.html?slug=…` — full article and author; records a view.
- `resources.html` — published resources; Download requires login and a verified
  email (redirects to login or sign-up with a return URL).
- `login.html` — login and a "Forgot password?" link.
- `signup.html` — visitor sign-up, with a link to the blogger sign-up.
- `signup-blogger.html` — sign-up and application (bio, motivation) → `pending`.
- `reset-password.html` — landing page for the reset email link.
- `account.html` — tabs: Profile (name, avatar, email change with re-verification,
  password), Notifications, Switch account, Delete account; for bloggers also My
  Articles (Drafts / Pending / Published / Declined with reason / Archived), the
  article editor, and Submit resource.
- `admin.html` — tabs: Dashboard, Review queue, Articles, Resources, Users,
  Categories.

Navbar on all pages (existing and new): "Log in" or an avatar menu (Account, Admin
for admins, Switch account, Log out) and a notification bell with an unread count.
"Blog" and "Resources" links are added to the nav.

## Account switching

The Supabase session for each logged-in account is stored in `localStorage` under a
per-user key. Switching swaps the active session (`supabase.auth.setSession`). "Add
account" opens login without signing out the current account. Logging out removes
only the active account.

## Admin dashboard (infographics)

Built with Chart.js and stat cards in the site's style.

- **Users:** totals by role; new sign-ups per month; pending blogger applications.
- **Articles:** counts by status; published per month.
- **Views:** total views; views over time; top 5 most-read articles.
- **Resources:** total resources; total downloads; downloads over time; top 5 most
  downloaded.
- **Action needed:** pending articles, resources and blogger applications, with
  links to the queue.

Aggregates come from Postgres views or RPC functions that only admins can execute.

## Notifications

A Postgres trigger on status changes inserts a `notifications` row. Emails are sent
by the `send-notification-email` Edge Function, called from a database webhook on
insert.

| Event | On-site | Email |
|---|---|---|
| Article or resource approved / declined / archived / edited by admin | author | author |
| Blogger application approved / rejected | applicant | applicant |
| New item pending review | all admins | — |

## Server-side (Edge Functions, service role)

- `delete-account` — the user deletes themselves, or an admin deletes a user. Nulls
  `author_id` / `uploader_id`, removes the profile and the auth user.
- `resource-download` — checks login, email verification and suspension; logs the
  download; returns a 60-second signed URL.
- `send-notification-email` — sends via SMTP / Resend.

## Security

- RLS on every table. Users read their own rows. The public reads only `published`
  articles, `published` resource metadata and categories. Only admins change
  `role`, `blogger_status`, `suspended` and article or resource status (except
  blogger transitions `draft → pending` and `declined → pending` on their own
  rows).
- Article HTML is sanitized with DOMPurify before rendering.
- PDF uploads are checked for MIME type and extension, with a 20 MB size limit.
- The service-role key lives only in Supabase function secrets, never in client
  code. The client uses the anon key from `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` (Vercel env vars).
- Email verification is required before downloading or writing.

## New dependencies

`@supabase/supabase-js`, `quill`, `chart.js`, `dompurify`.

## Build stages

Each stage is deployed only once it works.

1. **Foundation:** schema, RLS, storage buckets, auth pages (sign-up, blogger
   sign-up, login, verify, reset), navbar login state, account page (profile,
   email, password, switch, delete), admin shell with blogger approvals, Resend
   SMTP on the user's domain, first admin bootstrap. Also remove the temporary
   overflow diagnostic from the home page.
2. **Blog:** editor, drafts, submit, revisions, review queue, admin actions, public
   blog and article pages, categories and tags, notifications (on-site and email).
3. **Resources:** PDF upload (admin and blogger), review, gated signed-URL download,
   download logging.
4. **Dashboard:** stats RPCs, infographics, full user management.

## Setup the owner must do

1. Create a Supabase project; provide the project URL and anon key.
2. Create a Resend (or similar) account and verify the domain's DNS records;
   configure it as Supabase custom SMTP.
3. Add env vars in Vercel; add function secrets in Supabase.
4. Sign up, then promote their own account to admin with a provided SQL statement.

## Testing

- RLS checks per role, run as SQL against the database: a visitor cannot approve; a
  pending blogger cannot insert an article; a blogger cannot publish their own
  article or see others' drafts; anonymous users cannot get a resource URL; a
  suspended user cannot download.
- Manual browser walkthrough of each flow per stage, including mobile layout.
- `npm run build` succeeds, and every new page is in the Vite build.

## Out of scope (for now)

Comments, search, social login, scheduled publishing, an analytics service beyond
the view and download logs.
