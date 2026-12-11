-- The bank's logo for an account linked through Akahu, from its connection, so the app
-- can show it on account tiles. Null for accounts added by hand.
alter table accounts add column logo_url text;
