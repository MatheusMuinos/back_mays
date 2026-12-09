export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function send(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(data === undefined ? undefined : JSON.stringify(data));
}

export async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(415, 'Envie os dados em JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 32_768) {
      request.resume();
      throw new HttpError(413, 'O formulário excede o tamanho permitido.');
    }
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new HttpError(400, 'O formulário enviado é inválido.');
  }
}

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function readBinary(request, maxBytes = 4 * 1024 * 1024) {
  const type = request.headers['content-type']?.split(';')[0].trim();
  if (!imageTypes.has(type)) throw new HttpError(415, 'Envie uma imagem JPEG, PNG ou WebP.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      throw new HttpError(413, 'A imagem excede 4 MB. Reduza o tamanho e tente novamente.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
