# Expense Tracker

This app stores expenses in Notion. Its automation can pull Capital One and American Express card transactions from Plaid, categorize them, send each new transaction to a free Telegram bot for review, and apply the amount you reply with as your personal share.

The recurring jobs run in GitHub Actions. Your computer does not need to stay on.

## What the automation does

- Pulls a rolling 45-day window once per day, but never imports anything before the configured `PLAID_IMPORT_START_DATE`.
- Uses a separate Amex history boundary and, when configured, imports only transactions whose Plaid `account_owner` matches the intended Amex cardholder.
- Uses Plaid's stable transaction ID to upsert rows, so reruns do not create duplicates.
- Holds pending authorizations back entirely — no Notion row and no Telegram prompt until the charge posts, so the same charge is never announced twice. Legacy pending rows carry their Telegram prompt/review over to the posted row instead of re-notifying, and pending rows that vanish from the feed for over three weeks are archived.
- Excludes card payments and ordinary transfers to prevent double-counting.
- Uses your Telegram reply as the final net amount. Refunds, credits, incoming Venmo payments, and transfers are not imported as separate expenses.
- Deduplicates a matching `VENMO` charge on Capital One or American Express when the same payment is present in the connected Venmo feed.
- Keeps the original bank amount internally for matching and `all`, but hides it from the default Notion view. `Total Amount` stays blank until your Telegram reply and then stores exactly what you replied.
- Stores American Express and Capital One under the `Card` payment method while retaining the issuer in `Plaid Item`; Venmo remains `Venmo`.
- Maps Plaid personal-finance categories into the app's existing categories.
- Sends each new posted transaction to Telegram. Reply with your amount plus who it was for — the emoji or word works anywhere in the message: `12 🤡` (Me), `all ❤️` (Anvi), `12.50 friends` (🤞 Friends), `12 😬` (Necessities). `all` alone means the full bank amount, `12.50` an exact amount, `0` hides the row permanently, and replying with just an emoji tags a charge whose amount is already saved. The tag is stored in Notion's `Spent For` column, separate from `Category`.
- Shows the suggested Notion category. Correct it with a reply such as `12 😬 | Groceries` (tag and category can be in any order, e.g. `12 | Groceries 😬`).
- Requires an amount-and-category reply when Plaid's category is missing or low-confidence; `all | Groceries` accepts the full amount and supplies the category.
- Processes Telegram replies hourly in GitHub Actions and updates the matching Notion row.
- Budgets (`budgets.config.json`, shared by the app and automation): 🤡 Me has a **$30/month** limit; ❤️ Anvi, 🤞 Friends, and 😬 Necessities are tracked with no limit. Untagged spending is reported separately so it can be tagged by replying to the original charge.
- Recommends a monthly limit for each expense category (Food, Paraphernalia, ...) at 10% below its average over the last three complete months, rounded down to a clean number, and flags categories ahead of pace for the day of the month. Categories with no history yet are tracked until a recommendation is possible.
- Learns merchant rules from your reviews: after the same merchant is reviewed the same way twice, the category/tag are pre-filled; if you always kept the full amount, the charge is auto-saved and you get a confirmation you can still reply to and correct (or `0` to remove).
- Cash expenses: message the bot directly, no reply needed — `12 🤡 cash coffee`, `cash 12.50 😬 groceries`, `40 🤞 cash dinner split`. Stored as Cash/Manual in Notion; reply to the confirmation to correct.
- Who-owes-you ledger (tracking only, nothing is sent to anyone): add `split` to a reply and the amount becomes the total — `40 🤞 split` saves your $20 share and tracks $20 owed back; `40 🤞 split 4` splits four ways; `40 🤞 owes 15` tracks $15 owed. Add a name to track who owes it: `40 🤞 split rahul`, `40 owes rahul 15`. A matching incoming Venmo payment settles it automatically (with a Telegram notice), or reply `settled` to the charge. Outstanding owed shows per person in the daily reminder and on the website.
- Wishlist wait-24h: message the bot `want 80 🤡 shoes`; it holds the item, checks back in the next daily reminder (with whether it fits your 🤡 budget), and only counts when you reply `bought` (`skip` drops it).
- Refund tracker: `refund 42 amazon` watches for the matching card credit, pings when it lands, and nags in the daily reminder after 14 days. Reply `got it` or `cancel`.
- ❤️ Anvi summary + date planner: `date 60 dinner friday` plans a date; reply `done` or `done 55` after to log the actual. Analytics has an Anvi card (this month vs last, average, forecast, top spots, planned dates, projected total) with a share-summary button.
- Sunday digest: the Sunday 9 AM reminder adds last-7-days vs the week before, by tag, biggest category, month-end forecast, categories forecasting over target, and the Anvi summary.
- Weekly queue: every Sunday after the budget reminder, charges still awaiting a Telegram reply are re-pushed as fresh prompts (oldest first, up to 15 per week) so they can be finished; replying to the new prompt works exactly like the original.
- Amex Gold statement credits are predicted at purchase time so budgets show net cost: Dunkin' $7/month, Dining (Grubhub/Seamless, Buffalo Wild Wings, Five Guys, Cheesecake Factory, Wonder) $10/month, Resy $50 per half-year. A first-of-month $7 Dunkin' charge shows $0 net; a second one only gets leftover credit. The Telegram prompt shows the expected credit and net, and replying `all` + tag confirms the net amount (a plain amount you type is taken as net already). Resy restaurants don't say "Resy" on the charge, so add the word to your reply: `all ❤️ resy`. Uber Cash is excluded because Uber Eats already applies it at checkout. Remaining credits show in the daily reminder and Analytics. Amounts live in `budgets.config.json` under `amexCredits`.
- Month-end recap on the 1st at 9:00 AM America/New_York (`Monthly budget recap` workflow): totals, 🤡 vs the $30 limit, category targets, top merchants, outstanding owed, and a savings-sweep suggestion for whatever came in under target. The same recap card is in Analytics.
- Sends a daily Telegram budget reminder at 9:00 AM America/New_York (`Daily budget reminder` workflow): how much of the 🤡 budget is left, the unlimited tags' totals, untagged spending, and category targets. The app shows the same budget on the home screen and in Analytics.
- Keeps a hidden `Excluded` marker for zero replies so a later daily sync cannot recreate the removed expense.

## One-time setup

### 1. Activate Plaid's free trial

In the Plaid Dashboard, complete the free-trial project form. The current Trial plan uses the Production environment for real account data and allows up to 10 connected Items at no cost. Sandbox credentials only return test data.

### 2. Add Plaid credentials to the deployed app

Add these environment variables to the existing app deployment:

- `PLAID_ENV=production`
- `PLAID_CLIENT_ID`
- `PLAID_SECRET`

Redeploy, sign in, and open `/plaid-setup`. Connect Capital One, American Express, and Venmo. Plaid's institution directory currently lists Venmo Personal with Transactions support. Copy each access token into the matching GitHub Actions secret listed on the page.

If Venmo is not offered by Plaid, transactions funded by a connected card or bank account will still commonly appear on that funding account as Venmo charges. Venmo-balance-only activity will require a separate source later; the workflow deliberately does not scrape private Venmo pages.

### 3. Create a free Telegram bot

1. In Telegram, message `@BotFather`, run `/newbot`, and save the bot token.
2. Open the new bot and send `/start`. A bot cannot message you until you contact it once.
3. Open `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates` and copy the numeric `message.chat.id` value from your `/start` message.

### 4. Add GitHub Actions secrets

In the repository, open **Settings → Secrets and variables → Actions** and create:

- `NOTION_API_KEY`
- `NOTION_DATABASE_ID`
- `PLAID_CLIENT_ID`
- `PLAID_SECRET`
- `PLAID_ACCESS_TOKEN_CAPITAL_ONE`
- `PLAID_ACCESS_TOKEN_AMEX`
- `PLAID_ACCESS_TOKEN_VENMO` (only if Plaid supports the connection)
- `AMEX_ALLOWED_ACCOUNT_OWNER` (the name Plaid reports for the Amex cardholder; store it as a secret rather than committing it)
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHAT_ID`

Optional: add `CATEGORY_OVERRIDES_JSON` for merchant-specific corrections. Example:

```json
[{"match":"campus store","category":"School"}]
```

The checked-in workflow keeps `PLAID_IMPORT_START_DATE` at `2026-10-12` for Capital One and Venmo, and sets `AMEX_IMPORT_START_DATE` to `2026-10-05`. The earlier Amex boundary picks up charges after the existing October 4 Cushman Market and Taco Bell entries without duplicating those rows.

Plaid does not always populate `account_owner` for credit-card transactions. When `AMEX_ALLOWED_ACCOUNT_OWNER` is set, this automation deliberately skips an Amex transaction with a missing or non-matching owner instead of risking importing another cardholder's charge. The run summary reports the number skipped.

### 5. Run once and verify

Open **Actions → Daily expense sync → Run workflow**. Capital One and Venmo import on or after October 12, 2026; Amex imports on or after October 5, 2026 and applies the configured cardholder filter. New posted expenses produce Telegram review prompts (pending charges wait until they post). After you reply, **Process transaction review replies** applies the amount and tag on its next hourly run; it can also be run manually. Reply `12 🤡` for $12 spent on yourself — the emoji works anywhere — and add a category correction as `12 😬 | Groceries`. **Daily budget reminder** can also be run manually from Actions to preview the 9 AM message. Valid categories are Food, Shopping, School, Transport, Entertainment, Paraphernalia, Groceries, and Other.

The expense sync runs at 8:00 PM and the budget reminder at 9:00 AM, both America/New_York. GitHub may delay scheduled jobs during periods of high load. To change the $30 🤡 limit or the recommendation settings, edit `budgets.config.json` — the app and automation both read it.

## Local verification (optional)

```bash
pnpm test:automation
pnpm build
```

Local execution is optional. The production schedules live in `.github/workflows/`.
