// Runs offline: Telegram and the model server are replaced by a fake fetch, the database is in memory.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.AI_PROVIDER = 'openai';
process.env.OPENAI_API_KEY = 'test-key';
process.env.ANTHROPIC_API_KEY = '';
process.env.DB_PATH = ':memory:';
process.env.ALLOWED_USER_IDS = '7';
process.env.TIMEZONE = 'Asia/Riyadh';

const sent = [];
let modelReply = '';
globalThis.fetch = async (url, init) => {
  if (String(url).includes('/v1/chat/completions')) {
    return Response.json({ choices: [{ message: { content: modelReply } }] });
  }
  const method = String(url).split('/').at(-1);
  if (init.body instanceof FormData) {
    sent.push({ method, csv: await init.body.get('document').text() });
  } else {
    sent.push({ method, ...JSON.parse(init.body) });
  }
  return Response.json({ ok: true, result: { message_id: sent.length } });
};

const { parseJsonLoose, normalize } = await import('../src/extraction.js');
const { parseUserDate, range, shiftDays, todayISO } = await import('../src/dates.js');
const db = await import('../src/db.js');
const { handleUpdate } = await import('../src/bot.js');

const say = (text, id = 7) => handleUpdate({ message: { from: { id }, chat: { id }, text } });
const press = (data, id = 7) =>
  handleUpdate({ callback_query: { id: 'q', from: { id }, message: { chat: { id }, message_id: 1 }, data } });
const buttons = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

const reply = (over = {}) => JSON.stringify({
  is_transaction: true, amount: 120, currency: 'sar', party: 'نون', occurred_at: '2026-01-15',
  kind: 'payment', direction: 'expense', category: 'مشتريات وتسوق', note: '', confidence: 0.9, missing: [], reason: '', ...over,
});

test('parseJsonLoose finds JSON inside fences and chatter', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Sure! {"a":{"b":"}"}} done'), { a: { b: '}' } });
  assert.throws(() => parseJsonLoose('no json here'));
});

test('normalize clamps model output to allowed values', () => {
  const t = normalize({ is_transaction: true, amount: '-50', currency: 'usd', category: 'x', kind: 'x', occurred_at: 'soon' }, 'raw', 'text');
  assert.equal(t.amount, 50);
  assert.equal(t.currency, 'USD');
  assert.equal(t.category, 'أخرى');
  assert.equal(t.kind, 'payment');
  assert.equal(t.occurred_at, todayISO());
  assert.equal(normalize({ is_transaction: false }).is_transaction, false);
});

test('dates: user formats and report ranges', () => {
  assert.equal(parseUserDate('5/3/2026'), '2026-03-05');
  assert.equal(parseUserDate('2026-3-5'), '2026-03-05');
  assert.equal(parseUserDate('أمس'), shiftDays(todayISO(), -1));
  assert.equal(parseUserDate('hello'), null);
  assert.equal(range('week').from, shiftDays(todayISO(), -6));
  assert.match(range('prev_month').from, /-01$/);
});

test('nothing is saved until the user confirms, then edits and reports work', async () => {
  modelReply = '```json\n' + reply() + '\n```';
  await say('دفعت 120 ريال في نون');
  const card = sent.at(-1);
  assert.match(card.text, /120\.00 SAR/);
  assert.equal(db.recentTransactions(7).length, 0);

  const pendingId = buttons(card)[0].split(':')[1];
  await press(`f:amount:${pendingId}`);
  await say('95.5');
  await press(`ok:${pendingId}`);

  const [saved] = db.recentTransactions(7);
  assert.equal(saved.amount, 95.5);
  assert.equal(saved.party, 'نون');

  await say('/search نون');
  assert.match(sent.at(-1).text, /95\.50 SAR/);
  await say('/export');
  assert.match(sent.at(-1).csv, /"95.5"/);
});

test('cancel saves nothing and small talk is not a transaction', async () => {
  const before = db.allTransactions(7).length;
  modelReply = reply({ amount: 10 });
  await say('قهوة 10');
  await press(`cancel:${buttons(sent.at(-1))[0].split(':')[1]}`);
  modelReply = JSON.stringify({ is_transaction: false, reason: 'تحية' });
  await say('السلام عليكم');
  assert.match(sent.at(-1).text, /تحية/);
  assert.equal(db.allTransactions(7).length, before);
});

test('strangers are refused and users never see each other’s rows', async () => {
  await say('/last', 99);
  assert.match(sent.at(-1).text, /خاص/);
  assert.equal(db.allTransactions(99).length, 0);
});

test('photos are refused, not guessed, when no vision model is configured', async () => {
  await handleUpdate({ message: { from: { id: 7 }, chat: { id: 7 }, photo: [{ file_id: 'x' }] } });
  assert.match(sent.at(-1).text, /ANTHROPIC_API_KEY/);
});
