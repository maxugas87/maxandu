// Square billing for the hub: send deposit, final and custom invoices, and start or stop
// monthly care-plan subscriptions. Square emails the client and takes the payment;
// square-webhook marks things paid. Only signed-in team members can call this.
//
// Deploy with verify_jwt off (it checks the team sign-in itself, like calendar).
// Secrets:
//   SQUARE_ACCESS_TOKEN   required. Sandbox token while testing, production token when live.
//   SQUARE_ENV            "sandbox" (default) or "production". Must match the token.
//   SQUARE_LOCATION_ID    optional. Defaults to the first active Square location.
import { db, sq, locationId, SQ_ENV, SquareError, money, env } from './shared.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const addDays = (n: number) => { const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cents = (n: number) => Math.round(Number(n) * 100);

async function teamEmail(req: Request) {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (jwt.split('.').length !== 3) return '';
  const { data } = await db.auth.getUser(jwt); const email = data.user?.email?.toLowerCase(); if (!email) return '';
  const { data: m } = await db.from('team_members').select('email').eq('email', email).maybeSingle();
  return m ? email : '';
}

// The client's details: from the signed agreement first, then the lead.
async function client(projectId: string) {
  const { data: p } = await db.from('projects').select('id, name, lead_id, care_price').eq('id', projectId).maybeSingle();
  if (!p) throw new SquareError('Project not found.');
  const { data: l } = p.lead_id ? await db.from('leads').select('biz, contact, email, lang').eq('id', p.lead_id).maybeSingle() : { data: null };
  const { data: c } = await db.from('contracts').select('business, contact, email, lang, total, deposit, care_price, data')
    .eq('project_id', projectId).eq('status', 'signed').order('signed_at', { ascending: false }).limit(1).maybeSingle();
  const email = (c?.email || l?.email || '').trim().toLowerCase();
  return { p, c, business: c?.business || l?.biz || p.name, contact: c?.contact || l?.contact || '', email, lang: c?.lang || l?.lang || 'en' };
}

async function customer(email: string, business: string, contact: string) {
  if (!EMAIL.test(email)) throw new SquareError('This client has no valid email address. Add it to the lead or the agreement first.');
  const found = await sq('POST', '/v2/customers/search', { query: { filter: { email_address: { exact: email } } }, limit: 1 });
  if (found.customers?.[0]) return found.customers[0].id as string;
  const [given, ...rest] = contact.trim().split(/\s+/);
  const made = await sq('POST', '/v2/customers', {
    idempotency_key: crypto.randomUUID(), email_address: email, company_name: business.slice(0, 255),
    ...(given ? { given_name: given.slice(0, 300) } : {}), ...(rest.length ? { family_name: rest.join(' ').slice(0, 300) } : {}),
  });
  return made.customer.id as string;
}

const TITLES: Record<string, [string, string]> = {
  deposit: ['Website deposit (50%)', 'Depósito del sitio web (50%)'],
  final: ['Website final balance', 'Saldo final del sitio web'],
  custom: ['XIVIIV Solutions', 'XIVIIV Solutions'],
};

// deno-lint-ignore no-explicit-any
async function sendInvoice(b: any) {
  if (!UUID.test(b.project_id || '')) throw new SquareError('Pick a project.');
  const kind = ['deposit', 'final', 'custom'].includes(b.kind) ? b.kind : '';
  if (!kind) throw new SquareError('Unknown invoice type.');
  const who = await client(b.project_id);
  const { data: prev } = await db.from('invoices').select('kind, amount, status').eq('project_id', b.project_id).in('status', ['sending', 'sent', 'paid']);
  const open = prev || [];
  let amount = 0;
  if (kind === 'deposit') {
    if (!who.c) throw new SquareError('No signed agreement on this project yet, so there is no deposit amount.');
    if (open.some((x) => x.kind === 'deposit')) throw new SquareError('A deposit invoice was already sent for this project.');
    amount = Number(who.c.deposit);
  } else if (kind === 'final') {
    if (!who.c) throw new SquareError('No signed agreement on this project yet, so there is no total to bill.');
    if (open.some((x) => x.kind === 'final')) throw new SquareError('A final invoice was already sent for this project.');
    const billed = open.filter((x) => x.kind !== 'care').reduce((s, x) => s + Number(x.amount), 0);
    amount = Math.round((Number(who.c.total) - billed) * 100) / 100;
    if (amount <= 0) throw new SquareError('Nothing left to bill: the invoices already sent cover the agreement total.');
  } else {
    amount = Math.round(Number(b.amount) * 100) / 100;
    if (!(amount >= 1 && amount <= 50000)) throw new SquareError('Enter an amount between $1 and $50,000.');
  }
  const es = who.lang === 'es';
  const title = (kind === 'custom' && String(b.title || '').trim() ? String(b.title).trim() : TITLES[kind][es ? 1 : 0]).slice(0, 255);
  const due = Number.isInteger(b.due_days) && b.due_days >= 0 && b.due_days <= 60 ? b.due_days : 7;

  const { data: row, error } = await db.from('invoices').insert({
    project_id: b.project_id, kind, title, amount, email: who.email, status: 'sending', due_date: addDays(due), updated_by: b.who,
  }).select('id').single();
  if (error) throw new SquareError('Couldn’t save the invoice: ' + error.message);
  try {
    const location_id = await locationId();
    const customer_id = await customer(who.email, who.business, who.contact);
    const order = await sq('POST', '/v2/orders', {
      idempotency_key: row.id + '-order',
      order: { location_id, customer_id, reference_id: row.id.slice(0, 40), line_items: [{ name: title, quantity: '1', base_price_money: { amount: cents(amount), currency: 'USD' } }] },
    });
    const inv = await sq('POST', '/v2/invoices', {
      idempotency_key: row.id + '-invoice',
      invoice: {
        location_id, order_id: order.order.id, primary_recipient: { customer_id },
        payment_requests: [{ request_type: 'BALANCE', due_date: addDays(due), automatic_payment_source: 'NONE',
          reminders: [{ relative_scheduled_days: -1, message: es ? 'Recordatorio: su factura vence mañana.' : 'Reminder: your invoice is due tomorrow.' }] }],
        delivery_method: 'EMAIL',
        accepted_payment_methods: { card: true, bank_account: true, square_gift_card: false, buy_now_pay_later: false, cash_app_pay: true },
        title: title.slice(0, 255),
        description: (es ? 'Gracias por elegir XIVIIV Solutions. ' : 'Thank you for choosing XIVIIV Solutions. ') + who.business,
      },
    });
    const pub = await sq('POST', `/v2/invoices/${inv.invoice.id}/publish`, { version: inv.invoice.version, idempotency_key: row.id + '-publish' });
    await db.from('invoices').update({ status: 'sent', square_invoice_id: inv.invoice.id, square_order_id: order.order.id, public_url: pub.invoice.public_url || null, error: null }).eq('id', row.id);
    return { ok: true, id: row.id, amount, url: pub.invoice.public_url || '', email: who.email };
  } catch (e) {
    await db.from('invoices').update({ status: 'failed', error: String((e as Error).message).slice(0, 500) }).eq('id', row.id);
    throw e;
  }
}

// deno-lint-ignore no-explicit-any
async function cancelInvoice(b: any) {
  if (!UUID.test(b.id || '')) throw new SquareError('Pick an invoice.');
  const { data: row } = await db.from('invoices').select('*').eq('id', b.id).maybeSingle();
  if (!row) throw new SquareError('Invoice not found.');
  if (row.status === 'paid') throw new SquareError('This invoice is paid. Refund it in Square instead.');
  if (row.square_invoice_id) {
    const g = await sq('GET', `/v2/invoices/${row.square_invoice_id}`);
    const st = g.invoice.status;
    if (st === 'PAID' || st === 'PARTIALLY_PAID') throw new SquareError('Square shows a payment on this invoice. Check it in Square.');
    if (st === 'DRAFT') await sq('DELETE', `/v2/invoices/${row.square_invoice_id}?version=${g.invoice.version}`);
    else if (st !== 'CANCELED') await sq('POST', `/v2/invoices/${row.square_invoice_id}/cancel`, { version: g.invoice.version });
  }
  await db.from('invoices').update({ status: 'canceled', updated_by: b.who }).eq('id', row.id);
  return { ok: true };
}

// One plan and monthly variation per price, reused for every client at that price.
async function planVariation(priceCents: number, cadence: 'MONTHLY' | 'ANNUAL') {
  const { data: have } = await db.from('square_plans').select('variation_id').eq('price_cents', priceCents).eq('cadence', cadence).eq('env', SQ_ENV).maybeSingle();
  if (have) return have.variation_id as string;
  const label = money(priceCents / 100) + (cadence === 'ANNUAL' ? '/year' : '/month');
  const plan = await sq('POST', '/v2/catalog/object', {
    idempotency_key: `plan-${SQ_ENV}-${cadence}-${priceCents}`,
    object: { type: 'SUBSCRIPTION_PLAN', id: '#plan', subscription_plan_data: { name: 'XIVIIV Care plan ' + label } },
  });
  const v = await sq('POST', '/v2/catalog/object', {
    idempotency_key: `var-${SQ_ENV}-${cadence}-${priceCents}`,
    object: { type: 'SUBSCRIPTION_PLAN_VARIATION', id: '#var', subscription_plan_variation_data: {
      name: (cadence === 'ANNUAL' ? 'Yearly ' : 'Monthly ') + label, subscription_plan_id: plan.catalog_object.id,
      phases: [{ ordinal: 0, cadence, pricing: { type: 'STATIC', price: { amount: priceCents, currency: 'USD' } } }],
    } },
  });
  await db.from('square_plans').upsert({ price_cents: priceCents, cadence, env: SQ_ENV, variation_id: v.catalog_object.id });
  return v.catalog_object.id as string;
}

// deno-lint-ignore no-explicit-any
async function startCare(b: any) {
  if (!UUID.test(b.project_id || '')) throw new SquareError('Pick a project.');
  const who = await client(b.project_id);
  const { data: live } = await db.from('care_subscriptions').select('id').eq('project_id', b.project_id).in('status', ['starting', 'active']);
  if (live?.length) throw new SquareError('This client already has a care plan running.');
  // Yearly plans (paid up front at 20% off) come from the signed agreement; the hub sends the yearly total.
  const cadence: 'MONTHLY' | 'ANNUAL' = b.cadence === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
  const price = Math.round(Number(b.price ?? who.p.care_price ?? who.c?.care_price ?? 0) * 100) / 100;
  if (!(price >= 1 && price <= 20000)) throw new SquareError('Set the care plan price on the project first.');
  const start = /^\d{4}-\d{2}-\d{2}$/.test(b.start_date || '') && b.start_date >= today() ? b.start_date : today();
  const { data: row, error } = await db.from('care_subscriptions').insert({ project_id: b.project_id, price, cadence, email: who.email, status: 'starting', start_date: start, updated_by: b.who }).select('id').single();
  if (error) throw new SquareError('Couldn’t save the care plan: ' + error.message);
  try {
    const location_id = await locationId();
    const customer_id = await customer(who.email, who.business, who.contact);
    const plan_variation_id = await planVariation(Math.round(price * 100), cadence);
    const s = await sq('POST', '/v2/subscriptions', { idempotency_key: row.id, location_id, plan_variation_id, customer_id, start_date: start, timezone: 'America/New_York' });
    await db.from('care_subscriptions').update({ status: s.subscription.status === 'CANCELED' ? 'canceled' : 'active', square_subscription_id: s.subscription.id, square_customer_id: customer_id, error: null }).eq('id', row.id);
    return { ok: true, id: row.id, price, cadence, start, email: who.email };
  } catch (e) {
    await db.from('care_subscriptions').update({ status: 'failed', error: String((e as Error).message).slice(0, 500) }).eq('id', row.id);
    throw e;
  }
}

// deno-lint-ignore no-explicit-any
async function stopCare(b: any) {
  if (!UUID.test(b.id || '')) throw new SquareError('Pick a care plan.');
  const { data: row } = await db.from('care_subscriptions').select('*').eq('id', b.id).maybeSingle();
  if (!row) throw new SquareError('Care plan not found.');
  let until = today();
  if (row.square_subscription_id && row.status !== 'canceled') {
    const r = await sq('POST', `/v2/subscriptions/${row.square_subscription_id}/cancel`, {});
    until = r.subscription?.canceled_date || until;
  }
  await db.from('care_subscriptions').update({ status: 'canceled', canceled_on: until, updated_by: b.who }).eq('id', row.id);
  return { ok: true, until };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const who = await teamEmail(req);
  if (!who) return json(401, { error: 'Sign in to the hub first.' });
  // deno-lint-ignore no-explicit-any
  let b: any; try { b = await req.json(); } catch { return json(400, { error: 'Bad request' }); }
  b.who = who;
  try {
    if (b.action === 'status') {
      if (!env('SQUARE_ACCESS_TOKEN')) return json(200, { ready: false, env: SQ_ENV });
      const id = await locationId();
      return json(200, { ready: true, env: SQ_ENV, location: id });
    }
    if (b.action === 'invoice') return json(200, await sendInvoice(b));
    if (b.action === 'cancel_invoice') return json(200, await cancelInvoice(b));
    if (b.action === 'care_start') return json(200, await startCare(b));
    if (b.action === 'care_stop') return json(200, await stopCare(b));
    return json(400, { error: 'Unknown action' });
  } catch (e) {
    const msg = e instanceof SquareError ? e.message : 'Something went wrong talking to Square.';
    if (!(e instanceof SquareError)) console.error(e);
    return json(400, { error: msg });
  }
});
