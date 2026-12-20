// Checks a prospect's website and explains the problems in plain English.
// POST {"url": "example.com"}                 -> quick check (our own, a few seconds)
// POST {"url": "example.com", "google": true} -> Google PageSpeed scores (15-60 s)
// Only signed-in team members may call it (checked below; deploy with verify_jwt off).
// Optional secret PAGESPEED_KEY: a free Google API key with the PageSpeed Insights API
// enabled. Without it Google's shared keyless quota is usually used up.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 XIVIIV-SiteCheck';
const MAX_BYTES = 3_000_000;

/* ---------------------------------------------------------------- safety:
   only public web addresses, so the function can't be used to poke at
   private networks. */
function privateIp(ip: string) {
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
async function safeUrl(raw: string): Promise<URL> {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const u = new URL(s);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only web addresses (http or https) can be checked.');
  if (u.port && !['80', '443'].includes(u.port)) throw new Error('That address uses an unusual port.');
  if (u.username || u.password) throw new Error('Remove the login details from the address.');
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h))
    throw new Error('That doesn’t look like a public website address.');
  let ips: string[] = [];
  try { ips = [...await Deno.resolveDns(h, 'A').catch(() => []), ...await Deno.resolveDns(h, 'AAAA').catch(() => [])]; } catch { /* resolver unavailable */ }
  if (ips.some(privateIp)) throw new Error('That address points to a private network.');
  return u;
}

/* Fetch with manual redirects so every hop passes the safety check. */
async function load(start: URL) {
  let url = start, hops = 0;
  const t0 = performance.now();
  while (true) {
    const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(15000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location') && hops < 6) {
      await res.body?.cancel();
      url = await safeUrl(new URL(res.headers.get('location')!, url).href);
      hops++;
      continue;
    }
    const firstByte = performance.now() - t0;
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = []; let bytes = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length; chunks.push(value);
      if (bytes > MAX_BYTES) { await reader.cancel(); break; }
    }
    const buf = new Uint8Array(bytes); let o = 0;
    for (const c of chunks) { buf.set(c.subarray(0, Math.min(c.length, bytes - o)), o); o += c.length; if (o >= bytes) break; }
    return { res, url, html: new TextDecoder().decode(buf), bytes, firstByte, total: performance.now() - t0 };
  }
}

/* ---------------------------------------------------------------- quick check */
type Check = { id: string; label: string; ok: boolean | null; detail: string; pitch?: string; w: number };

async function quick(raw: string) {
  const asked = await safeUrl(raw);
  let page, httpsOk = true, httpsErr = '';
  const httpsUrl = new URL(asked.href); httpsUrl.protocol = 'https:';
  try { page = await load(httpsUrl); } catch (e) {
    httpsOk = false; httpsErr = (e as Error).message;
    const httpUrl = new URL(asked.href); httpUrl.protocol = 'http:';
    try { page = await load(httpUrl); } catch (e2) {
      const m = String((e2 as Error).message || '');
      throw new Error(/dns|lookup|resolve/i.test(m) ? 'That address doesn’t exist. Check the spelling, or the domain may have expired.' :
        /timed? ?out|abort/i.test(m) ? 'The site took longer than 15 seconds to answer. It may be down.' :
        'The site didn’t load (it may be down or blocking automated checks).');
    }
  }
  const { res, url, html, bytes, firstByte, total } = page;
  const H = html.slice(0, 1_500_000);
  const meta = (name: string) => {
    const m = H.match(new RegExp(`<meta[^>]+(?:name|property)\\s*=\\s*["']${name}["'][^>]*>`, 'i'));
    return m ? (m[0].match(/content\s*=\s*["']([^"']*)["']/i)?.[1] ?? '').trim() : null;
  };
  const title0 = (H.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const desc0 = meta('description');
  const viewport = meta('viewport');
  const year = new Date().getUTCFullYear();
  const years = [...H.matchAll(/(?:©|&copy;|&#169;|copyright)[^<]{0,40}?((?:19|20)\d\d)(?:\s*[-–]\s*((?:19|20)\d\d))?/gi)]
    .map((m) => Math.max(+m[1], +(m[2] || 0))).filter((y) => y <= year);
  const cYear = years.length ? Math.max(...years) : null;
  const imgs = [...H.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => !/\balt\s*=\s*["'][^"']+["']/i.test(t)).length;
  const pdfMenu = /href\s*=\s*["'][^"']*menu[^"']*\.pdf/i.test(H) || /href\s*=\s*["'][^"']*\.pdf["'][^>]*>[^<]*menu/i.test(H);
  const oldTech = [
    /\.swf\b|<embed[^>]+flash/i.test(H) && 'Flash',
    /<frameset|<frame\s/i.test(H) && 'frames',
    /<marquee/i.test(H) && 'scrolling marquee text',
    /best viewed (?:in|with)|requires? internet explorer|optimi[sz]ed for internet explorer/i.test(H) && 'a “best viewed in…” browser notice',
    /<table[^>]+width\s*=\s*["']?\d{3,4}["']?/i.test(H) && 'fixed-width table layout',
  ].filter(Boolean) as string[];
  const builder =
    /wix\.com|wixstatic|_wixCssImports/i.test(H) ? 'Wix' :
    /squarespace/i.test(H) ? 'Squarespace' :
    /wp-content|wp-includes/i.test(H) ? 'WordPress' :
    /godaddy|websitebuilder|img1\.wsimg\.com/i.test(H) ? 'GoDaddy builder' :
    /weebly/i.test(H) ? 'Weebly' :
    /shopify/i.test(H) ? 'Shopify' :
    /webflow/i.test(H) ? 'Webflow' :
    /duda|dudamobile|multiscreensite/i.test(H) ? 'Duda' : '';
  const decode = (t: string) => t.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp|mdash|ndash|rsquo|lsquo|rdquo|ldquo|hellip|copy|reg|trade);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : +k.slice(1); return n ? String.fromCodePoint(n) : m; }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', copy: '©', reg: '®', trade: '™' } as Record<string, string>)[k] ?? m;
  });
  const secs = (ms: number) => (ms / 1000).toFixed(1) + ' s';
  const title = decode(title0), desc = desc0 == null ? null : decode(desc0);
  const finalHttps = url.protocol === 'https:';
  // Does someone who types the plain address end up on the secure version?
  let upgrades: boolean | null = null;
  if (httpsOk) {
    try { const h = new URL(asked.href); h.protocol = 'http:'; const p = await load(h); upgrades = p.url.protocol === 'https:'; }
    catch { upgrades = null; }
  }

  const checks: Check[] = [
    { id: 'status', label: 'Site loads', w: 10, ok: res.status < 400,
      detail: res.status < 400 ? `Loaded (status ${res.status})` : `The site answered with an error (status ${res.status}).`,
      pitch: 'Your website is showing an error page right now, so customers who look you up can’t see anything.' },
    { id: 'https', label: 'Secure (HTTPS)', w: 15, ok: httpsOk && finalHttps && upgrades !== false,
      detail: httpsOk && finalHttps && upgrades !== false ? 'Has a working security certificate' :
        httpsOk ? 'Has a certificate, but people who type the address land on the insecure version' :
        'No working security certificate' + (httpsErr ? ` (${httpsErr.slice(0, 80)})` : ''),
      pitch: 'Browsers label your site “Not secure”, which scares customers off and pushes you down in Google.' },
    { id: 'mobile', label: 'Works on phones', w: 20, ok: !!viewport && /width\s*=\s*device-width/i.test(viewport),
      detail: viewport ? (/device-width/i.test(viewport) ? 'Set up for phone screens' : `Phone setup is wrong (“${viewport.slice(0, 60)}”)`) : 'Not set up for phone screens',
      pitch: 'On a phone your site shows as a tiny desktop page people have to pinch and zoom. Most of your visitors are on phones.' },
    { id: 'speed', label: 'Server speed', w: 10, ok: firstByte < 1500 ? true : firstByte > 3500 ? false : null,
      detail: `Started answering in ${secs(firstByte)}, page downloaded in ${secs(total)} (${Math.round(bytes / 1024)} KB of HTML)`,
      pitch: `Your site takes ${secs(firstByte)} just to start loading. About half of phone visitors leave after 3 seconds.` },
    { id: 'title', label: 'Page title', w: 8, ok: title.length >= 10 && title.length <= 70 && !/^(home|welcome|untitled|index)\b/i.test(title),
      detail: title ? `“${title.slice(0, 90)}”` : 'Missing',
      pitch: 'The title Google shows for your site doesn’t say who you are or what you do, so you lose clicks in search results.' },
    { id: 'desc', label: 'Google description', w: 7, ok: !!desc && desc.length >= 50,
      detail: desc ? `“${desc.slice(0, 120)}”${desc.length < 50 ? ' (too short)' : ''}` : 'Missing',
      pitch: 'There’s no description for Google, so it shows random text from your page under your name.' },
    { id: 'year', label: 'Looks up to date', w: 8, ok: cYear == null ? null : cYear >= year - 1,
      detail: cYear == null ? 'No copyright year found' : `Copyright year ${cYear}`,
      pitch: `The footer still says © ${cYear}, which tells visitors the site (and maybe the business) isn’t kept up.` },
    { id: 'tel', label: 'Tap to call', w: 7, ok: /href\s*=\s*["']tel:/i.test(H),
      detail: /href\s*=\s*["']tel:/i.test(H) ? 'Phone number is tappable' : 'No tappable phone number',
      pitch: 'Customers on their phone can’t tap to call you. They have to copy the number, and many won’t bother.' },
    { id: 'pdf', label: 'Menu or price list on the page', w: 5, ok: !pdfMenu,
      detail: pdfMenu ? 'The menu is a PDF download' : 'No PDF menu found',
      pitch: 'Your menu is a PDF, which is slow and hard to read on a phone, and Google can’t show it in search.' },
    { id: 'old', label: 'Modern build', w: 5, ok: oldTech.length === 0,
      detail: oldTech.length ? 'Uses ' + oldTech.join(', ') : 'No outdated technology spotted',
      pitch: 'The site is built with technology that phones and modern browsers no longer support well.' },
    { id: 'share', label: 'Link preview when shared', w: 3, ok: !!meta('og:image'),
      detail: meta('og:image') ? 'Has a preview image' : 'No preview image',
      pitch: 'When someone texts or posts your link, it shows up as a bare address with no picture.' },
    { id: 'alt', label: 'Image descriptions', w: 2, ok: imgs.length === 0 ? null : noAlt / imgs.length <= 0.2,
      detail: imgs.length ? `${noAlt} of ${imgs.length} images have no description` : 'No images found',
      pitch: 'Most images have no text description, which hurts accessibility and Google image search.' },
  ];
  let got = 0, max = 0;
  for (const c of checks) { if (c.ok === null) continue; max += c.w; if (c.ok) got += c.w; }
  const score = max ? Math.round(got / max * 100) : 0;
  return { url: asked.href, finalUrl: url.href, score, builder, title,
    checks: checks.map(({ w: _w, ...c }) => c), at: new Date().toISOString() };
}

/* ---------------------------------------------------------------- Google PageSpeed */
async function google(raw: string) {
  const u = await safeUrl(raw);
  const q = new URLSearchParams({ url: u.href, strategy: 'mobile' });
  for (const c of ['performance', 'seo', 'accessibility', 'best-practices']) q.append('category', c);
  const key = Deno.env.get('PAGESPEED_KEY'); if (key) q.set('key', key);
  const r = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q, { signal: AbortSignal.timeout(90000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = d?.error?.message || `Google returned ${r.status}`;
    return { error: r.status === 429 ? (key ? 'Google’s daily limit for this key is used up. Try again tomorrow.' : 'Google’s free shared limit is used up. Add a PAGESPEED_KEY secret to get your own.') : msg.slice(0, 200), needsKey: r.status === 429 && !key };
  }
  const L = d.lighthouseResult, A = L.audits, C = L.categories;
  const pct = (c: { score: number | null } | undefined) => c?.score == null ? null : Math.round(c.score * 100);
  const opps = Object.values(A as Record<string, any>)
    .filter((a) => a.details?.type === 'opportunity' && (a.details.overallSavingsMs ?? 0) > 300)
    .sort((a, b) => b.details.overallSavingsMs - a.details.overallSavingsMs).slice(0, 5)
    .map((a) => ({ title: a.title, saves: (a.details.overallSavingsMs / 1000).toFixed(1) + ' s' }));
  return {
    performance: pct(C.performance), seo: pct(C.seo), accessibility: pct(C.accessibility), bestPractices: pct(C['best-practices']),
    lcp: A['largest-contentful-paint']?.displayValue, fcp: A['first-contentful-paint']?.displayValue,
    cls: A['cumulative-layout-shift']?.displayValue, tbt: A['total-blocking-time']?.displayValue,
    screenshot: A['final-screenshot']?.details?.data ?? null, opportunities: opps,
  };
}

/* ---------------------------------------------------------------- handler */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });

  const auth = req.headers.get('Authorization') ?? '';
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: u } = await admin.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  const email = u?.user?.email?.toLowerCase();
  if (!email) return json(401, { error: 'Please sign in again.' });
  const { data: member } = await admin.from('team_members').select('email').eq('email', email).maybeSingle();
  if (!member) return json(403, { error: 'Only team members can run site checks.' });

  let body: { url?: string; google?: boolean } = {};
  try { body = await req.json(); } catch { /* empty */ }
  if (!body.url || String(body.url).length > 500) return json(400, { error: 'Enter a website address.' });
  try {
    return json(200, body.google ? await google(String(body.url)) : await quick(String(body.url)));
  } catch (e) {
    return json(422, { error: (e as Error).message || 'Couldn’t check that site.' });
  }
});
