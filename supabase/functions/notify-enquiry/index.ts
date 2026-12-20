// Emails the team when a website enquiry arrives.
// Called by the enquiry_notify database trigger with {"id": "<enquiry uuid>"}.
// No JWT: the function trusts nothing from the caller but an id. It loads the
// enquiry itself, only for enquiries under 15 minutes old that have not been
// emailed yet, and marks them sent, so a stray call can never send extra mail.
//
// Deploy with verify_jwt off. Secrets (Edge Functions → Secrets):
//   SMTP_PASS  required: Gmail App password for SMTP_USER
//   SMTP_USER  optional, default info@elevensixfour.com
//   ALERT_TO   optional, default info@elevensixfour.com (comma-separate several)
//   HUB_URL    optional, default https://elevensixfour.com/intranet.html
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import nodemailer from 'npm:nodemailer@6.9.16';

const USER = Deno.env.get('SMTP_USER') ?? 'info@elevensixfour.com';
const TO = Deno.env.get('ALERT_TO') ?? 'info@elevensixfour.com';
const HUB = Deno.env.get('HUB_URL') ?? 'https://elevensixfour.com/intranet.html';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const reply = (status: number, msg: string) => new Response(JSON.stringify({ msg }), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, 'POST only');
  let id = '';
  try { id = String((await req.json()).id ?? ''); } catch { /* bad body */ }
  if (!UUID.test(id)) return reply(400, 'bad id');

  const pass = Deno.env.get('SMTP_PASS');
  if (!pass) return reply(503, 'SMTP_PASS secret not set');

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: e, error } = await db.from('enquiries')
    .update({ notified_at: new Date().toISOString() })
    .eq('id', id).is('notified_at', null).gt('created_at', since)
    .select('name,business,email,phone,website,message,created_at').maybeSingle();
  if (error) return reply(500, 'db: ' + error.message);
  if (!e) return reply(200, 'nothing to send');

  const who = e.business || e.name || 'someone';
  const rows: [string, string][] = [['Name', e.name], ['Business', e.business], ['Email', e.email], ['Phone', e.phone], ['Website', e.website]];
  const text = `New website check request from ${who}\n\n` +
    rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n') +
    `\n\nMessage:\n${e.message || '(none)'}\n\nIt is already in the pipeline: ${HUB}\nReply to this email to answer them directly.`;
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#06222e"><p style="font-size:18px;margin:0 0 12px"><b>New website check request</b> from ${esc(who)}</p>` +
    `<table style="border-collapse:collapse">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#3d5a66">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>` +
    `<p style="margin:14px 0 4px;color:#3d5a66">Message</p><p style="margin:0;white-space:pre-wrap">${esc(e.message || '(none)')}</p>` +
    `<p style="margin:20px 0"><a href="${esc(HUB)}" style="background:#ff2e7e;color:#fff;padding:10px 16px;border-radius:999px;text-decoration:none;font-weight:bold">Open the pipeline</a></p>` +
    `<p style="color:#3d5a66;font-size:13px">Reply to this email to answer ${esc(e.name || 'them')} directly.</p></div>`;

  try {
    // Port 465 (SSL): Supabase blocks outgoing 25 and 587 from functions.
    const mail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: USER, pass } });
    await mail.sendMail({
      from: `"XIVIIV website" <${USER}>`, to: TO,
      replyTo: e.email && /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(e.email) ? e.email : undefined,
      subject: `New enquiry: ${who}`.slice(0, 150), text, html,
    });
  } catch (err) {
    await db.from('enquiries').update({ notified_at: null }).eq('id', id);  // allow a retry
    console.error('send failed', err);
    return reply(502, 'send failed: ' + (err as Error).message);
  }
  return reply(200, 'sent');
});
