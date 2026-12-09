import { db } from './database.mjs';

db.exec('CREATE TABLE IF NOT EXISTS read_messages (id TEXT PRIMARY KEY)');

const saveMessage = db.prepare('INSERT INTO messages (id, created_at, details) VALUES (?, ?, ?)');
const adminMessages = db.prepare('SELECT messages.*, read_messages.id IS NOT NULL AS is_read FROM messages LEFT JOIN read_messages USING (id) ORDER BY created_at DESC, id DESC LIMIT 31 OFFSET ?');
const readMessage = db.prepare('INSERT OR IGNORE INTO read_messages SELECT id FROM messages WHERE id = ?');
const messageExists = db.prepare('SELECT 1 FROM messages WHERE id = ?');

export const messages = {
  save: (id, createdAt, details) => saveMessage.run(id, createdAt, JSON.stringify(details)),
  list: (offset) => adminMessages.all(offset),
  markRead(id) {
    if (!messageExists.get(id)) return false;
    readMessage.run(id);
    return true;
  },
};
