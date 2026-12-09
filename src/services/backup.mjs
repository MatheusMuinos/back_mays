import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { databaseFile, db } from '../db/database.mjs';

export const backupsDir = process.env.MAYS_BACKUPS || join(dirname(databaseFile), 'backups');
const KEEP = Number(process.env.MAYS_BACKUP_KEEP || 14);

/** Cópia consistente do banco (segura mesmo com a API em uso). Mantém só as mais recentes. */
export function backupDatabase() {
  mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = join(backupsDir, `mays-${stamp}.sqlite`);
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  const files = readdirSync(backupsDir).filter((file) => /^mays-.*\.sqlite$/.test(file)).sort();
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) rmSync(join(backupsDir, old));
  return target;
}
