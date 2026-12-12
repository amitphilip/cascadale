-- The household's own aisles for the shopping list, beside the built-in ones.
--
-- * grocery_sections: an aisle the household added ("Kitchen", "Garden"), by a key made from
--   its name. It sits after the built-in aisles and before Other on the list.
-- * shopping_items.section and receipt_items.section now take any aisle key rather than only
--   the built-in ones; the app checks the key is a built-in aisle or one of the household's.
--   A key whose aisle is gone shows under Other.

create table grocery_sections (
  user_id uuid not null default public.data_owner() references auth.users (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(key) <= 40),
  label text not null check (length(trim(label)) between 1 and 40),
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table grocery_sections enable row level security;
create policy "household rows" on grocery_sections for all to authenticated
  using (user_id = (select public.data_owner()))
  with check (user_id = (select public.data_owner()));

alter table shopping_items drop constraint shopping_items_section_check;
alter table shopping_items add constraint shopping_items_section_check
  check (section ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(section) <= 40);

alter table receipt_items drop constraint receipt_items_section_check;
alter table receipt_items add constraint receipt_items_section_check
  check (section ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(section) <= 40);
