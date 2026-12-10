-- Describe household_context in the schema. No change to data or structure; also a check
-- that migrations deploy through the Supabase GitHub integration.
comment on table household_context is
  'The household''s lasting context: short one-line entries in buckets (standing rules, goals, profiles and so on), for the family or one member.';
