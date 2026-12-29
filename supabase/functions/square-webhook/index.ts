// Square tells us when an invoice is paid, canceled or updated, and when a care-plan
// subscription changes. This marks the hub's invoices and care plans to match, ticks
// "Deposit received" / "Final invoice paid", and records each monthly care invoice.
//
// Deploy with verify_jwt off: Square calls it. Every call must carry Square's signature.
// Secrets:
//   SQUARE_WEBHOOK_SIGNATURE_KEY  required: from the webhook subscription in the Square Developer Console
//   SQUARE_WEBHOOK_URL            optional: the exact URL entered in Square; defaults to this function's URL
// shared.ts is a copy of ../square/shared.ts (deploys need it next to this file). Keep them the same.
import { db, env, money, tick } from './shared.ts';

const NOTIFY_URL = env('SQUARE_WEBHOOK_URL') || env('SUPABASE_URL') + '/functions/v1/square-webhook';

async function validSignature(body: string, header: string) {
  const key = env('SQUARE_WEBHOOK_SIGNATURE_KEY');
  if (!key || !header) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(NOTIFY_URL + body)));
  const want = btoa(String.fromCharCode(...mac));
  if (want.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

const STATUS: Record<string, string> = { PAID: 'paid', CANCELED: 'canceled', FAILED: 'failed', REFUNDED: 'canceled', UNPAID: 'sent', SCHEDULED: 'sent', PARTIALLY_PAID: 'sent', PAYMENT_PENDING: 'sent' };
const KIND_LABEL: Record<string, string> = { deposit: 'Deposit', final: 'Final invoice', custom: 'Invoice', care: 'Care plan invoice' };

// deno-lint-ignore no-explicit-any
async function onInvoice(inv: any) {
  if (!inv?.id) return;
  const status = STATUS[inv.status] || 'sent';
  // deno-lint-ignore no-explicit-any
  const amountOf = (i: any) => (i.payment_requests || []).reduce((s: number, p: any) => s + (p.computed_amount_money?.amount || 0), 0) / 100;
  let { data: row } = await db.from('invoices').select('*').eq('square_invoice_id', inv.id).maybeSingle();
  if (!row && inv.subscription_id) {
    // A monthly care-plan invoice that Square made itself: record it under the client's care plan.
    const { data: sub } = await db.from('care_subscriptions').select('project_id, email, price').eq('square_subscription_id', inv.subscription_id).maybeSingle();
    if (!sub) return;
    const ins = await db.from('invoices').insert({
      project_id: sub.project_id, kind: 'care', title: inv.title || 'Care plan', amount: amountOf(inv) || sub.price, email: sub.email,
      status: 'sent', square_invoice_id: inv.id, square_order_id: inv.order_id || null, square_subscription_id: inv.subscription_id,
      public_url: inv.public_url || null, due_date: inv.payment_requests?.[0]?.due_date || null, updated_by: 'square',
    }).select('*').single();
    row = ins.data;
  }
  if (!row) return;
  const was = row.status;
  const patch: Record<string, unknown> = { status, updated_by: 'square' };
  if (inv.public_url && !row.public_url) patch.public_url = inv.public_url;
  if (status === 'paid' && !row.paid_at) patch.paid_at = new Date().toISOString();
  await db.from('invoices').update(patch).eq('id', row.id);
  if (status === 'paid' && was !== 'paid') {
    const steps = row.kind === 'deposit' ? ['Deposit received'] : row.kind === 'final' ? ['Final invoice paid'] : [];
    await tick(row.project_id, steps, `Paid: ${KIND_LABEL[row.kind] || 'Invoice'} ${money(row.amount)} (Square)`);
  }
}

// deno-lint-ignore no-explicit-any
async function onSubscription(s: any) {
  if (!s?.id) return;
  const status = s.status === 'ACTIVE' || s.status === 'PENDING' ? 'active' : s.status === 'CANCELED' || s.status === 'DEACTIVATED' ? 'canceled' : null;
  if (!status) return;
  const patch: Record<string, unknown> = { status, updated_by: 'square' };
  if (s.canceled_date) patch.canceled_on = s.canceled_date;
  if (s.status === 'DEACTIVATED') patch.error = 'Square stopped this plan (often a missing or bad client email).';
  await db.from('care_subscriptions').update(patch).eq('square_subscription_id', s.id);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const body = await req.text();
  if (!(await validSignature(body, req.headers.get('x-square-hmacsha256-signature') ?? ''))) return new Response('Bad signature', { status: 403 });
  // deno-lint-ignore no-explicit-any
  let ev: any; try { ev = JSON.parse(body); } catch { return new Response('Bad body', { status: 400 }); }
  try {
    const obj = ev?.data?.object || {};
    if (String(ev.type || '').startsWith('invoice.')) await onInvoice(obj.invoice);
    else if (String(ev.type || '').startsWith('subscription.')) await onSubscription(obj.subscription);
  } catch (e) {
    console.error(e);
    return new Response('Retry later', { status: 500 }); // Square retries failed deliveries
  }
  return new Response('ok');
});
