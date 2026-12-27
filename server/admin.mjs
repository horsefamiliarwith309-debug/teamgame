import { beijingDay, dailyWindow } from './daily.mjs';
import { personal } from './records.mjs';
import { getAccount, hashPassword, RESET_PASSWORD, parseName, AVATARS } from './account.mjs';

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
  if (request.method === 'GET' && url.pathname === '/api/admin/overview') return overview(db, Date.now());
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
    const hash = await hashPassword(RESET_PASSWORD);
    changes.push(
      db.prepare('UPDATE accounts SET password_hash = ?, must_change_password = 1 WHERE id = ?').bind(hash, id),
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
      db.prepare('UPDATE daily_attempts SET nickname = ?, avatar = ? WHERE user_id = ? AND anonymous = 0')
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
  if (action !== 'reset-password') db.rankCache?.invalidate();
  if (['daily', 'practice', 'player'].includes(action)) {
    // Removing or restoring a rival can also change settled crown counts.
    const { results } = await db.prepare(`
      SELECT user_id AS id, title FROM player_profiles
      WHERE title IS NOT NULL AND (user_id = ? OR (? AND title IN ('一战封神', '常胜将军')))
    `).bind(id, Number(action !== 'practice')).all();
    const now = Date.now();
    for (const profile of results) {
      const { achievements } = await personal(db, profile, dailyWindow(now), now);
      if (!achievements.some(item => item.earned && item.name === profile.title)) {
        await db.prepare('UPDATE player_profiles SET title = NULL WHERE user_id = ? AND title = ?')
          .bind(profile.id, profile.title).run();
        db.rankCache?.invalidate();
      }
    }
  }
  return json({ ok: true });
}

async function overview(db, now) {
  const today = beijingDay(now);
  const from = beijingDay(now - 6 * 86400000);
  const midnight = Date.parse(today + 'T00:00:00+08:00');
  const accounts = await db.prepare(`
    SELECT COUNT(*) AS total, COUNT(joined_at) AS joined FROM accounts
    LEFT JOIN player_profiles ON user_id = accounts.id AND joined_at >= ?
  `).bind(midnight).first();
  const daily = await db.prepare(`
    SELECT COUNT(*) AS attempts, COUNT(DISTINCT user_id) AS players,
      COUNT(DISTINCT CASE WHEN day = ? THEN user_id END) AS morning,
      COUNT(DISTINCT CASE WHEN day = ? THEN user_id END) AS afternoon,
      COUNT(CASE WHEN finished_at IS NOT NULL OR expires_at <= ? THEN 1 END) AS finished
    FROM daily_attempts WHERE day >= ? AND excluded = 0
  `).bind(today + 'T00', today + 'T12', now, today).first();
  const scores = await db.prepare(`
    SELECT ROUND(AVG(score), 1) AS average, MAX(score) AS best,
      COUNT(CASE WHEN score < 60 THEN 1 END) AS low,
      COUNT(CASE WHEN score BETWEEN 60 AND 99 THEN 1 END) AS middle,
      COUNT(CASE WHEN score BETWEEN 100 AND 119 THEN 1 END) AS high,
      COUNT(CASE WHEN score >= 120 THEN 1 END) AS expert
    FROM daily_attempts WHERE day >= ? AND excluded = 0
      AND (finished_at IS NOT NULL OR expires_at <= ?)
  `).bind(today, now).first();
  const { results } = await db.prepare(`
    SELECT substr(day,1,10) AS date, user_id FROM daily_attempts WHERE day >= ? AND excluded = 0
    UNION SELECT day, user_id FROM practice_records WHERE day >= ? AND excluded = 0
  `).bind(from, from).all();
  const trend = {};
  const visits = new Map();
  for (const { date, user_id } of results) {
    trend[date] = (trend[date] ?? 0) + 1;
    visits.set(user_id, (visits.get(user_id) ?? 0) + 1);
  }
  const events = await db.prepare('SELECT kind, hits FROM activity_counts WHERE day = ?').bind(today).all();
  return json({
    today, accounts, daily, scores, trend, active: visits.size,
    returning: [...visits.values()].filter(days => days >= 2).length,
    events: Object.fromEntries(events.results.map(row => [row.kind, row.hits]))
  });
}
