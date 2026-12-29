// Shared by the square and square-webhook functions: Square calls, and ticking hub steps.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

export const env = (k: string) => Deno.env.get(k) ?? '';
export const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
export const SQ_ENV = env('SQUARE_ENV').toLowerCase() === 'production' ? 'production' : 'sandbox';
const BASE = SQ_ENV === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com';

export class SquareError extends Error {}

// deno-lint-ignore no-explicit-any
export async function sq(method: string, path: string, body?: unknown): Promise<any> {
  if (!env('SQUARE_ACCESS_TOKEN')) throw new SquareError('The Square key isn’t in Supabase yet (SQUARE_ACCESS_TOKEN).');
  const r = await fetch(BASE + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + env('SQUARE_ACCESS_TOKEN'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // deno-lint-ignore no-explicit-any
    const e = (j.errors || []).map((x: any) => x.detail || x.code).join('; ') || ('Square answered ' + r.status);
    throw new SquareError(e);
  }
  return j;
}

let loc = '';
export async function locationId() {
  if (loc) return loc;
  if (env('SQUARE_LOCATION_ID')) return (loc = env('SQUARE_LOCATION_ID'));
  const j = await sq('GET', '/v2/locations');
  // deno-lint-ignore no-explicit-any
  const l = (j.locations || []).find((x: any) => x.status === 'ACTIVE') || (j.locations || [])[0];
  if (!l) throw new SquareError('No Square location found.');
  return (loc = l.id);
}

// Tick named steps on a project (only those not done yet) and add a line to the lead's activity.
export async function tick(projectId: string | null, titles: string[], logLine: string) {
  if (!projectId) return;
  const { data: p } = await db.from('projects').select('id, lead_id, steps').eq('id', projectId).maybeSingle();
  if (!p) return;
  const steps = Array.isArray(p.steps) ? p.steps : [];
  let changed = false;
  // deno-lint-ignore no-explicit-any
  const next = steps.map((s: any) => (titles.includes(s?.t) && !s.done ? (changed = true, { ...s, done: true }) : s));
  if (changed) await db.from('projects').update({ steps: next, updated_by: 'square' }).eq('id', p.id);
  if (p.lead_id && logLine) {
    const { data: l } = await db.from('leads').select('log').eq('id', p.lead_id).maybeSingle();
    if (l) {
      const d = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      await db.from('leads').update({ log: [{ d, t: logLine }, ...(Array.isArray(l.log) ? l.log : [])], updated_by: 'square' }).eq('id', p.lead_id);
    }
  }
}

export const money = (n: number) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
