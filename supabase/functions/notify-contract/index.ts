// Emails a copy of an agreement the moment a client signs it, so a signed copy
// lives outside the database: in the team's inbox (and Sent folder) and the client's.
// Called by the contract_copy database trigger with {"id": "<contract uuid>"}.
//
// Same safety rules as notify-enquiry: it trusts nothing from the caller but an id.
// It loads the contract itself, only if it was signed in the last 15 minutes and no
// copy has gone out yet, and marks it, so a stray call can never send extra mail.
//
// Each email carries two attachments:
//   Agreement ... .html   the signed agreement as the client saw it, with both
//                         signatures and the signing record. Opens in any browser;
//                         print it or save it as a PDF from there.
//   ... record.json       the exact stored text and signing details, so the
//                         fingerprint (doc_hash) can be checked later. No signing link.
//
// Deploy with verify_jwt off. Uses the same secrets as notify-enquiry:
//   SMTP_PASS (required), SMTP_USER, ALERT_TO, HUB_URL (optional)
//   CONTRACT_COPY_CLIENT  optional: set to "off" to email only the team
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import nodemailer from 'npm:nodemailer@6.9.16';
import { LOGO_SVG } from './logo.ts';

const USER = Deno.env.get('SMTP_USER') ?? 'info@elevensixfour.com';
const TO = Deno.env.get('ALERT_TO') ?? 'info@elevensixfour.com';
const HUB = Deno.env.get('HUB_URL') ?? 'https://elevensixfour.com/intranet.html';
const TO_CLIENT = (Deno.env.get('CONTRACT_COPY_CLIENT') ?? 'on').toLowerCase() !== 'off';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const reply = (status: number, msg: string) => new Response(JSON.stringify({ msg }), { status, headers: { 'Content-Type': 'application/json' } });
const when = (iso: string, lang: string) => new Date(iso).toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/New_York' }) + ' ET';
const fileSafe = (s: string) => s.normalize('NFKD').replace(/[^\p{L}\p{N} ._-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Client';

async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Row = {
  id: string; business: string; contact: string; email: string; lang: string; terms_version: string;
  html_en: string; html_es: string; provider_name: string; provider_signed_at: string;
  signer_name: string; signed_at: string; signer_ip: string | null; signer_agent: string | null;
  doc_hash: string | null; total: number; deposit: number; care_plan: string; care_price: number; created_at: string;
};

// One standalone page: the agreement in each language it was written in, then the signatures.
function agreementPage(c: Row) {
  const L = { en: { prov: 'Provider', cli: 'Client', on: 'Signed electronically on', rec: 'Signing record' },
              es: { prov: 'Proveedor', cli: 'Cliente', on: 'Firmado electrónicamente el', rec: 'Registro de firma' } };
  const sigs = (lang: 'en' | 'es') => `<div class="sig">
  <div><b>${L[lang].prov}</b><p class="name">${esc(c.provider_name)}</p><small>${L[lang].on} ${esc(when(c.provider_signed_at, lang))}</small></div>
  <div><b>${L[lang].cli}</b><p class="name">${esc(c.signer_name)}</p><small>${L[lang].on} ${esc(when(c.signed_at, lang))}</small></div>
</div>`;
  // The agreement text was written by XIVIIV's own hub with every client detail escaped,
  // and is the same markup the signing page showed the client.
  const versions = [`<section lang="en">${c.html_en}${sigs('en')}</section>`];
  if (c.html_es) versions.push(`<section lang="es" class="next">${c.html_es}${sigs('es')}</section>`);
  const record = [
    ['Business', c.business], ['Signed by', c.signer_name], ['Signed at', c.signed_at],
    ['Signer IP', c.signer_ip || '—'], ['Signer browser', c.signer_agent || '—'],
    ['Terms version', c.terms_version], ['Document fingerprint (SHA-256 of the English then Spanish text)', c.doc_hash || '—'],
    ['Agreement id', c.id],
  ];
  return `<!DOCTYPE html>
<html lang="${c.lang === 'es' ? 'es' : 'en'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signed agreement · ${esc(c.business)} · XIVIIV Solutions</title>
<style>
body{margin:0;background:#fff;color:#06222e;font:16px/1.6 Inter,Arial,system-ui,sans-serif}
main{max-width:820px;margin:0 auto;padding:28px 20px 48px}
.logo svg{height:64px;width:auto;display:block;margin:0 0 18px}
.k-doc h2{font:700 30px/1.15 "Space Grotesk",Arial,sans-serif;margin:0 0 6px}
.k-doc h3{font:600 19px/1.3 "Space Grotesk",Arial,sans-serif;margin:26px 0 6px}
.k-doc p{margin:0 0 10px}.k-doc ul{margin:0 0 10px;padding-left:22px}
.k-meta{color:#3d5a66;font-size:14px}
.k-note{background:#ffe9f1;border-radius:10px;padding:10px 14px;font-size:14px}
.k-doc table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-size:15px}
.k-doc th,.k-doc td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid #b9dce8}
.k-doc th{font-weight:600;width:58%}.k-parties th{width:22%}
.k-fees td{text-align:right;white-space:nowrap}
.k-fees .tot th,.k-fees .tot td{font-weight:700;border-top:2px solid #06222e}
.sig{margin-top:22px;display:grid;grid-template-columns:1fr 1fr;gap:14px}
.sig div{border:1px solid #b9dce8;border-radius:14px;padding:14px 16px;break-inside:avoid}
.sig b{display:block;font:600 13px Arial,sans-serif;color:#3d5a66;text-transform:uppercase;letter-spacing:.05em}
.sig .name{font:600 22px/1.3 "Brush Script MT","Segoe Script",cursive;margin:6px 0 2px}
.sig small{color:#3d5a66}
.next{margin-top:40px;padding-top:28px;border-top:2px dashed #b9dce8;break-before:page}
.rec{margin-top:36px;font-size:13px;color:#3d5a66;break-inside:avoid}
.rec table{border-collapse:collapse;width:100%}.rec td{padding:4px 8px 4px 0;vertical-align:top;word-break:break-all}
.rec td:first-child{white-space:nowrap;padding-right:16px;word-break:normal}
@media(max-width:600px){.sig{grid-template-columns:1fr}}
@media print{body{font-size:12pt}main{padding:0;max-width:none}.k-doc h3{break-after:avoid}}
</style></head><body><main>
<div class="logo">${LOGO_SVG}</div>
${versions.join('\n')}
<div class="rec"><h3>${L.en.rec}</h3><table>${record.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table></div>
</main></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, 'POST only');
  let id = '';
  try { id = String((await req.json()).id ?? ''); } catch { /* bad body */ }
  if (!UUID.test(id)) return reply(400, 'bad id');

  const pass = Deno.env.get('SMTP_PASS');
  if (!pass) return reply(503, 'SMTP_PASS secret not set');

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  // Claim the copy first, so two calls can't both send it. Never select the signing token.
  const { data: c, error } = await db.from('contracts')
    .update({ copy_sent_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'signed').is('copy_sent_at', null).gt('signed_at', since)
    .select('id,business,contact,email,lang,terms_version,html_en,html_es,provider_name,provider_signed_at,signer_name,signed_at,signer_ip,signer_agent,doc_hash,total,deposit,care_plan,care_price,created_at')
    .maybeSingle<Row>();
  if (error) return reply(500, 'db: ' + error.message);
  if (!c) return reply(200, 'nothing to send');

  const hashOk = !!c.doc_hash && (await sha256(c.html_en + (c.html_es || ''))) === c.doc_hash;
  const day = c.signed_at.slice(0, 10);
  const base = `Agreement - ${fileSafe(c.business)} - signed ${day}`;
  const attachments = [
    { filename: `${base}.html`, content: agreementPage(c), contentType: 'text/html; charset=utf-8' },
    { filename: `${base} - record.json`, contentType: 'application/json; charset=utf-8',
      content: JSON.stringify({ ...c, copy_sent_at: undefined, fingerprint_checked: hashOk }, null, 1) },
  ];
  const clientOk = EMAIL.test(c.email || '');
  const es = c.lang === 'es';

  try {
    // Port 465 (SSL): Supabase blocks outgoing 25 and 587 from functions.
    const mail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: USER, pass } });

    // 1. The team's copy. This is the one that matters, so it goes first.
    const rows: [string, string][] = [['Business', c.business], ['Signed by', c.signer_name], ['Signed at', when(c.signed_at, 'en')],
      ['Total', `$${Number(c.total).toFixed(2)} (deposit $${Number(c.deposit).toFixed(2)} due now)`],
      ['Monthly plan', c.care_plan === 'none' ? 'None' : `${c.care_plan}, $${Number(c.care_price).toFixed(2)}/month`],
      ['Client email', c.email || '(none on file)'],
      ['Client copy', !TO_CLIENT ? 'Not sent (turned off)' : clientOk ? 'Emailed to the client' : 'Not sent: no valid client email'],
      ['Fingerprint', hashOk ? 'Matches the signed text' : 'DOES NOT MATCH: check this agreement in the hub']];
    await mail.sendMail({
      from: `"XIVIIV agreements" <${USER}>`, to: TO,
      replyTo: clientOk ? c.email : undefined,
      subject: `${hashOk ? '' : 'CHECK '}Signed: ${c.business} agreement`.slice(0, 150),
      text: `${c.signer_name} signed the agreement for ${c.business}.\n\n` + rows.map(([k, v]) => `${k}: ${v}`).join('\n') +
        `\n\nThe signed copy is attached. Keep this email: it is the signed copy outside the database.\nCollect the deposit next. Hub: ${HUB}#projects`,
      html: `<div style="font:15px/1.5 Arial,sans-serif;color:#06222e"><p style="font-size:18px;margin:0 0 12px"><b>Agreement signed</b> by ${esc(c.signer_name)} for ${esc(c.business)}</p>` +
        `<table style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#3d5a66">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>` +
        `<p style="margin:14px 0">The signed copy is attached. Keep this email: it is the signed copy outside the database.</p>` +
        `<p style="margin:20px 0"><a href="${esc(HUB)}#projects" style="background:#ff2e7e;color:#fff;padding:10px 16px;border-radius:999px;text-decoration:none;font-weight:bold">Open the hub</a></p></div>`,
      attachments,
    });

    // 2. The client's copy, best effort: a failure here is logged and does not undo the team copy.
    if (TO_CLIENT && clientOk) {
      const first = (c.contact || c.signer_name).split(/\s+/)[0];
      const text = es
        ? `Hola ${first}:\n\nGracias por firmar el acuerdo de ${c.business}. Adjuntamos su copia firmada: ábrala en su navegador para leerla, imprimirla o guardarla como PDF.\n\nSi tiene alguna pregunta, responda a este correo.\n\nXIVIIV Solutions\ninfo@elevensixfour.com`
        : `Hi ${first},\n\nThank you for signing the agreement for ${c.business}. Your signed copy is attached: open it in your browser to read, print or save it as a PDF.\n\nIf you have any questions, just reply to this email.\n\nXIVIIV Solutions\ninfo@elevensixfour.com`;
      try {
        await mail.sendMail({
          from: `"XIVIIV Solutions" <${USER}>`, to: c.email, replyTo: USER,
          subject: (es ? `Su acuerdo firmado: ${c.business}` : `Your signed agreement: ${c.business}`).slice(0, 150),
          text, html: `<div style="font:15px/1.6 Arial,sans-serif;color:#06222e;white-space:pre-wrap">${esc(text)}</div>`,
          attachments: [attachments[0]],
        });
      } catch (err) {
        console.error('client copy failed', err);
      }
    }
  } catch (err) {
    await db.from('contracts').update({ copy_sent_at: null }).eq('id', id);  // team copy failed: allow a retry
    console.error('send failed', err);
    return reply(502, 'send failed: ' + (err as Error).message);
  }
  return reply(200, 'sent');
});
