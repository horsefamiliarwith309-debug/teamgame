import { weeklyCandidate } from './weekly-board.mjs';
import { publicIdentity } from './identity.mjs';
import { moveLimit as limit, scoreSpecial } from './special.mjs';
import { monday } from './records.mjs';
import { cached, personalize } from './rank-cache.mjs';

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

export async function special(db, account, window, now, body, params = new URLSearchParams()) {
  const requested = params.get('week');
  const before = params.get('before');
  const offset = Number(params.get('offset'));
  if (!Number.isSafeInteger(offset) || offset < 0) return json({ error: '无效页码。' }, 400);
  const currentWeek = monday(window.day);
  const week = !body && requested ? requested : currentWeek;
  const cursor = before && before < currentWeek ? before : currentWeek;
  const { results: archive } = await db.prepare('SELECT week FROM special_boards WHERE week<? ORDER BY week DESC LIMIT 13').bind(cursor).all();
  const weeks = archive.slice(0, 12).map(row => row.week);
  const read = () => db.prepare('SELECT board FROM special_boards WHERE week = ?').bind(week).first();
  let puzzle = await read();
  if (!puzzle && week === currentWeek) {
    const { board, score, moves } = weeklyCandidate();
    if (scoreSpecial(board, moves) !== score) throw Error('Invalid weekly puzzle');
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO special_boards VALUES (?, ?)').bind(week, board),
      db.prepare("INSERT OR IGNORE INTO special_optima (week,score,moves,solved_at) SELECT week,?,?,? FROM special_boards WHERE week=? AND board=?")
        .bind(score, JSON.stringify(moves), now, week, board)
    ]);
    puzzle = await read();
  }
  if (!puzzle || week > currentWeek) return json({ error: '找不到这期挑战。' }, 404);
  if (week !== currentWeek && !before && !weeks.includes(week)) weeks.push(week);
  let result = null;
  if (body) {
    if (body.week !== week) return json({ error: '本周已结束，请重新进入新一周。' }, 409);
    if (body.username !== account.username) return json({ error: '账号已变化，请重新登录。' }, 401);
    result = scoreSpecial(puzzle.board, body.moves);
    if (result === null) return json({ error: '未能验证本局操作。' }, 400);
    const saved = await db.prepare(`
      INSERT INTO special_scores (week,user_id,score,recorded_at,moves) VALUES (?,?,?,?,?)
      ON CONFLICT(week,user_id) DO UPDATE SET score=excluded.score, recorded_at=CASE
        WHEN excluded.score > special_scores.score THEN excluded.recorded_at ELSE special_scores.recorded_at END,
        moves=excluded.moves
      WHERE excluded.score > special_scores.score OR (excluded.score = special_scores.score AND special_scores.moves IS NULL)
    `).bind(week, account.id, result, now, JSON.stringify(body.moves)).run();
    if (saved.changes !== 0) db.rankCache?.invalidateKeys('special:' + week);
  }
  const { results } = await cached(db, 'special:' + week, now, 30000, async () => db.prepare(`
    SELECT s.user_id, a.username AS nickname, a.avatar, p.title, s.score,
      RANK() OVER (ORDER BY s.score DESC) AS rank
    FROM special_scores s JOIN accounts a ON a.id=s.user_id LEFT JOIN player_profiles p ON p.user_id=a.id
    WHERE s.week=? AND a.unranked=0 ORDER BY s.score DESC,s.recorded_at,s.user_id
  `).bind(week).all());
  const optimum = await db.prepare('SELECT score FROM special_optima WHERE week=?').bind(week).first();
  const mine = account && !offset && !before ? await db.prepare(
    'SELECT moves FROM special_scores WHERE week=? AND user_id=?'
  ).bind(week, account.id).first() : null;
  return json({ bestMoves: mine?.moves ? JSON.parse(mine.moves) : null, week, currentWeek, weeks, optimum: optimum?.score ?? null, before: archive.length > 12 ? archive[11].week : null, limit, board: week === currentWeek || params.get('play') === '1' ? puzzle.board : null, result, username: account?.username ?? null,
    total: results.length, ...personalize(results, account, 50, offset) });
}

export async function playback(db, account, window, now, params) {
  const round = params.get('round');
  const champion = params.get('view') === 'champion';
  const missing = () => json({ error: '该场没有完整录像，旧场次仅保留成绩。' }, 404);
  if (!round || !/^\d{4}-\d\d-\d\dT(00|12)$/.test(round)) return missing();
  if (!champion && !account) return json({ error: '请先登录。' }, 401);
  if (champion && (round >= window.roundId || await db.prepare(`
    SELECT 1 FROM daily_attempts WHERE day=? AND finished_at IS NULL AND expires_at>? LIMIT 1
  `).bind(round, now).first())) return json({ error: '换场且全部对局结束后开放。' }, 403);
  const row = await db.prepare(`
    SELECT anonymous, nickname, score, replay, revision, b.board FROM daily_attempts d
    JOIN daily_boards b ON d.day=b.day JOIN accounts a ON a.id=d.user_id
    WHERE d.day=? AND (finished_at IS NOT NULL OR expires_at<=?) AND score>0
      AND ${champion ? 'd.excluded=0 AND a.unranked=0' : 'd.user_id=?'}
    ORDER BY score DESC, COALESCE(last_score_at,expires_at)-started_at, started_at, user_id LIMIT 1
  `).bind(round, now, ...(champion ? [] : [account.id])).first();
  if (!row || !row.revision || JSON.parse(row.replay).length !== row.revision) return missing();
  return json({ name: publicIdentity(row).nickname, board: row.board, moves: JSON.parse(row.replay), score: row.score });
}

export async function profile(db, account, window, now, name) {
  const user = await db.prepare(`
    SELECT id,username,avatar,(SELECT title FROM player_profiles WHERE user_id=accounts.id) AS title
    FROM accounts WHERE username=? AND unranked=0
  `).bind(name ?? '').first();
  const missing = () => json({ error: '暂无公开战绩。' }, 404);
  if (!user) return missing();
  const stats = await db.prepare(`
    SELECT COUNT(*) AS rounds, MAX(score) AS best, MAX(max_combo) AS combo, ROUND(AVG(score),1) AS average
    FROM daily_attempts WHERE user_id=? AND excluded=0 AND anonymous=0 AND (finished_at IS NOT NULL OR expires_at<=?)
  `).bind(user.id, now).first();
  const practice = await db.prepare('SELECT MAX(score) AS best FROM practice_records WHERE user_id=? AND excluded=0').bind(user.id).first();
  const weekly = await db.prepare('SELECT MAX(score) AS best FROM special_scores WHERE week=? AND user_id=?').bind(monday(window.day), user.id).first();
  if (!stats.rounds && !practice.best && !weekly.best) return missing();
  const versus = account && !account.unranked && account.id !== user.id ? await db.prepare(`
    SELECT COUNT(*) AS total, COUNT(CASE WHEN me.score>them.score THEN 1 END) AS wins,
      COUNT(CASE WHEN me.score<them.score THEN 1 END) AS losses
    FROM daily_attempts me JOIN daily_attempts them ON me.day=them.day
    WHERE me.user_id=? AND them.user_id=? AND me.excluded=0 AND them.excluded=0
      AND me.anonymous=0 AND them.anonymous=0
      AND (me.finished_at IS NOT NULL OR me.expires_at<=?) AND (them.finished_at IS NOT NULL OR them.expires_at<=?)
  `).bind(account.id, user.id, now, now).first() : null;
  return json({ username: user.username, avatar: user.avatar, title: user.title, ...stats,
    practice: practice.best, special: weekly.best, versus });
}
