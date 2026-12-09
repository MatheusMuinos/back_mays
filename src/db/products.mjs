import { readFileSync } from 'node:fs';
import { db } from './database.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    priceCents INTEGER NOT NULL CHECK (priceCents > 0),
    image TEXT NOT NULL,
    category TEXT NOT NULL,
    inStock INTEGER NOT NULL CHECK (inStock IN (0, 1))
  )
`);
const insert = db.prepare(`
  INSERT INTO products (id, name, description, priceCents, image, category, inStock)
  VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
`);
const update = db.prepare(`
  UPDATE products SET name = ?, description = ?, priceCents = ?, image = ?, category = ?, inStock = ?
  WHERE id = ?
`);
const list = db.prepare('SELECT * FROM products ORDER BY rowid');
const find = db.prepare('SELECT * FROM products WHERE id = ?');
db.exec('CREATE TABLE IF NOT EXISTS seeded_products (id TEXT PRIMARY KEY)');
const seeded = db.prepare('INSERT INTO seeded_products (id) VALUES (?) ON CONFLICT(id) DO NOTHING');

const catalog = JSON.parse(readFileSync(new URL('./seeds/catalog.json', import.meta.url), 'utf8'));
db.exec('BEGIN IMMEDIATE');
try {
  for (const product of catalog) {
    if (seeded.run(product.id).changes) {
      const { id, name, description, priceCents, image, category, inStock } = product;
      insert.run(id, name, description, priceCents, image, category, Number(inStock));
    }
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const asProduct = (row) => row && ({ ...row, inStock: Boolean(row.inStock) });

export const products = {
  list: () => list.all().map(asProduct),
  get: (id) => asProduct(find.get(id)),
  create(id, { name, description, priceCents, image, category, inStock }) {
    insert.run(id, name, description, priceCents, image, category, Number(inStock));
    return this.get(id);
  },
  update(id, { name, description, priceCents, image, category, inStock }) {
    const result = update.run(name, description, priceCents, image, category, Number(inStock), id);
    return result.changes ? this.get(id) : undefined;
  },
};
