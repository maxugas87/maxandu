// Call booking for the website, and the link between the hub calendar and Google Calendar.
// Deploy with verify_jwt off: visitors call it, and team actions check the sign-in below.
//
// Anyone:   slots  -> open call times (nothing about what fills the others)
//           book   -> takes one open time, adds the lead and the appointment, emails the visitor
//           sync   -> copies waiting hub changes to Google. Takes no input, so a stray call is harmless.
// Team:     status, connect, disconnect, calendars, setcalendars, list
// Google:   GET /callback after someone approves the connection
//
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (Google link), SMTP_PASS and optional SMTP_USER (email).
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import nodemailer from 'npm:nodemailer@6.9.16';

const env = (k: string) => Deno.env.get(k) ?? '';
const URL_ = env('SUPABASE_URL'), HUB = env('HUB_URL') || 'https://elevensixfour.com/intranet.html';
const USER = env('SMTP_USER') || 'info@elevensixfour.com';
const REDIRECT = `${URL_}/functions/v1/calendar/callback`, TZ = 'America/New_York';
const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const db = createClient(URL_, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/* ---------------------------------------------------------------- time: days and minutes are Eastern wall-clock */
const wall = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
};
const toUtc = (w: number) => { const g = w - (wall(w) - w); return w - (wall(g) - g); };
const dayMs = (d: string) => Date.parse(d + 'T00:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const ymd = (ms: number) => iso(ms).slice(0, 10), hm = (ms: number) => iso(ms).slice(11, 16);
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/* ---------------------------------------------------------------- Google */
type Link = { email: string; refresh_token: string; calendars: string[]; last_error: string | null };
const getLink = async () => { const { data, error } = await db.from('google_link').select('*').eq('id', 1).maybeSingle(); if (error) throw error; return data as Link | null; };
const note = (msg: string | null) => db.from('google_link').update({ last_error: msg?.slice(0, 300) ?? null }).eq('id', 1);
async function token(link: Link) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(8000), body: new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), refresh_token: link.refresh_token, grant_type: 'refresh_token' }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok || !b.access_token) throw new Error(b.error === 'invalid_grant' ? 'Google access ended. Connect again.' : 'Google sign-in failed: ' + (b.error ?? r.status));
  return b.access_token as string;
}
async function g(tok: string, method: string, path: string, body?: unknown) {
  const r = await fetch('https://www.googleapis.com/calendar/v3' + path, { method, signal: AbortSignal.timeout(8000), headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const b = r.status === 204 ? {} : await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, b };
}
const gid = (id: string) => id.replace(/-/g, '');   // a hub id without dashes is a valid Google event id

// deno-lint-ignore no-explicit-any
function toGoogle(e: any) {
  const s = dayMs(e.day) + (e.at ? mins(e.at) * 6e4 : 0);
  return {
    id: gid(e.id), status: 'confirmed', summary: e.title, location: e.place || '',
    description: [e.notes, 'From the XIVIIV hub. Change it there: ' + HUB + '#calendar'].filter(Boolean).join('\n\n'),
    start: e.at ? { dateTime: iso(toUtc(s)), timeZone: TZ } : { date: e.day },
    end: e.at ? { dateTime: iso(toUtc(s) + e.minutes * 6e4), timeZone: TZ } : { date: ymd(s + 864e5) },
    transparency: e.done || (!e.at && e.kind === 'Task') ? 'transparent' : 'opaque',
    extendedProperties: { private: { xiviivHub: '1' } },
  };
}
async function sync() {
  const link = await getLink(); if (!link) return { linked: false };
  let tok: string;
  try { tok = await token(link); } catch (e) { await note((e as Error).message); return { linked: true, error: (e as Error).message }; }
  let done = 0, bad = '';
  const { data: gone } = await db.from('google_deletes').select('event_id').limit(100);
  for (const x of gone ?? []) {
    const r = await g(tok, 'DELETE', `/calendars/primary/events/${gid(x.event_id)}`);
    if (r.ok || r.status === 404 || r.status === 410) { await db.from('google_deletes').delete().eq('event_id', x.event_id); done++; } else bad = r.b?.error?.message ?? String(r.status);
  }
  const { data: rows } = await db.from('events').select('*').eq('sync_dirty', true).gte('day', ymd(wall(Date.now()) - 864e5)).order('day').limit(100);
  for (const e of rows ?? []) {
    const body = toGoogle(e);
    let r = await g(tok, 'POST', '/calendars/primary/events', body);
    if (r.status === 409) r = await g(tok, 'PUT', `/calendars/primary/events/${body.id}`, body);
    // Only clear the flag if the appointment did not change again while Google was answering.
    if (r.ok) { await db.from('events').update({ sync_dirty: false }).eq('id', e.id).eq('updated_at', e.updated_at); done++; } else bad = r.b?.error?.message ?? String(r.status);
  }
  await note(bad ? 'Some appointments did not reach Google: ' + bad : null);
  return { linked: true, done, error: bad || undefined };
}

/* ---------------------------------------------------------------- open times */
async function openTimes() {
  const { data: s, error } = await db.from('booking_settings').select('*').eq('id', 1).single(); if (error) throw error;
  const now = wall(Date.now()), d0 = dayMs(ymd(now)), last = d0 + s.days_out * 864e5;
  const { data: evs, error: e2 } = await db.from('events').select('day,at,minutes,kind').eq('done', false).gte('day', ymd(d0 - 864e5)).lte('day', ymd(last)); if (e2) throw e2;
  const busy: [number, number][] = (evs ?? []).filter((e) => e.at || e.kind !== 'Task').map((e) => { const a = dayMs(e.day) + (e.at ? mins(e.at) * 6e4 : 0); return [a, a + (e.at ? e.minutes * 6e4 : 864e5)]; });
  const link = await getLink();
  if (link) {   // if Google can't answer, show no times rather than risk a double booking
    try {
      const r = await g(await token(link), 'POST', '/freeBusy', { timeMin: iso(toUtc(d0)), timeMax: iso(toUtc(last + 864e5)), items: link.calendars.map((id) => ({ id })) });
      if (!r.ok) throw new Error(r.b?.error?.message ?? 'Google answered ' + r.status);
      // deno-lint-ignore no-explicit-any
      for (const [id, c] of Object.entries(r.b.calendars ?? {}) as [string, any][]) {
        if (c.errors?.length) throw new Error(`Google can’t read the calendar ${id}. Untick it in the hub.`);
        for (const b of c.busy ?? []) busy.push([wall(Date.parse(b.start)), wall(Date.parse(b.end))]);
      }
    } catch (e) { await note((e as Error).message); throw e; }
  }
  const out: { day: string; at: string[] }[] = [];
  for (let d = d0; d <= last; d += 864e5) {
    if (!s.days.includes(new Date(d).getUTCDay())) continue;
    const at: string[] = [];
    for (let m = s.from_min; m + s.call_min <= s.to_min; m += s.every_min) {
      const a = d + m * 6e4, z = a + s.call_min * 6e4, gap = s.gap_min * 6e4;
      if (a - now >= s.notice_hours * 36e5 && !busy.some(([x, y]) => a - gap < y && z + gap > x)) at.push(hm(a));
    }
    if (at.length) out.push({ day: ymd(d), at });
  }
  return { days: out, minutes: s.call_min as number, enabled: s.enabled as boolean };
}

/* ---------------------------------------------------------------- email */
const icsText = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
function ics(id: string, title: string, desc: string, start: number, minutes: number) {
  const f = (ms: number) => iso(ms).replace(/[-:]|\.\d{3}/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//XIVIIV Solutions//Booking//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${id}@elevensixfour.com`, `DTSTAMP:${f(Date.now())}`, `DTSTART:${f(start)}`, `DTEND:${f(start + minutes * 6e4)}`, `SUMMARY:${icsText(title)}`, `DESCRIPTION:${icsText(desc)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

/* ---------------------------------------------------------------- booking */
// deno-lint-ignore no-explicit-any
async function book(b: any, test: boolean) {
  const t = (k: string, n: number) => String(b[k] ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
  if (t('hp', 50)) return json(200, { ok: true });   // spam trap
  const name = t('name', 120).replace(/\s+/g, ' '), biz = t('business', 200).replace(/\s+/g, ' '), email = t('email', 200).toLowerCase(), phone = t('phone', 60), es = b.lang === 'es';
  if (!name || !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(email) || phone.replace(/\D/g, '').replace(/^1/, '').length !== 10) return json(400, { error: 'details' });
  const day = t('day', 10), at = t('at', 5);
  const since = iso(Date.now() - 864e5);
  const [{ count: mine }, { count: all }] = await Promise.all([
    db.from('enquiries').select('id', { count: 'exact', head: true }).eq('email', email).gt('created_at', since),
    db.from('events').select('id', { count: 'exact', head: true }).eq('source', 'site').gt('created_at', since),
  ]);
  if ((mine ?? 0) >= 3 || (all ?? 0) >= 20) return json(429, { error: 'limit' });
  const open = await openTimes();
  if (!open.enabled && !test) return json(403, { error: 'off' });
  if (!open.days.some((d) => d.day === day && d.at.includes(at))) return json(409, { error: 'taken' });

  const start = toUtc(dayMs(day) + mins(at) * 6e4);
  const nice = (loc: string) => new Date(start).toLocaleString(loc, { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const lang = es ? 'Spanish' : 'English', site = t('website', 300), msg = t('message', 3000);
  const { data: ev, error } = await db.from('events').insert({
    title: `Call: ${biz || name}`.slice(0, 200), kind: 'Call', day, at, minutes: open.minutes, place: phone, source: 'site', who: USER,
    notes: [`${name} booked this on the website. Call ${phone}.`, `Speaks: ${lang} page`, `Email: ${email}`, site && `Website: ${site}`, msg && `Message: ${msg}`].filter(Boolean).join('\n'),
  }).select('id').single();
  if (error) return error.code === '23505' ? json(409, { error: 'taken' }) : (console.error(error), json(500, { error: 'save' }));

  // The enquiry makes the lead and emails the team, the same as the contact form.
  const { error: e2 } = await db.from('enquiries').insert({ name, business: biz, email, phone, website: site, message: `Booked a ${open.minutes}-minute call: ${nice('en-US')} Eastern. ${lang} page.${msg ? '\n\n' + msg : ''}` });
  if (e2) { console.error(e2); await db.from('events').delete().eq('id', ev.id); return json(500, { error: 'save' }); }
  const { data: lead } = await db.from('leads').select('id,log').eq('email', email).eq('src', 'Website form').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (lead) {
    await db.from('events').update({ lead_id: lead.id }).eq('id', ev.id);
    await db.from('leads').update({ stage: 'Meeting booked', next: day, lang: es ? 'es' : 'en', log: [{ d: ymd(wall(Date.now())), t: `Booked a call for ${nice('en-US')}` }, ...(lead.log ?? [])] }).eq('id', lead.id);
  }

  let emailed = false;
  try {
    if (!env('SMTP_PASS')) throw new Error('SMTP_PASS not set');
    const mail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: USER, pass: env('SMTP_PASS') }, connectionTimeout: 8000, socketTimeout: 10000 });
    const when = nice(es ? 'es-US' : 'en-US'), first = name.split(' ')[0].slice(0, 40);
    const text = es
      ? `Hola ${first}:\n\nSu llamada está reservada para el ${when}, hora del Este. Le llamaremos al ${phone}.\n\nRevisaremos su presencia en internet, le diremos qué falta y le mostraremos cómo se vería un sitio para su barbería. Sin compromiso.\n\n¿Necesita cambiarla o cancelarla? Responda a este correo.\n\nXIVIIV Solutions\nelevensixfour.com`
      : `Hi ${first},\n\nYour call is booked for ${when}, Eastern time. We’ll call you at ${phone}.\n\nWe’ll look at your current online presence, tell you what’s missing, and show you what a site for your shop would look like. No obligation.\n\nNeed to change or cancel it? Reply to this email.\n\nXIVIIV Solutions\nelevensixfour.com`;
    await mail.sendMail({ from: `"XIVIIV Solutions" <${USER}>`, to: email, subject: es ? `Su llamada: ${when}` : `Your call: ${when}`, text,
      attachments: [{ filename: es ? 'llamada.ics' : 'call.ics', contentType: 'text/calendar; charset=utf-8; method=PUBLISH', content: ics(ev.id, es ? 'Llamada con XIVIIV Solutions' : 'Call with XIVIIV Solutions', es ? `Le llamamos al ${phone}.` : `We call you at ${phone}.`, start, open.minutes) }] });
    emailed = true;
    if (!(await getLink())) await mail.sendMail({ from: `"XIVIIV website" <${USER}>`, to: USER, subject: `Call booked: ${biz || name}, ${nice('en-US')}`.slice(0, 150), text: `${name}${biz ? ', ' + biz : ''}\n${nice('en-US')} Eastern (${lang} page)\nCall ${phone}\n${email}\n\nIt is on the hub calendar: ${HUB}#calendar\nOpen the attached file to add it to your own calendar.`,
      attachments: [{ filename: 'call.ics', contentType: 'text/calendar; charset=utf-8; method=PUBLISH', content: ics(ev.id, `Call: ${biz || name}`, `Call ${phone}`, start, open.minutes) }] });
  } catch (e) { console.error('email failed', e); }
  return json(200, { ok: true, emailed });
}

/* ---------------------------------------------------------------- team actions */
async function teamEmail(req: Request) {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (jwt.split('.').length !== 3) return '';
  const { data } = await db.auth.getUser(jwt); const email = data.user?.email?.toLowerCase(); if (!email) return '';
  const { data: m } = await db.from('team_members').select('email').eq('email', email).maybeSingle();
  return m ? email : '';
}
// deno-lint-ignore no-explicit-any
async function team(b: any, who: string) {
  const link = await getLink();
  if (b.action === 'status') return json(200, { ready: !!(env('GOOGLE_CLIENT_ID') && env('GOOGLE_CLIENT_SECRET')), linked: !!link, email: link?.email, calendars: link?.calendars, error: link?.last_error, redirect: REDIRECT });
  if (b.action === 'connect') {
    if (!env('GOOGLE_CLIENT_ID') || !env('GOOGLE_CLIENT_SECRET')) return json(400, { error: 'The Google keys aren’t in Supabase yet.' });
    const state = crypto.randomUUID() + crypto.randomUUID();
    await db.from('google_states').delete().lt('created_at', iso(Date.now() - 6e5));
    const { error } = await db.from('google_states').insert({ state, email: who }); if (error) throw error;
    return json(200, { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: REDIRECT, response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', state, login_hint: who }) });
  }
  if (!link) return json(400, { error: 'Google Calendar isn’t connected.' });
  if (b.action === 'disconnect') {
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: link.refresh_token }) }).catch(() => {});
    const { error } = await db.from('google_link').delete().eq('id', 1); if (error) throw error;
    return json(200, { ok: true });
  }
  const tok = await token(link);
  if (b.action === 'calendars') {
    const r = await g(tok, 'GET', '/users/me/calendarList?maxResults=100'); if (!r.ok) throw new Error(r.b?.error?.message ?? 'Google error');
    // deno-lint-ignore no-explicit-any
    return json(200, { calendars: (r.b.items ?? []).map((c: any) => ({ id: c.primary ? 'primary' : c.id, name: c.summaryOverride || c.summary, on: link.calendars.includes(c.primary ? 'primary' : c.id) })) });
  }
  if (b.action === 'setcalendars') {
    const ids = [...new Set(['primary', ...(Array.isArray(b.calendars) ? b.calendars : []).map(String)])].filter((x) => x.length < 300).slice(0, 20);
    const { error } = await db.from('google_link').update({ calendars: ids, last_error: null }).eq('id', 1); if (error) throw error;
    return json(200, { ok: true });
  }
  if (b.action === 'list') {
    if (!/^\d{4}-\d\d-\d\d$/.test(b.from) || !/^\d{4}-\d\d-\d\d$/.test(b.to) || dayMs(b.to) - dayMs(b.from) > 70 * 864e5) return json(400, { error: 'dates' });
    const out: unknown[] = [];
    for (const c of link.calendars) {
      const r = await g(tok, 'GET', `/calendars/${encodeURIComponent(c)}/events?` + new URLSearchParams({ timeMin: iso(toUtc(dayMs(b.from))), timeMax: iso(toUtc(dayMs(b.to) + 864e5)), singleEvents: 'true', orderBy: 'startTime', maxResults: '500', timeZone: TZ }));
      if (!r.ok) continue;   // e.g. a calendar shared as "busy only": it still blocks call times
      for (const e of r.b.items ?? []) {
        if (e.extendedProperties?.private?.xiviivHub || e.status === 'cancelled' || e.eventType === 'workingLocation' || e.eventType === 'birthday') continue;
        const title = String(e.summary ?? 'Busy').slice(0, 200), url = String(e.htmlLink ?? '');
        if (e.start?.dateTime) { const a = wall(Date.parse(e.start.dateTime)); out.push({ id: e.id, title, url, day: ymd(a), at: hm(a), minutes: Math.round((Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)) / 6e4) }); }
        else if (e.start?.date) for (let d = Math.max(dayMs(e.start.date), dayMs(b.from)); d < dayMs(e.end.date) && d <= dayMs(b.to); d += 864e5) out.push({ id: e.id, title, url, day: ymd(d), at: '', minutes: 0 });
      }
    }
    return json(200, { events: out });
  }
  return json(400, { error: 'Unknown action' });
}

async function callback(url: URL) {
  const back = (q: string) => new Response(null, { status: 302, headers: { Location: `${HUB}?google=${q}#calendar`, 'Cache-Control': 'no-store' } });
  const code = url.searchParams.get('code'), state = url.searchParams.get('state') ?? '';
  const { data: st } = await db.from('google_states').delete().eq('state', state).gt('created_at', iso(Date.now() - 6e5)).select('email').maybeSingle();
  if (!st || !code) return back('cancelled');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), code, redirect_uri: REDIRECT, grant_type: 'authorization_code' }) });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.refresh_token) { console.error('google code exchange', t.error); return back('failed'); }
  if (!['calendar.events', 'calendar.freebusy', 'calendar.calendarlist.readonly'].every((s) => String(t.scope ?? '').split(' ').includes('https://www.googleapis.com/auth/' + s))) return back('partial');
  const me = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + t.access_token } })).json().catch(() => ({}));
  const { error } = await db.from('google_link').upsert({ id: 1, email: me.email ?? '', refresh_token: t.refresh_token, calendars: ['primary'], last_error: null, connected_by: st.email, connected_at: iso(Date.now()) });
  if (error) { console.error(error); return back('failed'); }
  await sync();
  return back('connected');
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  try {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method === 'GET' && url.pathname.endsWith('/callback')) return await callback(url);
    if (req.method !== 'POST') return json(405, { error: 'POST only' });
    const raw = await req.text(); if (raw.length > 10000) return json(413, { error: 'too long' });
    let b; try { b = JSON.parse(raw); } catch { return json(400, { error: 'bad request' }); }
    if (b?.action === 'sync') return json(200, await sync());
    if (b?.action === 'slots' || b?.action === 'book') {
      const test = b.preview === true && !!(await teamEmail(req));
      if (b.action === 'book') return await book(b, test);
      const { data: s } = await db.from('booking_settings').select('enabled').eq('id', 1).single();
      if (!s?.enabled && !test) return json(200, { on: false });
      const o = await openTimes();
      return json(200, { on: true, days: o.days, minutes: o.minutes });
    }
    const who = await teamEmail(req); if (!who) return json(401, { error: 'Sign in to the hub first.' });
    return await team(b, who);
  } catch (e) { console.error(e); return json(502, { error: (e as Error).message || 'Something went wrong' }); }
});
