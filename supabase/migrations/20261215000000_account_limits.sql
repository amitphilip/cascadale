-- What the bank says about a linked account's room to spend, from Akahu on each sync:
-- the credit limit on a card or overdraft, and what's available to spend now (the limit
-- less what's owed and any holds). Null when the bank doesn't say, and for accounts added
-- by hand.
alter table accounts add column credit_limit numeric;
alter table accounts add column bank_available numeric;
