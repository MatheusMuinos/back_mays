import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { databaseFile } from '../db/database.mjs';
import { HttpError } from '../http/response.mjs';

export const uploadsDir = process.env.MAYS_UPLOADS || join(dirname(databaseFile), 'uploads');
export const uploadTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const uploadNamePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

function detectExtension(buffer) {
  if (buffer.length > 12 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length > 12 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return undefined;
}

/** Grava a imagem depois de conferir o conteúdo real (não apenas o tipo informado). */
export function saveUpload(buffer) {
  const extension = detectExtension(buffer);
  if (!extension) throw new HttpError(400, 'Envie uma imagem JPEG, PNG ou WebP.');
  mkdirSync(uploadsDir, { recursive: true });
  const name = `${randomUUID()}.${extension}`;
  writeFileSync(join(uploadsDir, name), buffer);
  return `/api/uploads/${name}`;
}

export function readUpload(name) {
  if (!uploadNamePattern.test(name)) return undefined;
  try {
    return { body: readFileSync(join(uploadsDir, name)), type: uploadTypes[name.split('.')[1]] };
  } catch {
    return undefined;
  }
}
