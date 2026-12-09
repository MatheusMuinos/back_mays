import { randomUUID } from 'node:crypto';
import { allowedOrigins, productCategories } from '../config.mjs';
import { deliveryZones } from '../db/delivery.mjs';
import { messages } from '../db/messages.mjs';
import { orders, statuses } from '../db/orders.mjs';
import { products } from '../db/products.mjs';
import { HttpError, readBinary, readJson, send } from '../http/response.mjs';
import { field, uuidPattern } from '../http/validation.mjs';
import {
  createOperator, listAdminUsers, MIN_ADMIN_PASSWORD_LENGTH, normalizeAdminEmail,
  changeOwnPassword, sessionUser, signIn, signOut, updateOperator, validAdminEmail, validAdminPassword,
} from '../services/admin-auth.mjs';
import { receipt } from '../services/orders.mjs';
import { saveUpload } from '../services/uploads.mjs';

function productFields(data) {
  const name = field(data, 'name', 'nome', 120);
  const description = field(data, 'description', 'descrição', 1000);
  const image = field(data, 'image', 'imagem', 500);
  const category = field(data, 'category', 'categoria', 50);
  const { priceCents, inStock } = data;
  if (!productCategories.includes(category)) throw new HttpError(400, 'Escolha uma categoria do catálogo.');
  if (!/^\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp|avif|gif)$/i.test(image) && !URL.canParse(image)) {
    throw new HttpError(400, 'Informe um caminho de imagem local ou uma URL HTTPS.');
  }
  if (!image.startsWith('/') && new URL(image).protocol !== 'https:') {
    throw new HttpError(400, 'Use HTTPS para imagens externas.');
  }
  if (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > 10_000_000) {
    throw new HttpError(400, 'Informe um preço entre R$ 0,01 e R$ 100.000,00.');
  }
  if (typeof inStock !== 'boolean') throw new HttpError(400, 'Confira a disponibilidade do produto.');
  return { name, description, image, category, priceCents, inStock };
}

function zoneFields(data) {
  const name = field(data, 'name', 'nome da região', 80);
  const [cepStart, cepEnd] = ['cepStart', 'cepEnd'].map((key) => {
    const digits = String(data[key] ?? '').replace(/\D/g, '');
    if (digits.length !== 8) throw new HttpError(400, 'Informe os CEPs inicial e final com oito dígitos.');
    return Number(digits);
  });
  if (cepEnd < cepStart) throw new HttpError(400, 'O CEP final deve ser maior ou igual ao inicial.');
  const { feeCents, active } = data;
  if (!Number.isSafeInteger(feeCents) || feeCents < 0 || feeCents > 1_000_000) {
    throw new HttpError(400, 'Informe uma taxa de entrega entre R$ 0,00 e R$ 10.000,00.');
  }
  if (typeof active !== 'boolean') throw new HttpError(400, 'Confira se a região está ativa.');
  return { name, cepStart, cepEnd, feeCents, active };
}

function pageOf(list, searchParams, map) {
  const page = Number(searchParams.get('page') ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) throw new HttpError(400, 'Página inválida.');
  const rows = list((page - 1) * 30);
  return { items: rows.slice(0, 30).map(map), hasNext: rows.length > 30 };
}

function requireOwner(request) {
  const administrator = sessionUser(request);
  if (!administrator) throw new HttpError(401, 'Entre no painel para continuar.');
  if (administrator.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode gerenciar contas.');
}

function checkAdminPassword(password) {
  if (!validAdminPassword(password)) {
    throw new HttpError(400, `Use uma senha com pelo menos ${MIN_ADMIN_PASSWORD_LENGTH} caracteres e até 256 bytes.`);
  }
}

export async function handleAdmin(request, response, pathname, searchParams) {
  const route = pathname.slice('/api/admin'.length);
  const method = request.method;
  const origin = request.headers.origin;
  if (method !== 'GET' && (!origin || !allowedOrigins.includes(origin) || request.headers['sec-fetch-site'] === 'cross-site')) {
    throw new HttpError(403, 'Abra o painel pelo endereço autorizado da loja.');
  }
  if (route === '/login' && method === 'POST') {
    const { email, password } = await readJson(request);
    const normalizedEmail = normalizeAdminEmail(email);
    const user = validAdminEmail(normalizedEmail) && typeof password === 'string' &&
      Buffer.byteLength(password) <= 256 && signIn(request, normalizedEmail, password, response);
    if (!user) {
      if (response.hasHeader('Retry-After')) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
      throw new HttpError(401, 'E-mail ou senha inválidos.');
    }
    return send(response, 200, { user });
  }
  if (route === '/logout' && method === 'POST') {
    signOut(request, response);
    return send(response, 200, { authenticated: false });
  }
  const administrator = sessionUser(request);
  if (!administrator) throw new HttpError(401, 'Entre no painel para continuar.');
  if (route === '/session' && method === 'GET') return send(response, 200, { user: administrator });
  if (route === '/users' || route.startsWith('/users/')) {
    requireOwner(request);
    if (route === '/users' && method === 'GET') return send(response, 200, listAdminUsers());
    if (route === '/users' && method === 'POST') {
      const data = await readJson(request);
      requireOwner(request);
      const email = normalizeAdminEmail(data.email);
      const name = field(data, 'name', 'nome', 120);
      if (!validAdminEmail(email)) throw new HttpError(400, 'Informe um e-mail válido.');
      checkAdminPassword(data.password);
      const user = createOperator({ email, name, password: data.password });
      if (!user) throw new HttpError(409, 'Já existe uma conta com este e-mail.');
      return send(response, 201, user);
    }
    const id = route.slice('/users/'.length);
    if (method === 'PATCH' && uuidPattern.test(id)) {
      const { active, password } = await readJson(request);
      requireOwner(request);
      if ((active !== undefined && typeof active !== 'boolean') || (active === undefined && password === undefined)) {
        throw new HttpError(400, 'Informe a alteração da conta.');
      }
      if (password !== undefined) checkAdminPassword(password);
      const user = updateOperator(id, { active, password });
      if (!user) throw new HttpError(404, 'Conta de operador não encontrada.');
      return send(response, 200, user);
    }
  }
  if (route === '/password' && method === 'POST') {
    const { current, next } = await readJson(request);
    checkAdminPassword(next);
    const outcome = changeOwnPassword(request, administrator, current, next, response);
    if (outcome === 'limited') throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
    if (outcome === 'wrong') throw new HttpError(400, 'A senha atual não confere.');
    return send(response, 200, { changed: true });
  }
  if (route === '/uploads' && method === 'POST') {
    return send(response, 201, { path: saveUpload(await readBinary(request)) });
  }
  if (route === '/delivery-zones' && method === 'GET') return send(response, 200, deliveryZones.list());
  if (route === '/delivery-zones' && method === 'POST') {
    return send(response, 201, deliveryZones.create(randomUUID(), zoneFields(await readJson(request))));
  }
  if (route.startsWith('/delivery-zones/') && (method === 'PATCH' || method === 'DELETE')) {
    const id = route.slice('/delivery-zones/'.length);
    if (!uuidPattern.test(id)) throw new HttpError(404, 'Região não encontrada.');
    if (method === 'DELETE') {
      if (!deliveryZones.remove(id)) throw new HttpError(404, 'Região não encontrada.');
      return send(response, 200, { removed: true });
    }
    const zone = deliveryZones.update(id, zoneFields(await readJson(request)));
    if (!zone) throw new HttpError(404, 'Região não encontrada.');
    return send(response, 200, zone);
  }
  if (route === '/orders' && method === 'GET') {
    return send(response, 200, pageOf(orders.list, searchParams, (row) => ({ ...receipt(row), ...JSON.parse(row.details) })));
  }
  if (route === '/messages' && method === 'GET') {
    return send(response, 200, pageOf(messages.list, searchParams, (row) => ({
      id: row.id, createdAt: row.created_at, read: Boolean(row.is_read), ...JSON.parse(row.details),
    })));
  }
  if (route === '/products' && method === 'GET') return send(response, 200, products.list());
  if (route === '/products' && method === 'POST') {
    const product = productFields(await readJson(request));
    return send(response, 201, products.create(randomUUID(), product));
  }
  if (method === 'PATCH') {
    const [, entity, id, extra] = route.split('/');
    if (!id || extra !== undefined || !/^[a-z0-9-]{1,80}$/.test(id)) throw new HttpError(404, 'Registro não encontrado.');
    if (entity === 'orders') {
      const { status } = await readJson(request);
      if (!statuses.includes(status)) throw new HttpError(400, 'Escolha uma situação válida.');
      if (!orders.setStatus(id, status)) throw new HttpError(404, 'Pedido não encontrado.');
      return send(response, 200, receipt(orders.get(id)));
    }
    if (entity === 'messages') {
      if (!messages.markRead(id)) throw new HttpError(404, 'Mensagem não encontrada.');
      return send(response, 200, { read: true });
    }
    if (entity === 'products') {
      const product = products.update(id, productFields(await readJson(request)));
      if (!product) throw new HttpError(404, 'Produto não encontrado.');
      return send(response, 200, product);
    }
  }
  throw new HttpError(404, 'Recurso não encontrado.');
}
