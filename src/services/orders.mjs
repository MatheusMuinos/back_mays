import { createHash, randomUUID } from 'node:crypto';
import { deliveryZones } from '../db/delivery.mjs';
import { orders } from '../db/orders.mjs';
import { products } from '../db/products.mjs';
import { HttpError } from '../http/response.mjs';
import { field, identity, uuidPattern } from '../http/validation.mjs';
import { notifyOrder } from './mailer.mjs';

export function receipt(row) {
  const shipping = row.shipping_cents ?? null;
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    subtotal: row.subtotal_cents / 100,
    shipping: shipping === null ? null : shipping / 100,
    total: shipping === null ? null : (row.subtotal_cents + shipping) / 100,
  };
}

/** Frete pelo CEP. Sem faixas cadastradas, o frete fica "a combinar" (null). */
export function shippingFor(zip) {
  if (!deliveryZones.configured()) return { configured: false, fee: null };
  const zone = deliveryZones.cover(zip);
  return zone ? { configured: true, fee: zone.feeCents, zone: zone.name } : { configured: true, covered: false, fee: null };
}

export function createOrder(data) {
  const { requestId, items } = data;
  if (typeof requestId !== 'string' || !uuidPattern.test(requestId)) {
    throw new HttpError(400, 'Identificador de envio inválido.');
  }
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw new HttpError(400, 'Confira os itens do carrinho.');
  }
  const customer = {
    ...identity(data.customer, true),
    address: field(data.customer, 'address', 'endereço', 250),
    city: field(data.customer, 'city', 'cidade', 100),
    state: field(data.customer, 'state', 'UF', 2).toUpperCase(),
    zipCode: field(data.customer, 'zipCode', 'CEP', 9).replace('-', ''),
  };
  if (!/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(customer.state)) {
    throw new HttpError(400, 'Informe a sigla da UF.');
  }
  if (!/^\d{8}$/.test(customer.zipCode)) throw new HttpError(400, 'Informe um CEP com oito dígitos.');

  const giftMessage = field(data, 'giftMessage', 'mensagem do cartão', 300, false);
  const selections = items.map((item) => {
    if (typeof item?.productId !== 'string' || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) {
      throw new HttpError(400, 'Informe uma quantidade entre 1 e 50 para cada item.');
    }
    return { productId: item.productId, quantity: item.quantity };
  });
  const requestHash = createHash('sha256').update(JSON.stringify({ customer, giftMessage, selections })).digest('hex');
  const existing = orders.findRequest(requestId);
  if (existing) {
    if (existing.request_hash !== requestHash) throw new HttpError(409, 'Este envio já está associado a outro pedido.');
    return { created: false, order: receipt(existing) };
  }
  const shipping = shippingFor(customer.zipCode);
  if (shipping.configured && shipping.covered === false) {
    throw new HttpError(422, 'Ainda não entregamos neste CEP. Fale com a loja para combinar.');
  }
  const seen = new Set();
  const orderItems = selections.map(({ productId, quantity }) => {
    if (seen.has(productId)) throw new HttpError(400, 'O carrinho contém itens repetidos.');
    seen.add(productId);
    const product = products.get(productId);
    if (!product?.inStock) throw new HttpError(409, 'Um item do carrinho está indisponível.');
    return { productId, quantity, name: product.name, unitPriceCents: product.priceCents };
  });
  const subtotal = orderItems.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const id = randomUUID();
  orders.save(id, requestId, requestHash, new Date().toISOString(), { customer, giftMessage, items: orderItems }, subtotal, shipping.fee);
  const row = orders.findRequest(requestId);
  if (row.request_hash !== requestHash) throw new HttpError(409, 'Este envio já está associado a outro pedido.');
  const created = row.id === id;
  if (created) notifyOrder({ id, customer, giftMessage, items: orderItems, subtotalCents: subtotal, shippingCents: shipping.fee });
  return { created, order: receipt(row) };
}
