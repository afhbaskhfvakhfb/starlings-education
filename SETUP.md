# Turning on accounts, blog, resources & admin

The website code is ready. These are the one-time steps to connect it to **Supabase** (logins, database, file storage) and **Resend** (emails). Allow about 30–45 minutes. Until these steps are done, the new pages show "coming soon" and the rest of the site works as before.

---

## 1. Create the Supabase project

1. Go to <https://supabase.com>, sign up and click **New project**.
2. Name: `starlings-education`. Choose a strong database password and save it somewhere safe. Region: **Mumbai (ap-south-1)** is closest to Pakistan.
3. Wait about 2 minutes for the project to be ready.

## 2. Create the database (one paste)

1. In Supabase, open **SQL Editor → New query**.
2. Open [`supabase/schema.sql`](supabase/schema.sql) from this project, copy **all** of it, paste it in and click **Run**.
3. You should see "Success. No rows returned". The file is safe to run again if you ever need to.

## 3. Login settings

In Supabase → **Authentication**:

1. **Sign In / Providers → Email**: make sure **Email** is enabled, and **Confirm email** is ON. Set **Minimum password length** to `8`.
2. **URL Configuration**:
   - **Site URL**: `https://starlings-education.vercel.app` (or your own domain once you connect it)
   - **Redirect URLs**: add each of these
     - `https://starlings-education.vercel.app/**`
     - `https://*.vercel.app/**` (so Vercel preview links work)
     - `http://localhost:5173/**` (for testing on your computer)
     - your own domain too, e.g. `https://yourdomain.com/**`

## 4. Emails (Resend, sent from your domain)

Supabase's built-in email only sends a few emails per hour, which isn't enough for a live site. Resend is free for up to 3,000 emails a month.

1. Sign up at <https://resend.com>.
2. **Domains → Add domain**: enter your domain. Resend shows a few DNS records. Add them wherever you manage your domain (GoDaddy, Namecheap, Cloudflare, etc.), then click **Verify**. This can take anywhere from a few minutes to a few hours.
3. **API Keys → Create API key** (permission: *Sending access*). Copy it; it starts with `re_`.
4. **Login emails** (verification, password reset). In Supabase → **Authentication → Emails → SMTP Settings**, enable custom SMTP:
   - Host: `smtp.resend.com` · Port: `465` · Username: `resend` · Password: *your `re_` API key*
   - Sender email: `noreply@yourdomain.com` · Sender name: `Starlings Education`
5. **Notification emails** (article approved or declined, etc.). In **SQL Editor**, run this with your own values:

   ```sql
   select vault.create_secret('re_YOUR_API_KEY', 'resend_api_key');
   select vault.create_secret('Starlings Education <noreply@yourdomain.com>', 'email_from');
   select vault.create_secret('https://starlings-education.vercel.app', 'site_url');
   ```

   To change one later: **Project Settings → Vault**.
6. Optional: in **Authentication → Emails → Templates**, edit the "Confirm signup" and "Reset password" wording to match your brand.

## 5. Connect the website (Vercel)

1. In Supabase → **Project Settings → API**, copy the **Project URL** and the **anon / publishable** key (the public one, **not** the `service_role` / secret key).
2. In Vercel → your project → **Settings → Environment Variables**, add both for **Production** and **Preview**:
   - `VITE_SUPABASE_URL` = the Project URL
   - `VITE_SUPABASE_ANON_KEY` = the anon / publishable key
3. **Deployments → … → Redeploy** so the new values take effect.

For testing on your computer, copy `.env.example` to `.env.local` and fill in the same two values, then run `npm run dev`.

## 6. Make yourself the first admin

1. On the website, click **Log in → Create a free account**, sign up with your own email and click the verification link.
2. In Supabase → **SQL Editor**, run (with your email):

   ```sql
   update public.profiles set role = 'admin', blogger_status = 'approved'
   where email = 'you@yourdomain.com';
   ```

3. Refresh the website. Your account menu now shows **Admin dashboard**. From then on you can make other people admins from **Admin → Users**.

## 7. Quick test checklist

- [ ] Sign up as a visitor, receive the verification email, log in
- [ ] "Forgot password?" sends a reset email and the link lets you set a new password
- [ ] In a private window, sign up as a blogger. In the admin queue, approve them. They get an email.
- [ ] As the blogger, write an article and submit it. It appears in **Admin → Review queue**.
- [ ] Decline with a reason. The blogger sees the reason, edits and resubmits, then you approve. It appears on **Blog**.
- [ ] As the blogger, edit the live article. The old version stays live until you approve the changes.
- [ ] Upload a PDF as admin. Log out: Download asks you to log in. Log in as a visitor: the PDF downloads.
- [ ] Account menu → **Add another account**, then switch between the two accounts
- [ ] The dashboard numbers and charts update

## Troubleshooting

- **"Accounts are coming soon" still shows:** the Vercel environment variables are missing or misspelled, or you didn't redeploy.
- **Verification or reset links go to the wrong site:** check Site URL and Redirect URLs in step 3.
- **No emails arrive:** check the Resend dashboard → *Logs*. Make sure the domain shows as *Verified*. Check spam.
- **Deleting an account fails with "permission denied for table users":** Supabase may have changed database permissions. Tell your developer; deletion can be moved to a small Supabase Edge Function.

## For developers

- `npm test` runs the unit tests (Vitest).
- `npm run test:db` runs `supabase/schema.sql` in an in-memory Postgres and checks every permission rule per role (52 checks).
- Design: `docs/superpowers/specs/2026-12-26-accounts-blog-resources-admin-design.md` · Plan: `docs/superpowers/plans/2026-12-26-accounts-blog-resources-admin.md`
