# Telegram Accounting Bot

**بوت محاسبي شخصي على تيليجرام**

Send it a message, a bank notification, a receipt photo or a PDF invoice in everyday Arabic. It extracts
the transaction, shows a card to confirm or edit, and saves only what you approve.

`Node.js 22` · `Claude API` with structured outputs · any OpenAI-compatible model · `SQLite` · no web framework, one dependency

## Example

```
👤  دفعت اليوم 120 ريال في نون

🤖  💳 عملية دفع
    ━━━━━━━━━━━━━━
    💰 المبلغ: 120.00 SAR
    🏬 الجهة: نون
    🏷 التصنيف: مشتريات وتسوق
    📅 التاريخ: اليوم
    📊 النوع: مصروف ⬇️

    هل تريد تسجيل العملية؟
    [✅ نعم، سجّل]  [✏️ تعديل]  [❌ إلغاء]
```

## What it does

- **Reads** free text, pasted bank notifications, receipt photos and PDF invoices
- **Confirms first**: nothing is written to the ledger until you press the button, and every field can be
  edited on the card
- **Reports** for today, this week, this month, last month and the year, with a breakdown by category
- **Finds and exports**: search, last transactions, `/tx` to open or delete one, CSV export that opens
  correctly in Excel with Arabic text
- **Stays private**: an allow-list of Telegram user ids, and every query is scoped to its user

| Command | Action |
|---|---|
| `/today` `/week` `/month` | Summary for the period |
| `/report` | Choose a period |
| `/categories` | This month's spending by category |
| `/last` | Latest transactions |
| `/search <word>` | Search shop, category, note or original message |
| `/export` | All transactions as CSV |
| `/cancel` `/help` | Cancel the current edit, show help |

## Design choices

**The model never writes to the database.** It returns a proposal, `normalize()` forces every field into
an allowed value (category, type, date format, positive amount), and the user confirms it.

**Refuse rather than guess.** Images need a vision model. If only a text model is configured, the bot says
so. Some OpenAI-compatible servers silently drop images, and the model then invents an amount.

**Two kinds of provider.** With Claude, the reply is constrained by a JSON schema. Other servers may not
support schemas, so the same schema is described in the prompt and the reply goes through a tolerant JSON
parser that handles code fences and extra text.

**One queue per user.** Model calls can be slow. Messages from one person stay in order, which editing
depends on, while different people are served in parallel.

## Run it

Needs Node 22.5 or newer (it uses the built-in `node:sqlite`).

```bash
git clone https://github.com/SherifShawky01/telegram-accounting-bot
cd telegram-accounting-bot
npm install
cp .env.example .env      # then fill it in
npm start
```

| Setting in `.env` | Meaning |
|---|---|
| `TELEGRAM_BOT_TOKEN` | From [@BotFather](https://t.me/BotFather). Required |
| `AI_PROVIDER` | `anthropic` (text, photos, PDFs) or `openai` (any compatible server, text only) |
| `ANTHROPIC_API_KEY`, `MODEL` | Needed for the `anthropic` provider, and for photos and PDFs with either one |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` | For the `openai` provider |
| `ALLOWED_USER_IDS` | Who may use the bot. Set this: if it is empty, anyone can |
| `DEFAULT_CURRENCY`, `TIMEZONE`, `DB_PATH` | Defaults are SAR, Asia/Riyadh, `./data/accountant.db` |

The bot uses long polling, so it needs no public address or webhook.

## Tests

```bash
npm test
```

The tests run offline against an in-memory database, with Telegram and the model server replaced by a fake
`fetch`. They cover the whole path: message → card → edit → confirm → report → CSV, plus the allow-list and
the refusal to read photos without a vision model.

## Code map

| File | Role |
|---|---|
| `src/index.js` | Long polling, per-user queue, shutdown |
| `src/bot.js` | Commands, buttons, confirm and edit flow |
| `src/extraction.js` | Prompt, JSON schema, tolerant parser, value checks |
| `src/ai.js`, `src/providers/` | Provider selection; Claude and OpenAI-compatible clients |
| `src/db.js` | SQLite schema and queries |
| `src/format.js`, `src/dates.js` | Cards, keyboards, reports, date ranges |

## Known limit

Reports add amounts together and label the total SAR. Transactions in other currencies are stored
correctly but are not converted.
