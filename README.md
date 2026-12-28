# XIVIIV Solutions

Website and internal team hub for XIVIIV Solutions (elevensixfour), a small studio that rebuilds websites for local businesses.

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

## Deleting several at once

**Select** on the Pipeline and Projects pages lets you tick what's on screen and delete it together, with a confirmation and 20 seconds to undo. Undo also restores a project's logged time, its client's change-request link, and links to tickets, agreements and appointments.

## Calendar

The **Calendar** page shows appointments (the `events` table) beside dates already in the hub: lead follow-ups, launch dates, the current build phase's target and domain renewals. Booking an appointment from a lead can also move it to Meeting booked. The hub sends no reminders itself: **Add to Google Calendar** opens the appointment in Google, which does.

### Google Calendar and call booking

The `calendar` Edge Function (deploy with verify_jwt off) links the hub to one Google account and runs the call picker on the public site (`booking.js`).

- **Secrets** (Supabase → Edge Functions → Secrets): `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, from an *Internal* OAuth app of type *Web application*. Its redirect address is `https://bpmkwxeahpgkcozzroon.supabase.co/functions/v1/calendar/callback`. Turn on the Google Calendar API in the same Google Cloud project.
- **Hub to Google:** adding, changing or deleting an appointment sets `events.sync_dirty`, and a database trigger tells the function to copy it. Edits made in Google to a copied appointment don't come back.
- **Google to hub:** events from the chosen calendars show on the Calendar page and block call times.
- **Booking** is off until someone turns it on under Calendar. Hours, notice and days are saved in `booking_settings`. If Google can't answer, the site shows the plain contact form instead of risking a double booking.
- **Token:** `google_link` holds the Google token. Only the function can read it.

## Hosting on GitHub Pages at elevensixfour.com

The site is served at `https://elevensixfour.com` (the `CNAME` file sets this; `www` and the old `maxugas87.github.io/maxandu/` address redirect there). `.nojekyll` makes GitHub serve every file as is. The DNS records below are set in Squarespace (account.squarespace.com → Domains → elevensixfour.com → DNS → Custom records). Leave the Google Workspace records (MX, SPF, DKIM and the cal/docs/mail CNAMEs) alone.

1. **Turn on Pages:** repo **Settings → Pages → Build and deployment → Deploy from a branch**, choose the branch with the site and the `/ (root)` folder, then **Save**.
2. **Point the domain** at GitHub in your domain registrar's DNS settings:
   - Four `A` records for `elevensixfour.com` (host `@`): `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - Optional `AAAA` records for IPv6: `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`
   - A `CNAME` record for `www` pointing to `maxugas87.github.io`
   - Remove any other `A`/`AAAA` records on `@` (for example a registrar's parking page).
3. **Wait for DNS** (minutes to a few hours), then in **Settings → Pages** tick **Enforce HTTPS** once it's offered.
4. **Tell Supabase the address:** **Authentication → URL Configuration**: Site URL `https://elevensixfour.com/intranet.html`, and add `https://elevensixfour.com/intranet.html` and `https://www.elevensixfour.com/intranet.html` under Redirect URLs.

GitHub Pages ignores the `_headers` file (it's used by Netlify and Cloudflare Pages). The hub still stays out of search results through its `noindex` meta tag.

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

## Logo

The logo files are in `assets/`. They're vector SVGs drawn in Space Grotesk.
- `xiviiv-logo.svg`, `-white`, `-on-ink`: the stacked logo with "SOLUTIONS" underneath. For print, signage and the social banner.
- `xiviiv-wordmark.svg` and `-white`: one line. The site header uses an inline copy of this.
- `xiviiv-icon.svg`: the square app or social icon.
- `xiviiv-favicon.svg` and `apple-touch-icon.png`: the browser tab and phone home-screen icons.

Below about 120px wide, use the one-line wordmark instead of the stacked logo.

The code still uses "maxandu" internally: the `MAXANDU_CONFIG` variable, the browser storage keys, the repo name and the Supabase project name. Visitors never see these. Renaming them would wipe saved demo-mode data and change nothing anyone sees.

## New enquiry email

Each form enquiry emails info@elevensixfour.com with the details, plus a button that opens the pipeline. Hitting Reply answers the person who filled in the form.
- The `enquiry_notify` trigger (in `supabase/schema.sql`) calls the Edge Function in `supabase/functions/notify-enquiry/`.
- The function sends through Gmail on port 465.
- It needs one secret, which you set in Supabase → Edge Functions → Secrets: `SMTP_PASS`, the Gmail App password for info@.
- Optional settings: `ALERT_TO` (to send to more people, separated by commas) and `HUB_URL`.
- If an email fails, the enquiry is still saved and still appears in the pipeline.

## Signed agreement copy

When a client signs an agreement, the team gets an email with the signed copy attached. The client gets one too, in the agreement's language. That way a signed copy exists outside the database, in Gmail.
- **Attachments:** `Agreement - <business> - signed <date>.html` is the agreement as the client saw it, with both signatures and the signing record. Open it in a browser to print it or save it as a PDF. The team email also has a `record.json` with the exact stored text, so the fingerprint can be checked later. Neither one contains the signing link.
- **Fingerprint:** the email says whether the text still matches the fingerprint saved at signing. A subject starting with **CHECK** means it doesn't, so look at that agreement in the hub.
- **How it works:** the `contract_copy` trigger (in `supabase/schema.sql`) calls the Edge Function in `supabase/functions/notify-contract/` (deploy with `verify_jwt` off). It uses the same `SMTP_PASS` secret as the enquiry email. `contracts.copy_sent_at` records when the copy went out.
- **Team only:** to stop the client copy, set the secret `CONTRACT_COPY_CLIENT` to `off`.
- **If it fails:** the signature still counts. If the team email can't be sent, `copy_sent_at` stays empty. Open the signing link and use **Print or save as PDF** instead. Agreements signed before this was set up have no emailed copy, so save those the same way.

## Site check

The **Site check** tab in the hub checks a prospect's website and explains what's wrong in plain English, ready for a call or an email.
- **What it checks:** whether the site loads, HTTPS (including whether typing the plain address sends visitors to the secure version), phone setup, server speed, page title, Google description, copyright year, tap-to-call, PDF menus, outdated technology, link previews and image descriptions. It also names the site builder if it can tell (Wix, Squarespace, WordPress and so on).
- **Running it:** open a lead with a website and click **Check website**, or type an address on the tab.
- **Results:** a check linked to a lead is saved on it. You get a score on the pipeline card, a summary in the lead, and an activity entry. **Copy as email** turns the problems into a draft cold email.
- **Google scores** are optional: speed, SEO, accessibility and best practices, plus a phone screenshot. They run through Google PageSpeed Insights. Google's keyless allowance is shared and usually used up, so add a free key:
  1. In Google Cloud Console, create a project, enable the **PageSpeed Insights API**, and create an API key. Restrict it to that API.
  2. In Supabase → Edge Functions → Secrets, add `PAGESPEED_KEY` with the key.
- **Where the code lives:** the work happens in `supabase/functions/site-check/` (deployed with `verify_jwt` off). The function checks for itself that the caller is a signed-in team member, and it refuses private or internal addresses.

## Privacy and cold email

- **`privacy.html`** is the privacy policy. The contact form and the site footer link to it. If you add analytics, a newsletter or new services, update the page and its date.
- **What it promises** (keep to these): you'll stop contacting anyone who asks, answer access and deletion requests within 30 days, and delete enquiries no later than two years after the last contact, unless the person became a client.
- **Cold email footer:** the hub's cold email template and the Site check **Copy as email** both end with a mailing address and an opt-out line. Put your business mailing address in `config.js` (`mailingAddress`). Until then, the email shows `[Business mailing address]` for you to fill in.
- **Rules:** the playbook entry "Cold email rules (read first)" lists them. It isn't legal advice.

## Emailing leads

- **From a lead:** open it, click **Email ▾**, and pick a template. The hub fills in the contact's first name, the business, the website, your name, and the problems from the lead's last Site check (`[Site problems]`). It then opens a Gmail draft from your signed-in address, logs "Emailed: …" on the lead, and sets a follow-up in 3 days if none is set. Anything still in `[brackets]` is for you to fill in before sending.
- **Templates:** any Playbook entry whose text starts with `Subject:` becomes a template. Edit or add them in the Playbook. **Add … new starter templates** adds any that are missing without touching your edits.
- **Letterhead:** a Gmail draft link can only carry plain text, so the branding lives in each person's Gmail signature. Make it at `signature.html` (Playbook → **Email signature**), then paste it into Gmail → Settings → Signature. It includes the logo (`assets/xiviiv-email-logo.png`) and your mailing address, which sales emails need.

## One-page review

In **Site check**, **One-page review** opens the result as a branded one-page report in a new tab. It shows the score, each problem in plain English with how you'd fix it, what's working, Google's scores if you ran them, and a recommended package (Refresh, Rebuild or Care plan). Click any text to edit it, then use **Print or save as PDF** to attach it to the "Your free website review" email or bring it to a walk-in. Making one is logged on the linked lead. It's sized for US Letter. With more than five problems the list switches to two columns, so it stays on one page.

## Icons

- `favicon.ico` (16, 32 and 48 px) and `assets/xiviiv-favicon.svg` are the browser tab icons.
- `apple-touch-icon.png` (180 px, solid background, no rounded corners: iOS rounds them itself) is used for iPhone and iPad favorites and the home screen. It sits at the site root because iOS looks there.
- `site.webmanifest` has 192 and 512 px icons for Android.
- iOS caches these icons hard. After changing them, bump the `?v=` number on the apple-touch-icon link, then delete the favorite and add it again.
