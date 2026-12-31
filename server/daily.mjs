import { anonymousPlayer, publicIdentity } from './identity.mjs';
import { specialFilm } from './special.mjs';
import { cached, personalize } from './rank-cache.mjs';
import '../engine.js';
import { special, playback, profile } from './features.mjs';
import { weekly, personal, monday, monthStart, season, seasonWinners, growth } from './records.mjs';
import { getAccount } from './account.mjs';

const { BOARD_COLUMNS, BOARD_ROWS, ROUND_SECONDS, READY_MS, nextCombo, inspectSelection, clearSelection, hasAvailableMove, createSolvableBoard } = globalThis.FruitBoxEngine;
const ROUND_MS = ROUND_SECONDS * 1000;
const ROUND_WINDOW_MS = 12 * 60 * 60 * 1000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const BOARD_SIZE = BOARD_ROWS * BOARD_COLUMNS;
const RANK_ORDER = 'score DESC, elapsedMs ASC, started_at ASC, user_id ASC';

export function beijingDay(now) {
  return new Date(now + BEIJING_OFFSET).toISOString().slice(0, 10);
}

export function dailyWindow(now) {
  const day = beijingDay(now);
  const midnight = Date.parse(`${day}T00:00:00+08:00`);
  const afternoon = now >= midnight + ROUND_WINDOW_MS;
  return {
    day,
    roundId: `${day}T${afternoon ? '12' : '00'}`,
    nextAt: midnight + ROUND_WINDOW_MS * (afternoon ? 2 : 1)
  };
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
    startedAt: attempt.started_at,
    day: attempt.day.slice(0, 10),
    roundId: attempt.day,
    blocked: attempt.finished_at !== null && attempt.finished_at < attempt.expires_at && attempt.score < BOARD_SIZE,
    status: finished ? 'finished' : 'playing',
    ...publicIdentity(attempt),
    anonymous: Boolean(attempt.anonymous),
    score: attempt.score,
    revision: attempt.revision,
    combo: attempt.combo,
    maxCombo: attempt.max_combo,
    sinceClearMs: attempt.last_score_at === null ? null : now - attempt.last_score_at,
    board: finished ? null : attempt.board,
    durationMs: attempt.expires_at - attempt.started_at,
    readyMs: Math.max(0, attempt.started_at - now),
    remainingMs: finished ? 0 : attempt.expires_at - Math.max(now, attempt.started_at),
    playedMs: Math.max(0, Math.min(attempt.finished_at ?? now, attempt.expires_at) - attempt.started_at),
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

function roundRanks(db, roundId, now, historical = false) {
  return cached(db, 'daily:round:' + roundId, now, historical ? 300000 : 15000, async () => db.prepare(`
      WITH results AS (
        SELECT user_id, anonymous, nickname, avatar, score, started_at,
          COALESCE(last_score_at, expires_at) - started_at AS elapsedMs
        FROM daily_attempts WHERE day = ? AND excluded = 0
          AND user_id NOT IN (SELECT id FROM accounts WHERE unranked = 1)
          AND (finished_at IS NOT NULL OR expires_at <= ?)
      ), ranked AS (
        SELECT anonymous, nickname, avatar, score, elapsedMs, user_id,
          ROW_NUMBER() OVER (ORDER BY ${RANK_ORDER}) AS rank,
          COUNT(*) OVER () AS total,
          LAG(score) OVER (ORDER BY ${RANK_ORDER}) AS aheadScore,
          LAG(elapsedMs) OVER (ORDER BY ${RANK_ORDER}) AS aheadMs
        FROM results
      )
      SELECT (SELECT title FROM player_profiles WHERE user_id = ranked.user_id) AS title,
        anonymous, nickname, avatar, score, elapsedMs, rank, total, aheadScore, aheadMs, user_id
      FROM ranked ORDER BY rank
    `).bind(roundId, now).all());
}

async function lastResult(db, account, roundId, now) {
  if (!account || account.unranked) return null;
  // A game started just before a change of rounds can still affect the final rank.
  const last = await db.prepare(`
    SELECT day FROM daily_attempts WHERE user_id=? AND day<? AND excluded=0
      AND day GLOB '????-??-??T??' ORDER BY day DESC LIMIT 1
  `).bind(account.id, roundId).first();
  if (!last || await db.prepare(`
    SELECT 1 FROM daily_attempts WHERE day=? AND finished_at IS NULL AND expires_at>? LIMIT 1
  `).bind(last.day, now).first()) return null;
  const { results } = await roundRanks(db, last.day, now, true);
  const mine = results.find(r => r.user_id === account.id);
  return mine ? { roundId: last.day, username: account.username, score: mine.score, rank: mine.rank } : null;
}

// Only expose finished scores. Prioritize the selected player, nearby scores
// and recent opponents. A search is bounded and never returns an account ID.
async function dailyOpponents(db, account, roundId, ranks, now, best, query = '', pinned = '') {
  if (!account) return [];
  const needle = query.trim().toLowerCase().slice(0, 32);
  const target = best ?? 0;
  const selected = new Map();
  const visible = ranks.filter(row => !row.anonymous);
  const current = new Map(visible.map(row => [row.user_id, row]));
  const add = row => {
    const live = current.get(row.user_id);
    const name = live?.nickname ?? row.name;
    if (row.user_id !== account.id && name.toLowerCase().includes(needle)) {
      selected.set(row.user_id, { name, score: live?.score ?? row.best, current: Boolean(live) });
    }
  };
  const byDistance = (a, b) => Math.abs(a.score - target) - Math.abs(b.score - target);
  const nearby = visible.filter(r => r.user_id !== account.id && r.nickname.toLowerCase().includes(needle)).sort(byDistance);
  const { results } = await db.prepare(`
    WITH recent AS (
      SELECT day FROM daily_attempts WHERE user_id=? AND excluded=0 AND day<?
      ORDER BY day DESC LIMIT 4
    ), candidates AS (
      SELECT user_id FROM daily_attempts WHERE ?='' AND day IN (SELECT day FROM recent)
        AND user_id<>? AND excluded=0 AND anonymous=0 AND (finished_at IS NOT NULL OR expires_at<=?)
      GROUP BY user_id ORDER BY MAX(day) DESC, ABS(MAX(score)-?) LIMIT 16
    ), choices AS (
      SELECT id AS user_id FROM accounts WHERE ?<>'' AND instr(lower(username),?)>0
      UNION SELECT user_id FROM candidates
      UNION SELECT id FROM accounts WHERE normalized_name=?
    )
    SELECT a.id AS user_id, a.username AS name, MAX(d.score) AS best
      FROM choices c CROSS JOIN accounts a ON a.id=c.user_id
      CROSS JOIN daily_attempts d ON d.user_id=c.user_id
      WHERE a.id<>? AND a.unranked=0 AND d.excluded=0 AND d.anonymous=0 AND d.day<?
        AND (d.finished_at IS NOT NULL OR d.expires_at<=?)
      GROUP BY a.id ORDER BY a.normalized_name=? DESC, ABS(MAX(d.score)-?) LIMIT 12
  `).bind(account.id, roundId, needle, account.id, now, target, needle, needle, needle || pinned.toLowerCase(),
    account.id, roundId, now, needle || pinned.toLowerCase(), target).all();
  const preferred = [...nearby, ...results].find(r => (r.nickname ?? r.name).toLowerCase() === (needle || pinned.toLowerCase()));
  if (preferred) add(preferred);
  nearby.slice(0, 6).forEach(add);
  results.forEach(add);
  nearby.slice(6, 12).forEach(add);
  return [...selected.values()].slice(0, 12);
}

async function roundPage(db, current, before) {
  const cursor = before && before < current ? before : current;
  const { results } = await db.prepare(`
    SELECT board.day AS roundId, archive.round_id IS NOT NULL AS reset
    FROM daily_boards board LEFT JOIN daily_reset_archive archive ON archive.round_id=board.day
    WHERE board.day<? AND EXISTS (SELECT 1 FROM daily_attempts WHERE day=board.day)
    ORDER BY board.day DESC LIMIT 13
  `).bind(cursor).all();
  return { pastRounds: results.slice(0, 12), before: results.length > 12 ? results[11].roundId : null };
}

async function bestPace(db, user, roundId, best, now) {
  if (!best) return [];
  const row = await db.prepare(`
    SELECT b.board,d.replay FROM daily_attempts d JOIN daily_boards b ON b.day=d.day
    WHERE d.user_id=? AND d.excluded=0 AND d.day<? AND d.score=? AND d.replay<>'[]'
      AND (d.finished_at IS NOT NULL OR d.expires_at<=?)
    ORDER BY COALESCE(last_score_at, expires_at)-started_at LIMIT 1
  `).bind(user, roundId, best, now).first();
  if (!row) return [];
  let cells = decodeBoard(row.board), points = 0;
  const pace = [];
  for (const [top, right, bottom, left, at] of JSON.parse(row.replay)) {
    const step = clearSelection(cells, { top, right, bottom, left });
    if (!step.cleared) return [];
    cells = step.board;
    points += step.cleared;
    pace.push([at, points]);
  }
  return points === best ? pace : [];
}

async function getDaily(db, window, account, now, requested, lobby = false, params = new URLSearchParams()) {
  const archive = lobby ? { pastRounds: [] } : await roundPage(db, window.roundId);
  if (requested && requested < window.roundId && !archive.pastRounds.some(r => r.roundId === requested)) {
    const older = await db.prepare(`
      SELECT day AS roundId, EXISTS(SELECT 1 FROM daily_reset_archive WHERE round_id=day) AS reset
      FROM daily_attempts WHERE day=? LIMIT 1
    `).bind(requested).first();
    if (older) archive.pastRounds.push(older);
  }
  const roundId = archive.pastRounds.some(r => r.roundId === requested) ? requested : window.roundId;
  const [attempt, ranks] = await Promise.all([
    account ? getAttempt(db, roundId, account.id) : null,
    roundRanks(db, roundId, now, roundId !== window.roundId)
  ]);
  const view = attemptView(attempt, now);
  const winners = !lobby && roundId === window.roundId ? await seasonWinners(db, window.day, now) : [];
  const { myRank, leaderboard } = personalize(ranks.results, account, lobby ? 0 : 50, 0, winners);
  const rankedCount = ranks.results[0]?.total ?? 0;
  const stats = (lobby || (account && !view && roundId === window.roundId))
    ? await weekly(db, account, window.day, now, null, true) : null;
  if (lobby) {
    const specialSummary = await db.prepare(`SELECT
      (SELECT score FROM special_optima WHERE week = ?) AS optimum,
      (SELECT score FROM special_scores WHERE week = ? AND user_id = ?) AS best`)
      .bind(stats.week, stats.week, account?.id ?? null).first();
    return json({
      special: specialSummary,
      lastResult: await lastResult(db, account, roundId, now),
      roundId, nextAt: window.nextAt, serverNow: now, rankedCount,
      status: view?.status ?? 'available', expiresAt: attempt?.expires_at,
      score: view?.score, rank: myRank?.rank, week: stats.mine,
      participants: stats.total, leader: stats.leaderboard[0]?.score
    });
  }
  // Only a player who finished this exact round may see the original grid.
  const original = view?.status === 'finished'
    ? await db.prepare('SELECT board FROM daily_boards WHERE day = ?').bind(roundId).first() : null;
  const previous = account && !attempt?.excluded && roundId === window.roundId ? await db.prepare(`
    SELECT MAX(score) AS best, MAX(max_combo) AS combo FROM daily_attempts
    WHERE user_id=? AND excluded=0 AND day<? AND (finished_at IS NOT NULL OR expires_at<=?)
  `).bind(account.id, roundId, now).first() : null;
  const champion = roundId !== window.roundId && ranks.results[0]?.score ? await db.prepare(`
    SELECT 1 FROM daily_attempts WHERE day=? AND user_id=? AND revision>0 AND json_array_length(replay)=revision
      AND NOT EXISTS (SELECT 1 FROM daily_attempts WHERE day=? AND finished_at IS NULL AND expires_at>?)
  `).bind(roundId, ranks.results[0].user_id, roundId, now).first() : null;
  return json({
    canWatch: Boolean(champion),
    opponents: roundId === window.roundId ? await dailyOpponents(db, account, roundId, ranks.results, now,
      previous?.best, '', params.get('target') || '') : [],
    pace: !original && previous?.best ? await bestPace(db, account.id, roundId, previous.best, now) : [],
    priorRank: original && myRank ? (await lastResult(db, account, roundId, now))?.rank ?? null : null,
    previousBest: previous?.best ?? null,
    personalBest: Boolean(original && previous && attempt.score > (previous.best ?? 0)),
    firstCentury: Boolean(original && previous && attempt.score >= 100 && previous.best < 100),
    comboBest: Boolean(original && previous && attempt.max_combo >= 5 && attempt.max_combo > (previous.combo ?? 0)),
    day: roundId.slice(0, 10),
    roundId,
    goal: stats?.mine?.goal ?? null,
    canReview: Boolean(original && attempt.revision && JSON.parse(attempt.replay).length === attempt.revision),
    replayBoard: original?.board.length === BOARD_SIZE && /^[1-9]+$/.test(original.board) ? original.board : null,
    currentRoundId: window.roundId,
    ...archive,
    nextAt: window.nextAt,
    serverNow: now,
    account: account ? { username: account.username, avatar: account.avatar, title: account.title, isAdmin: Boolean(account.isAdmin) } : null,
    attempt: view,
    excluded: Boolean(attempt && (attempt.excluded || account?.unranked)),
    leaderboard,
    myRank, rankedCount
  });
}

async function getHonors(db, window, now) {
  const { results } = await cached(db, 'daily:honors:' + window.roundId, now, 60000, async () => db.prepare(`
    WITH eligible AS (
      SELECT day FROM daily_boards WHERE day < ? AND day NOT IN (
        SELECT day FROM daily_attempts WHERE finished_at IS NULL AND expires_at > ? AND excluded = 0
        AND user_id NOT IN (SELECT id FROM accounts WHERE unranked = 1)
      )
    ), podium AS MATERIALIZED (
      -- Seek both ends of the round's score index and break ties in reverse for last place.
      SELECT day,
        (SELECT user_id FROM daily_attempts WHERE day = eligible.day AND excluded = 0 AND score > 0
          AND user_id NOT IN (SELECT id FROM accounts WHERE unranked = 1)
          ORDER BY score DESC, COALESCE(last_score_at, expires_at) - started_at, started_at, user_id LIMIT 1) AS winner,
        (SELECT user_id FROM daily_attempts WHERE day = eligible.day AND excluded = 0 AND score > 0
          AND user_id NOT IN (SELECT id FROM accounts WHERE unranked = 1)
          ORDER BY score, COALESCE(last_score_at, expires_at) - started_at DESC, started_at DESC, user_id DESC LIMIT 1) AS tail
      FROM eligible
    ), totals AS (
      SELECT 'crowns' AS category, winner AS user_id, MAX(day) AS latest, COUNT(*) AS count
      FROM podium WHERE winner <> tail
        AND NOT EXISTS (SELECT 1 FROM daily_attempts p WHERE p.day = podium.day AND p.user_id = podium.winner AND p.anonymous = 1)
      GROUP BY winner
      UNION ALL
      SELECT 'tails', tail, MAX(day), COUNT(*) FROM podium WHERE winner <> tail
        AND NOT EXISTS (SELECT 1 FROM daily_attempts p WHERE p.day = podium.day AND p.user_id = podium.tail AND p.anonymous = 1)
      GROUP BY tail
      UNION ALL
      SELECT 'regulars', user_id, MAX(day), COUNT(DISTINCT substr(day, 1, 10))
      FROM daily_attempts WHERE day IN (SELECT day FROM eligible) AND anonymous = 0 AND excluded = 0 AND score > 0
        AND user_id NOT IN (SELECT id FROM accounts WHERE unranked = 1)
      GROUP BY user_id
    ), places AS (
      SELECT category, user_id, nickname, avatar, count,
        ROW_NUMBER() OVER (PARTITION BY category ORDER BY count DESC, nickname ASC) AS rank
      FROM totals JOIN daily_attempts USING (user_id) WHERE day = latest
    )
    SELECT category, nickname, avatar, count, rank,
      (SELECT title FROM player_profiles WHERE user_id = places.user_id) AS title
    FROM places WHERE rank <= 50 ORDER BY rank
  `).bind(window.roundId, now).all());
  return json({
    crowns: results.filter(entry => entry.category === 'crowns'),
    tails: results.filter(entry => entry.category === 'tails'),
    regulars: results.filter(entry => entry.category === 'regulars')
  });
}

async function startAttempt(db, roundId, account, body, now) {
  if (body.roundId !== roundId) return json({ error: '挑战已换场，请刷新后开始。' }, 409);
  if (body.username !== undefined && body.username !== account.username) {
    return json({ error: '账号已变化，请刷新后重新选择。' }, 409);
  }
  const existing = await getAttempt(db, roundId, account.id);
  if (existing) return json({ attempt: attemptView(existing, now) });
  if (body.anonymous !== undefined && typeof body.anonymous !== 'boolean') {
    return json({ error: '请选择是否匿名参赛。' }, 400);
  }
  const { nickname, avatar } = body.anonymous ? anonymousPlayer : { nickname: account.username, avatar: account.avatar };
  const board = await getDayBoard(db, roundId);
  const requestedAt = Date.now();
  const startedAt = requestedAt + READY_MS;
  if (dailyWindow(requestedAt).roundId !== roundId) return json({ error: '挑战已换场，请刷新后开始。' }, 409);
  await db.prepare(`
    INSERT OR IGNORE INTO daily_attempts (day, user_id, nickname, avatar, anonymous, board, started_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(roundId, account.id, nickname, avatar, body.anonymous ? 1 : 0, board, startedAt, startedAt + ROUND_MS).run();
  // An active attempt cannot enter the rankings before the 60s cache
  // lifetime ends, unless it finishes early (invalidated in recordMove).
  return json({ attempt: attemptView(await getAttempt(db, roundId, account.id), Date.now()) });
}

export function isSelection(selection) {
  if (!selection || typeof selection !== 'object') return false;
  const { top, right, bottom, left } = selection;
  return [top, right, bottom, left].every(Number.isFinite)
    && top >= 0 && top < bottom && bottom <= BOARD_ROWS
    && left >= 0 && left < right && right <= BOARD_COLUMNS;
}

async function recordMove(db, userId, body, now) {
  const { roundId, revision, startedAt } = body;
  // One atomic replay for a short backlog. Old clients submit a single selection.
  const selections = body.selections ?? [body.selection];
  if (typeof roundId !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:00|12)$/.test(roundId)
      || !Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(selections)
      || !selections.length || selections.length > 12 || !selections.every(item => item && isSelection(item))) {
    return json({ error: '选择范围无效。' }, 400);
  }
  const attempt = await getAttempt(db, roundId, userId);
  if (!attempt) return json({ error: '请先开始每日挑战。' }, 404);
  if (startedAt != null && startedAt !== attempt.started_at) return json({ error: '对局已变更，请重新进入。' }, 409);
  if (now < attempt.started_at || attempt.finished_at !== null || now >= attempt.expires_at || revision !== attempt.revision) {
    return json({ attempt: attemptView(attempt, now), accepted: false });
  }
  let cells = decodeBoard(attempt.board);
  let score = attempt.score;
  let combo = attempt.combo;
  let peak = attempt.max_combo;
  let last = attempt.last_score_at;
  const replay = JSON.parse(attempt.replay);
  const recording = replay.length === revision;
  for (const selection of selections) {
    const inspected = inspectSelection(cells, selection);
    const result = clearSelection(cells, selection, inspected);
    if (!result.cleared) return json({ attempt: attemptView(attempt, now), accepted: false });
    if (recording) {
      const removed = inspected.apples;
      const rows = removed.map(cell => cell.row);
      const cols = removed.map(cell => cell.column);
      replay.push([Math.min(...rows), Math.max(...cols) + 1, Math.max(...rows) + 1, Math.min(...cols), now - attempt.started_at]);
    }
    cells = result.board;
    score += result.cleared;
    // A batch can span multiple streaks. A client may break a streak, never extend the clock.
    combo = selection.breakCombo ? 1 : nextCombo(combo, now - last);
    peak = Math.max(peak, combo);
    last = now;
  }
  const board = cells.map(cell => cell.active ? cell.value : 0).join('');
  const finished = score === BOARD_SIZE || !hasAvailableMove(cells);
  const updated = await db.prepare(`
    UPDATE daily_attempts SET board = ?, score = ?, revision = revision + ?, last_score_at = ?, finished_at = ?,
      combo = ?, max_combo = MAX(max_combo, ?), replay = ?
    WHERE day = ? AND user_id = ? AND revision = ? AND finished_at IS NULL AND expires_at > ?
    RETURNING *
  `).bind(board, score, selections.length, now, finished ? now : null, combo, peak, JSON.stringify(replay), roundId, userId, revision, now).first();
  if (!updated) return json({ attempt: attemptView(await getAttempt(db, roundId, userId), Date.now()), accepted: false });
  if (finished) {
    const week = monday(roundId.slice(0, 10));
    const month = monthStart(roundId);
    const current = dailyWindow(now).roundId;
    db.rankCache?.invalidateKeys('daily:round:' + roundId, 'daily:week:' + week, 'daily:report:' + week,
      'daily:month:' + month, 'daily:monthReport:' + month, 'daily:pendingMonth:' + month,
      'daily:active:' + week, ...(roundId < current ? ['daily:honors:' + current] : []));
  }
  return json({ attempt: attemptView(updated, Date.now()), accepted: true });
}

export async function dailyApi(request, env) {
  const url = new URL(request.url);
  const now = Date.now();
  const window = dailyWindow(now);
  if (!env.DB) return json({ error: '每日挑战暂时无法连接。' }, 503);
  if (request.method === 'GET' && url.pathname === '/api/daily/honors') {
    return getHonors(env.DB, window, now);
  }
  const account = await getAccount(request, env.DB);
  if (request.method === 'GET') {
    if (url.pathname === '/api/daily/growth') {
      if (!account) return json({ error: '请登录后查看成长记录。' }, 401);
      return json(await growth(env.DB, account, window, now));
    }
    if (url.pathname === '/api/daily/archive') return json(await roundPage(env.DB, window.roundId, url.searchParams.get('before')));
    if (url.pathname === '/api/daily/opponents') {
      if (!account) return json({ error: '请先登录。' }, 401);
      const rows = await roundRanks(env.DB, window.roundId, now);
      return json({ opponents: await dailyOpponents(env.DB, account, window.roundId, rows.results, now, 0,
        url.searchParams.get('q') || '', url.searchParams.get('target') || '') });
    }
    if (url.pathname === '/api/daily/ranks') {
      const round = url.searchParams.get('round');
      const offset = Number(url.searchParams.get('offset'));
      if (!round || round > window.roundId || !/^\d{4}-\d\d-\d\d(T00|T12)?$/.test(round)
          || !Number.isSafeInteger(offset) || offset < 0) return json({ error: '无效页码。' }, 400);
      const { results } = await roundRanks(env.DB, round, now, round !== window.roundId);
      const winners = round === window.roundId ? await seasonWinners(env.DB, window.day, now) : [];
      return json(personalize(results, account, 50, offset, winners));
    }
    if (url.pathname === '/api/daily/playback') return playback(env.DB, account, window, now, url.searchParams);
    if (url.pathname === '/api/daily/profile') return profile(env.DB, account, window, now, url.searchParams.get('name'));
    if (url.pathname === '/api/daily/special/replay') return specialFilm(env.DB, window.day, url.searchParams.get('week'));
    if (url.pathname === '/api/daily/special') return special(env.DB, account, window, now, null, url.searchParams);
  }
  if (request.method === 'GET' && url.pathname === '/api/daily/lobby') {
    return getDaily(env.DB, window, account, now, null, true);
  }
  if (request.method === 'GET' && url.pathname === '/api/daily/season') {
    const offset = Number(url.searchParams.get('offset'));
    if (!Number.isSafeInteger(offset) || offset < 0) return json({ error: '无效页码。' }, 400);
    return json(await season(env.DB, account, window.day, now, url.searchParams.get('month'), offset));
  }
  if (request.method === 'GET' && url.pathname === '/api/daily/weekly') {
    const offset = Number(url.searchParams.get('offset'));
    if (!Number.isSafeInteger(offset) || offset < 0) return json({ error: '无效页码。' }, 400);
    const standings = await weekly(env.DB, account, window.day, now, url.searchParams.get('week'), false, offset);
    if (offset) return json({ week: standings.week, leaderboard: standings.leaderboard, total: standings.total });
    if (standings.mine?.goal) {
      const attempt = await getAttempt(env.DB, window.roundId, account.id);
      if (attemptView(attempt, now)?.status === 'finished') standings.mine.goal = null;
    }
    return json(standings);
  }
  if (request.method === 'GET' && url.pathname === '/api/daily/personal') {
    return json(await personal(env.DB, account, window, now));
  }
  if (request.method === 'GET' && url.pathname === '/api/daily') {
    return getDaily(env.DB, window, account, now, url.searchParams.get('round'), false, url.searchParams);
  }
  if (request.method !== 'POST' || !['/api/daily/start', '/api/daily/move', '/api/daily/title', '/api/daily/activity', '/api/daily/special'].includes(url.pathname)) {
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
  if (url.pathname === '/api/daily/special') return special(env.DB, account, window, now, body);
  if (url.pathname === '/api/daily/title') {
    const { title } = body;
    if (title !== null) {
      const { achievements } = await personal(env.DB, account, window, now);
      if (!achievements.some(item => item.name === title && item.earned)) {
        return json({ error: '尚未解锁该称号。' }, 403);
      }
    }
    await env.DB.prepare(`
      INSERT INTO player_profiles (user_id, title) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET title = excluded.title
    `).bind(account.id, title).run();
    env.DB.rankCache?.invalidate();
    return json({ title });
  }
  if (url.pathname === '/api/daily/activity') {
    if (!['card', 'report', 'retry', 'gap'].includes(body.kind)) return json({ error: '无效事件。' }, 400);
    await env.DB.prepare(`
      INSERT INTO activity_counts (day, kind) VALUES (?, ?)
      ON CONFLICT(day, kind) DO UPDATE SET hits = hits + 1
    `).bind(window.day, body.kind).run();
    return json({ ok: true });
  }
  return url.pathname.endsWith('/start') ? startAttempt(env.DB, window.roundId, account, body, now) : recordMove(env.DB, account.id, body, now);
}
