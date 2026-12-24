// Emails the team when a client sends a change request from elevensixfour.com/request.html.
// Called by the ticket_notify database trigger with {"id": "<ticket uuid>"}.
// Same safety rules as notify-enquiry: it trusts nothing but the id, loads the ticket
// itself, only for tickets under 15 minutes old that have not been emailed, and marks them.
//
// Deploy with verify_jwt off. Uses the same secrets as notify-enquiry:
//   SMTP_PASS (required), SMTP_USER, ALERT_TO, HUB_URL (optional)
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
  const { data: t, error } = await db.from('tickets')
    .update({ notified_at: new Date().toISOString() })
    .eq('id', id).is('notified_at', null).gt('created_at', since)
    .select('business,name,email,page,request,urgency,link,lang,created_at').maybeSingle();
  if (error) return reply(500, 'db: ' + error.message);
  if (!t) return reply(200, 'nothing to send');

  const urgent = t.urgency === 'urgent';
  const rows: [string, string][] = [['Business', t.business], ['Name', t.name], ['Email', t.email], ['Page', t.page], ['Urgency', t.urgency], ['Screenshot or link', t.link], ['Language', t.lang === 'es' ? 'Spanish' : 'English']];
  const text = `${urgent ? 'URGENT: ' : ''}Change request from ${t.business}\n\n` + rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n') +
    `\n\nWhat they want changed:\n${t.request}\n\nOpen the hub to see whether it's covered: ${HUB}#projects\nReply to this email to answer them directly.`;
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#06222e"><p style="font-size:18px;margin:0 0 12px">${urgent ? '<b style="color:#c4262e">URGENT</b> · ' : ''}<b>Change request</b> from ${esc(t.business)}</p>` +
    `<table style="border-collapse:collapse">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#3d5a66">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>` +
    `<p style="margin:14px 0 4px;color:#3d5a66">What they want changed</p><p style="margin:0;white-space:pre-wrap">${esc(t.request)}</p>` +
    `<p style="margin:20px 0"><a href="${esc(HUB)}#projects" style="background:#ff2e7e;color:#fff;padding:10px 16px;border-radius:999px;text-decoration:none;font-weight:bold">Open tickets in the hub</a></p>` +
    `<p style="color:#3d5a66;font-size:13px">The hub shows whether this is a free fix (first 14 days, bugs only), covered by their care plan, or work to quote. Reply to this email to answer ${esc(t.name || 'them')} directly.</p></div>`;
  try {
    const mail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: USER, pass } });
    await mail.sendMail({
      from: `"XIVIIV website" <${USER}>`, to: TO,
      replyTo: /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(t.email) ? t.email : undefined,
      subject: `${urgent ? 'URGENT ' : ''}Change request: ${t.business}`.slice(0, 150), text, html,
    });
  } catch (err) {
    await db.from('tickets').update({ notified_at: null }).eq('id', id);
    console.error('send failed', err);
    return reply(502, 'send failed: ' + (err as Error).message);
  }
  return reply(200, 'sent');
});
