import { randomUUID } from 'node:crypto';
import { productCategories, publicUrl, storeInfo } from '../config.mjs';
import { messages } from '../db/messages.mjs';
import { orders } from '../db/orders.mjs';
import { products } from '../db/products.mjs';
import { HttpError, readJson, send } from '../http/response.mjs';
import { rateLimit } from '../http/rate-limit.mjs';
import { field, identity, uuidPattern } from '../http/validation.mjs';
import { createOrder, receipt, shippingFor } from '../services/orders.mjs';
import { notifyMessage } from '../services/mailer.mjs';
import { readUpload } from '../services/uploads.mjs';

function publicProduct({ priceCents, ...product }) {
  return { ...product, price: priceCents / 100, rating: 0, reviews: 0 };
}

const normalize = (value) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export async function handleStore(request, response, pathname, searchParams) {
  if (pathname === '/api/health' && request.method === 'GET') return send(response, 200, { ok: true });
  if (pathname === '/api/store' && request.method === 'GET') {
    return send(response, 200, { ...storeInfo, categories: productCategories });
  }
  if (pathname === '/api/shipping' && request.method === 'GET') {
    const zip = (searchParams.get('zip') || '').replace(/\D/g, '');
    if (zip.length !== 8) throw new HttpError(400, 'Informe um CEP com oito dígitos.');
    return send(response, 200, shippingFor(zip));
  }
  if (pathname.startsWith('/api/uploads/') && request.method === 'GET') {
    const file = readUpload(pathname.slice('/api/uploads/'.length));
    if (!file) throw new HttpError(404, 'Imagem não encontrada.');
    response.writeHead(200, {
      'Content-Type': file.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    });
    return response.end(file.body);
  }
  if (pathname === '/api/robots.txt' && request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    return response.end(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${publicUrl}/sitemap.xml\n`);
  }
  if (pathname === '/api/sitemap.xml' && request.method === 'GET') {
    const paths = ['/', '/products', '/track-order', '/contact', '/privacidade', '/termos', '/trocas',
      ...products.list().filter((product) => product.inStock).map((product) => `/products/${encodeURIComponent(product.id)}`)];
    const urls = paths.map((path) => `  <url><loc>${publicUrl}${path}</loc></url>`).join('\n');
    response.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    return response.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  }
  if (pathname === '/api/products' && request.method === 'GET') {
    const category = normalize(searchParams.get('category') || '');
    const search = normalize(searchParams.get('search') || '');
    const limit = searchParams.get('limit');
    const result = products.list().filter((product) =>
      (!category || normalize(product.category) === category) &&
      normalize(`${product.name} ${product.description}`).includes(search)
    );
    return send(response, 200, (limit && /^[1-9]\d*$/.test(limit) ? result.slice(0, Number(limit)) : result).map(publicProduct));
  }
  if (pathname.startsWith('/api/products/') && request.method === 'GET') {
    const product = products.get(pathname.slice('/api/products/'.length));
    if (!product) throw new HttpError(404, 'Produto não encontrado.');
    return send(response, 200, publicProduct(product));
  }
  if (pathname === '/api/orders' && request.method === 'POST') {
    rateLimit(request, 'order', 20, 600);
    const { created, order } = createOrder(await readJson(request));
    return send(response, created ? 201 : 200, order);
  }
  if (pathname.startsWith('/api/orders/') && request.method === 'GET') {
    const id = pathname.slice('/api/orders/'.length);
    const order = uuidPattern.test(id) && orders.get(id.toLowerCase());
    if (!order) throw new HttpError(404, 'Pedido não encontrado. Confira o código recebido.');
    return send(response, 200, receipt(order));
  }
  if (pathname === '/api/contact' && request.method === 'POST') {
    rateLimit(request, 'contact', 10, 600);
    const data = await readJson(request);
    const message = {
      ...identity(data, false),
      subject: field(data, 'subject', 'assunto', 150),
      message: field(data, 'message', 'mensagem', 3000),
    };
    messages.save(randomUUID(), new Date().toISOString(), message);
    notifyMessage(message);
    return send(response, 201, { received: true });
  }
  throw new HttpError(404, 'Recurso não encontrado.');
}
