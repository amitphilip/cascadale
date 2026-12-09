# Cascadale

An app for analysing your personal finances. Import bank and card statements,
categorize transactions (by hand or with rules), set budgets, and see where your
money goes.

Built with Next.js, shadcn/ui (Base UI) and [Supabase](https://supabase.com):
Postgres for the data, Storage for the original statement files.

## Set up

1. Create a Supabase project, then link this repo to it and apply the schema:

   ```bash
   npm install
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npm run db:push    # applies supabase/migrations/, seeds default categories
   ```

2. Copy `.env.example` to `.env.local` and fill in `SUPABASE_URL` and
   `SUPABASE_PUBLISHABLE_KEY` (Project Settings → API Keys).

3. Create your user under Authentication → Users (email and password). There's
   no sign-up page. New users get the default categories.

4. Run it and sign in:

   ```bash
   npm run dev        # http://localhost:3000
   ```

Cascadale makes no model calls of its own and needs no API key: Claude does the planning and
the pay check-ins through the MCP tools (see "Use it from Claude" below), and categorization is
by rules.

To sync bank feeds through Akahu, deploy the edge function and give it its secrets.
`AKAHU_CRON_SECRET` is any long random string; the hourly job sends it to the function.
The Akahu tokens are only needed here if you use the env fallback instead of Settings.

```bash
npx supabase functions deploy akahu-sync
npx supabase secrets set AKAHU_CRON_SECRET=<random> AKAHU_APP_TOKEN=… AKAHU_USER_TOKEN=…
```

Then, in the SQL editor, store what the hourly job (pg_cron) needs to call it:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<the same AKAHU_CRON_SECRET>', 'akahu_cron_secret');
```

## Where your data lives

| Where                         | Contents                                   |
| ----------------------------- | ------------------------------------------ |
| Postgres (`public` schema)    | accounts, transactions, rules, budgets, etc. |
| Storage bucket `statements`   | original statement files you imported      |

Every row has a `user_id` (defaulting to the signed-in user) and row level
security limits each user to their own rows; statement files live under
`<user id>/` in the bucket with matching storage policies. The app talks to
Supabase only as the signed-in user, with the publishable key and the session
cookies. `proxy.ts` refreshes the session and sends anyone signed out to
`/sign-in`.

## How it works

- **Accounts:** balance = opening balance + all transactions. Amounts are
  signed (negative = money out).
- **Import (CSV/TSV):** the header row, columns, date format and amount layout
  (one signed column, or separate debit/credit) are detected, and you can
  override any of them with a live preview. Re-importing overlapping statements
  is safe because rows are deduplicated per account. Each import can be undone
  from the import history.
- **Bank feeds (Akahu):** for New Zealand banks, save your
  [Akahu personal app](https://developers.akahu.nz/docs/personal-apps) tokens
  in Settings (or set `AKAHU_APP_TOKEN` and `AKAHU_USER_TOKEN`), then link each
  Akahu account to one of yours on the Import page. The `akahu-sync` edge
  function pulls in new transactions every hour and when you press Sync now,
  categorizing them with your rules.
  Transactions are deduplicated by their Akahu id; an account that already had
  transactions only syncs ones dated after its latest.
- **Rules:** "description contains X → category". The longest match wins. Rules
  run on import and can be applied to existing uncategorized transactions.
- **Categories:** each is an expense, income or transfer. Transfers (moving
  money between your own accounts, card payments) are excluded from income
  and spending. Expense categories can have a monthly budget.
- **Manual input:** add cash transactions, edit anything, and attach notes.
- **Internal transfers:** money out of one of your accounts matched to the same
  amount into another within three days is categorized as Transfer, both sides,
  after every sync and import. Income and spending pair them too, so they never
  count as income or spending, and a transfer into a loan account counts as a
  loan repayment bill.
- **Recurring income and bills** are matched on the counterparty (descriptions
  normalised, e.g. "D/C FROM Wood Partners Consu" and "Wood Partners Consu
  WoodiPayroll41494-0579" are one payer), a ±20% amount band and the cadence.

## Notifications (push)

After each sync the `akahu-sync` edge function works out what Cascadale should say unasked
([supabase/functions/_shared/nudges.ts](supabase/functions/_shared/nudges.ts)), with no model
call: when a pay lands, what the plan moves out of that account this pay and a prompt to do
the pay check-in; on Monday mornings, a check-in on budgets, unbudgeted spending and what's
due. Each is saved once in `nudges`, shows in Home's inbox, and is pushed to every device that
turned on **Settings → Notifications**. Open partner messages are pushed once to their
recipient's own devices from the same hourly run.

Payday lists need plan allocations that record where money moves from. To turn on push, make a VAPID key pair (`npx web-push generate-vapid-keys`), then:

```bash
npx supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:<you>
```

and set `NEXT_PUBLIC_VAPID_PUBLIC_KEY=<public>` wherever the app runs. On iPhone, push works
once Cascadale is added to the Home Screen.

## Use it from Claude (MCP)

One MCP server to connect (Streamable HTTP), at `/api/mcp`. It has every tool: reads
(`get_briefing`, `get_inbox`, `search_transactions`, …), the household's open items and
context, and actions (`sync_bank_feeds`, `categorize_merchant`, `set_category_budgets`,
`save_one_off`, …). Its instructions carry the role and practice for Claude
([lib/tools/guidance.ts](lib/tools/guidance.ts)), so Claude answers directly, which is quick
enough for voice. Actions change your data, and Claude is told to ask you first.

- **Data health:** `get_briefing`, `get_overview` and `get_checkin` return `data_health`: each
  account's last sync and Akahu refresh time, drift between Cascadale's balance and the bank's,
  pending transactions (included in balances, flagged, and dropped once they post).
- Every response carries the household's currency and locale (NZD and en-NZ
  unless Settings says otherwise).

### The pay check-in

`get_checkin` is one call for the whole check-in, in a fixed order that reads aloud in under a
minute: cash flow, spare, savings (and the change since the last check-in), pay, this pay's
allocation, a suggestion (any shortfall, with options), and anything for the partner. It
also returns a `spoken` version, coaching (wins to call out, and one encouraging next step
after a slip), the allocation's history and trends, and data health. Each check-in saves a
snapshot in `check_ins`, so the next one can say what changed.

Recurring payday transfers the plan doesn't name (a credit card payment, an Everyday top-up)
come back as suggested lines for this pay; when one keeps happening, Claude proposes adding it
to the plan.

### Pay allocations

Each member's pay has an allocation: the plan's moves for that pay, plus this pay's own lines.
Claude proposes it in the check-in, you talk it through, and `agree_allocation` saves it once
you agree, with who agreed it and when, a reason per line and a summary. Progress is kept as
planned, done and left. A pay that passes with nothing agreed gets the plan's moves and is
flagged. **Plan → Pay by pay** (`get_allocation_history`) shows each pay against the plan, and
the lines that have gone the same way three pays running, with the plan change worth making.

### Partner messages

When a check-in finds something only the other member can settle (a pending change to approve,
an allocation for their pay, something saved about them to confirm), it sends them a partner
message. They see it in Home's inbox (and by push), or at their next check-in, and approve,
reject or reply; approving or rejecting what it's about settles that too. Each stays open
until it's answered, and the sender's check-in shows where it stands. A member's own items
still need that member's approval: Claude never approves on anyone's behalf.

### Household context

**Settings → Household** (`get_context`, `save_context_entry`, `retire_context_entry`) keeps
who the family is and what it's working towards, apart from to-dos, in small buckets of
one-line entries: standing rules, pay allocations, profiles, goals (with targets and dates),
coaching style, partner messages, preferences and key dates. Each entry is about the family or
one person, records who added it and when, and each bucket holds up to 12 per person. Each
person sees and edits what's about them and the family; anything added about someone else
waits for them to confirm it, so nothing about a person is kept without them seeing it.
Standing rules are what the plan checks hold the plan to (who pays for what).

### Planning with Claude

Cascadale keeps the data, the rules and the deterministic figures ([lib/planning](lib/planning));
Claude makes the judgement calls through these tools, live in a chat or on a schedule:

- **Context:** `get_system_guide` (members and their pays, accounts and their purposes, the
  standing rules, what everything means, the order of planning, the rules for Claude; the prose
  part is editable with `update_system_guide`), `get_context`, `set_account_purpose`.
- **Detection (read-only):** `detect_recurring_payments`, `plan_vs_actual` (amounts over 5%
  apart, the wrong payer, standing rules broken, recurring payments with no plan item),
  `cycle_position`, `credit_card_due`.
- **The plan:** `upsert_plan_item` and `remove_plan_item` make pending changes, each with a
  reason; `approve_change` / `reject_change` decide them, as the signed-in member (a shared
  item takes either member, a personal one its owner). `list_pending_changes`,
  `get_plan_history`, `get_change_log`.
- **This pay:** `get_checkin`, `get_allocation`, `preview_allocation`, `agree_allocation`,
  `get_allocation_history` (per member; a sync that brings in a pay or a move marks it stale).
- **Open items:** `get_notes`, `save_note`, `resolve_note`: to-dos and observations, one list.
- **Corrections:** moves made on Home are taken in each morning, or now with
  `take_in_corrections`; `get_corrections` shows them.
- **Affordability:** `what_if` (read-only: a verdict, the options with their knock-on effects
  and the working context) and `commit_purchase` (records it as a one-off; this pay's changes
  apply straight away, plan changes wait for approval).

Every plan and allocation change is logged in `plan_changes` with who asked, who made it
(`claude` or `you`, or `legacy` for history from the retired in-app agent), the reason, and
the values before and after.

Tools are defined once in [lib/tools/tools.ts](lib/tools/tools.ts),
[lib/tools/household.ts](lib/tools/household.ts) and
[lib/planning/tools.ts](lib/planning/tools.ts). The server signs in through Supabase Auth's
OAuth 2.1 server, so clients act as you, and row level security still applies.

1. `npm run db:push` to apply the migrations.
2. In the Supabase dashboard, open **Authentication → OAuth Server**: enable it,
   turn on dynamic client registration, and set the authorization path to
   `/oauth/consent` (local `supabase/config.toml` already does this). Also set
   **Authentication → URL Configuration → Site URL** to where the app is deployed.
3. Deploy the app somewhere public over HTTPS; claude.ai can't reach `localhost`.
4. In claude.ai, go to **Settings → Connectors → Add custom connector**: Cascadale at
   `https://<your app>/api/mcp`. Sign in and allow it. Remove the older Cas connector
   (`/api/mcp/cas`) if you had it: that route is gone.

### Upgrading from Cas

The `20261209000000_pay_allocations_and_context` migration retires the old in-app agent:

- `cas_notes`, `cas_queue` and `cas_nudges` become `notes`, `corrections` and `nudges`. Views
  under the old names keep an older `akahu-sync` working until it's redeployed; once it is,
  drop them (`drop view cas_notes, cas_queue, cas_nudges;`).
- Open decision and preference notes move into the household context (decisions become
  standing rules); open to-dos and observations stay as open items. Resolved notes are kept,
  marked legacy.
- History the agent made (`cas` on plans, plan items, changes and allocation lines) is
  relabelled `legacy`, not deleted. The saved Anthropic API key is removed.

## Development

```bash
npm run typecheck
npm run lint
npm test                              # vitest, on fixture data in tests/fixtures
npx supabase migration new <change>   # then write SQL in supabase/migrations/
npm run db:push                       # apply new migrations to the linked project
```

For a local database instead, `npx supabase start` (needs Docker) runs the
stack and applies the migrations; point `.env.local` at the URL and publishable key it
prints. `npm run db:reset` rebuilds it from the migrations.

| Where                         | What                                          |
| ----------------------------- | --------------------------------------------- |
| `supabase/migrations/`        | schema, default categories, query functions   |
| `lib/db/`                     | per-request Supabase client, row types        |
| `proxy.ts`, `app/sign-in/`    | session refresh, sign-in redirect and page    |
| `lib/import/parse.ts`         | CSV mapping/parsing, shared client+server     |
| `lib/queries.ts`              | read queries for pages                        |
| `app/actions.ts`              | all mutations (server actions)                |
| `app/api/statements/upload/`  | stores uploaded files, returns raw rows       |

Aggregations (balances, statements, review, imports) are Postgres functions in
the migration, called with `.rpc()`. Simple reads and writes go through
PostgREST, aliasing snake_case columns to the camelCase types in
`lib/db/schema.ts` (see `COLUMNS` in `lib/db/index.ts`).
