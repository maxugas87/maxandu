# Maxandu

Website and internal team hub for Maxandu, a small studio that rebuilds websites for local businesses.

| File | What it is |
|---|---|
| `index.html` | Public marketing site. Its contact form saves enquiries to Supabase. |
| `intranet.html` | Team hub: sales pipeline (CRM), follow-ups, project checklists, playbook. Requires a login. |
| `config.js` | Your Supabase URL and public anon key. Empty = demo mode. |
| `supabase/schema.sql` | Database tables, access rules and triggers. Run once in Supabase. |
| `vendor/supabase-js-2.120.0.js` | Supabase client library (unmodified UMD build from npm). |

Everything is static HTML. There is no build step and no server to run. Supabase provides the database and logins.

## Demo mode

With `config.js` left empty, the hub runs without logins and stores data only in the current browser, with sample data to try. Use this to evaluate it. Don't use it for real client data.

## Current setup

- Supabase project **maxandu** (`bpmkwxeahpgkcozzroon`, Canada region, free plan) has the full schema applied, and its security check is clean.
- `config.js` points at that project, so the hub and contact form use it wherever the site is hosted.
- Still to do in the Supabase dashboard: steps 3–6 below (add yourself to the team, turn off public sign-ups, set the site URL, invite yourself).

## Turning on team logins (about 10 minutes)

1. **Create a project** at [supabase.com](https://supabase.com) (the free tier is enough to start). Pick a region near you.
2. **Create the database.** In the dashboard, open **SQL Editor → New query**, paste the whole of `supabase/schema.sql`, and click **Run**.
3. **Add yourself to the team list.** In the same editor, run:
   ```sql
   insert into public.team_members (email, name) values ('you@yourdomain.com', 'Your name');
   ```
4. **Lock down sign-ups.** Go to **Authentication → Sign In / Providers** and turn **off** "Allow new users to sign up". Only people you invite can then get an account.
5. **Set your site address.** Under **Authentication → URL Configuration**, set **Site URL** to where the hub is hosted, for example `https://yourdomain.com/intranet.html`. Add the same URL under **Redirect URLs**. Sign-in links and password resets go back to this address.
6. **Invite yourself.** Go to **Authentication → Users → Invite user** and enter your email. Click the link in the email, then choose a password under **Account** in the hub.
7. **Connect the site.** In **Project Settings → API**, copy the **Project URL** and the **anon / publishable** key into `config.js`. Never use the `service_role` / secret key: it bypasses every access rule.
8. **Deploy** the folder to any static host, for example Netlify, Vercel, Cloudflare Pages or GitHub Pages. It must be served over HTTPS for logins to work.

### Adding a teammate

Run `insert into public.team_members (email, name) values ('their@email.com', 'Sam');`, then invite them under **Authentication → Users**. The name is what appears in the "Assigned to" menu and on lead cards.

To remove someone, delete their row from `team_members`. They lose access immediately, and any leads assigned to them become **Unassigned**, ready to hand to someone else. Then delete their user under **Authentication → Users**.

## Assigning leads

Every lead has an **Assigned to** field. New leads you create are assigned to you; leads from the website form start unassigned. Use the **All leads / Assigned to me / Unassigned** filter on the Pipeline and Follow-ups pages; the hub remembers your choice. The Follow-ups count in the menu follows the same filter, so with "Assigned to me" it shows only your overdue and due-today follow-ups. Unassigned leads in Follow-ups have an **Assign to me** button.

## How access is protected

- The anon key in `config.js` is public by design. Row level security in `schema.sql` is what protects the data.
- Signed-in users whose email isn't in `team_members` can't read or change anything.
- Website visitors can only *add* a row to `enquiries`. They can't read anything. Each enquiry becomes a **New lead** in the pipeline automatically, with source "Website form".
- Every row records who last changed it (`updated_by`), set by the database.
- The contact form has a hidden spam-trap field. If spam gets through, add Supabase's CAPTCHA protection or a rate limit.

## Things to know

- **Two people editing the same lead at the same moment:** the last save wins. The hub shows who last changed a lead, and teammates' changes appear live.
- **Backups:** Supabase's free tier has no automatic backups you can restore yourself. Use **Export backup** in the hub regularly, or upgrade to a paid plan.
- **Free-tier pausing:** Supabase pauses free projects after a period of inactivity. Logging in regularly, or a paid plan, avoids this.
- **Already ran an older `schema.sql`?** Run the new one again. It's safe to re-run and adds the new columns.
- **Moving demo data over:** in demo mode, click **Export backup**. After you sign in, click **Import backup**. Imports always add records; they never overwrite.
