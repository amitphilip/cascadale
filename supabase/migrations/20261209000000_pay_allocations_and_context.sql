-- Pay allocations, check-ins, partner messages and household context; Cas retired.
--
-- * Cas is gone: Claude is the only assistant. Its tables take plain names (notes,
--   corrections, nudges), and history it made is relabelled 'legacy' rather than deleted.
--   Views under the old names keep a not-yet-redeployed akahu-sync working; drop them once
--   the edge function is deployed from this release.
-- * Every pay has one saved allocation (short_term_allocations): who agreed it and when, the
--   plan's moves as they stood, and how the moves have gone through the cycle.
-- * partner_messages: what only the other member can decide, passed to them through
--   Cascadale (Home's inbox, and a push to their devices) and kept open until they act on it.
-- * household_context: the lasting picture of the household (standing rules, profiles, goals,
--   preferences, coaching style) in small buckets of one-line entries, apart from the
--   to-dos and observations in notes.

-- ── Relabel Cas's history as legacy ──────────────────────────────────────────
-- For each column that could say 'cas' (or, on plans, the website and mcp runs that were
-- Cas), allow 'legacy' and move those rows to it. Check constraints are found by column, as
-- renamed tables kept their constraints' old names.
do $$
declare
  r record;
  c record;
begin
  for r in
    select * from (values
      ('plan_pots', 'updated_by', array['website', 'mcp', 'legacy'], array['cas']),
      ('plan_adjustments', 'created_by', array['website', 'mcp', 'legacy'], array['cas']),
      ('plan_adjustments', 'removed_by', array['website', 'mcp', 'legacy'], array['cas']),
      ('plan_changes_legacy', 'actor', array['website', 'mcp', 'legacy'], array['cas']),
      ('plan_threads', 'made_by', array['website', 'mcp', 'legacy'], array['cas']),
      ('plan_actions', 'created_by', array['website', 'mcp', 'legacy'], array['cas']),
      ('pot_entries', 'created_by', array['website', 'mcp', 'legacy'], array['cas']),
      -- the plans Cas made whole, from the website or through MCP
      ('plans', 'made_by', array['claude', 'you', 'legacy'], array['website', 'mcp']),
      ('short_term_allocations', 'made_by', array['claude', 'you', 'legacy'], array['cas'])
    ) as v (t, col, allowed, old)
  loop
    for c in
      select con.conname from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
      where con.conrelid = r.t::regclass and con.contype = 'c' and a.attname = r.col
    loop
      execute format('alter table %I drop constraint %I', r.t, c.conname);
    end loop;
    execute format('update %I set %I = ''legacy'' where %I = any ($1)', r.t, r.col, r.col) using r.old;
    execute format(
      'alter table %I add constraint %I check (%I in (%s))',
      r.t, r.t || '_' || r.col || '_check', r.col,
      (select string_agg(quote_literal(x), ', ') from unnest(r.allowed) x)
    );
  end loop;
end;
$$;
alter table plans alter column made_by set default 'you';
alter table short_term_allocations alter column made_by set default 'claude';

-- the lines Cas set inside each allocation
update short_term_allocations s
set lines = (
  select coalesce(jsonb_agg(case when l ->> 'by' = 'cas' then jsonb_set(l, '{by}', '"legacy"') else l end order by n), '[]')
  from jsonb_array_elements(s.lines) with ordinality as e (l, n)
)
where s.lines @> '[{"by": "cas"}]';

-- ── Plain names for Cas's tables ─────────────────────────────────────────────
alter table cas_notes rename to notes;
alter index cas_notes_open_idx rename to notes_open_idx;
alter index cas_notes_open_ref_idx rename to notes_open_ref_idx;
alter table cas_queue rename to corrections;
alter index cas_queue_pending_idx rename to corrections_pending_idx;
alter table cas_nudges rename to nudges;

-- Until akahu-sync is redeployed it still writes to the old names. security_invoker keeps
-- row level security as the caller's.
create view cas_notes with (security_invoker = true) as select * from notes;
create view cas_queue with (security_invoker = true) as select * from corrections;
create view cas_nudges with (security_invoker = true) as select * from nudges;

-- ── Notes: one list of open items ────────────────────────────────────────────
-- Notes are now the household's open items: to-dos and observations, which close when done.
-- Decisions and preferences are lasting context and move to household_context below; the
-- notes they came from are resolved, pointing at where they went. Resolved notes from Cas's
-- time are history, marked legacy.
alter table notes
  -- who raised it: a member, or null for the app (a sync's to-do) and Cas's legacy notes
  add column added_by uuid references auth.users (id) on delete set null,
  add column legacy boolean not null default false;
alter table notes alter column added_by set default auth.uid();
update notes set legacy = true where resolved_at is not null;

-- ── Household context ────────────────────────────────────────────────────────
create table household_context (
  user_id uuid not null default public.data_owner() references auth.users (id) on delete cascade,
  id integer generated by default as identity primary key,
  -- the small bucket it belongs to; only the buckets a task needs are read
  bucket text not null check (bucket in (
    'standing_rules',   -- who pays for what; savings transfers aren't spending
    'pay_allocations',  -- how each member's pay is usually split
    'profiles',         -- a short, constructive profile of each person
    'goals',            -- the household's financial goals, with targets and dates
    'coaching_style',   -- how check-ins should coach
    'partner_messages', -- how and when to pass items to the other member
    'preferences',      -- how each person likes things handled
    'key_dates'         -- dates that matter to the household's money
  )),
  -- who it's about: a member, or null for the whole family
  about_member_id uuid references auth.users (id) on delete cascade,
  -- one line
  content text not null check (length(trim(content)) between 1 and 200),
  -- a goal: the amount it works towards and by when
  target numeric(14, 2) check (target is null or target >= 0),
  target_date date,
  -- a standing rule about who pays for something: "Mary pays the school fees"
  subject text,
  payer_member_id uuid references auth.users (id) on delete set null,
  -- proposed: about another member, waiting for them to see it; active; retired
  status text not null default 'active' check (status in ('proposed', 'active', 'retired')),
  added_by uuid default auth.uid() references auth.users (id) on delete set null,
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  retired_at timestamptz,
  retired_reason text,
  -- the note it was moved from, when it came from Cas's notes
  from_note_id integer references notes (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on household_context (user_id, bucket, status);

alter table household_context enable row level security;
create policy "household rows" on household_context for all to authenticated
  using (user_id = (select public.data_owner()))
  with check (user_id = (select public.data_owner()));

-- Move the open decisions and preferences across. A decision naming a payer is a standing
-- rule; other decisions are standing rules for the family; preferences stay preferences.
insert into household_context (user_id, bucket, about_member_id, content, subject, payer_member_id, added_by, from_note_id, created_at)
select
  n.user_id,
  case when n.kind = 'preference' then 'preferences' else 'standing_rules' end,
  null,
  left(n.content, 200),
  n.subject,
  n.payer_member_id,
  null,
  n.id,
  n.created_at
from notes n
where n.resolved_at is null and n.kind in ('decision', 'preference');

update notes
set resolved_at = now(), resolution = 'Moved to household context', legacy = true
where resolved_at is null and kind in ('decision', 'preference');

-- ── Pay allocations ──────────────────────────────────────────────────────────
alter table short_term_allocations
  -- the member who agreed it, and when; null on legacy rows Cas made on its own
  add column agreed_by uuid references auth.users (id) on delete set null,
  add column agreed_at timestamptz,
  -- the plan's moves for this pay when it was agreed: [{ planItemId, title, planned }]
  add column plan_moves jsonb not null default '[]',
  -- the pay it was agreed on: { name, amount, receivedOn }
  add column pay jsonb,
  -- the moves through the cycle as last seen: [{ id, title, planned, done, left }]
  add column progress jsonb,
  add column progress_at timestamptz;

-- ── Partner messages ─────────────────────────────────────────────────────────
create table partner_messages (
  user_id uuid not null default public.data_owner() references auth.users (id) on delete cascade,
  id integer generated by default as identity primary key,
  from_member_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  to_member_id uuid not null references auth.users (id) on delete cascade,
  -- approval: a change only they can approve; confirmation: a fact only they know;
  -- allocation: an allocation for their pay to set; note: anything else for them
  kind text not null check (kind in ('approval', 'confirmation', 'allocation', 'note')),
  title text not null check (length(trim(title)) between 1 and 120),
  body text,
  -- what it's about, so acting on it can act on that too: a pending change, a context
  -- entry, a transaction, or a pay cycle (its start date)
  ref_type text check (ref_type in ('pending_change', 'context', 'transaction', 'allocation')),
  ref_id text,
  due_date date,
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'replied', 'done', 'withdrawn')),
  reply text,
  -- when the hourly sync pushed it to the recipient's devices
  pushed_at timestamptz,
  seen_at timestamptz,
  actioned_by uuid references auth.users (id) on delete set null,
  actioned_at timestamptz,
  created_at timestamptz not null default now(),
  check ((ref_type is null) = (ref_id is null))
);
-- one open message per thing at a time
create unique index partner_messages_open_ref_idx on partner_messages (user_id, to_member_id, ref_type, ref_id)
  where status = 'open' and ref_type is not null;
create index on partner_messages (user_id, to_member_id, status);

alter table partner_messages enable row level security;
create policy "household rows" on partner_messages for all to authenticated
  using (user_id = (select public.data_owner()))
  with check (user_id = (select public.data_owner()));

-- ── Cas's Anthropic API key ──────────────────────────────────────────────────
-- Nothing in the app calls the Anthropic API any more: don't keep the key it used.
delete from settings where key = 'anthropicApiKey';

-- ── Check-ins ────────────────────────────────────────────────────────────────
-- The old check_ins table keeps each pay check-in's brief, so the next one can say what
-- changed since (savings, debts). period_start and period_end are the member's pay cycle.
alter table check_ins add column member_id uuid default auth.uid() references auth.users (id) on delete cascade;
create index on check_ins (user_id, member_id, created_at desc);
