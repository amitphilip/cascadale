-- The household context keeps three buckets: standing rules, preferences and key dates.
--
-- Goals moved to their own table (20261212000000_seven_concepts.sql); how each pay is split is
-- each member's usual split; and how someone likes to be coached or messaged, and what they're
-- like, are all preferences. Entries move with their words unchanged.

update household_context set bucket = 'standing_rules', updated_at = now()
where bucket = 'pay_allocations';

update household_context set bucket = 'preferences', updated_at = now()
where bucket in ('profiles', 'coaching_style', 'partner_messages');

-- goals added after the seven-concepts migration ran
insert into goals (user_id, name, horizon, target, target_date, owner_member_id, notes, created_at)
select
  c.user_id,
  left(c.content, 80),
  case when c.target_date is not null and c.target_date <= current_date + 365 then 'short' else 'long' end,
  c.target,
  c.target_date,
  c.about_member_id,
  case when length(c.content) > 80 then c.content end,
  c.created_at
from household_context c
where c.bucket = 'goals' and c.status <> 'retired';

update household_context
set status = 'retired', retired_at = now(), retired_reason = 'Moved to goals', updated_at = now()
where bucket = 'goals' and status <> 'retired';

alter table household_context drop constraint household_context_bucket_check;
alter table household_context add constraint household_context_bucket_check check (bucket in (
  'standing_rules', -- who pays for what; how costs are split; savings transfers aren't spending
  'preferences',    -- how each person likes things handled, coached and asked
  'key_dates',      -- dates that matter to the household's money
  -- kept for the retired entries that were in them
  'goals', 'pay_allocations', 'profiles', 'coaching_style', 'partner_messages'
));
-- only the three buckets take new or current entries
alter table household_context add constraint household_context_current_bucket_check
  check (status = 'retired' or bucket in ('standing_rules', 'preferences', 'key_dates'));
