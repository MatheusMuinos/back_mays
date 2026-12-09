import { createServer } from 'node:http';
import { allowedOrigins } from './config.mjs';
import { db } from './db/database.mjs';
import { backupDatabase } from './services/backup.mjs';
import { HttpError, send } from './http/response.mjs';
import { handleAdmin } from './routes/admin.mjs';
import { handleStore } from './routes/store.mjs';

const server = createServer({ requestTimeout: 30_000 }, async (request, response) => {
  const origin = request.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  }

  try {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    if (request.method === 'OPTIONS') return send(response, 204);
    if (pathname.startsWith('/api/admin/')) {
      return await handleAdmin(request, response, pathname, searchParams);
    }
    return await handleStore(request, response, pathname, searchParams);
  } catch (error) {
    if (!(error instanceof HttpError)) console.error('Erro interno:', error.code || error.name);
    send(response, error.status || 500, { error: error.status ? error.message : 'Não foi possível concluir a operação.' });
  }
});

if (process.env.MAYS_AUTO_BACKUP === '1') {
  const run = () => { try { backupDatabase(); } catch (error) { console.error('Falha no backup:', error.code || error.name); } };
  run();
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
server.listen(port, host, () => console.log(`May's Flowers API • http://${host}:${port}`));

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
