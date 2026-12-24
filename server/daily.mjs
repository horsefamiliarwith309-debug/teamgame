import '../engine.js';
import { getAccount } from './account.mjs';

const { BOARD_COLUMNS, BOARD_ROWS, ROUND_SECONDS, clearSelection, createSolvableBoard } = globalThis.FruitBoxEngine;
const ROUND_MS = ROUND_SECONDS * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const BOARD_SIZE = BOARD_ROWS * BOARD_COLUMNS;

export function beijingDay(now) {
  return new Date(now + BEIJING_OFFSET).toISOString().slice(0, 10);
}

export function decodeBoard(values) {
  return Array.from(values, (digit, id) => ({
    id,
    row: Math.floor(id / BOARD_COLUMNS),
    column: id % BOARD_COLUMNS,
    value: Number(digit),
    active: digit !== '0'
  }));
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

function attemptView(attempt, now) {
  if (!attempt) return null;
  const finished = attempt.finished_at !== null || now >= attempt.expires_at;
  return {
    day: attempt.day,
    status: finished ? 'finished' : 'playing',
    nickname: attempt.nickname,
    avatar: attempt.avatar,
    score: attempt.score,
    revision: attempt.revision,
    board: finished ? null : attempt.board,
    durationMs: attempt.expires_at - attempt.started_at,
    remainingMs: finished ? 0 : Math.max(0, attempt.expires_at - now),
    elapsedMs: (attempt.last_score_at ?? attempt.expires_at) - attempt.started_at
  };
}

function getAttempt(db, day, userId) {
  return db.prepare('SELECT * FROM daily_attempts WHERE day = ? AND user_id = ?').bind(day, userId).first();
}

async function getDayBoard(db, day) {
  const existing = await db.prepare('SELECT board FROM daily_boards WHERE day = ?').bind(day).first();
  if (existing) return existing.board;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const board = createSolvableBoard(seed).board.map(cell => cell.value).join('');
  await db.prepare('INSERT OR IGNORE INTO daily_boards (day, board) VALUES (?, ?)').bind(day, board).run();
  return (await db.prepare('SELECT board FROM daily_boards WHERE day = ?').bind(day).first()).board;
}

async function getDaily(db, day, account, now) {
  const [attempt, leaderboard] = await Promise.all([
    account ? getAttempt(db, day, account.id) : null,
    db.prepare(`
      SELECT nickname, avatar, score, COALESCE(last_score_at, expires_at) - started_at AS elapsedMs
      FROM daily_attempts WHERE day = ? AND (finished_at IS NOT NULL OR expires_at <= ?)
      ORDER BY score DESC, elapsedMs ASC, started_at ASC, user_id ASC LIMIT 50
    `).bind(day, now).all()
  ]);
  return json({
    day,
    nextAt: Date.parse(`${day}T00:00:00+08:00`) + DAY_MS,
    account: account ? { username: account.username, avatar: account.avatar } : null,
    attempt: attemptView(attempt, now),
    leaderboard: leaderboard.results
  });
}

async function startAttempt(db, day, account, body, now) {
  const existing = await getAttempt(db, day, account.id);
  if (existing) return json({ attempt: attemptView(existing, now) });
  if (body.day !== day) return json({ error: '今日棋盘已更新，请重新打开每日挑战。' }, 409);
  const board = await getDayBoard(db, day);
  const startedAt = Date.now();
  if (beijingDay(startedAt) !== day) return json({ error: '今日棋盘已更新，请重新打开每日挑战。' }, 409);
  await db.prepare(`
    INSERT OR IGNORE INTO daily_attempts (day, user_id, nickname, avatar, board, started_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(day, account.id, account.username, account.avatar, board, startedAt, startedAt + ROUND_MS).run();
  return json({ attempt: attemptView(await getAttempt(db, day, account.id), Date.now()) });
}

function isSelection(selection) {
  if (!selection || typeof selection !== 'object') return false;
  const { top, right, bottom, left } = selection;
  return [top, right, bottom, left].every(Number.isFinite)
    && top >= 0 && top < bottom && bottom <= BOARD_ROWS
    && left >= 0 && left < right && right <= BOARD_COLUMNS;
}

async function recordMove(db, userId, body, now) {
  const { day, revision, selection } = body;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isSafeInteger(revision) || revision < 0 || !isSelection(selection)) {
    return json({ error: '选择范围无效。' }, 400);
  }
  const attempt = await getAttempt(db, day, userId);
  if (!attempt) return json({ error: '请先开始每日挑战。' }, 404);
  if (attempt.finished_at !== null || now >= attempt.expires_at || revision !== attempt.revision) {
    return json({ attempt: attemptView(attempt, now), accepted: false });
  }
  const result = clearSelection(decodeBoard(attempt.board), selection);
  if (!result.cleared) return json({ attempt: attemptView(attempt, now), accepted: false });
  const board = result.board.map(cell => cell.active ? cell.value : 0).join('');
  const score = attempt.score + result.cleared;
  const updated = await db.prepare(`
    UPDATE daily_attempts SET board = ?, score = ?, revision = revision + 1, last_score_at = ?, finished_at = ?
    WHERE day = ? AND user_id = ? AND revision = ? AND finished_at IS NULL AND expires_at > ?
    RETURNING *
  `).bind(board, score, now, score === BOARD_SIZE ? now : null, day, userId, revision, now).first();
  if (!updated) return json({ attempt: attemptView(await getAttempt(db, day, userId), Date.now()), accepted: false });
  return json({ attempt: attemptView(updated, Date.now()), accepted: true });
}

export async function dailyApi(request, env) {
  const url = new URL(request.url);
  const now = Date.now();
  const day = beijingDay(now);
  if (!env.DB) return json({ error: '每日挑战暂时无法连接。' }, 503);
  const account = await getAccount(request, env.DB);
  if (request.method === 'GET' && url.pathname === '/api/daily') {
    return getDaily(env.DB, day, account, now);
  }
  if (request.method !== 'POST' || !['/api/daily/start', '/api/daily/move'].includes(url.pathname)) {
    return json({ error: '找不到这个入口。' }, 404);
  }
  if (!account) return json({ error: '请先登录再参加每日挑战。' }, 401);
  if (request.headers.get('origin') !== url.origin || !request.headers.get('content-type')?.startsWith('application/json')) {
    return json({ error: '请求来源无效。' }, 403);
  }
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: '请求过大。' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: '请求格式无效。' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: '请求格式无效。' }, 400);
  return url.pathname.endsWith('/start') ? startAttempt(env.DB, day, account, body, now) : recordMove(env.DB, account.id, body, now);
}
