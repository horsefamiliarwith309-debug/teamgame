import { getAccount, hashPassword, parseName, AVATARS } from './account.mjs';

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

async function players(db, query) {
  const users = await db.prepare(`
    SELECT id, username, avatar, unranked,
      EXISTS (SELECT 1 FROM game_admins WHERE user_id = accounts.id) AS admin,
      (SELECT COUNT(*) FROM daily_attempts WHERE user_id = accounts.id) AS attempts
    FROM accounts WHERE instr(normalized_name, ?) > 0
    ORDER BY normalized_name
  `).bind(query.trim().normalize('NFKC').toLowerCase()).all();
  return json({ players: users.results });
}

async function records(db, id) {
  const { results } = await db.prepare(`
    SELECT 'daily' AS kind, day, score, excluded FROM daily_attempts WHERE user_id = ?
    UNION ALL
    SELECT 'practice', day, score, excluded FROM practice_records WHERE user_id = ?
    ORDER BY day DESC
  `).bind(id, id).all();
  return json({ records: results });
}

export async function adminApi(request, env) {
  const db = env.DB;
  const admin = await getAccount(request, db);
  if (!admin?.isAdmin) return json({ error: '仅管理员可访问。' }, 403);
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/api/admin/players') {
    return players(db, url.searchParams.get('q') ?? '');
  }
  if (request.method === 'GET' && url.pathname === '/api/admin/records') {
    return records(db, url.searchParams.get('id'));
  }
  if (request.method !== 'POST' || url.pathname !== '/api/admin/update') return json({ error: '无效操作。' }, 404);
  if (request.headers.get('origin') !== url.origin || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return json({ error: '请求来源无效。' }, 403);
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return json({ error: '请选择玩家。' }, 400);
  const { id, action, day, exclude } = body;
  const player = await db.prepare('SELECT id, username, normalized_name FROM accounts WHERE id = ?').bind(id).first();
  if (!player) return json({ error: '找不到该玩家。' }, 404);
  if (await db.prepare('SELECT 1 FROM game_admins WHERE user_id = ?').bind(id).first()) {
    return json({ error: '管理员账号受保护。' }, 403);
  }
  const changes = [];
  if (action === 'reset-password') {
    if (body.username !== player.username) return json({ error: '玩家信息已变更，请重新选择。' }, 409);
    const hash = await hashPassword(body.password);
    if (!hash) return json({ error: '新密码至少 8 个字符且最多 72 字节。' }, 400);
    changes.push(
      db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').bind(hash, id),
      db.prepare('DELETE FROM account_sessions WHERE user_id = ?').bind(id),
      db.prepare('DELETE FROM account_limits WHERE bucket = ?').bind('account:' + player.normalized_name)
    );
  } else if (action === 'profile') {
    const username = parseName(body.username);
    if (!username || !AVATARS.has(body.avatar)) return json({ error: '请检查用户名和头像。' }, 400);
    const normalized = username.toLowerCase();
    const duplicate = await db.prepare('SELECT 1 FROM accounts WHERE normalized_name = ? AND id <> ?').bind(normalized, id).first();
    if (duplicate) return json({ error: '用户名已被使用。' }, 409);
    changes.push(
      db.prepare('UPDATE accounts SET username = ?, normalized_name = ?, avatar = ? WHERE id = ?')
        .bind(username, normalized, body.avatar, id),
      db.prepare('UPDATE daily_attempts SET nickname = ?, avatar = ? WHERE user_id = ?')
        .bind(username, body.avatar, id)
    );
  } else if (typeof exclude === 'boolean' && action === 'player') {
    changes.push(db.prepare('UPDATE accounts SET unranked = ? WHERE id = ?').bind(Number(exclude), id));
  } else if (typeof exclude === 'boolean' && (action === 'daily' || action === 'practice') && typeof day === 'string') {
    const table = action === 'daily' ? 'daily_attempts' : 'practice_records';
    const existing = await db.prepare(`SELECT 1 FROM ${table} WHERE day = ? AND user_id = ?`).bind(day, id).first();
    if (!existing) return json({ error: '找不到这条成绩。' }, 404);
    changes.push(db.prepare(`UPDATE ${table} SET excluded = ? WHERE day = ? AND user_id = ?`).bind(Number(exclude), day, id));
  } else return json({ error: '无效操作。' }, 400);

  changes.push(db.prepare('INSERT INTO moderation_log (admin_id, player_id, action, record_key, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(admin.id, id, ['profile', 'reset-password'].includes(action) ? action : action + (exclude ? ':exclude' : ':restore'),
      ['daily', 'practice'].includes(action) ? day : null, Date.now()));
  await db.batch(changes);
  return json({ ok: true });
}
