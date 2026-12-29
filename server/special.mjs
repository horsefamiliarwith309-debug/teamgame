import '../engine.js';
import { monday } from './records.mjs';

import { moveLimit, scoreBound } from './weekly-board.mjs';
export { moveLimit };
const { BOARD_COLUMNS, BOARD_ROWS, clearSelection, hasAvailableMove } = globalThis.FruitBoxEngine;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

// Validate an optimum with exactly the same board, bounds and end condition as a player.
export function scoreSpecial(board, moves) {
  if (!Array.isArray(moves) || !moves.length || moves.length > moveLimit) return null;
  let cells = Array.from(board, (digit, id) => ({
    id, row: Math.floor(id / BOARD_COLUMNS), column: id % BOARD_COLUMNS, value: Number(digit), active: true
  }));
  let score = 0;
  for (const move of moves) {
    if (!Array.isArray(move) || move.length !== 4 || !move.every(Number.isInteger)) return null;
    const [top, right, bottom, left] = move;
    if (left < 0 || top < 0 || right > BOARD_COLUMNS || bottom > BOARD_ROWS || top >= bottom || left >= right) return null;
    const step = clearSelection(cells, { top, right, bottom, left });
    if (!step.cleared) return null;
    cells = step.board;
    score += step.cleared;
  }
  if (moves.length < moveLimit && hasAvailableMove(cells)) return null;
  return score;
}

export async function specialFilm(db, day, week) {
  if (!/^\d{4}-\d\d-\d\d$/.test(week || '') || week >= monday(day)) {
    return json({ error: '本期结束后开放最优解复盘。' }, 403);
  }
  const row = await db.prepare(`
    SELECT b.board, o.score, o.moves FROM special_optima o
    JOIN special_boards b ON b.week=o.week WHERE o.week=?
  `).bind(week).first();
  if (!row) return json({ error: '该期最优解暂未就绪。' }, 404);
  return json({ week, board: row.board, score: row.score, moves: JSON.parse(row.moves) });
}

// Only the authenticated background job can call this. Its credential cannot read
// answers, modify scores, replace a published puzzle or touch player accounts.
export async function weeklyJob(db, day, now, method, body) {
  const current = monday(day);
  const next = new Date(Date.parse(current) + 7 * 86400000).toISOString().slice(0, 10);
  if (method === 'GET') {
    const rows = await db.prepare(`
      SELECT b.week,b.board FROM special_boards b LEFT JOIN special_optima o ON b.week=o.week
      WHERE b.week<=? AND o.week IS NULL ORDER BY b.week DESC LIMIT 3
    `).bind(current).all();
    const tasks = rows.results;
    for (const week of [current, next]) {
      const existing = await db.prepare('SELECT 1 FROM special_boards WHERE week=?').bind(week).first();
      if (!existing) tasks.push({ week, board: null });
    }
    // Pre-upgrade installations may have staged an easier unpublished board.
    const staged = await db.prepare(`
      SELECT week FROM special_optima WHERE week=? AND score NOT BETWEEN 124 AND 126
        AND NOT EXISTS (SELECT 1 FROM special_scores WHERE week=?)
    `).bind(next, next).first();
    return json({ tasks, current, limit: moveLimit, refresh: staged?.week });
  }
  if (method !== 'POST') return json({}, 405);
  const { week, board, moves, score, excludedFrom } = body || {};
  if (!/^\d{4}-\d\d-\d\d$/.test(week || '') || week > next || typeof board !== 'string' ||
      !/^[1-9]{160}$/.test(board) || !Number.isInteger(score) || score < 1 || excludedFrom !== score + 1 ||
      scoreSpecial(board, moves) !== score) return json({ error: '无效的最优解。' }, 400);
  if (body.refresh) {
    if (week !== next || score < 124 || score > 126 || scoreBound(board) !== score) return json({}, 409);
    const [updated] = await db.batch([
      db.prepare(`UPDATE special_boards SET board=? WHERE week=?
        AND NOT EXISTS (SELECT 1 FROM special_scores WHERE week=?)
        AND EXISTS (SELECT 1 FROM special_optima WHERE week=? AND score NOT BETWEEN 124 AND 126)`)
        .bind(board, week, week, week),
      db.prepare(`UPDATE special_optima SET score=?, moves=?, solved_at=?
        WHERE week=? AND score NOT BETWEEN 124 AND 126
          AND NOT EXISTS (SELECT 1 FROM special_scores WHERE week=?)
          AND EXISTS (SELECT 1 FROM special_boards WHERE week=? AND board=?)`)
        .bind(score, JSON.stringify(moves), now, week, week, week, board)
    ]);
    return updated.changes ? json({ saved: true }) : json({}, 409);
  }
  const existing = await db.prepare('SELECT board FROM special_boards WHERE week=?').bind(week).first();
  if (existing ? existing.board !== board : week !== current && week !== next) return json({}, 409);
  // Atomic publish. A first visitor can independently create a board while the solver runs.
  const [, saved] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO special_boards (week,board) VALUES (?,?)').bind(week, board),
    db.prepare(`
      INSERT OR IGNORE INTO special_optima (week,score,moves,solved_at)
      SELECT week,?,?,? FROM special_boards WHERE week=? AND board=?
        AND NOT EXISTS (SELECT 1 FROM special_scores WHERE week=? AND score>?)
    `).bind(score, JSON.stringify(moves), now, week, board, week, score)
  ]);
  return saved.changes ? json({ saved: true }) : json({}, 409);
}
