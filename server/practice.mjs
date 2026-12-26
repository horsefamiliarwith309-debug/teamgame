import { cached, personalize } from './rank-cache.mjs';
import { getAccount } from './account.mjs';
import { beijingDay, decodeBoard, isSelection } from './daily.mjs';

const { BOARD_COLUMNS, BOARD_ROWS, createSolvableBoard, clearSelection } = globalThis.FruitBoxEngine;
const BOARD_SIZE = BOARD_COLUMNS * BOARD_ROWS;
const RUN_TTL_MS = 24 * 60 * 60 * 1000;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

async function records(db, account, now, summary = false) {
  const day = beijingDay(now);
  async function leaderboard(forDay) {
    const key = 'practice:' + (forDay ? day : 'history');
    // Daily records already have a unique (day, user_id) key. For history,
    // seek each player's best eligible record instead of sorting every run.
    const source = forDay
      ? `SELECT username, avatar, user_id, score, recorded_at
         FROM practice_records JOIN accounts ON accounts.id = user_id
         WHERE day = ? AND excluded = 0 AND unranked = 0`
      : `SELECT username, avatar, user_id, score, recorded_at FROM accounts a JOIN practice_records p
          ON p.user_id = a.id AND p.day = (
            SELECT day FROM practice_records WHERE user_id = a.id AND excluded = 0
            ORDER BY score DESC, recorded_at LIMIT 1
          ) WHERE a.unranked = 0`;
    const { results } = await cached(db, key, now, 30000, async () => db.prepare(`
      WITH scores AS (${source}), ranked AS (
        SELECT username, avatar, score, user_id,
          ROW_NUMBER() OVER (ORDER BY score DESC, recorded_at, user_id) AS rank,
          COUNT(*) OVER () AS total
        FROM scores
      )
      SELECT (SELECT title FROM player_profiles WHERE user_id = ranked.user_id) AS title, username, avatar, score, rank, total, user_id
      FROM ranked ORDER BY rank
    `).bind(...(forDay ? [day] : [])).all());
    const { myRank, leaderboard } = personalize(results, account, summary ? 0 : 50);
    const top = results[0];
    return {
      personal: myRank?.score ?? 0,
      global: top ? { username: top.username, avatar: top.avatar, score: top.score } : null,
      myRank, total: top?.total ?? 0, leaderboard: summary ? undefined : leaderboard
    };
  }
  const [today, history] = await Promise.all([leaderboard(day), leaderboard(null)]);
  return {
    day,
    account: account ? { username: account.username, avatar: account.avatar, title: account.title } : null,
    today,
    history
  };
}

async function startRun(db, account, body, now) {
  if (body.username !== undefined && body.username !== account.username) {
    return json({ error: '当前登录账号已变更，请重新登录后重试。' }, 401);
  }
  if (!Number.isInteger(body.seed) || body.seed < 1 || body.seed > 0xffffffff) {
    return json({ error: '棋盘编号无效。' }, 400);
  }
  const id = crypto.randomUUID();
  const board = createSolvableBoard(body.seed).board.map(cell => cell.value).join('');
  await db.batch([
    db.prepare('DELETE FROM practice_runs WHERE expires_at <= ?').bind(now),
    db.prepare('INSERT INTO practice_runs (id, user_id, board, expires_at) VALUES (?, ?, ?, ?)')
      .bind(id, account.id, board, now + RUN_TTL_MS)
  ]);
  return json({ id });
}

async function finishRun(db, account, body, now) {
  if (typeof body.id !== 'string' || !Array.isArray(body.moves) || body.moves.length > BOARD_SIZE / 2) {
    return json({ error: '练习成绩无效。' }, 400);
  }
  const run = await db.prepare('SELECT * FROM practice_runs WHERE id = ? AND user_id = ? AND expires_at > ?')
    .bind(body.id, account.id, now).first();
  if (!run) return json({ error: '这局练习无法保存。' }, 404);
  const receipt = async score => json({ ...await records(db, account, now, body.view === 'summary'), result: { id: run.id, score } });
  if (run.final_score !== null) return receipt(run.final_score);

  let board = decodeBoard(run.board);
  let score = 0;
  for (const move of body.moves) {
    if (!Array.isArray(move) || move.length !== 4 || !move.every(Number.isInteger)) {
      return json({ error: '练习选区无效。' }, 400);
    }
    const [top, right, bottom, left] = move;
    const selection = { top, right, bottom, left };
    if (!isSelection(selection)) return json({ error: '练习选区无效。' }, 400);
    const result = clearSelection(board, selection);
    if (!result.cleared) return json({ error: '练习消除记录不匹配。' }, 400);
    board = result.board;
    score += result.cleared;
  }

  const [record] = await db.batch([
    db.prepare(`
      INSERT INTO practice_records (day, user_id, score, recorded_at)
      SELECT ?, user_id, ?, ? FROM practice_runs WHERE id = ? AND final_score IS NULL AND ? > 0
      ON CONFLICT (day, user_id) DO UPDATE SET score = excluded.score, recorded_at = excluded.recorded_at
      WHERE excluded.score > practice_records.score
    `).bind(beijingDay(now), score, now, run.id, score),
    db.prepare('UPDATE practice_runs SET final_score = ? WHERE id = ? AND final_score IS NULL').bind(score, run.id)
  ]);
  if (record.changes !== 0) db.rankCache?.invalidateKeys('practice:' + beijingDay(now), 'practice:history');
  const saved = await db.prepare('SELECT final_score FROM practice_runs WHERE id = ?').bind(run.id).first();
  return receipt(saved.final_score);
}

export async function practiceApi(request, env) {
  const url = new URL(request.url);
  const now = Date.now();
  const db = env.DB;
  if (!db) return json({ error: '练习纪录暂时无法连接。' }, 503);
  const account = await getAccount(request, db);
  if (request.method === 'GET' && url.pathname === '/api/practice') return json(await records(db, account, now, url.searchParams.get('view') === 'summary'));
  if (request.method !== 'POST' || !['/api/practice/start', '/api/practice/finish'].includes(url.pathname)) {
    return json({ error: '找不到这个入口。' }, 404);
  }
  if (!account) return json({ error: '登录后可参与练习排行。' }, 401);
  if (request.headers.get('origin') !== url.origin || !request.headers.get('content-type')?.startsWith('application/json')) {
    return json({ error: '请求来源无效。' }, 403);
  }
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: '请求过大。' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: '请求格式无效。' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: '请求格式无效。' }, 400);
  return url.pathname.endsWith('/start') ? startRun(db, account, body, now) : finishRun(db, account, body, now);
}
