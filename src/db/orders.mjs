import { db } from './database.mjs';

export const statuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

const getOrder = db.prepare('SELECT id, status, created_at, subtotal_cents, shipping_cents FROM orders WHERE id = ?');
const findRequest = db.prepare('SELECT id, status, created_at, subtotal_cents, shipping_cents, request_hash FROM orders WHERE request_id = ?');
const saveOrder = db.prepare(`
  INSERT INTO orders (id, request_id, request_hash, created_at, details, subtotal_cents, shipping_cents)
  VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(request_id) DO NOTHING
`);
const adminOrders = db.prepare('SELECT id, status, created_at, subtotal_cents, shipping_cents, details FROM orders ORDER BY created_at DESC, id DESC LIMIT 31 OFFSET ?');
const updateStatus = db.prepare('UPDATE orders SET status = ? WHERE id = ?');

export const orders = {
  get: (id) => getOrder.get(id),
  findRequest: (requestId) => findRequest.get(requestId),
  save: (id, requestId, requestHash, createdAt, details, subtotal, shipping) =>
    saveOrder.run(id, requestId, requestHash, createdAt, JSON.stringify(details), subtotal, shipping),
  list: (offset) => adminOrders.all(offset),
  setStatus: (id, status) => Boolean(updateStatus.run(status, id).changes),
};
