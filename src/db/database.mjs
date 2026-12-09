import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const databaseFile = resolve(process.env.MAYS_DB || fileURLToPath(new URL('../../data/mays.sqlite', import.meta.url)));
mkdirSync(dirname(databaseFile), { recursive: true });
export const db = new DatabaseSync(databaseFile);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    request_id TEXT UNIQUE NOT NULL,
    request_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    details TEXT NOT NULL,
    subtotal_cents INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    details TEXT NOT NULL
  );
`);

if (!db.prepare('PRAGMA table_info(orders)').all().some((column) => column.name === 'shipping_cents')) {
  db.exec('ALTER TABLE orders ADD COLUMN shipping_cents INTEGER');
}
