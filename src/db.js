import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

mkdirSync(dirname(config.dbPath), { recursive: true });

const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS transactions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  direction    TEXT    NOT NULL CHECK (direction IN ('income','expense')),
  kind         TEXT    NOT NULL,
  amount       REAL    NOT NULL,
  currency     TEXT    NOT NULL,
  party        TEXT,
  category     TEXT    NOT NULL,
  occurred_at  TEXT    NOT NULL,
  note         TEXT,
  source       TEXT    NOT NULL DEFAULT 'text',
  raw_input    TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_tx_user_cat  ON transactions (user_id, category);

CREATE TABLE IF NOT EXISTS pending (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  chat_id    INTEGER NOT NULL,
  message_id INTEGER,
  data       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS states (
  user_id INTEGER PRIMARY KEY,
  state   TEXT NOT NULL,
  payload TEXT
);

CREATE TABLE IF NOT EXISTS offsets (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
`);

/* ---------- transactions ---------- */

const insertTx = db.prepare(`
  INSERT INTO transactions
    (user_id, direction, kind, amount, currency, party, category, occurred_at, note, source, raw_input)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

export function saveTransaction(userId, t) {
  const result = insertTx.run(
    userId,
    t.direction,
    t.kind,
    t.amount,
    t.currency,
    t.party ?? null,
    t.category,
    t.occurred_at,
    t.note ?? null,
    t.source ?? 'text',
    t.raw_input ?? null,
  );
  return Number(result.lastInsertRowid);
}

const updateTxStmt = db.prepare(`
  UPDATE transactions
     SET direction = ?, kind = ?, amount = ?, currency = ?, party = ?,
         category = ?, occurred_at = ?, note = ?
   WHERE id = ? AND user_id = ?
`);

export function updateTransaction(userId, id, t) {
  const result = updateTxStmt.run(
    t.direction, t.kind, t.amount, t.currency,
    t.party ?? null, t.category, t.occurred_at, t.note ?? null,
    id, userId,
  );
  return result.changes > 0;
}

export const getTransaction = (userId, id) =>
  db.prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);

export function deleteTransaction(userId, id) {
  return db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?')
    .run(id, userId).changes > 0;
}

export const listTransactions = (userId, from, to, limit = 50) =>
  db.prepare(`
    SELECT * FROM transactions
     WHERE user_id = ? AND occurred_at >= ? AND occurred_at <= ?
     ORDER BY occurred_at DESC, id DESC
     LIMIT ?
  `).all(userId, from, to, limit);

export const recentTransactions = (userId, limit = 10) =>
  db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit);

export const searchTransactions = (userId, term, limit = 25) =>
  db.prepare(`
    SELECT * FROM transactions
     WHERE user_id = ?
       AND (party LIKE ? OR category LIKE ? OR note LIKE ? OR raw_input LIKE ?)
     ORDER BY occurred_at DESC, id DESC
     LIMIT ?
  `).all(userId, `%${term}%`, `%${term}%`, `%${term}%`, `%${term}%`, limit);

export const summarize = (userId, from, to) =>
  db.prepare(`
    SELECT direction, COUNT(*) AS count, SUM(amount) AS total
      FROM transactions
     WHERE user_id = ? AND occurred_at >= ? AND occurred_at <= ?
     GROUP BY direction
  `).all(userId, from, to);

export const summarizeByCategory = (userId, from, to, direction = 'expense') =>
  db.prepare(`
    SELECT category, COUNT(*) AS count, SUM(amount) AS total
      FROM transactions
     WHERE user_id = ? AND direction = ? AND occurred_at >= ? AND occurred_at <= ?
     GROUP BY category
     ORDER BY total DESC
  `).all(userId, direction, from, to);

export const allTransactions = (userId) =>
  db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY occurred_at DESC').all(userId);

/* ---------- pending (بانتظار التأكيد) ---------- */

export function putPending(id, userId, chatId, data) {
  db.prepare('INSERT OR REPLACE INTO pending (id, user_id, chat_id, data) VALUES (?, ?, ?, ?)')
    .run(id, userId, chatId, JSON.stringify(data));
}

export function getPending(id) {
  const row = db.prepare('SELECT * FROM pending WHERE id = ?').get(id);
  return row ? { ...row, data: JSON.parse(row.data) } : null;
}

export function setPendingMessageId(id, messageId) {
  db.prepare('UPDATE pending SET message_id = ? WHERE id = ?').run(messageId, id);
}

export const dropPending = (id) => db.prepare('DELETE FROM pending WHERE id = ?').run(id);

export const purgeOldPending = () =>
  db.prepare("DELETE FROM pending WHERE created_at < datetime('now','-1 day')").run();

/* ---------- conversation state ---------- */

export function setState(userId, state, payload = null) {
  db.prepare('INSERT OR REPLACE INTO states (user_id, state, payload) VALUES (?, ?, ?)')
    .run(userId, state, payload ? JSON.stringify(payload) : null);
}

export function getState(userId) {
  const row = db.prepare('SELECT * FROM states WHERE user_id = ?').get(userId);
  if (!row) return null;
  return { state: row.state, payload: row.payload ? JSON.parse(row.payload) : null };
}

export const clearState = (userId) =>
  db.prepare('DELETE FROM states WHERE user_id = ?').run(userId);

/* ---------- polling offset ---------- */

export function getOffset() {
  const row = db.prepare("SELECT value FROM offsets WHERE key = 'update_id'").get();
  return row ? Number(row.value) : 0;
}

export const setOffset = (value) =>
  db.prepare("INSERT OR REPLACE INTO offsets (key, value) VALUES ('update_id', ?)").run(value);

export default db;
