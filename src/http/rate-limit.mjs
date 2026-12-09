import { HttpError } from './response.mjs';

// Atrás de um proxy (Vercel, Render), defina MAYS_TRUST_PROXY=1 para usar o IP real do cliente.
const trustProxy = process.env.MAYS_TRUST_PROXY === '1';
const buckets = new Map();

export function clientKey(request) {
  if (trustProxy) {
    const hops = String(request.headers['x-forwarded-for'] || '').split(',');
    const last = hops[hops.length - 1].trim();
    if (last) return last;
  }
  return request.socket.remoteAddress || 'unknown';
}

/** Permite `limit` envios por `windowSeconds` para cada cliente e grupo (ex.: "order"). */
export function rateLimit(request, group, limit, windowSeconds) {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
  const key = `${group}:${clientKey(request)}`;
  const bucket = buckets.get(key) ?? { count: 0, resetAt: now + windowSeconds * 1000 };
  if (bucket.count >= limit) throw new HttpError(429, 'Muitas solicitações. Aguarde alguns minutos e tente novamente.');
  bucket.count++;
  buckets.set(key, bucket);
}
