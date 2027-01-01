import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS inboxes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inbox_id TEXT NOT NULL REFERENCES inboxes(id) ON DELETE CASCADE,
    received_at TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    query TEXT NOT NULL,
    headers TEXT NOT NULL,
    body BLOB,
    size INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS requests_by_inbox ON requests(inbox_id, id);
`;

const SUMMARY = 'id, received_at AS receivedAt, method, path, query, size';

/** Opens the database at `file` (or ':memory:') and returns the operations on it. */
export function openStore(file, { maxRequests = 500 } = {}) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  const sql = {
    addInbox: db.prepare('INSERT INTO inboxes (id, name, created_at) VALUES (?, ?, ?)'),
    getInbox: db.prepare('SELECT id, name, created_at AS createdAt FROM inboxes WHERE id = ?'),
    listInboxes: db.prepare(`
      SELECT i.id, i.name, i.created_at AS createdAt,
             COUNT(r.id) AS requestCount, MAX(r.received_at) AS lastRequestAt
      FROM inboxes i LEFT JOIN requests r ON r.inbox_id = i.id
      GROUP BY i.id ORDER BY i.created_at DESC, i.rowid DESC`),
    deleteInbox: db.prepare('DELETE FROM inboxes WHERE id = ?'),
    addRequest: db.prepare(`
      INSERT INTO requests (inbox_id, received_at, method, path, query, headers, body, size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    // Keeps the newest `maxRequests` rows; the subquery is NULL (no match) below the limit.
    prune: db.prepare(`
      DELETE FROM requests WHERE inbox_id = ?1 AND id <= (
        SELECT id FROM requests WHERE inbox_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)`),
    listRequests: db.prepare(`
      SELECT ${SUMMARY} FROM requests WHERE inbox_id = ? AND id < ? ORDER BY id DESC LIMIT ?`),
    getRequest: db.prepare(`
      SELECT ${SUMMARY}, inbox_id AS inboxId, headers, body FROM requests WHERE id = ?`),
    clearRequests: db.prepare('DELETE FROM requests WHERE inbox_id = ?'),
  };

  return {
    createInbox(name) {
      // The id is the only thing protecting a capture URL, so it must not be guessable.
      const id = randomBytes(12).toString('hex');
      sql.addInbox.run(id, name, new Date().toISOString());
      return sql.getInbox.get(id);
    },
    getInbox: (id) => sql.getInbox.get(id),
    listInboxes: () => sql.listInboxes.all(),
    deleteInbox: (id) => sql.deleteInbox.run(id).changes > 0,

    addRequest(inboxId, { method, path, query, headers, body }) {
      const { lastInsertRowid } = sql.addRequest.run(
        inboxId, new Date().toISOString(), method, path, query,
        JSON.stringify(headers), body, body.length,
      );
      sql.prune.run(inboxId, maxRequests);
      return lastInsertRowid;
    },
    listRequests: (inboxId, { limit, before }) => sql.listRequests.all(inboxId, before, limit),
    getRequest(id) {
      const row = sql.getRequest.get(id);
      // SQLite may hand an empty blob back as NULL.
      return row && { ...row, headers: JSON.parse(row.headers), body: Buffer.from(row.body ?? []) };
    },
    clearRequests: (inboxId) => sql.clearRequests.run(inboxId).changes,
    close: () => db.close(),
  };
}
