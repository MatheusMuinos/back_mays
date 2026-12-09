import { db } from './database.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS delivery_zones (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cepStart INTEGER NOT NULL,
    cepEnd INTEGER NOT NULL CHECK (cepEnd >= cepStart),
    feeCents INTEGER NOT NULL CHECK (feeCents >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  )
`);
const list = db.prepare('SELECT * FROM delivery_zones ORDER BY cepStart, cepEnd');
const find = db.prepare('SELECT * FROM delivery_zones WHERE id = ?');
const insert = db.prepare('INSERT INTO delivery_zones (id, name, cepStart, cepEnd, feeCents, active) VALUES (?, ?, ?, ?, ?, ?)');
const update = db.prepare('UPDATE delivery_zones SET name = ?, cepStart = ?, cepEnd = ?, feeCents = ?, active = ? WHERE id = ?');
const remove = db.prepare('DELETE FROM delivery_zones WHERE id = ?');
const activeCount = db.prepare('SELECT COUNT(*) AS total FROM delivery_zones WHERE active = 1');
// A faixa mais estreita vence quando duas faixas cobrem o mesmo CEP.
const cover = db.prepare(`
  SELECT * FROM delivery_zones WHERE active = 1 AND cepStart <= ? AND cepEnd >= ?
  ORDER BY (cepEnd - cepStart), feeCents LIMIT 1
`);

const asZone = (row) => row && ({ ...row, active: Boolean(row.active) });

export const deliveryZones = {
  list: () => list.all().map(asZone),
  get: (id) => asZone(find.get(id)),
  configured: () => Number(activeCount.get().total) > 0,
  cover: (zip) => asZone(cover.get(Number(zip), Number(zip))),
  create(id, { name, cepStart, cepEnd, feeCents, active }) {
    insert.run(id, name, cepStart, cepEnd, feeCents, Number(active));
    return this.get(id);
  },
  update(id, { name, cepStart, cepEnd, feeCents, active }) {
    return update.run(name, cepStart, cepEnd, feeCents, Number(active), id).changes ? this.get(id) : undefined;
  },
  remove: (id) => Boolean(remove.run(id).changes),
};
