import { getAccount } from './account.mjs';
import { beijingDay, decodeBoard, isSelection } from './daily.mjs';

const { BOARD_COLUMNS, BOARD_ROWS, createSolvableBoard, clearSelection } = globalThis.FruitBoxEngine;
const BOARD_SIZE = BOARD_COLUMNS * BOARD_ROWS;
const RUN_TTL_MS = 24 * 60 * 60 * 1000;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

async function records(db, account, now) {
  const day = beijingDay(now);
  const best = (condition, ...parameters) => db.prepare(`
    SELECT accounts.username, accounts.avatar, practice_records.score
    FROM practice_records JOIN accounts ON accounts.id = practice_records.user_id
    WHERE excluded = 0 AND accounts.unranked = 0 ${condition}
    ORDER BY practice_records.score DESC, recorded_at ASC, user_id ASC LIMIT 1
  `).bind(...parameters).first();
  const [ranks, historyPersonal, historyGlobal] = await Promise.all([
    db.prepare(`
      WITH ranked AS (
        SELECT username, avatar, score, user_id,
          ROW_NUMBER() OVER (ORDER BY score DESC, recorded_at, user_id) AS rank,
          COUNT(*) OVER () AS total
        FROM practice_records JOIN accounts ON accounts.id = practice_records.user_id
        WHERE day = ? AND excluded = 0 AND accounts.unranked = 0
      )
      SELECT username, avatar, score, rank, total, user_id = ? AS isMe
      FROM ranked WHERE rank <= 50 OR isMe ORDER BY rank
    `).bind(day, account?.id ?? '').all(),
    account ? best('AND user_id = ?', account.id) : null,
    best('')
  ]);
  const myRank = ranks.results.find(row => row.isMe) ?? null;
  const top = ranks.results[0];
  return {
    day,
    account: account ? { username: account.username, avatar: account.avatar } : null,
    today: {
      personal: myRank?.score ?? 0,
      global: top ? { username: top.username, avatar: top.avatar, score: top.score } : null,
      myRank, total: top?.total ?? 0, leaderboard: ranks.results.filter(row => row.rank <= 50)
    },
    history: { personal: historyPersonal?.score ?? 0, global: historyGlobal }
  };
}

async function startRun(db, account, body, now) {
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
  if (run.final_score !== null) return json(await records(db, account, now));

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

  await db.batch([
    db.prepare(`
      INSERT INTO practice_records (day, user_id, score, recorded_at)
      SELECT ?, user_id, ?, ? FROM practice_runs WHERE id = ? AND final_score IS NULL AND ? > 0
      ON CONFLICT (day, user_id) DO UPDATE SET score = excluded.score, recorded_at = excluded.recorded_at
      WHERE excluded.score > practice_records.score
    `).bind(beijingDay(now), score, now, run.id, score),
    db.prepare('UPDATE practice_runs SET final_score = ? WHERE id = ? AND final_score IS NULL').bind(score, run.id)
  ]);
  return json(await records(db, account, now));
}

export async function practiceApi(request, env) {
  const url = new URL(request.url);
  const now = Date.now();
  const db = env.DB;
  if (!db) return json({ error: '练习纪录暂时无法连接。' }, 503);
  const account = await getAccount(request, db);
  if (request.method === 'GET' && url.pathname === '/api/practice') return json(await records(db, account, now));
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
