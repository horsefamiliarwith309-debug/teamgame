import bcrypt from 'bcryptjs';

const COOKIE = '__Host-cougeshi-session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const AVATARS = new Set(['🐱', '🐶', '🐼', '🦊', '🐰', '🐻', '🐸', '🐯']);
const PASSWORD_COST = 10;
const MIN_PASSWORD_LENGTH = 8;
const DUMMY_HASH = '$2b$10$gSUpyn7MriZKmzcJi7QkCOcnV31Y30bzJy6VEcTkq/QEZ0BWKHZlK';
const encoder = new TextEncoder();

function response(data, status = 200, session) {
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (session !== undefined) {
    headers.set('set-cookie', `${COOKIE}=${session}; Max-Age=${session ? SESSION_SECONDS : 0}; Path=/; Secure; HttpOnly; SameSite=Lax`);
  }
  return Response.json(data, { status, headers });
}

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function sessionToken(request) {
  const value = request.headers.get('cookie')?.split(/;\s*/)
    .find(cookie => cookie.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
  return /^[0-9a-f-]{73}$/.test(value) ? value : null;
}

export async function getAccount(request, db) {
  const token = sessionToken(request);
  if (!token) return null;
  return db.prepare(`
    SELECT accounts.id, accounts.username, accounts.avatar, accounts.unranked,
      (SELECT title FROM player_profiles WHERE user_id = accounts.id) AS title,
      EXISTS (SELECT 1 FROM game_admins WHERE user_id = accounts.id) AS isAdmin
    FROM account_sessions JOIN accounts ON accounts.id = account_sessions.user_id
    WHERE token_hash = ? AND expires_at > ?
  `).bind(await digest(token), Date.now()).first();
}

export const RESET_PASSWORD = 'abc00000';

export async function hashPassword(password) {
  if (typeof password !== 'string' || Array.from(password).length < MIN_PASSWORD_LENGTH || encoder.encode(password).length > 72) return null;
  return bcrypt.hash(password, PASSWORD_COST);
}

async function issueSession(db, account) {
  const token = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const now = Date.now();
  const [, inserted] = await db.batch([
    db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').bind(now),
    db.prepare(`
      INSERT INTO account_sessions (token_hash, user_id, expires_at)
      SELECT ?, id, ? FROM accounts WHERE id = ? AND password_hash = ? AND must_change_password = 0
    `).bind(await digest(token), now + SESSION_SECONDS * 1000, account.id, account.password_hash)
  ]);
  if (!(inserted.changes ?? inserted.meta?.changes)) return response({ error: '密码已变更，请重新登录。' }, 401);
  return response({ account: { username: account.username, avatar: account.avatar } }, 200, token);
}

export function parseName(value) {
  const username = typeof value === 'string' ? value.trim().normalize('NFKC') : '';
  return /^[\p{Script=Han}a-zA-Z0-9_-]{2,16}$/u.test(username) ? username : '';
}

async function rateLimit(db, key, max, windowMs) {
  const now = Date.now();
  const row = await db.prepare(`
    INSERT INTO account_limits (bucket, hits, expires_at) VALUES (?, 1, ?)
    ON CONFLICT (bucket) DO UPDATE SET
      hits = CASE WHEN expires_at <= ? THEN 1 ELSE hits + 1 END,
      expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
    RETURNING hits
  `).bind(key, now + windowMs, now, now).first();
  return row.hits <= max;
}

export async function accountApi(request, env) {
  const url = new URL(request.url);
  if (request.method !== 'POST') return response({ error: '请求方式无效。' }, 405);
  if (request.headers.get('origin') !== url.origin || !request.headers.get('content-type')?.startsWith('application/json')) {
    return response({ error: '请求来源无效。' }, 403);
  }
  const db = env.DB;
  if (!db) return response({ error: '账号服务暂时无法连接。' }, 503);
  if (url.pathname === '/api/account/logout') {
    const token = sessionToken(request);
    if (token) await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(await digest(token)).run();
    return response({ account: null }, 200, '');
  }
  const registering = url.pathname === '/api/account/register';
  if (!registering && url.pathname !== '/api/account/login') return response({ error: '找不到这个入口。' }, 404);
  const raw = await request.text();
  if (raw.length > 1024) return response({ error: '请求过大。' }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return response({ error: '请求格式无效。' }, 400); }
  const username = parseName(input?.username);
  const password = input?.password;
  if (!username || typeof password !== 'string' || encoder.encode(password).length > 72
    || (registering && Array.from(password).length < MIN_PASSWORD_LENGTH)) {
    return response({ error: `用户名用 2–16 个汉字、字母、数字、短横线或下划线，密码至少 ${MIN_PASSWORD_LENGTH} 个字符且最多 72 字节。` }, 400);
  }
  const normalized = username.toLowerCase();
  const ip = request.headers.get('cf-connecting-ip');
  if (ip && !await rateLimit(db, `${registering ? 'register' : 'login'}:${await digest(ip)}`, registering ? 20 : 100, 15 * 60_000)) {
    return response({ error: '尝试次数过多，请稍后再试。' }, 429);
  }
  if (registering) {
    const avatar = AVATARS.has(input.avatar) ? input.avatar : '🐱';
    const account = { id: crypto.randomUUID(), username, avatar };
    const existing = await db.prepare('SELECT id FROM accounts WHERE normalized_name = ?').bind(normalized).first();
    if (existing) return response({ error: '这个用户名已有人使用。' }, 409);
    const passwordHash = await hashPassword(password);
    const inserted = await db.prepare(`
      INSERT INTO accounts (id, normalized_name, username, avatar, password_hash)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (normalized_name) DO NOTHING RETURNING id
    `).bind(account.id, normalized, username, avatar, passwordHash).first();
    if (!inserted) return response({ error: '这个用户名已有人使用。' }, 409);
    await db.prepare('INSERT INTO player_profiles (user_id, joined_at) VALUES (?, ?)').bind(account.id, Date.now()).run();
    await db.prepare('DELETE FROM account_limits WHERE expires_at <= ?').bind(Date.now()).run();
    return issueSession(db, { ...account, password_hash: passwordHash });
  }
  if (!await rateLimit(db, `account:${normalized}`, 12, 15 * 60_000)) {
    return response({ error: '尝试次数过多，请稍后再试。' }, 429);
  }
  const account = await db.prepare('SELECT * FROM accounts WHERE normalized_name = ?').bind(normalized).first();
  const matched = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!matched || !account) return response({ error: '用户名或密码不正确。' }, 401);
  if (account.must_change_password) {
    if (input.newPassword === undefined) return response({ requiresNewPassword: true });
    if (input.newPassword === password) return response({ error: '请设置与初始密码不同的新密码。' }, 400);
    const hash = await hashPassword(input.newPassword);
    if (!hash) return response({ error: '新密码至少 8 个字符且最多 72 字节。' }, 400);
    const changed = await db.prepare(`
      UPDATE accounts SET password_hash = ?, must_change_password = 0
      WHERE id = ? AND password_hash = ? AND must_change_password = 1 RETURNING id
    `).bind(hash, account.id, account.password_hash).first();
    if (!changed) return response({ error: '密码已变更，请重新登录。' }, 409);
    account.password_hash = hash;
  }
  await db.prepare('DELETE FROM account_limits WHERE bucket = ?').bind(`account:${normalized}`).run();
  return issueSession(db, account);
}
