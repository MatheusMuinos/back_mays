import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'mays-test-'));
const port = 3187;
const base = `http://127.0.0.1:${port}`;
const origin = 'http://localhost:5173';
const env = {
  ...process.env,
  MAYS_DB: join(dir, 'test.sqlite'),
  PORT: String(port),
  MAYS_ORIGINS: origin,
  MAYS_SMTP_URL: 'json',
  MAYS_STORE_EMAIL: 'loja@example.com',
  MAYS_PIX_KEY: 'pix@example.com',
  MAYS_PUBLIC_URL: 'https://loja.example.com',
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
let server;
let output = '';
let cookie = '';

async function api(path, { method = 'GET', body, headers = {}, raw } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(method !== 'GET' ? { Origin: origin } : {}),
      ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const type = response.headers.get('content-type') || '';
  return { status: response.status, headers: response.headers, data: type.includes('json') ? await response.json() : await response.text() };
}

const login = async (email, password) => {
  const result = await api('/api/admin/login', { method: 'POST', body: { email, password } });
  if (result.status === 200) cookie = result.headers.getSetCookie()[0].split(';')[0];
  return result;
};
const orderBody = (zipCode, requestId = randomUUID()) => ({
  requestId,
  customer: { name: 'Cliente Teste', email: 'cliente@example.com', phone: '11999999999', address: 'Rua A, 10', city: 'São Paulo', state: 'SP', zipCode },
  items: [{ productId: 'buque-jardim', quantity: 2 }],
  giftMessage: 'Parabéns!',
});

before(async () => {
  const seeded = spawnSync(process.execPath, ['--input-type=module', '-e',
    "const m = await import('./src/services/admin-auth.mjs'); console.log(m.setOwnerPassword('dona@loja.com', 'Dona', 'senha-forte-1'))"],
  { cwd: root, env, encoding: 'utf8' });
  assert.match(seeded.stdout, /created/, seeded.stderr);
  server = spawn(process.execPath, ['src/server.mjs'], { cwd: root, env });
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  for (let i = 0; i < 50 && !output.includes('May\'s Flowers API'); i++) await new Promise((r) => setTimeout(r, 100));
});

after(async () => {
  server?.kill();
  await new Promise((resolve) => (server?.exitCode === null ? server.once('exit', resolve) : resolve()));
  rmSync(dir, { recursive: true, force: true });
});

test('informações públicas da loja e categorias', async () => {
  assert.equal((await api('/api/health')).status, 200);
  const store = (await api('/api/store')).data;
  assert.equal(store.pixKey, 'pix@example.com');
  assert.ok(store.categories.includes('Buquês'));
});

test('sitemap e robots usam o endereço público', async () => {
  const sitemap = (await api('/api/sitemap.xml')).data;
  assert.match(sitemap, /https:\/\/loja\.example\.com\/products\/buque-jardim/);
  assert.match((await api('/api/robots.txt')).data, /Sitemap: https:\/\/loja\.example\.com\/sitemap\.xml/);
});

test('sem regiões cadastradas o frete fica a combinar', async () => {
  assert.equal((await api('/api/shipping?zip=01001000')).data.configured, false);
  const { status, data } = await api('/api/orders', { method: 'POST', body: orderBody('01001-000') });
  assert.equal(status, 201);
  assert.equal(data.shipping, null);
  assert.equal(data.total, null);
});

test('login: bloqueio por e-mail não afeta outras contas', async () => {
  assert.equal((await login('dona@loja.com', 'errada-123')).status, 401);
  for (let i = 0; i < 5; i++) await login('alvo@loja.com', 'qualquer-coisa');
  const blocked = await login('alvo@loja.com', 'qualquer-coisa');
  assert.equal(blocked.status, 429);
  assert.equal((await login('dona@loja.com', 'senha-forte-1')).status, 200);
  assert.equal((await api('/api/admin/session')).data.user.role, 'owner');
});

test('frete por CEP, pedido fora da área e idempotência', async () => {
  const zone = await api('/api/admin/delivery-zones', {
    method: 'POST', body: { name: 'Capital', cepStart: '01000-000', cepEnd: '05999-999', feeCents: 1500, active: true },
  });
  assert.equal(zone.status, 201);
  assert.deepEqual((await api('/api/shipping?zip=01001000')).data, { configured: true, fee: 1500, zone: 'Capital' });
  assert.equal((await api('/api/shipping?zip=80000000')).data.covered, false);

  const requestId = randomUUID();
  const first = await api('/api/orders', { method: 'POST', body: orderBody('01001-000', requestId) });
  assert.equal(first.status, 201);
  assert.equal(first.data.shipping, 15);
  assert.equal(first.data.total, first.data.subtotal + 15);
  const again = await api('/api/orders', { method: 'POST', body: orderBody('01001-000', requestId) });
  assert.equal(again.status, 200);
  assert.equal(again.data.id, first.data.id);

  assert.equal((await api('/api/orders', { method: 'POST', body: orderBody('80000-000') })).status, 422);
  assert.match(output, /Novo pedido de Cliente Teste/);
  assert.match(output, /Recebemos seu pedido/);
});

test('upload valida o conteúdo e serve a imagem', async () => {
  const bad = await api('/api/admin/uploads', { method: 'POST', raw: Buffer.from('não sou imagem 123456'), headers: { 'Content-Type': 'image/png' } });
  assert.equal(bad.status, 400);
  const wrongType = await api('/api/admin/uploads', { method: 'POST', raw: png, headers: { 'Content-Type': 'text/html' } });
  assert.equal(wrongType.status, 415);
  const ok = await api('/api/admin/uploads', { method: 'POST', raw: png, headers: { 'Content-Type': 'image/png' } });
  assert.equal(ok.status, 201);
  const served = await fetch(base + ok.data.path);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/uploads/..%2Fdata.sqlite`)).status, 404);
  const product = await api('/api/admin/products', {
    method: 'POST',
    body: { name: 'Teste', description: 'Descrição', category: 'Buquês', image: ok.data.path, priceCents: 1000, inStock: true },
  });
  assert.equal(product.status, 201);
});

test('troca da própria senha', async () => {
  const change = (current, next) => api('/api/admin/password', { method: 'POST', body: { current, next } });
  assert.equal((await change('errada-123', 'nova-senha-2')).status, 400);
  assert.equal((await change('senha-forte-1', 'curta')).status, 400);
  assert.equal((await change('senha-forte-1', 'nova-senha-2')).status, 200);
  assert.equal((await api('/api/admin/session')).status, 200);
  cookie = '';
  assert.equal((await login('dona@loja.com', 'senha-forte-1')).status, 401);
  assert.equal((await login('dona@loja.com', 'nova-senha-2')).status, 200);
});

test('o formulário de contato tem limite de envios', async () => {
  const message = { name: 'Ana', email: 'ana@example.com', subject: 'Oi', message: 'Olá' };
  let last;
  for (let i = 0; i < 11; i++) last = await api('/api/contact', { method: 'POST', body: message });
  assert.equal(last.status, 429);
});

test('backup cria uma cópia do banco', () => {
  const result = spawnSync(process.execPath, ['scripts/backup.mjs'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const backups = join(dir, 'backups');
  assert.ok(existsSync(backups) && readdirSync(backups).length === 1);
});
