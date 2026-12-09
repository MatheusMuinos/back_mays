import { db } from '../src/db/database.mjs';
import { orders, statuses } from '../src/db/orders.mjs';

const [section, id, status] = process.argv.slice(2);
if (section === 'orders' || section === 'messages') {
  const query = section === 'orders'
    ? 'SELECT id, status, created_at, subtotal_cents FROM orders ORDER BY created_at DESC'
    : 'SELECT id, created_at FROM messages ORDER BY created_at DESC';
  console.table(db.prepare(query).all());
} else if (section === 'order' && id && statuses.includes(status)) {
  if (!orders.setStatus(id, status)) {
    console.error('Pedido não encontrado.');
    process.exitCode = 1;
  }
} else if ((section === 'order' || section === 'message') && id && !status) {
  const query = section === 'order'
    ? 'SELECT * FROM orders WHERE id = ?'
    : 'SELECT * FROM messages WHERE id = ?';
  const row = db.prepare(query).get(id);
  if (row) {
    const { request_id, request_hash, ...record } = row;
    console.log(JSON.stringify({ ...record, details: JSON.parse(row.details) }, null, 2));
  } else {
    console.error('Registro não encontrado.');
    process.exitCode = 1;
  }
} else {
  console.error('Use orders, order <id> [status], messages ou message <id>.');
  process.exitCode = 1;
}
