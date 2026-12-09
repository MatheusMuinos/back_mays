import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { db } from '../db/database.mjs';
import { clientKey } from '../http/rate-limit.mjs';

export const MIN_ADMIN_PASSWORD_LENGTH = 8;
const ttl = 8 * 60 * 60;
const cookieName = 'mays_admin';
const secure = process.env.NODE_ENV === 'production' || process.env.MAYS_SECURE_COOKIES === '1';
const cookieOptions = `Path=/api/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

db.exec(`
  CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'operator')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS admin_single_owner ON admin_users (role) WHERE role = 'owner';
  CREATE TABLE IF NOT EXISTS admin_user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admin_sessions_by_user ON admin_user_sessions (user_id);
`);

const publicFields = 'id, email, name, role, active, created_at AS createdAt, last_login_at AS lastLoginAt';
const owner = db.prepare("SELECT id, email FROM admin_users WHERE role = 'owner'");
const account = db.prepare('SELECT * FROM admin_users WHERE email = ?');
const userById = db.prepare(`SELECT ${publicFields} FROM admin_users WHERE id = ?`);
const users = db.prepare(`SELECT ${publicFields} FROM admin_users ORDER BY role DESC, name COLLATE NOCASE`);
const insertUser = db.prepare(`
  INSERT INTO admin_users (id, email, name, role, salt, password_hash, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING
`);
const updatePassword = db.prepare('UPDATE admin_users SET salt = ?, password_hash = ? WHERE id = ?');
const setActive = db.prepare("UPDATE admin_users SET active = ? WHERE id = ? AND role = 'operator'");
const putSession = db.prepare(`
  INSERT INTO admin_user_sessions
  SELECT ?, id, ? FROM admin_users WHERE id = ? AND password_hash = ? AND active = 1
`);
const getSession = db.prepare(`
  SELECT ${publicFields} FROM admin_users
  WHERE active = 1 AND id = (
    SELECT user_id FROM admin_user_sessions WHERE token_hash = ? AND expires_at > ?
  )
`);
const touchLogin = db.prepare('UPDATE admin_users SET last_login_at = ? WHERE id = ?');
const deleteSession = db.prepare('DELETE FROM admin_user_sessions WHERE token_hash = ?');
const revokeSessions = db.prepare('DELETE FROM admin_user_sessions WHERE user_id = ?');
const prune = db.prepare('DELETE FROM admin_user_sessions WHERE expires_at <= ?');

const asUser = (row) => row && ({ ...row, active: Boolean(row.active) });
export const normalizeAdminEmail = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
export const validAdminEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

export function validAdminPassword(password) {
  return typeof password === 'string' && Buffer.byteLength(password) <= 256 &&
    Array.from(password).length >= MIN_ADMIN_PASSWORD_LENGTH;
}

function credentials(password) {
  const salt = randomBytes(16).toString('hex');
  return [salt, scryptSync(password, salt, 64).toString('hex')];
}

function transaction(action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function setOwnerPassword(email, name, password) {
  if (!validAdminEmail(email)) throw new Error('Informe um e-mail válido para o proprietário.');
  if (!validAdminPassword(password)) throw new Error(`Use uma senha com pelo menos ${MIN_ADMIN_PASSWORD_LENGTH} caracteres e até 256 bytes.`);
  const [salt, passwordHash] = credentials(password);
  return transaction(() => {
    const existing = owner.get();
    if (existing) {
      if (existing.email !== email) throw new Error('Use o e-mail da conta proprietária já cadastrada.');
      updatePassword.run(salt, passwordHash, existing.id);
      revokeSessions.run(existing.id);
      return 'updated';
    }
    if (!name || name.length > 120) throw new Error('Informe o nome do proprietário (até 120 caracteres).');
    const result = insertUser.run(randomUUID(), email, name, 'owner', salt, passwordHash, new Date().toISOString());
    if (!result.changes) throw new Error('Já existe uma conta com este e-mail.');
    return 'created';
  });
}

export function listAdminUsers() {
  return users.all().map(asUser);
}

export function createOperator({ email, name, password }) {
  const id = randomUUID();
  const [salt, passwordHash] = credentials(password);
  const result = insertUser.run(id, email, name, 'operator', salt, passwordHash, new Date().toISOString());
  return result.changes ? asUser(userById.get(id)) : undefined;
}

export function updateOperator(id, changes) {
  const nextPassword = changes.password && credentials(changes.password);
  return transaction(() => {
    const user = userById.get(id);
    if (user?.role !== 'operator') return undefined;
    if (changes.active !== undefined) setActive.run(Number(changes.active), id);
    if (nextPassword) updatePassword.run(...nextPassword, id);
    if (nextPassword || changes.active === false) revokeSessions.run(id);
    return asUser(userById.get(id));
  });
}

const dummyHash = Buffer.alloc(64);
const WINDOW = 300;
const attempts = new Map();

function attemptEntry(key, time) {
  let entry = attempts.get(key);
  if (!entry || time >= entry.windowEnd) {
    entry = { failed: 0, windowEnd: time + WINDOW };
    attempts.set(key, entry);
  }
  return entry;
}

function pruneAttempts(time) {
  for (const [key, entry] of attempts) if (time >= entry.windowEnd) attempts.delete(key);
}

/** Limita por e-mail (5) e por origem (30) a cada 5 minutos: um ataque não bloqueia as outras contas. */
function blocked(keys, time, response) {
  pruneAttempts(time);
  for (const [key, max] of keys) {
    const entry = attemptEntry(key, time);
    if (entry.failed >= max) {
      response?.setHeader('Retry-After', entry.windowEnd - time);
      return true;
    }
  }
  return false;
}

const failure = (keys, time) => keys.forEach(([key]) => { attemptEntry(key, time).failed++; });

export function signIn(request, email, password, response) {
  const time = now();
  const keys = [[`email:${email}`, 5], [`ip:${clientKey(request)}`, 30]];
  if (blocked(keys, time, response)) return undefined;
  const stored = account.get(email);
  const computed = scryptSync(password, stored?.salt ?? 'mays-dummy-account', 64);
  const matched = timingSafeEqual(computed, stored ? Buffer.from(stored.password_hash, 'hex') : dummyHash);
  if (!stored?.active || !matched) {
    failure(keys, time);
    return undefined;
  }

  const token = randomBytes(32).toString('hex');
  return transaction(() => {
    prune.run(time);
    const result = putSession.run(hashToken(token), time + ttl, stored.id, stored.password_hash);
    if (!result.changes) return undefined;
    touchLogin.run(new Date().toISOString(), stored.id);
    attempts.delete(keys[0][0]);
    response.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${ttl}; ${cookieOptions}`);
    return asUser(userById.get(stored.id));
  });
}

function sessionHash(request) {
  const cookie = request.headers.cookie?.match(/(?:^|;\s*)mays_admin=([a-f0-9]{64})(?:;|$)/);
  return cookie && hashToken(cookie[1]);
}

export function sessionUser(request) {
  const hash = sessionHash(request);
  return hash ? asUser(getSession.get(hash, now())) : undefined;
}

export function signOut(request, response) {
  const hash = sessionHash(request);
  if (hash) deleteSession.run(hash);
  response.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieOptions}`);
}

const accountById = db.prepare('SELECT * FROM admin_users WHERE id = ?');
const revokeOthers = db.prepare('DELETE FROM admin_user_sessions WHERE user_id = ? AND token_hash <> ?');

/** Troca a senha da própria conta. Encerra as outras sessões e mantém a atual. */
export function changeOwnPassword(request, administrator, current, next, response) {
  const time = now();
  const keys = [[`password:${administrator.id}`, 5]];
  if (blocked(keys, time, response)) return 'limited';
  const stored = accountById.get(administrator.id);
  const ok = typeof current === 'string' && Buffer.byteLength(current) <= 256 &&
    timingSafeEqual(scryptSync(current, stored.salt, 64), Buffer.from(stored.password_hash, 'hex'));
  if (!ok) {
    failure(keys, time);
    return 'wrong';
  }
  transaction(() => {
    updatePassword.run(...credentials(next), administrator.id);
    revokeOthers.run(administrator.id, sessionHash(request));
  });
  attempts.delete(keys[0][0]);
  return 'changed';
}
