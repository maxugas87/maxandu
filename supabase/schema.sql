-- Maxandu team hub: database schema for Supabase.
-- Run this whole file once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- It is safe to run again after changes.
--
-- Access model
--   * Only people whose email is in public.team_members can read or change CRM data.
--   * Visitors to the public site (anon) can only INSERT into public.enquiries.
--     Each enquiry automatically becomes a "New lead" in the pipeline.
--   * Add a teammate:  insert into public.team_members (email, name) values ('name@example.com', 'Sam');
--     then invite them under Authentication > Users > Invite user.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- team

create table if not exists public.team_members (
  email    text primary key check (email = lower(email) and email like '%@%'),
  added_at timestamptz not null default now()
);

-- Lives in a private schema so it can't be called through the public API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_team_member()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------- CRM tables

create table if not exists public.leads (
  id         uuid primary key default gen_random_uuid(),
  biz        text not null check (length(biz) between 1 and 200),
  contact    text not null default '' check (length(contact) <= 200),
  ind        text not null default '' check (length(ind) <= 100),
  phone      text not null default '' check (length(phone) <= 60),
  email      text not null default '' check (length(email) <= 200),
  site       text not null default '' check (length(site) <= 300),
  stage      text not null default 'New lead'
             check (stage in ('New lead','Contacted','Meeting booked','Proposal sent','Won','Lost')),
  value      numeric(12,2) check (value >= 0),
  next       date,
  src        text not null default '' check (length(src) <= 100),
  notes      text not null default '' check (length(notes) <= 20000),
  log        jsonb not null default '[]'::jsonb check (jsonb_typeof(log) = 'array'),
  site_check jsonb,             -- latest Site check result
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.leads add column if not exists site_check jsonb;  -- for databases made before it existed
-- Added later: a project's start date, used to pace the build tracker's phases.


create table if not exists public.projects (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 200),
  lead_id    uuid references public.leads(id) on delete set null,
  due        date,
  steps      jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table public.projects add column if not exists start date;
-- Added later: which language to email a lead in.
alter table public.leads add column if not exists lang text not null default 'en' check (lang in ('en','es'));

create table if not exists public.plays (
  id         uuid primary key default gen_random_uuid(),
  t          text not null default '' check (length(t) <= 200),
  b          text not null default '' check (length(b) <= 50000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Added later: who a lead is assigned to, and a display name for each teammate.
-- Removing someone from team_members unassigns their leads automatically.
alter table public.team_members add column if not exists name text check (length(name) <= 80);
alter table public.leads add column if not exists owner text
  references public.team_members(email) on update cascade on delete set null;

create index if not exists leads_stage_idx on public.leads (stage);
create index if not exists leads_next_idx on public.leads (next);
create index if not exists leads_owner_idx on public.leads (owner);
create index if not exists projects_lead_idx on public.projects (lead_id);

-- Stamp who changed a row and when (server-side, so it can't be faked).
create or replace function public.touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(lower(auth.jwt() ->> 'email'), new.updated_by);
  if tg_op = 'INSERT' and new.created_at is null then new.created_at := now(); end if;
  return new;
end;
$$;

drop trigger if exists leads_touch on public.leads;
create trigger leads_touch before insert or update on public.leads
  for each row execute function public.touch();
drop trigger if exists projects_touch on public.projects;
create trigger projects_touch before insert or update on public.projects
  for each row execute function public.touch();
drop trigger if exists plays_touch on public.plays;
create trigger plays_touch before insert or update on public.plays
  for each row execute function public.touch();

-- ---------------------------------------------------------------- public enquiries

create table if not exists public.enquiries (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 120),
  business   text not null default '' check (length(business) <= 200),
  email      text not null check (length(email) between 3 and 200 and email like '%@%'),
  phone      text not null default '' check (length(phone) <= 60),
  website    text not null default '' check (length(website) <= 300),
  message    text not null default '' check (length(message) <= 4000),
  created_at timestamptz not null default now()
);

create or replace function public.enquiry_to_lead()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.leads (biz, contact, email, phone, site, notes, src, stage, next, log, updated_by)
  values (
    coalesce(nullif(trim(new.business), ''), new.name),
    new.name, new.email, new.phone, new.website, new.message,
    'Website form', 'New lead', current_date,
    jsonb_build_array(jsonb_build_object('d', to_char(current_date, 'YYYY-MM-DD'), 't', 'Website enquiry received')),
    'website form'
  );
  return new;
end;
$$;

drop trigger if exists enquiries_to_lead on public.enquiries;
create trigger enquiries_to_lead after insert on public.enquiries
  for each row execute function public.enquiry_to_lead();

-- ---------------------------------------------------------------- client form answers
-- The client upload form's Apps Script adds each submission here (with the public key),
-- so the build tracker's Site kit can use it. The public can only add rows, never read them.
create table if not exists public.client_answers (
  id           uuid primary key default gen_random_uuid(),
  business     text not null check (length(business) between 1 and 200),
  answers      jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and length(answers::text) <= 30000),
  files        jsonb not null default '{}'::jsonb check (jsonb_typeof(files) = 'object' and length(files::text) <= 5000),
  folder_url   text not null default '' check (length(folder_url) <= 300),
  submitted_at timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists client_answers_business_idx on public.client_answers (lower(business));
revoke all on public.client_answers from anon, authenticated;
grant insert on public.client_answers to anon, authenticated;
grant select, delete on public.client_answers to authenticated;
alter table public.client_answers enable row level security;
drop policy if exists "form script inserts answers" on public.client_answers;
create policy "form script inserts answers" on public.client_answers for insert to anon, authenticated with check (true);
drop policy if exists "team reads answers" on public.client_answers;
create policy "team reads answers" on public.client_answers for select to authenticated using (private.is_team_member());
drop policy if exists "team deletes answers" on public.client_answers;
create policy "team deletes answers" on public.client_answers for delete to authenticated using (private.is_team_member());

-- ---------------------------------------------------------------- find leads queue
-- The hub's Find leads button adds a row here; a scheduled Claude run works through the
-- pending rows each weekday morning and adds the businesses it finds to public.leads.
create table if not exists public.lead_requests (
  id           uuid primary key default gen_random_uuid(),
  what         text not null check (length(what) between 2 and 120),
  area         text not null check (length(area) between 2 and 120),
  min_rating   numeric not null default 4 check (min_rating between 0 and 5),
  min_reviews  int not null default 20 check (min_reviews between 0 and 10000),
  website      text not null default 'none' check (website in ('none','weak','any')),
  how_many     int not null default 20 check (how_many between 1 and 50),
  notes        text not null default '' check (length(notes) <= 500),
  status       text not null default 'pending' check (status in ('pending','working','done','failed')),
  result       text not null default '' check (length(result) <= 2000),
  added        int not null default 0,
  requested_by text default (auth.jwt() ->> 'email'),
  created_at   timestamptz not null default now(),
  done_at      timestamptz
);
revoke all on public.lead_requests from anon, authenticated;
grant select, insert, update, delete on public.lead_requests to authenticated;
alter table public.lead_requests enable row level security;
drop policy if exists "team manages lead requests" on public.lead_requests;
create policy "team manages lead requests" on public.lead_requests
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

-- Google Places search for the Find leads run. The API key lives in Vault as
-- google_places_key (add it in the dashboard, never here). Only the database
-- owner can call it: the hub's keys cannot, so nobody can spend the quota from
-- the browser. It stops at 200 searches a day (reset at midnight Pacific).
create table if not exists public.places_calls (
  id bigint generated always as identity primary key,
  called_at timestamptz not null default now()
);
alter table public.places_calls enable row level security;
revoke all on table public.places_calls from anon, authenticated;

create or replace function public.places_text_search(q text, page_token text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  k text; rid bigint; used int;
  daily_cap constant int := 200;
begin
  perform pg_advisory_xact_lock(hashtext('places_text_search'));
  select count(*) into used from public.places_calls
   where called_at >= (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles');
  if used >= daily_cap then
    raise exception 'Daily Google Places limit reached (% searches today). Try again tomorrow.', used;
  end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'google_places_key' limit 1;
  if k is null then raise exception 'Vault secret google_places_key not found'; end if;
  insert into public.places_calls default values;
  select net.http_post(
    url := 'https://places.googleapis.com/v1/places:searchText',
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Goog-Api-Key', k,
      'X-Goog-FieldMask', 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.rating,places.userRatingCount,places.websiteUri,places.primaryType,places.businessStatus,nextPageToken'),
    body := jsonb_strip_nulls(jsonb_build_object('textQuery', q, 'pageSize', 20, 'pageToken', page_token)),
    timeout_milliseconds := 15000
  ) into rid;
  return rid;  -- read the answer from net._http_response where id = rid, a few seconds later
end;
$$;
revoke all on function public.places_text_search(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- time tracking
-- One row per stretch of work on a project. ended_at is empty while a timer is running.
create table if not exists public.time_entries (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  who         text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  started_at  timestamptz not null,
  ended_at    timestamptz,
  note        text not null default '' check (length(note) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text,
  check (ended_at is null or ended_at >= started_at)
);
create index if not exists time_entries_project_idx on public.time_entries (project_id);
drop trigger if exists time_entries_touch on public.time_entries;
create trigger time_entries_touch before insert or update on public.time_entries
  for each row execute function public.touch();
revoke all on public.time_entries from anon, authenticated;
grant select, insert, update, delete on public.time_entries to authenticated;
alter table public.time_entries enable row level security;
drop policy if exists "team manages time" on public.time_entries;
create policy "team manages time" on public.time_entries
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

-- ---------------------------------------------------------------- care plan + change requests
-- Clients send change requests from request.html (public, insert only). The team sees and
-- manages them in the hub; ticket_notify emails the team through the notify-ticket function.
alter table public.projects add column if not exists care_plan boolean not null default false;
alter table public.projects add column if not exists care_hours numeric not null default 1 check (care_hours >= 0 and care_hours <= 100);
alter table public.projects add column if not exists launched_on date;
-- Client account details shown on the hub's Clients tab.
alter table public.projects add column if not exists care_price numeric check (care_price is null or (care_price >= 0 and care_price <= 100000));
alter table public.projects add column if not exists domain_renews date;
alter table public.projects add column if not exists platform text not null default '' check (length(platform) <= 120);
alter table public.projects add column if not exists account_notes text not null default '' check (length(account_notes) <= 4000);
create table if not exists public.tickets (
  id          uuid primary key default gen_random_uuid(),
  business    text not null check (length(business) between 1 and 200),
  name        text not null default '' check (length(name) <= 120),
  email       text not null check (length(email) between 3 and 200),
  page        text not null default '' check (length(page) <= 300),
  request     text not null check (length(request) between 1 and 4000),
  urgency     text not null default 'normal' check (urgency in ('low','normal','urgent')),
  link        text not null default '' check (length(link) <= 500),
  lang        text not null default 'en' check (lang in ('en','es')),
  status      text not null default 'new' check (status in ('new','in_progress','waiting','done')),
  project_id  uuid references public.projects(id) on delete set null,
  team_notes  text not null default '' check (length(team_notes) <= 2000),
  notified_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text
);
create index if not exists tickets_project_idx on public.tickets (project_id);
drop trigger if exists tickets_touch on public.tickets;
create trigger tickets_touch before insert or update on public.tickets for each row execute function public.touch();
revoke all on public.tickets from anon, authenticated;
grant insert (business, name, email, page, request, urgency, link, lang) on public.tickets to anon, authenticated;
grant select, insert, update, delete on public.tickets to authenticated;
alter table public.tickets enable row level security;
drop policy if exists "clients submit tickets" on public.tickets;
create policy "clients submit tickets" on public.tickets
  for insert to anon with check (status = 'new' and project_id is null and team_notes = '' and notified_at is null);
drop policy if exists "team manages tickets" on public.tickets;
create policy "team manages tickets" on public.tickets
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

-- ---------------------------------------------------------------- privileges

grant usage on schema public to anon, authenticated;

revoke all on public.team_members, public.leads, public.projects, public.plays, public.enquiries from anon;
revoke all on public.team_members, public.leads, public.projects, public.plays, public.enquiries from authenticated;

grant select on public.team_members to authenticated;
grant select, insert, update, delete on public.leads, public.projects, public.plays to authenticated;
grant select, delete on public.enquiries to authenticated;
grant insert on public.enquiries to anon, authenticated;

revoke execute on function private.is_team_member() from public, anon;
grant execute on function private.is_team_member() to authenticated;
revoke execute on function public.enquiry_to_lead() from public, anon, authenticated;

-- ---------------------------------------------------------------- row level security

alter table public.team_members enable row level security;
alter table public.leads        enable row level security;
alter table public.projects     enable row level security;
alter table public.plays        enable row level security;
alter table public.enquiries    enable row level security;

drop policy if exists "team reads team" on public.team_members;
create policy "team reads team" on public.team_members
  for select to authenticated using (private.is_team_member());

drop policy if exists "team manages leads" on public.leads;
create policy "team manages leads" on public.leads
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

drop policy if exists "team manages projects" on public.projects;
create policy "team manages projects" on public.projects
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

drop policy if exists "team manages plays" on public.plays;
create policy "team manages plays" on public.plays
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());

drop policy if exists "anyone submits enquiries" on public.enquiries;
create policy "anyone submits enquiries" on public.enquiries
  for insert to anon, authenticated with check (true);

drop policy if exists "team reads enquiries" on public.enquiries;
create policy "team reads enquiries" on public.enquiries
  for select to authenticated using (private.is_team_member());

drop policy if exists "team deletes enquiries" on public.enquiries;
create policy "team deletes enquiries" on public.enquiries
  for delete to authenticated using (private.is_team_member());

-- An earlier version of this file put the function in public. Remove it if present.
drop function if exists public.is_team_member();

-- ---------------------------------------------------------------- live updates

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['leads','projects','plays','time_entries','tickets'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------- new enquiry email
-- Each new enquiry asks the notify-enquiry Edge Function (supabase/functions)
-- to email the team. Deploy that function and set its SMTP_PASS secret first.
-- Replace the project ref in the URL if you run this on another project.
create extension if not exists pg_net with schema extensions;
alter table public.enquiries add column if not exists notified_at timestamptz;

create or replace function private.enquiry_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://bpmkwxeahpgkcozzroon.supabase.co/functions/v1/notify-enquiry',
    body := jsonb_build_object('id', new.id),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  return new;
exception when others then
  return new;  -- never lose an enquiry because the alert could not be queued
end $$;
revoke execute on function private.enquiry_notify() from public, anon, authenticated;

drop trigger if exists enquiry_notify on public.enquiries;
create trigger enquiry_notify after insert on public.enquiries
  for each row execute function private.enquiry_notify();

-- ---------------------------------------------------------------- first member
-- Replace with your own email, then run this line:
-- insert into public.team_members (email, name) values ('you@example.com', 'Your name') on conflict do nothing;

-- ---------------------------------------------------------------- new ticket email
create or replace function private.ticket_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://bpmkwxeahpgkcozzroon.supabase.co/functions/v1/notify-ticket',
    body := jsonb_build_object('id', new.id),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  return new;
exception when others then
  return new;
end $$;
revoke execute on function private.ticket_notify() from public, anon, authenticated;
drop trigger if exists ticket_notify on public.tickets;
create trigger ticket_notify after insert on public.tickets for each row execute function private.ticket_notify();

-- ---------------------------------------------------------------- personal change-request links
-- Each project has a secret request_token. The hub's "Copy change-request link" adds it as ?k=...;
-- request.html uses it to fill in that client's own details and to file the ticket under the project.
alter table public.projects add column if not exists request_token uuid not null default gen_random_uuid();
create unique index if not exists projects_request_token_idx on public.projects (request_token);
create or replace function public.request_prefill(k uuid)
returns table (business text, contact text, email text, lang text)
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(l.biz, ''), p.name), coalesce(l.contact, ''), coalesce(l.email, ''), coalesce(l.lang, 'en')
  from public.projects p left join public.leads l on l.id = p.lead_id
  where p.request_token = k
  limit 1;
$$;
revoke all on function public.request_prefill(uuid) from public;
grant execute on function public.request_prefill(uuid) to anon, authenticated;
alter table public.tickets add column if not exists client_key uuid;
create or replace function private.ticket_link_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_key is not null then
    select p.id into new.project_id from public.projects p where p.request_token = new.client_key;
    new.client_key := null;
  end if;
  return new;
end $$;
revoke execute on function private.ticket_link_project() from public, anon, authenticated;
drop trigger if exists tickets_link_project on public.tickets;
create trigger tickets_link_project before insert on public.tickets for each row execute function private.ticket_link_project();
grant insert (client_key) on public.tickets to anon, authenticated;
drop policy if exists "clients submit tickets" on public.tickets;
create policy "clients submit tickets" on public.tickets
  for insert to anon with check (status = 'new' and team_notes = '' and notified_at is null);

-- ---------------------------------------------------------------- contracts (online signing)
-- Team makes an agreement in the hub; the client opens sign.html?k=<token> and signs by typing their name.
-- The finished text is saved with the row, so later wording changes never alter a sent or signed agreement.
create table if not exists public.contracts (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid references public.projects(id) on delete set null,
  token         uuid not null unique default gen_random_uuid(),
  status        text not null default 'sent' check (status in ('sent','signed','void')),
  business      text not null check (length(business) between 1 and 200),
  contact       text not null default '' check (length(contact) <= 120),
  email         text not null default '' check (length(email) <= 200),
  lang          text not null default 'en' check (lang in ('en','es')),
  data          jsonb not null default '{}'::jsonb,
  total         numeric(10,2) not null default 0,
  deposit       numeric(10,2) not null default 0,
  care_plan     text not null default 'none',
  care_price    numeric(10,2) not null default 0,
  terms_version text not null,
  html_en       text not null check (length(html_en) <= 200000),
  html_es       text not null default '' check (length(html_es) <= 200000),
  provider_name text not null check (length(provider_name) between 2 and 120),
  provider_signed_at timestamptz not null default now(),
  signer_name   text check (length(signer_name) <= 120),
  signed_at     timestamptz,
  signer_ip     text,
  signer_agent  text,
  doc_hash      text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    text
);
create index if not exists contracts_project_idx on public.contracts (project_id);
drop trigger if exists contracts_touch on public.contracts;
create trigger contracts_touch before insert or update on public.contracts for each row execute function public.touch();
create or replace function private.contract_lock()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'signed' and (
       new.html_en is distinct from old.html_en or new.html_es is distinct from old.html_es
    or new.data is distinct from old.data or new.total is distinct from old.total
    or new.signer_name is distinct from old.signer_name or new.signed_at is distinct from old.signed_at
    or new.signer_ip is distinct from old.signer_ip or new.doc_hash is distinct from old.doc_hash
    or new.token is distinct from old.token or new.provider_name is distinct from old.provider_name
    or new.status not in ('signed','void')) then
    raise exception 'A signed agreement cannot be changed';
  end if;
  return new;
end $$;
revoke execute on function private.contract_lock() from public, anon, authenticated;
drop trigger if exists contracts_lock on public.contracts;
create trigger contracts_lock before update on public.contracts for each row execute function private.contract_lock();
revoke all on public.contracts from anon, authenticated;
grant select, insert, update, delete on public.contracts to authenticated;
alter table public.contracts enable row level security;
drop policy if exists "team manages contracts" on public.contracts;
create policy "team manages contracts" on public.contracts
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());
drop policy if exists "team cannot delete signed contracts" on public.contracts;
create policy "team cannot delete signed contracts" on public.contracts
  as restrictive for delete to authenticated using (status <> 'signed');
create or replace function public.contract_get(k uuid)
returns table (business text, contact text, lang text, status text, html_en text, html_es text,
               provider_name text, provider_signed_at timestamptz, signer_name text, signed_at timestamptz,
               terms_version text, doc_hash text)
language sql stable security definer set search_path = '' as $$
  select c.business, c.contact, c.lang, c.status, c.html_en, c.html_es, c.provider_name, c.provider_signed_at,
         c.signer_name, c.signed_at, c.terms_version, c.doc_hash
  from public.contracts c where c.token = k and c.status <> 'void' limit 1;
$$;
revoke all on function public.contract_get(uuid) from public;
grant execute on function public.contract_get(uuid) to anon, authenticated;
create or replace function public.contract_sign(k uuid, signer text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare h json; ip text; ua text; at timestamptz;
begin
  signer := btrim(coalesce(signer, ''));
  if length(signer) < 2 or length(signer) > 120 then raise exception 'Please type your full name'; end if;
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  ip := left(split_part(coalesce(h->>'x-forwarded-for', h->>'cf-connecting-ip', ''), ',', 1), 64);
  ua := left(coalesce(h->>'user-agent', ''), 400);
  update public.contracts c
     set status = 'signed', signer_name = signer, signed_at = now(), signer_ip = nullif(btrim(ip), ''),
         signer_agent = nullif(ua, ''), doc_hash = encode(sha256(convert_to(c.html_en || c.html_es, 'UTF8')), 'hex'),
         updated_by = 'client signature'
   where c.token = k and c.status = 'sent'
   returning c.signed_at into at;
  if at is null then raise exception 'This agreement is not open for signing'; end if;
  return at;
end $$;
revoke all on function public.contract_sign(uuid, text) from public;
grant execute on function public.contract_sign(uuid, text) to anon, authenticated;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contracts') then
    alter publication supabase_realtime add table public.contracts;
  end if;
end $$;

-- Signed copy by email: when a client signs, contract_copy asks the notify-contract
-- Edge Function to email the signed agreement to the team (and the client), so a signed
-- copy exists outside the database. copy_sent_at records when it went out.
-- Deploy that function first; it uses the same SMTP_PASS secret as notify-enquiry.
alter table public.contracts add column if not exists copy_sent_at timestamptz;
create or replace function private.contract_copy()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://bpmkwxeahpgkcozzroon.supabase.co/functions/v1/notify-contract',
    body := jsonb_build_object('id', new.id),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  return new;
exception when others then
  return new;  -- never block a signature because the copy could not be queued
end $$;
revoke execute on function private.contract_copy() from public, anon, authenticated;
drop trigger if exists contract_copy on public.contracts;
create trigger contract_copy after update of status on public.contracts
  for each row when (old.status = 'sent' and new.status = 'signed')
  execute function private.contract_copy();

-- ---------------------------------------------------------------- calendar
-- Appointments only. Follow-ups, launch dates and domain renewals are read from leads and projects.
-- day and at are the wall-clock date and time the team typed; an empty at means all day.
create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(title) between 1 and 200),
  kind        text not null default 'Meeting' check (kind in ('Meeting','Call','Visit','Task','Other')),
  day         date not null,
  at          time,
  minutes     integer not null default 30 check (minutes between 5 and 1440),
  place       text not null default '' check (length(place) <= 300),
  notes       text not null default '' check (length(notes) <= 4000),
  lead_id     uuid references public.leads(id) on delete set null,
  project_id  uuid references public.projects(id) on delete set null,
  who         text check (length(who) <= 200),
  done        boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text
);
create index if not exists events_day_idx on public.events (day);
create index if not exists events_lead_idx on public.events (lead_id);
create index if not exists events_project_idx on public.events (project_id);
drop trigger if exists events_touch on public.events;
create trigger events_touch before insert or update on public.events
  for each row execute function public.touch();
revoke all on public.events from anon, authenticated;
grant select, insert, update, delete on public.events to authenticated;
alter table public.events enable row level security;
drop policy if exists "team manages events" on public.events;
create policy "team manages events" on public.events
  for all to authenticated using (private.is_team_member()) with check (private.is_team_member());
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'events') then
    alter publication supabase_realtime add table public.events;
  end if;
end $$;

-- ---------------------------------------------------------------- call booking + Google Calendar
-- The calendar Edge Function (supabase/functions/calendar) does all the work with the service role.
-- Visitors never touch these tables: they only see open times the function works out.
alter table public.events add column if not exists source text not null default 'hub' check (source in ('hub','site'));
alter table public.events add column if not exists sync_dirty boolean not null default true;  -- still to be copied to Google
-- Two visitors can never take the same time.
create unique index if not exists events_site_slot on public.events (day, at) where source = 'site' and not done;

create table if not exists public.booking_settings (
  id           integer primary key default 1 check (id = 1),
  enabled      boolean not null default false,          -- shows the call picker on the public site
  days         integer[] not null default '{2,3}' check (days <@ '{0,1,2,3,4,5,6}'::integer[]),  -- 0 = Sunday
  from_min     integer not null default 540 check (from_min between 0 and 1425),   -- minutes after midnight, Eastern
  to_min       integer not null default 1020 check (to_min between 15 and 1440),
  call_min     integer not null default 15 check (call_min between 5 and 120),
  every_min    integer not null default 30 check (every_min between 15 and 240),
  gap_min      integer not null default 15 check (gap_min between 0 and 120),
  notice_hours integer not null default 24 check (notice_hours between 0 and 336),
  days_out     integer not null default 14 check (days_out between 1 and 60),
  updated_at   timestamptz not null default now(),
  check (from_min < to_min)
);
insert into public.booking_settings (id) values (1) on conflict do nothing;
alter table public.booking_settings enable row level security;
revoke all on public.booking_settings from anon, authenticated;
grant select, update on public.booking_settings to authenticated;
grant all on public.booking_settings to service_role;
drop policy if exists "team reads booking settings" on public.booking_settings;
create policy "team reads booking settings" on public.booking_settings for select to authenticated using (private.is_team_member());
drop policy if exists "team changes booking settings" on public.booking_settings;
create policy "team changes booking settings" on public.booking_settings for update to authenticated
  using (private.is_team_member()) with check (private.is_team_member());

-- Server only: no policies and no grants, so not even the team can read the Google token.
create table if not exists public.google_link (
  id            integer primary key default 1 check (id = 1),
  email         text not null,
  refresh_token text not null,
  calendars     text[] not null default '{primary}',     -- calendars that block call times and show in the hub
  last_error    text,
  connected_by  text,
  connected_at  timestamptz not null default now()
);
create table if not exists public.google_states (state text primary key, email text not null, created_at timestamptz not null default now());
create table if not exists public.google_deletes (event_id uuid primary key, created_at timestamptz not null default now());
alter table public.google_link    enable row level security;
alter table public.google_states  enable row level security;
alter table public.google_deletes enable row level security;
revoke all on public.google_link, public.google_states, public.google_deletes from anon, authenticated;
grant all on public.google_link, public.google_states, public.google_deletes to service_role;

create or replace function private.event_mark_dirty()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.title, new.kind, new.day, new.at, new.minutes, new.place, new.notes, new.done)
     is distinct from (old.title, old.kind, old.day, old.at, old.minutes, old.place, old.notes, old.done) then
    new.sync_dirty := true;
  end if;
  return new;
end $$;
drop trigger if exists events_mark_dirty on public.events;
create trigger events_mark_dirty before update on public.events for each row execute function private.event_mark_dirty();

-- Tells the function that something changed. It carries no data: the function reads what is waiting itself.
create or replace function private.event_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.google_link) then return null; end if;
  if tg_op = 'DELETE' then
    insert into public.google_deletes (event_id) values (old.id) on conflict do nothing;
  else
    delete from public.google_deletes where event_id = new.id;   -- undo of a delete
    if not new.sync_dirty then return null; end if;
  end if;
  perform net.http_post(
    url := 'https://bpmkwxeahpgkcozzroon.supabase.co/functions/v1/calendar',
    body := '{"action":"sync"}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 15000);
  return null;
exception when others then
  return null;  -- never lose an appointment because Google could not be told
end $$;
revoke execute on function private.event_sync() from public, anon, authenticated;
revoke execute on function private.event_mark_dirty() from public, anon;
drop trigger if exists events_sync on public.events;
create trigger events_sync after insert or update or delete on public.events
  for each row execute function private.event_sync();

-- ---------------------------------------------------------------- billing (Square invoices and care plans)
-- The hub never talks to Square itself: the square edge function holds the Square token,
-- creates and sends invoices and care-plan subscriptions, and writes these rows.
-- The square-webhook function marks them paid or canceled when Square says so.
-- The team can only read them, so nobody can mark an invoice paid by hand from the browser.
create table if not exists public.invoices (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid references public.projects(id) on delete set null,
  kind              text not null check (kind in ('deposit','final','custom','care')),
  title             text not null default '' check (length(title) <= 200),
  amount            numeric(10,2) not null check (amount > 0),
  email             text not null default '' check (length(email) <= 200),
  status            text not null default 'sending' check (status in ('sending','sent','paid','canceled','failed')),
  square_invoice_id text unique,
  square_order_id   text,
  square_subscription_id text,
  public_url        text,
  due_date          date,
  paid_at           timestamptz,
  error             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        text
);
create index if not exists invoices_project_idx on public.invoices (project_id);
drop trigger if exists invoices_touch on public.invoices;
create trigger invoices_touch before insert or update on public.invoices for each row execute function public.touch();

create table if not exists public.care_subscriptions (
  id                     uuid primary key default gen_random_uuid(),
  project_id             uuid references public.projects(id) on delete set null,
  price                  numeric(10,2) not null check (price >= 1),
  email                  text not null default '' check (length(email) <= 200),
  status                 text not null default 'starting' check (status in ('starting','active','canceled','failed')),
  square_subscription_id text unique,
  square_customer_id     text,
  start_date             date,
  canceled_on            date,
  error                  text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  updated_by             text
);
create index if not exists care_subscriptions_project_idx on public.care_subscriptions (project_id);
drop trigger if exists care_subscriptions_touch on public.care_subscriptions;
create trigger care_subscriptions_touch before insert or update on public.care_subscriptions for each row execute function public.touch();

-- One Square plan variation per monthly price, made on first use. Functions only.
create table if not exists public.square_plans (
  price_cents  integer primary key check (price_cents >= 100),
  env          text not null default 'sandbox',
  variation_id text not null,
  created_at   timestamptz not null default now()
);

revoke all on public.invoices, public.care_subscriptions, public.square_plans from anon, authenticated;
grant select on public.invoices, public.care_subscriptions to authenticated;
alter table public.invoices enable row level security;
alter table public.care_subscriptions enable row level security;
alter table public.square_plans enable row level security;
drop policy if exists "team reads invoices" on public.invoices;
create policy "team reads invoices" on public.invoices for select to authenticated using (private.is_team_member());
drop policy if exists "team reads care subscriptions" on public.care_subscriptions;
create policy "team reads care subscriptions" on public.care_subscriptions for select to authenticated using (private.is_team_member());
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'invoices') then
      alter publication supabase_realtime add table public.invoices;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'care_subscriptions') then
      alter publication supabase_realtime add table public.care_subscriptions;
    end if;
  end if;
end $$;
-- Yearly care plans (paid up front) bill once a year instead of monthly.
alter table public.care_subscriptions add column if not exists cadence text not null default 'MONTHLY' check (cadence in ('MONTHLY','ANNUAL'));
alter table public.square_plans add column if not exists cadence text not null default 'MONTHLY' check (cadence in ('MONTHLY','ANNUAL'));
alter table public.square_plans drop constraint if exists square_plans_pkey;
alter table public.square_plans add primary key (price_cents, cadence, env);

-- When a client signs, tick "Contract signed" on the project's checklist and note it on the lead.
create or replace function private.contract_tick()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if new.status = 'signed' and old.status is distinct from 'signed' and new.project_id is not null then
    select id, lead_id, steps into p from public.projects where id = new.project_id;
    if found then
      update public.projects set steps = (
          select coalesce(jsonb_agg(case when s->>'t' = 'Contract signed' then s || '{"done":true}'::jsonb else s end order by i), '[]'::jsonb)
          from jsonb_array_elements(coalesce(p.steps, '[]'::jsonb)) with ordinality e(s, i)),
        updated_by = 'contract'
      where id = p.id and exists (select 1 from jsonb_array_elements(coalesce(p.steps, '[]'::jsonb)) s where s->>'t' = 'Contract signed' and not coalesce((s->>'done')::boolean, false));
      if p.lead_id is not null then
        update public.leads set log = jsonb_build_array(jsonb_build_object('d', (now() at time zone 'America/New_York')::date::text, 't', 'Agreement signed by ' || coalesce(new.signer_name, 'the client'))) || coalesce(log, '[]'::jsonb),
          updated_by = 'contract'
        where id = p.lead_id;
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.contract_tick() from public;
drop trigger if exists contract_tick on public.contracts;
create trigger contract_tick after update of status on public.contracts for each row execute function private.contract_tick();
