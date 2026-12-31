import { createRankCache } from '../server/rank-cache.mjs';
import { weeklyGoal } from '../server/records.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { beijingDay, dailyApi, dailyWindow, decodeBoard } from '../server/daily.mjs';
import { accountApi } from '../server/account.mjs';
import { adminApi } from '../server/admin.mjs';
import { practiceApi } from '../server/practice.mjs';

const origin = 'https://game.example';
const sql = await readFile(new URL('../drizzle/0000_daily_challenges.sql', import.meta.url), 'utf8');
const practiceSql = await readFile(new URL('../drizzle/0001_practice_records.sql', import.meta.url), 'utf8');
const resetSql = await readFile(new URL('../drizzle/0002_archive_reset_round.sql', import.meta.url), 'utf8');
const adminSql = await readFile(new URL('../drizzle/0003_player_management.sql', import.meta.url), 'utf8');
const comboSql = await readFile(new URL('../drizzle/0004_daily_combo.sql', import.meta.url), 'utf8');
const resetPasswordSql = await readFile(new URL('../drizzle/0005_reset_password.sql', import.meta.url), 'utf8');
const profileSql = await readFile(new URL('../drizzle/0006_player_profiles.sql', import.meta.url), 'utf8');
const extraSql = await readFile(new URL('../drizzle/0007_replays_special.sql', import.meta.url), 'utf8');
const performanceSql = await readFile(new URL('../drizzle/0008_daily_performance.sql', import.meta.url), 'utf8');
const optimaSql = await readFile(new URL('../drizzle/0009_special_optima.sql', import.meta.url), 'utf8');
const anonymousSql = await readFile(new URL('../drizzle/0010_daily_anonymous.sql', import.meta.url), 'utf8');
const bestMovesSql = await readFile(new URL('../drizzle/0011_weekly_best_moves.sql', import.meta.url), 'utf8');
const dailyTime = Date.parse('2026-12-24T08:00:00+08:00');
const password = 'Sample-test-password-39';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(sql);
  sqlite.exec(practiceSql);
  sqlite.exec(resetSql);
  sqlite.exec(adminSql);
  sqlite.exec(comboSql);
  sqlite.exec(resetPasswordSql);
  sqlite.exec(profileSql);
  sqlite.exec(extraSql);
  sqlite.exec(performanceSql);
  sqlite.exec(optimaSql);
  sqlite.exec(anonymousSql);
  sqlite.exec(bestMovesSql);
  const DB = { async batch(queries) { return Promise.all(queries.map(query => query.run())); }, prepare(query) {
    const statement = sqlite.prepare(query);
    return { bind(...values) { return {
      first: async () => statement.get(...values) ?? null,
      all: () => ({ results: statement.all(...values) }),
      run: async () => statement.run(...values)
    }; } };
  } };
  DB.rankCache = createRankCache(sqlite);
  return { DB, sqlite };
}

async function account(env, username, avatar = '🐱') {
  const response = await accountApi(request('/api/account/register', null, { username, password, avatar }), env);
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

function request(path, session, body) {
  const headers = new Headers();
  if (session) headers.set('cookie', session);
  if (body) {
    headers.set('origin', origin);
    headers.set('content-type', 'application/json');
  }
  return new Request(`${origin}${path}`, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
}

test('Beijing calendar day changes at local midnight', () => {
  assert.equal(beijingDay(Date.parse('2026-12-24T15:59:59.999Z')), '2026-12-24');
  assert.equal(beijingDay(Date.parse('2026-12-24T16:00:00.000Z')), '2026-12-25');
  assert.deepEqual(dailyWindow(dailyTime), {
    day: '2026-12-24', roundId: '2026-12-24T00',
    nextAt: Date.parse('2026-12-24T12:00:00+08:00')
  });
  assert.equal(dailyWindow(Date.parse('2026-12-24T12:00:00+08:00')).roundId, '2026-12-24T12');
});

test('daily attempts share one board, survive reload and prevent duplicate results', async t => {
  let now = dailyTime;
  t.mock.method(Date, 'now', () => now);
  const env = database();
  t.after(() => env.sqlite.close());
  const alice = await account(env, '玩家一', '🐼');
  const login = await accountApi(request('/api/account/login', null, { username: '玩家一', password }), env);
  assert.equal(login.status, 200);
  const sameAlice = login.headers.get('set-cookie').split(';')[0];
  const bob = await account(env, '玩家二');
  const start = { roundId: '2026-12-24T00' };
  const api = (path, session, body) => dailyApi(request(`/api/daily${path}`, session, body), env);
  assert.equal((await api('/start', null, start)).status, 401);
  const guest = await (await api('', null)).json();
  assert.equal(guest.account, null);
  assert.equal(guest.attempt, null);
  const [started, duplicate, secondPlayer] = await Promise.all([
    api('/start', alice, start), api('/start', sameAlice, start), api('/start', bob, start)
  ]).then(results => Promise.all(results.map(response => response.json())));
  assert.equal(started.attempt.board.length, 160);
  assert.equal(started.attempt.durationMs, 90_000);
  assert.equal(started.attempt.remainingMs, 90_000);
  assert.deepEqual(started.attempt, duplicate.attempt);
  assert.equal(started.attempt.board, secondPlayer.attempt.board);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM daily_attempts').get().n, 2);

  const selection = globalThis.FruitBoxEngine.findAvailableMove(decodeBoard(started.attempt.board));
  const move = { roundId: start.roundId, revision: 0, selection };
  assert.equal(started.attempt.readyMs, 2000);
  now += 1999;
  const early = await (await api('/move', alice, move)).json();
  assert.equal(early.accepted, false);
  assert.equal(early.attempt.readyMs, 1);
  assert.equal(early.attempt.remainingMs, 90_000);
  assert.equal(early.attempt.playedMs, 0);
  now += 1001;
  const invalid = await (await api('/move', alice, { ...move, selection: { top: 0, bottom: 1, left: 0, right: 1 }, score: 160 })).json();
  assert.equal(invalid.accepted, false);
  assert.equal(invalid.attempt.score, 0);
  const moves = await Promise.all([api('/move', alice, move), api('/move', sameAlice, move)])
    .then(results => Promise.all(results.map(response => response.json())));
  assert.equal(moves.filter(result => result.accepted).length, 1);
  const saved = moves.find(result => result.accepted).attempt;
  assert.ok(saved.score > 0);
  assert.equal(saved.revision, 1);
  const recovered = await (await api('', sameAlice)).json();
  assert.equal(recovered.attempt.score, saved.score);
  assert.equal(recovered.attempt.board, saved.board);
  assert.equal(recovered.leaderboard.length, 0);

  now = dailyTime + 2000 + 89_999;
  const lastMillisecond = await (await api('', alice)).json();
  assert.equal(lastMillisecond.attempt.status, 'playing');
  assert.equal(lastMillisecond.attempt.remainingMs, 1);
  assert.equal(lastMillisecond.attempt.playedMs, 89_999);
  now++;
  const finished = await (await api('', alice)).json();
  assert.equal(finished.attempt.status, 'finished');
  assert.equal(finished.attempt.board, null);
  assert.equal(finished.attempt.playedMs, 90_000);
  assert.equal(finished.attempt.revision, 1);
  assert.equal(finished.leaderboard[0].nickname, '玩家一');
  assert.equal(finished.leaderboard[0].avatar, '🐼');
  assert.equal(finished.leaderboard[0].score, saved.score);
  assert.equal(finished.leaderboard[0].elapsedMs, 1000);
  assert.equal(finished.myRank.rank, 1);
  assert.equal(finished.attempt.maxCombo, 1);
  assert.equal(finished.leaderboard[1].aheadScore, saved.score);
  assert.equal(finished.rankedCount, 2);
  assert.equal((await (await api('/start', sameAlice, start)).json()).attempt.status, 'finished');
  assert.equal((await (await api('/move', alice, { ...move, revision: 1 })).json()).accepted, false);

  now = Date.parse('2026-12-24T12:00:00+08:00');
  const afternoon = await (await api('', alice)).json();
  assert.equal(afternoon.roundId, '2026-12-24T12');
  assert.equal(afternoon.attempt, null);
  const previous = await (await api('?round=2026-12-24T00', alice)).json();
  assert.equal(previous.attempt.revision, 1);
  const afternoonStart = await (await api('/start', alice, { roundId: afternoon.roundId })).json();
  assert.notEqual(afternoonStart.attempt.board, started.attempt.board);
  now = Date.parse('2026-12-25T00:00:00+08:00');
  const next = await (await api('', alice)).json();
  assert.equal(next.day, '2026-12-25');
  assert.equal(next.attempt, null);
  assert.deepEqual(next.leaderboard, []);
  assert.equal((await api('/start', alice, start)).status, 409);
  const honors = await (await api('/honors', null)).json();
  assert.deepEqual(honors.crowns, []);
  assert.deepEqual(honors.tails, []);
  assert.equal(honors.regulars[0].nickname, '玩家一');
});

test('honors aggregate settled days and daily rank includes players below the top 50', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  t.mock.method(Date, 'now', () => dailyTime);
  const session = await account(env, '我的账号');
  const me = env.sqlite.prepare('SELECT id FROM accounts').get().id;
  const query = env.sqlite.prepare(`
    INSERT INTO daily_attempts
      (day, user_id, nickname, avatar, board, score, started_at, expires_at, last_score_at)
    VALUES (?, ?, ?, '🐱', ?, ?, ?, ?, ?)
  `);
  const board = '1'.repeat(160);
  const write = (day, player, score, elapsed = 60_000, expires = null) => {
    const [date, hour = '12'] = day.split('T');
    const scheduledStart = Date.parse(`${date}T${hour}:00:00+08:00`);
    const start = expires === null ? scheduledStart : Math.min(scheduledStart, expires - 90_000);
    env.sqlite.prepare('INSERT OR IGNORE INTO daily_boards VALUES (?, ?)').run(day, board);
    query.run(day, player === '我' ? me : player, player, board, score, start, expires ?? start + 90_000, start + elapsed);
  };

  write('2026-12-19', '甲', 20);
  write('2026-12-19', '乙', 10);
  write('2026-12-19', '丙', 0);
  write('2026-12-20', '甲', 18, 40_000);
  write('2026-12-20', '乙', 18, 50_000);
  write('2026-12-21', '丙', 50);
  write('2026-12-23', '丙', 50);
  write('2026-12-23', '丁', 70, 60_000, dailyTime + 1000);
  const previous = dailyTime - 2_000;
  for (let i = 1; i <= 50; i++) write('2026-12-24T00', `玩家${i}`, i + 1, 1000, previous);
  write('2026-12-24T00', '我', 1, 2000, previous);
  write('2026-12-24', '重置前', 160, 1000, previous);
  write('2026-12-24', '重置前二', 159, 1000, previous);
  write('2026-12-24', '我', 33, 1000, previous);
  env.sqlite.prepare('INSERT INTO daily_reset_archive VALUES (?)').run('2026-12-24');

  const api = (path, cookie) => dailyApi(request(`/api/daily${path}`, cookie), env).then(response => response.json());
  const daily = await api('', session);
  assert.equal(daily.leaderboard.length, 50);
  assert.equal(daily.rankedCount, 51);
  assert.equal(daily.myRank.rank, 51);
  const next = await api('/ranks?round=2026-12-24T00&offset=50', session);
  assert.deepEqual(next.leaderboard, [daily.myRank]);
  assert.ok((await api('/ranks?round=2026-12-24T00&offset=-1', session)).error);
  assert.equal(daily.myRank.nickname, '我');
  assert.equal(Object.hasOwn(daily.myRank, 'user_id'), false);
  assert.deepEqual(daily.pastRounds[0], { roundId: '2026-12-24', reset: 1 });
  const archived = await api('?round=2026-12-24', session);
  assert.equal(archived.currentRoundId, '2026-12-24T00');
  assert.equal(archived.rankedCount, 3);
  assert.equal(archived.myRank.rank, 3);
  assert.equal(archived.myRank.score, 33);
  assert.equal(archived.leaderboard[0].nickname, '重置前');
  const old = await api('?round=2026-12-19', session);
  assert.equal(old.leaderboard[0].nickname, '甲');
  const { crowns, tails, regulars } = await api('/honors');
  assert.deepEqual(crowns.map(entry => [entry.nickname, entry.count]), [['甲', 2], ['重置前', 1]]);
  assert.deepEqual(tails.map(entry => [entry.nickname, entry.count]), [['乙', 2], ['我', 1]]);
  assert.equal(regulars.find(entry => entry.nickname === '丙').count, 1);
  assert.equal(regulars.find(entry => entry.nickname === '重置前').count, 1);
  t.mock.method(Date, 'now', () => Date.parse('2026-12-25T00:00:00+08:00'));
  const persisted = await api('/honors');
  assert.equal(persisted.crowns.find(entry => entry.nickname === '重置前').count, 1);
  assert.equal(persisted.regulars.find(entry => entry.nickname === '我').count, 1);
  assert.equal(env.sqlite.prepare("SELECT COUNT(*) AS n FROM daily_attempts WHERE day = '2026-12-24'").get().n, 3);
});

test('account registration, case-insensitive login and session logout', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  const user = await account(env, 'Test_Player', '🦊');
  const stored = env.sqlite.prepare('SELECT password_hash FROM accounts').get();
  assert.match(stored.password_hash, /^\$2[aby]\$10\$/);
  const duplicate = await accountApi(request('/api/account/register', null, { username: 'test_player', password }), env);
  assert.equal(duplicate.status, 409);
  const register = candidate => accountApi(request('/api/account/register', null, {
    username: '八位玩家', password: candidate
  }), env);
  assert.equal((await register('test-07')).status, 400);
  assert.equal((await register('test-008')).status, 200);
  const wrong = await accountApi(request('/api/account/login', null, { username: 'test_player', password: 'incorrect' }), env);
  assert.equal(wrong.status, 401);
  const login = await accountApi(request('/api/account/login', null, { username: 'test_player', password }), env);
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /Secure; HttpOnly; SameSite=Lax/);
  assert.deepEqual((await login.json()).account, { username: 'Test_Player', avatar: '🦊' });
  const state = async () => (await (await dailyApi(request('/api/daily', user), env)).json()).account;
  assert.equal((await state()).username, 'Test_Player');
  const foreign = new Request(`${origin}/api/account/logout`, { method: 'POST', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json', cookie: user }, body: '{}' });
  assert.equal((await accountApi(foreign, env)).status, 403);
  await accountApi(request('/api/account/logout', user, {}), env);
  assert.equal(await state(), null);
});

test('practice records replay moves, keep best scores, and roll over the daily record only', async t => {
  let now = dailyTime;
  t.mock.method(Date, 'now', () => now);
  const env = database();
  t.after(() => env.sqlite.close());
  const alice = await account(env, '练习一号');
  const bob = await account(env, '练习二号');
  const api = (path, cookie, body) => practiceApi(request(`/api/practice${path}`, cookie, body), env);
  const engine = globalThis.FruitBoxEngine;
  const seed = 12877;
  const planned = engine.createSolvableBoard(seed).solution;
  const moves = planned.slice(0, 3).map(({ selection: { top, right, bottom, left } }) => [top, right, bottom, left]);
  const score = count => planned.slice(0, count).reduce((total, move) => total + move.cellIds.length, 0);
  assert.equal((await api('/start', null, { seed })).status, 401);
  assert.equal((await api('/start', alice, { seed, username: '练习二号' })).status, 401);
  const a = await (await api('/start', alice, { seed, username: '练习一号' })).json();
  assert.equal((await api('/finish', bob, { id: a.id, moves })).status, 404);
  assert.equal((await api('/finish', alice, { id: a.id, moves: [[0, 1, 1, 0]] })).status, 400);
  const first = await (await api('/finish', alice, { id: a.id, moves, score: 160 })).json();
  assert.deepEqual(first.result, { id: a.id, score: score(3) });
  assert.equal(first.today.personal, score(3));
  assert.equal(first.today.myRank.rank, 1);
  assert.equal(first.today.leaderboard[0].score, score(3));
  assert.equal(first.today.global.username, '练习一号');
  const repeated = await (await api('/finish', alice, { id: a.id, moves: [] })).json();
  assert.deepEqual(repeated.result, first.result);
  assert.equal(repeated.history.personal, score(3));
  const b = await (await api('/start', alice, { seed })).json();
  const lower = await (await api('/finish', alice, { id: b.id, moves: moves.slice(0, 1) })).json();
  assert.deepEqual(lower.result, { id: b.id, score: score(1) });
  assert.equal(lower.today.personal, score(3));
  assert.equal((await (await api('', bob)).json()).today.personal, 0);
  now = Date.parse('2026-12-25T00:00:00+08:00');
  const next = await (await api('', alice)).json();
  assert.equal(next.today.global, null);
  assert.equal(next.today.personal, 0);
  assert.equal(next.history.personal, score(3));
  const another = await (await api('/start', alice, { seed })).json();
  await api('/finish', alice, { id: another.id, moves: moves.slice(0, 1) });
  const rival = await (await api('/start', bob, { seed })).json();
  const result = await (await api('/finish', bob, { id: rival.id, moves: moves.slice(0, 2) })).json();
  assert.equal(result.today.myRank.rank, 1);
  assert.equal(result.history.myRank.rank, 2);
  assert.deepEqual(result.history.leaderboard.map(row => [row.username, row.score]), [
    ['练习一号', score(3)], ['练习二号', score(2)]
  ]);
});

test('only assigned admins can edit players and reversibly exclude scores across boards', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  t.mock.method(Date, 'now', () => dailyTime);
  const root = await account(env, '管理员');
  const user = await account(env, '参赛者');
  const lookup = name => env.sqlite.prepare('SELECT id FROM accounts WHERE username = ?').get(name).id;
  const id = lookup('参赛者');
  const adminId = lookup('管理员');
  const api = (path, cookie, body) => adminApi(request('/api/admin/' + path, cookie, body), env);
  const update = body => api('update', root, { id, ...body });
  const daily = path => dailyApi(request('/api/daily' + path, user), env).then(r => r.json());
  const best = () => practiceApi(request('/api/practice', user), env).then(r => r.json());
  assert.equal((await api('players', root)).status, 403);
  env.sqlite.prepare('INSERT INTO game_admins VALUES (?)').run(adminId);
  assert.equal((await (await dailyApi(request('/api/daily', root), env)).json()).account.isAdmin, true);
  assert.equal((await api('players', null)).status, 403);
  assert.equal((await api('records?id=' + id, user)).status, 403);
  const day = '2026-12-23T12';
  const move = { action: 'daily', id, day, exclude: true };
  assert.equal((await api('update', user, move)).status, 403);
  assert.equal((await update({ id: adminId, action: 'player', exclude: true })).status, 403);
  const foreign = request('/api/admin/update', root, move);
  foreign.headers.set('origin', 'https://other.example');
  assert.equal((await adminApi(foreign, env)).status, 403);
  const list = await (await api('players?q=参赛', root)).json();
  assert.equal(list.players.length, 1);
  assert.equal(list.players[0].id, id);
  assert.ok(!JSON.stringify(list).includes('password'));
  const board = '5'.repeat(160);
  env.sqlite.prepare('INSERT INTO daily_boards VALUES (?, ?)').run(day, board);
  for (const [player, nick, points] of [[id, '参赛者', 30], ['other', '对手', 20]]) {
    env.sqlite.prepare("INSERT INTO daily_attempts (day,user_id,nickname,avatar,board,score,started_at,expires_at) VALUES (?,?,?,'🐱',?,?,?,?)")
      .run(day, player, nick, board, points, dailyTime - 100000, dailyTime - 10000);
  }
  env.sqlite.prepare("INSERT INTO practice_records (day,user_id,score,recorded_at) VALUES ('2026-12-24',?,60,?)").run(id, dailyTime);
  assert.equal((await (await api('records?id=' + id, root)).json()).records.length, 2);
  assert.equal((await update({ action:'profile', username:'管理员', avatar:'🐱' })).status, 409);
  assert.equal((await update({ action:'profile', username:'新玩家', avatar:'🐱' })).status, 200);
  const history = () => daily('?round=' + day);
  assert.equal((await history()).myRank.nickname, '新玩家');
  assert.equal((await daily('/honors')).crowns[0].nickname, '新玩家');
  await dailyApi(request('/api/daily/title', user, { title: '初出茅庐' }), env);
  assert.equal((await history()).myRank.title, '初出茅庐');
  assert.equal((await update(move)).status, 200);
  assert.equal((await daily('/personal')).account.title, null);
  assert.equal((await history()).myRank, null);
  assert.equal((await history()).attempt.score, 30);
  assert.equal((await daily('/honors')).crowns.length, 0);
  assert.equal((await daily('/honors')).regulars.length, 1);
  assert.equal((await best()).today.global.score, 60);
  assert.equal((await update({ ...move, exclude:false })).status, 200);
  assert.equal((await history()).myRank.rank, 1);
  assert.equal((await daily('/honors')).crowns.length, 1);
  assert.equal((await update({action:'practice',day:'2026-12-24',exclude:true})).status, 200);
  assert.equal((await best()).history.global, null);
  await update({action:'player',exclude:true});
  assert.equal((await history()).rankedCount, 1);
  await update({action:'player',exclude:false});
  assert.equal((await history()).rankedCount, 2);
  assert.equal((await best()).history.global, null);
  await update({action:'practice',day:'2026-12-24',exclude:false});
  assert.equal((await best()).history.global.score, 60);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS count FROM moderation_log').get().count, 7);
  const reset = { action: 'reset-password', username: '新玩家' };
  assert.equal((await api('update', user, { ...reset, id })).status, 403);
  assert.equal((await update({ ...reset, id: adminId })).status, 403);
  assert.equal((await update({ ...reset, username: '其他账号' })).status, 409);
  assert.equal((await update(reset)).status, 200);
  assert.equal((await daily('')).account, null);
  const login = (candidate, newPassword) => accountApi(request('/api/account/login', null, {
    username: reset.username, password: candidate, newPassword
  }), env);
  assert.equal((await login(password)).status, 401);
  const temporary = await login('abc00000');
  assert.equal(temporary.headers.get('set-cookie'), null);
  assert.deepEqual(await temporary.json(), { requiresNewPassword: true });
  assert.equal((await login('abc00000', 'abc00000')).status, 400);
  assert.equal((await login('abc00000', 'short')).status, 400);
  assert.equal((await login('abc00000', '密'.repeat(25))).status, 400);
  const chosen = crypto.randomUUID();
  const signedIn = await login('abc00000', chosen);
  assert.equal((await login('abc00000')).status, 401);
  assert.equal((await login(chosen)).status, 200);
  assert.equal(signedIn.status, 200);
  const fresh = signedIn.headers.get('set-cookie').split(';')[0];
  const practice = await (await practiceApi(request('/api/practice', fresh), env)).json();
  assert.equal(practice.history.personal, 60);
  const past = await (await dailyApi(request('/api/daily?round=' + day, fresh), env)).json();
  assert.equal(past.myRank.rank, 1);
  assert.equal(past.attempt.score, 30);
  const audit = env.sqlite.prepare('SELECT action,record_key FROM moderation_log ORDER BY id DESC LIMIT 1').get();
  assert.equal(audit.action, 'reset-password');
  assert.equal(audit.record_key, null);
  env.sqlite.exec('DELETE FROM game_admins');
  assert.equal((await api('players', root)).status, 403);
});

test('weak connection batches are atomic, retry-safe and bound to the original deadline', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = dailyTime;
  t.mock.method(Date, 'now', () => now);
  const cookie = await account(env, '重连玩家');
  const roundId = dailyWindow(now).roundId;
  const send = (path, body) => dailyApi(request('/api/daily/' + path, cookie, body), env);
  const { attempt } = await (await send('start', { roundId })).json();
  const { clearSelection, findAvailableMove } = globalThis.FruitBoxEngine;
  let board = decodeBoard(attempt.board);
  const selections = [];
  for (let i = 0; i < 3; i++) {
    const move = findAvailableMove(board);
    selections.push(move);
    board = clearSelection(board, move).board;
  }
  selections[2].breakCombo = true;
  const batch = { roundId, revision: 0, startedAt: attempt.startedAt, selections };
  now = attempt.startedAt + 500;
  assert.equal((await send('move', { ...batch, startedAt: now })).status, 409);
  const invalid = await (await send('move', { ...batch, selections: [selections[0], selections[0]] })).json();
  assert.equal(invalid.accepted, false);
  assert.equal(invalid.attempt.revision, 0);
  const saved = await (await send('move', batch)).json();
  assert.equal(saved.accepted, true);
  assert.equal(saved.attempt.revision, 3);
  assert.equal(saved.attempt.maxCombo, 2);
  assert.equal(saved.attempt.combo, 1);
  assert.equal(saved.attempt.score, board.filter(cell => !cell.active).length);
  const duplicate = await (await send('move', batch)).json();
  assert.equal(duplicate.accepted, false);
  assert.deepEqual(duplicate.attempt, saved.attempt);
  now = attempt.startedAt + 90000;
  const late = await (await send('move', { ...batch, revision: 3, selections: [findAvailableMove(board)] })).json();
  assert.equal(late.accepted, false);
  assert.equal(late.attempt.status, 'finished');
  assert.equal(late.attempt.score, saved.attempt.score);
});

test('weekly picks use Beijing dates, top five distinct days, ties, exclusions and history', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = Date.parse('2026-12-27T23:59:59+08:00');
  t.mock.method(Date, 'now', () => now);
  const session = await account(env, '周榜玩家');
  await account(env, '同分玩家');
  const [me, other] = env.sqlite.prepare('SELECT id FROM accounts ORDER BY rowid').all().map(row => row.id);
  function insert(round, id, score, expires = now - 1, excluded = 0) {
    env.sqlite.prepare('INSERT OR IGNORE INTO daily_boards VALUES (?, ?)').run(round, '');
    env.sqlite.prepare(`INSERT INTO daily_attempts
      (day, user_id, nickname, avatar, board, score, started_at, expires_at, max_combo, excluded)
      VALUES (?, ?, '玩家', '🐱', '', ?, ?, ?, 7, ?)`).run(round, id, score, expires - 90000, expires, excluded);
  }
  const get = (path, cookie = session) => dailyApi(request('/api/daily/' + path, cookie), env).then(r => r.json());
  insert('2026-12-20T12', me, 160);
  for (const id of [me, other]) {
    for (let day = 21; day <= 26; day++) insert('2026-12-' + day + 'T00', id, day);
  }
  insert('2026-12-26T12', me, 25);
  insert('2026-12-27T00', me, 140, now - 1, 1);
  insert('2026-12-27T12', me, 135, now + 2000);
  env.sqlite.prepare("INSERT INTO practice_records(day,user_id,score,recorded_at) VALUES ('2026-12-27',?,110,?)").run(me, now);
  const week = await get('weekly');
  assert.equal(week.week, '2026-12-21');
  assert.equal(week.mine.score, 120);
  assert.equal(week.report.rounds, 13);
  assert.equal(week.report.points, 307);
  assert.equal(week.report.awards.peak.value, 26);
  assert.equal(week.report.awards.peak.tied, 2);
  assert.equal(week.report.awards.days.value, 6);
  assert.equal(week.report.awards.gain.value, 5);
  assert.equal(week.report.awards.range.value, 5);
  assert.ok(!JSON.stringify(week.report).includes(me));
  assert.equal(Object.keys(week.mine.picks).length, 5);
  assert.deepEqual(week.leaderboard.map(row => row.rank), [1, 1]);
  assert.equal(week.leaderboard[1].score, 120);
  const publicWeek = await get('weekly', null);
  assert.equal(publicWeek.mine, null);
  assert.ok(publicWeek.leaderboard.every(row => !row.picks && !row.user_id));
  const personal = await get('personal');
  assert.equal(personal.daily.days, 7);
  assert.equal(personal.daily.rounds, 8);
  assert.equal(personal.daily.best, 160);
  assert.equal(personal.daily.combo, 7);
  assert.equal(personal.daily.average, 23.7);
  assert.equal(personal.practice.best, 110);
  assert.equal(personal.achievements.length, 12);
  assert.ok(personal.achievements.find(x => x.name === '风雨无阻').earned);
  assert.ok(personal.achievements.find(x => x.name === '完美主义者').earned);
  const equip = (title, cookie = session) => dailyApi(request('/api/daily/title', cookie, { title }), env);
  assert.equal((await equip('初出茅庐', null)).status, 401);
  assert.equal((await equip('行云流水')).status, 403);
  assert.equal((await equip('自定义')).status, 403);
  assert.equal((await equip('风雨无阻')).status, 200);
  assert.equal((await get('personal')).account.title, '风雨无阻');
  assert.equal((await get('weekly')).leaderboard.find(x => x.isMe).title, '风雨无阻');
  assert.equal((await get('honors')).regulars.find(x => x.title).title, '风雨无阻');
  assert.equal((await (await practiceApi(request('/api/practice', session), env)).json()).history.myRank.title, '风雨无阻');
  assert.equal((await equip(null)).status, 200);
  assert.equal((await get('personal')).account.title, null);
  assert.equal((await get('personal', null)).account, null);
  now += 1000;
  assert.equal((await get('weekly')).week, '2026-12-28');
  const previous = 'weekly?week=2026-12-21';
  assert.equal((await get(previous)).settled, false);
  now += 2000;
  const settled = await get(previous);
  assert.equal(settled.settled, true);
  assert.equal(settled.mine.score, 233);
  assert.equal(settled.mine.rank, 1);
  assert.equal(settled.report.awards.peak.value, 135);
  assert.equal(settled.report.awards.gain.value, 114);
  env.sqlite.prepare('UPDATE accounts SET unranked=1 WHERE id=?').run(me);
  env.DB.rankCache.invalidate(); // Direct fixture write bypasses adminApi.
  assert.equal((await get(previous)).total, 1);
  assert.equal((await get(previous)).report.rounds, 6);
  assert.equal((await get(previous)).mine, null);
});

test('weekly pursuit replaces today or the fifth day and breaks ties by peak', () => {
  const picks = { yesterday: 97, today: 90 };
  assert.deepEqual(weeklyGoal(picks, 'today', { rank: 1, score: 211, peak: 120 }, 160),
    { rank: 1, points: 115, total: 212 });
  assert.deepEqual(weeklyGoal(picks, 'today', { rank: 1, score: 211, peak: 112 }, 160),
    { rank: 1, points: 114, total: 211 });
  const full = { mon: 101, tue: 89, wed: 77, thu: 70, fri: 65 };
  assert.deepEqual(weeklyGoal(full, 'sat', { rank: 3, score: 415, peak: 101 }, 160),
    { rank: 3, points: 79, total: 416 });
  assert.deepEqual(weeklyGoal(full, 'sat', { rank: 1, score: 650, peak: 150 }, 160),
    { rank: null, points: 66, total: 403 });
  assert.equal(weeklyGoal({ today: 160 }, 'today', null, 160), null);
});

test('lobby shows live round, personal target and confirmed dead end, replay is only for finishers', async t => {
  let now = Date.parse('2026-12-25T13:00:00+08:00');
  t.mock.method(Date, 'now', () => now);
  const env = database();
  t.after(() => env.sqlite.close());
  const alice = await account(env, '追分选手');
  const bob = await account(env, '榜首选手');
  const { roundId } = dailyWindow(now);
  const api = (path, session, body) => dailyApi(request('/api/daily' + path, session, body), env).then(r => r.json());
  const board = globalThis.FruitBoxEngine.createSolvableBoard(1).board.map(cell => cell.value).join('');
  for (const [day, scores] of [['2026-12-24T12', [97, 91]], ['2026-12-25T00', [90, 120]]]) {
    env.sqlite.prepare('INSERT INTO daily_boards VALUES (?, ?)').run(day, board);
    for (const [index, score] of scores.entries()) {
      env.sqlite.prepare(`INSERT INTO daily_attempts (day, user_id, nickname, avatar, board, score, started_at, expires_at)
        SELECT ?, id, username, avatar, ?, ?, 1, 90001 FROM accounts WHERE username = ?`)
        .run(day, board, score, index ? '榜首选手' : '追分选手');
    }
  }
  const before = await api('/lobby', alice);
  assert.equal(before.status, 'available');
  assert.equal(before.week.rank, 2);
  assert.equal(before.week.goal.points, 115);
  assert.deepEqual(before.lastResult, { roundId: '2026-12-25T00', username: '追分选手', score: 90, rank: 2 });
  assert.equal((await api('', alice)).previousBest, 97);
  assert.deepEqual((await api('', bob)).opponents, [{ name: '追分选手', current: false, score: 97 }]);
  assert.equal((await api('/weekly', alice)).mine.goal.points, 115);
  assert.equal((await api('', alice)).goal.points, 115);
  assert.equal((await api('/lobby', null)).week, null);
  assert.equal((await api('?round=2026-12-24T12', alice)).replayBoard, board);
  env.sqlite.prepare('INSERT INTO daily_boards VALUES (?, ?)').run(roundId, board);
  const { attempt } = await api('/start', alice, { roundId });
  assert.equal((await api('', alice)).replayBoard, null);
  const active = await api('/lobby', alice);
  assert.equal(active.expiresAt, attempt.startedAt + 90000);
  assert.equal(active.status, 'playing');
  assert.equal(active.board, undefined);
  now += 3000;
  let cells = decodeBoard(attempt.board);
  let revision = 0;
  let last;
  const { clearSelection, findAvailableMove } = globalThis.FruitBoxEngine;
  while (true) {
    const selection = findAvailableMove(cells);
    if (!selection) break;
    assert.notEqual(last?.status, 'finished');
    const result = await api('/move', alice, { roundId, revision: revision++, selection });
    assert.ok(result.accepted);
    last = result.attempt;
    cells = clearSelection(cells, selection).board;
  }
  assert.equal(last.status, 'finished');
  assert.equal(last.score, 154);
  assert.equal(last.blocked, true);
  assert.deepEqual((await api('', bob)).opponents, [{ name: '追分选手', current: true, score: 154 }]);
  assert.equal((await api('', alice)).previousBest, 97);
  assert.equal((await api('', alice)).replayBoard, board);
  assert.equal((await api('', bob)).replayBoard, null);
  assert.equal((await api('', null)).replayBoard, null);
  const after = await api('/lobby', alice);
  assert.equal(after.status, 'finished');
  assert.equal(after.score, 154);
  assert.equal(after.rank, 1);
  assert.equal(after.week.rank, 1);
  assert.equal(after.week.score, 251);
  assert.equal((await api('/weekly', alice)).mine.goal, null);
  assert.equal((await api('/start', alice, { roundId })).attempt.score, 154);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM practice_records').get().n, 0);
});

test('only admins see aggregate activity, with Beijing day boundaries and unique active accounts', async t => {
  let now = dailyTime - 86400000;
  t.mock.method(Date, 'now', () => now);
  const env = database();
  t.after(() => env.sqlite.close());
  const admin = await account(env, '管理人员');
  const id = env.sqlite.prepare('SELECT id FROM accounts').get().id;
  env.sqlite.prepare('INSERT INTO game_admins VALUES (?)').run(id);
  const overview = session => adminApi(request('/api/admin/overview', session), env);
  const event = (session, kind) => dailyApi(request('/api/daily/activity', session, { kind }), env);
  await event(admin, 'card');
  now = dailyTime;
  const player = await account(env, '新人玩家');
  assert.equal((await overview(null)).status, 403);
  assert.equal((await overview(player)).status, 403);
  assert.equal((await event(null, 'card')).status, 401);
  assert.equal((await event(player, 'unknown')).status, 400);
  await event(player, 'card');
  await event(player, 'card');
  await event(player, 'report');
  for (const day of ['2026-12-23', '2026-12-24']) {
    env.sqlite.prepare('INSERT INTO practice_records (day,user_id,score,recorded_at) VALUES (?,?,90,?)').run(day,id,now);
  }
  env.sqlite.prepare("INSERT INTO daily_boards VALUES ('2026-12-24T00','')").run();
  env.sqlite.prepare(`
    INSERT INTO daily_attempts (day,user_id,nickname,avatar,board,score,started_at,expires_at)
    SELECT '2026-12-24T00',id,username,avatar,'',120,?,? FROM accounts
  `).run(now - 91000, now - 1000);
  const data = await (await overview(admin)).json();
  assert.deepEqual(data.accounts, { total: 2, joined: 1 });
  assert.deepEqual(data.events, { card: 2, report: 1 });
  assert.deepEqual(data.trend, { '2026-12-23': 1, '2026-12-24': 2 });
  assert.equal(data.active, 2);
  assert.equal(data.returning, 1);
  assert.equal(data.daily.morning, 2);
  assert.equal(data.daily.afternoon, 0);
  assert.equal(data.scores.expert, 2);
  assert.equal(data.scores.average, 120);
  assert.ok(!JSON.stringify(data).includes(id));
});

test('ranking queries are shared across viewers without sharing identity, picks or goals', async t => {
  let now = dailyTime;
  t.mock.method(Date, 'now', () => now);
  const env = database();
  t.after(() => env.sqlite.close());
  const alice = await account(env, '第一玩家');
  const bob = await account(env, '第二玩家');
  const round = '2026-12-23T12';
  env.sqlite.prepare('INSERT INTO daily_boards VALUES (?, ?)').run(round, '');
  env.sqlite.prepare(`
    INSERT INTO daily_attempts (day, user_id, nickname, avatar, board, score, started_at, expires_at)
    SELECT ?, id, username, avatar, '', CASE WHEN username = '第一玩家' THEN 120 ELSE 100 END, 0, 90000 FROM accounts
  `).run(round);
  env.sqlite.exec(`
    INSERT INTO practice_records (user_id, day, score, recorded_at)
    SELECT user_id, '2026-12-24', score, 0 FROM daily_attempts
  `);
  const queries = t.mock.method(env.DB, 'prepare');
  const count = fragment => queries.mock.calls.filter(c => c.arguments[0].includes(fragment)).length;
  async function view(cookie) {
    const read = async path => (await dailyApi(request('/api/daily' + path, cookie), env)).json();
    const day = await read('?round=' + round);
    const weekly = await read('/weekly');
    const honors = await read('/honors');
    const practice = await (await practiceApi(request('/api/practice', cookie), env)).json();
    for (const data of [day, weekly, honors, practice]) {
      assert.doesNotMatch(JSON.stringify(data), /"user_id"|"breakdown"/);
    }
    return { day, weekly, practice };
  }
  const [first, second, guest] = await Promise.all([alice, bob, null].map(view));
  for (const [index, viewer] of [first, second, guest].entries()) {
    const rank = [1, 2, undefined][index];
    for (const board of [viewer.day, viewer.weekly, viewer.practice.today, viewer.practice.history]) {
      assert.equal((board.myRank || board.mine)?.rank, rank);
      assert.equal(board.leaderboard.find(row => row.isMe)?.rank, rank);
    }
  }
  const summary = await (await practiceApi(request('/api/practice?view=summary', bob), env)).json();
  for (const period of ['today', 'history']) {
    const { leaderboard, ...expected } = second.practice[period];
    assert.equal(leaderboard.length, 2);
    assert.deepEqual(summary[period], expected);
  }
  assert.equal(first.weekly.mine.picks['2026-12-23'], '120');
  assert.equal(second.weekly.mine.picks['2026-12-23'], '100');
  assert.equal(second.weekly.mine.goal.rank, 1);
  assert.equal(first.weekly.mine.goal.rank, null);
  assert.equal(guest.weekly.mine, null);
  assert.equal(guest.day.replayBoard, null);
  assert.equal(count('WITH results AS'), 1);
  assert.equal(count('WITH eligible AS'), 1);
  assert.equal(count('WITH scores AS'), 2);
  assert.equal(count('WITH days AS'), 1);
  assert.equal(count('SUM(score) AS points'), 1);
  now += 30000;
  await view(null);
  assert.equal(count('WITH days AS'), 2);
  assert.equal(count('SUM(score) AS points'), 1);
  now += 30000;
  await view(null);
  assert.equal(count('SUM(score) AS points'), 2);
});

test('personal playback requires ownership and a finish, champion film waits for all timers', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = Date.parse('2026-12-24T11:59:00+08:00');
  t.mock.method(Date, 'now', () => now);
  const alice = await account(env, '录像甲');
  const bob = await account(env, '录像乙');
  const { roundId } = dailyWindow(now);
  const api = (path, session, body) => dailyApi(request('/api/daily' + path, session, body), env);
  const film = '/playback?round=' + roundId;
  const publicFilm = film + '&view=champion';
  const { attempt } = await (await api('/start', alice, { roundId })).json();
  const { clearSelection, findAvailableMove } = globalThis.FruitBoxEngine;
  let cells = decodeBoard(attempt.board);
  const selections = [];
  for (let i = 0; i < 3; i++) {
    const sel = findAvailableMove(cells);
    selections.push(sel);
    cells = clearSelection(cells, sel).board;
  }
  now += 3500;
  const packet = { roundId, revision: 0, selections };
  const saved = await (await api('/move', alice, packet)).json();
  assert.ok(saved.accepted);
  assert.equal((await (await api('/move', alice, packet)).json()).accepted, false);
  assert.equal((await api(film, null)).status, 401);
  assert.equal((await api(film, alice)).status, 404);
  assert.equal((await api(publicFilm, null)).status, 403);
  now += 50000;
  const other = await (await api('/start', bob, { roundId })).json();
  assert.deepEqual((await (await api('', bob)).json()).opponents, []);
  now = attempt.startedAt + 90000;
  assert.equal((await (await api('/lobby', alice)).json()).lastResult, null);
  const mine = await (await api(film, alice)).json();
  assert.equal(mine.moves.length, 3);
  assert.equal(mine.score, saved.attempt.score);
  assert.equal(mine.board, attempt.board);
  assert.equal((await api(film, bob)).status, 404);
  assert.equal((await api(publicFilm, bob)).status, 403);
  now = other.attempt.startedAt + 90000;
  const winner = await (await api(publicFilm, null)).json();
  assert.deepEqual(winner, mine);
  assert.deepEqual((await (await api('/lobby', alice)).json()).lastResult,
    { roundId, username: '录像甲', score: mine.score, rank: 1 });
  assert.equal((await (await api('/lobby', null)).json()).lastResult, null);
  const next = await (await api('', alice)).json();
  assert.equal(next.previousBest, mine.score);
  assert.deepEqual(next.pace.at(-1), [mine.moves.at(-1)[4], mine.score]);
  assert.deepEqual((await (await api('', null)).json()).pace, []);
  assert.equal((await api('/opponents?q=录像甲', null)).status, 401);
  assert.deepEqual((await (await api('/opponents?q=甲', bob)).json()).opponents,
    [{ name: '录像甲', score: mine.score, current: false }]);
  assert.deepEqual((await (await api('/opponents?q=乙', bob)).json()).opponents, []);
  assert.deepEqual((await (await api('', bob)).json()).opponents,
    [{ name: '录像甲', score: mine.score, current: false }]);
  assert.deepEqual((await (await api('', null)).json()).opponents, []);
  const past = await (await api('?round=' + roundId, null)).json();
  assert.equal(past.canWatch, true);
  assert.equal(past.canReview, false);
  const card = await (await api('/profile?name=录像甲', bob)).json();
  assert.equal(card.best, mine.score);
  assert.equal(card.versus.losses, 1);
  assert.ok(!('id' in card || 'board' in card));
  // A partially recorded round still counts for rankings, but cannot be replayed.
  env.sqlite.exec("UPDATE daily_attempts SET replay=json_remove(replay, '$[1]') WHERE nickname='录像甲'");
  const partial = await (await api('?round=' + roundId, alice)).json();
  assert.equal(partial.canWatch, false);
  assert.equal(partial.canReview, false);
  assert.equal(partial.myRank.rank, 1);
  assert.equal((await api(publicFilm, null)).status, 404);
  assert.equal((await api(film, alice)).status, 404);
  env.sqlite.prepare("UPDATE daily_attempts SET replay=?, excluded=1 WHERE nickname='录像甲'").run(JSON.stringify(mine.moves));
  env.DB.rankCache.invalidate(); // Direct fixture write bypasses adminApi.
  assert.equal((await api(publicFilm, null)).status, 404);
  assert.equal((await api('/profile?name=录像甲', bob)).status, 404);
  assert.deepEqual((await (await api('/opponents?q=甲', bob)).json()).opponents, []);
  assert.deepEqual((await (await api('', bob)).json()).opponents, []);
});

test('special puzzle uses a shared board, validates moves and rolls over independently on Monday', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = Date.parse('2026-12-27T23:59:58+08:00');
  t.mock.method(Date, 'now', () => now);
  const username = '特别挑战';
  const alice = await account(env, username);
  const api = (cookie, body) => dailyApi(request('/api/daily/special', cookie, body), env);
  const puzzle = await (await api(null)).json();
  assert.equal(puzzle.week, '2026-12-21');
  assert.equal((await (await api(alice)).json()).board, puzzle.board);
  const moves = [];
  let cells = decodeBoard(puzzle.board);
  const { findAvailableMove, clearSelection } = globalThis.FruitBoxEngine;
  while (moves.length < 25) {
    const sel = findAvailableMove(cells);
    if (!sel) break;
    cells = clearSelection(cells, sel).board;
    moves.push([sel.top, sel.right, sel.bottom, sel.left]);
  }
  const body = { username, week: puzzle.week, moves, score: 9999 };
  assert.equal((await api(null, body)).status, 401);
  assert.equal((await api(alice, { ...body, username: '别的玩家' })).status, 401);
  for (const invalid of [[], [moves[0]], [[1,1,1,1]], [...moves, moves[0]], [moves[0], moves[0]]]) {
    assert.equal((await api(alice, { ...body, moves: invalid })).status, 400);
  }
  const result = await (await api(alice, body)).json();
  assert.equal(result.result, cells.filter(cell => !cell.active).length);
  assert.equal(result.myRank.rank, 1);
  assert.deepEqual(result.bestMoves, moves);
  assert.deepEqual((await (await api(alice)).json()).bestMoves, moves);
  assert.equal((await (await api(await account(env, '其他选手'))).json()).bestMoves, null);
  env.sqlite.exec('UPDATE special_scores SET moves=NULL');
  assert.deepEqual((await (await api(alice, body)).json()).bestMoves, moves);
  const guest = await (await api(null)).json();
  assert.equal(guest.bestMoves, null);
  assert.equal(guest.myRank, null);
  assert.equal(guest.leaderboard[0].score, result.result);
  assert.equal(guest.leaderboard[0].isMe, 0);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM practice_records').get().n, 0);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM daily_attempts').get().n, 0);
  now += 2000;
  assert.equal((await api(alice, body)).status, 409);
  const next = await (await api(alice)).json();
  assert.equal(next.total, 0);
  assert.equal(next.week, '2026-12-28');
  assert.notEqual(next.board, puzzle.board);
  assert.deepEqual(next.weeks, [puzzle.week]);
  const history = (week, body) => dailyApi(request('/api/daily/special?week=' + week, alice, body), env);
  const old = await (await history(puzzle.week)).json();
  assert.equal(old.myRank.score, result.result);
  assert.deepEqual(old.bestMoves, moves);
  const practice = await (await history(puzzle.week + '&play=1')).json();
  assert.equal(practice.board, puzzle.board);
  assert.equal(old.currentWeek, next.week);
  assert.equal(old.board, null);
  assert.equal((await history(puzzle.week, body)).status, 409);
  assert.equal((await history('2030-01-01')).status, 404);
  assert.equal(env.sqlite.prepare('SELECT count(*) AS n FROM special_boards').get().n, 2);
});

test('round and puzzle archives page without duplicates and support direct older links', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  t.mock.method(Date, 'now', () => dailyTime);
  const api = path => dailyApi(request('/api/daily' + path), env).then(r => r.json());
  const board = '1'.repeat(160);
  for (let n = 1; n <= 14; n++) {
    const date = new Date(Date.UTC(2026, 11, 21 - n * 7)).toISOString().slice(0, 10);
    const day = date + 'T00';
    env.sqlite.prepare('INSERT INTO daily_boards VALUES (?,?)').run(day, board);
    env.sqlite.prepare('INSERT INTO special_boards VALUES (?,?)').run(date, board);
    env.sqlite.prepare(`INSERT INTO daily_attempts
      (day,user_id,nickname,avatar,board,score,started_at,expires_at)
      VALUES (?, 'viewer', '小王', '🐱', ?, 1, 0, 90000)`).run(day, board);
  }
  const daily = await api('');
  assert.equal(daily.pastRounds.length, 12);
  const past = await api('/archive?before=' + daily.before);
  assert.equal(past.before, null);
  assert.equal(new Set([...daily.pastRounds, ...past.pastRounds].map(r => r.roundId)).size, 14);
  const last = past.pastRounds.at(-1).roundId;
  assert.equal((await api('?round=' + last)).roundId, last);
  const weekly = await api('/special');
  assert.equal(weekly.weeks.length, 12);
  const more = await api('/special?before=' + weekly.before);
  assert.equal(more.before, null);
  assert.equal(new Set([...weekly.weeks, ...more.weeks]).size, 14);
  const old = await api('/special?week=' + more.weeks.at(-1));
  assert.equal(old.week, more.weeks.at(-1));
  assert.equal(old.board, null);
});

test('weekly optimum is public but its verified steps stay private until Beijing Monday', async t => {
  const { weeklyJob } = await import('../server/special.mjs');
  const env = database();
  t.after(() => env.sqlite.close());
  let now = Date.parse('2026-12-27T23:59:59.999+08:00');
  t.mock.method(Date, 'now', () => now);
  const job = data => weeklyJob(env.DB, beijingDay(now), now, data ? 'POST' : 'GET', data);
  const api = path => dailyApi(request('/api/daily/special' + path), env);
  const week = '2026-12-21', next = '2026-12-28';
  const moves = Array.from({ length: 25 }, (_, i) =>
    [Math.floor(i / 5), (i % 5 + 1) * 2, Math.floor(i / 5) + 1, (i % 5) * 2]);
  const ready = { week, board: '55'.repeat(80), moves, score: 50, excludedFrom: 51 };
  assert.equal((await (await job()).json()).tasks.length, 2);
  assert.equal((await job({ ...ready, score: 51, excludedFrom: 52 })).status, 400);
  assert.equal((await job({ ...ready, moves: moves.slice(1) })).status, 400);
  assert.equal((await job({ ...ready, week: '2027-01-04' })).status, 400);
  assert.equal((await job(ready)).status, 200);
  assert.equal((await job(ready)).status, 409);
  assert.equal((await job({ ...ready, board: '19'.repeat(80) })).status, 409);
  assert.equal((await job({ ...ready, week: next, board: '19'.repeat(80) })).status, 200);
  assert.deepEqual((await (await job()).json()).tasks, []);
  for (const path of ['', '?week=' + week + '&offset=50', '?before=' + next]) {
    const data = await (await api(path)).json();
    assert.equal(data.optimum, 50);
    assert.deepEqual(data.weeks, []);
    assert.equal(data.moves, undefined);
    assert.equal(data.total, 0);
  }
  assert.equal((await api('?week=' + next)).status, 404);
  for (const id of [week, next, 'invalid', '']) assert.equal((await api('/replay?week=' + id)).status, 403);
  now++;
  const current = await (await api('')).json();
  assert.equal(current.week, next);
  assert.equal(current.optimum, 50);
  assert.equal(current.board, '19'.repeat(80));
  assert.deepEqual(current.weeks, [week]);
  assert.equal((await api('/replay?week=' + next)).status, 403);
  const film = await api('/replay?week=' + week);
  assert.equal(film.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await film.json(), { week, board: ready.board, score: 50, moves });
  assert.equal((await (await api('?week=' + week)).json()).board, null);
  assert.equal((await api('/replay?week=2026-12-14')).status, 404);
});

test('anonymous daily entries keep ownership, mask all public views and lock the choice per round', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = dailyTime;
  t.mock.method(Date, 'now', () => now);
  const alice = await account(env, '隐身选手', '🐼');
  const bob = await account(env, '普通选手');
  const id = env.sqlite.prepare("SELECT id FROM accounts WHERE username='隐身选手'").get().id;
  env.sqlite.prepare("UPDATE player_profiles SET title='隐藏称号' WHERE user_id=?").run(id);
  const api = (path, session, body) => dailyApi(request('/api/daily' + path, session, body), env);
  const read = (path, session, body) => api(path, session, body).then(async response => {
    assert.equal(response.status, 200, path);
    return response.json();
  });
  const privateView = data => {
    const text = JSON.stringify(data);
    assert.doesNotMatch(text, /隐身选手|新昵称|🐼|隐藏称号|user_id/);
    assert.ok(!text.includes(id));
  };
  const { roundId, nextAt } = dailyWindow(now);
  assert.equal((await api('/start', alice, { roundId, anonymous: 'true' })).status, 400);
  assert.equal((await api('/start', alice, { roundId, username: '普通选手' })).status, 409);
  const { attempt } = await read('/start', alice, { roundId, anonymous: true });
  assert.equal(attempt.anonymous, true);
  assert.deepEqual((await read('/start', alice, { roundId, anonymous: false })).attempt, attempt);
  const other = (await read('/start', bob, { roundId })).attempt;
  assert.equal(other.anonymous, false);
  const { findAvailableMove, clearSelection } = globalThis.FruitBoxEngine;
  const cells = decodeBoard(attempt.board);
  const first = findAvailableMove(cells);
  const second = findAvailableMove(clearSelection(cells, first).board);
  now = attempt.startedAt + 500;
  const saved = await read('/move', alice, { roundId, revision: 0, selections: [first, second], anonymous: false });
  assert.equal(saved.attempt.anonymous, true);
  await read('/move', bob, { roundId, revision: 0, selection: first });
  now = attempt.startedAt + 90000;
  const mine = await read('', alice);
  assert.equal(mine.myRank.isMe, 1);
  assert.equal(mine.myRank.rank, 1);
  assert.equal(mine.attempt.score, saved.attempt.score);
  assert.equal((await read('/personal', alice)).daily.recent[0].anonymous, true);
  assert.equal((await read('/weekly', alice)).mine.score, mine.attempt.score);
  for (const view of [await read('', bob), await read('/ranks?round=' + roundId), await read('/weekly')]) {
    privateView(view);
    const top = view.leaderboard[0];
    assert.equal(top.nickname, '匿名玩家');
    assert.equal(top.avatar, '🎭');
    assert.equal(top.title, null);
    assert.equal(top.anonymous, true);
    assert.equal(top.isMe, 0);
    assert.equal(view.leaderboard[1].nickname, '普通选手');
  }
  assert.equal((await read('/weekly')).report.awards.peak.nickname, '匿名玩家');
  assert.deepEqual((await read('/opponents?q=隐身选手', bob)).opponents, []);
  assert.equal((await api('/profile?name=隐身选手', bob)).status, 404);
  assert.equal((await read('/profile?name=普通选手', alice)).versus.total, 0);
  now = nextAt;
  const honors = await read('/honors');
  privateView(honors);
  assert.equal(honors.crowns.length, 0);
  assert.equal(honors.tails[0].nickname, '普通选手');
  assert.equal(honors.regulars.length, 1);
  assert.equal((await read('/personal', alice)).daily.wins, 1);
  assert.equal((await read('/playback?view=champion&round=' + roundId)).name, '匿名玩家');
  assert.deepEqual((await read('/opponents?target=隐身选手', bob)).opponents, []);
  const afternoon = (await read('/start', alice, { roundId: dailyWindow(now).roundId })).attempt;
  assert.equal(afternoon.anonymous, false);
  now = afternoon.startedAt + 100;
  await read('/move', alice, { roundId: afternoon.roundId, revision: 0, selection: findAvailableMove(decodeBoard(afternoon.board)) });
  now += 90000;
  assert.equal((await read('')).leaderboard[0].nickname, '隐身选手');
  assert.equal((await read('/profile?name=隐身选手', bob)).rounds, 1);
  privateView(await read('/weekly'));
  env.sqlite.exec("INSERT INTO game_admins SELECT id FROM accounts WHERE username='普通选手'");
  const edit = { action: 'profile', id, username: '新昵称', avatar: '🐻' };
  assert.equal((await adminApi(request('/api/admin/update', bob, edit), env)).status, 200);
  assert.equal((await read('')).leaderboard[0].nickname, '新昵称');
  privateView(await read('?round=' + roundId));
  privateView(await read('/weekly'));
  assert.equal(env.sqlite.prepare('SELECT nickname FROM daily_attempts WHERE day=? AND user_id=?').get(roundId, id).nickname, '匿名玩家');
});

test('weekly boards have attainable exact bounds, and only an unplayed future draft can be upgraded', async t => {
  const { weeklyCandidate } = await import('../server/weekly-board.mjs');
  const { weeklyJob, scoreSpecial } = await import('../server/special.mjs');
  const env = database();
  t.after(() => env.sqlite.close());
  let candidate;
  for (let seed = 1; seed <= 50; seed++) {
    candidate = weeklyCandidate(globalThis.FruitBoxEngine.createSeededRandom(seed));
    const { board, moves, score } = candidate;
    assert.ok(score >= 124 && score <= 126);
    assert.equal(scoreSpecial(board, moves), score);
    const cheapest = [...board].map(Number).sort((a,b) => a-b);
    assert.ok(cheapest.slice(0, score + 1).reduce((a,b) => a+b) > 250);
  }
  const week = '2026-12-28';
  const job = data => weeklyJob(env.DB, '2026-12-24', dailyTime, data ? 'POST' : 'GET', data);
  env.sqlite.prepare('INSERT INTO special_boards VALUES (?,?)').run(week, '5'.repeat(160));
  env.sqlite.prepare("INSERT INTO special_optima VALUES (?,50,'[]',0)").run(week);
  assert.equal((await (await job()).json()).refresh, week);
  const body = { week, refresh: true, ...candidate, excludedFrom: candidate.score + 1 };
  assert.equal((await job({ ...body, week: '2026-12-21' })).status, 409);
  assert.equal((await job(body)).status, 200);
  assert.equal((await job(body)).status, 409);
  assert.equal((await (await job()).json()).refresh, undefined);
  assert.equal(env.sqlite.prepare('SELECT board FROM special_boards').get().board, candidate.board);
  assert.equal(env.sqlite.prepare('SELECT score FROM special_optima').get().score, candidate.score);
});

test('monthly seasons count best fifteen days, hide anonymous awards and wait for cross-month games', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  let now = Date.parse('2026-12-31T23:59:40+08:00');
  t.mock.method(Date, 'now', () => now);
  const player = await account(env, '冠军选手');
  const hidden = await account(env, '隐秘赢家', '🐼');
  const read = (path, session) => dailyApi(request('/api/daily/' + path, session), env).then(r => r.json());
  function insert(day, name, score, anonymous = 0, expires = 90000) {
    env.sqlite.prepare('INSERT OR IGNORE INTO daily_boards VALUES (?,?)').run(day, '5'.repeat(160));
    env.sqlite.prepare(`INSERT INTO daily_attempts(day,user_id,nickname,avatar,anonymous,board,score,started_at,expires_at)
      SELECT ?,id,username,avatar,?,'',?,?,? FROM accounts WHERE username=?`).run(day, anonymous, score, expires - 90000, expires, name);
  }
  for (const name of ['冠军选手','隐秘赢家']) {
    for (let i=1; i<=16; i++) insert('2026-12-' + String(i).padStart(2,'0') + 'T00', name, 100 + i);
    insert('2026-12-16T12', name, 3, Number(name === '隐秘赢家'));
  }
  insert('2026-12-31T12', '冠军选手', 50, 0, now + 60000);
  const current = await read('season', player);
  assert.equal(current.leaderboard[0].days, 15);
  assert.equal(current.mine.score, 15 * 109);
  assert.equal(Object.keys(current.mine.picks).length, 15);
  assert.equal(current.mine.picks['2026-12-01'], undefined);
  assert.deepEqual(current.leaderboard.map(r => r.rank), [1,1]);
  assert.equal(current.report.rounds, 34);
  assert.doesNotMatch(JSON.stringify(current), /隐秘赢家|🐼|user_id|breakdown/);
  now += 30000;
  const archive = 'season?month=2026-12-01';
  assert.equal((await read(archive)).settled, false);
  assert.equal((await read('growth', player)).champion, false);
  now += 30000;
  insert('2027-01-01T00', '冠军选手', 80);
  insert('2027-01-01T00', '隐秘赢家', 75);
  const old = await read(archive);
  assert.equal(old.settled, true);
  assert.equal(old.report.rounds, 35);
  assert.equal((await read('growth', hidden)).champion, true);
  const january = await read('season');
  assert.equal(january.leaderboard[0].seasonTitle, '月度冠军');
  assert.equal(january.leaderboard[1].seasonTitle, undefined);
  assert.equal((await read('ranks?round=2027-01-01T00')).leaderboard[0].seasonTitle, '月度冠军');
  now = Date.parse('2027-03-01T00:00:01+08:00');
  const login = await accountApi(request('/api/account/login', null, { username: '冠军选手', password }), env);
  assert.equal((await read('growth', login.headers.get('set-cookie').split(';')[0])).champion, false);
  assert.equal((await read(archive)).mine, null);
});

test('growth uses completed games, counts holes once and keeps personal stats private', async t => {
  const env = database();
  t.after(() => env.sqlite.close());
  t.mock.method(Date, 'now', () => dailyTime);
  const user = await account(env, '进步选手');
  const read = session => dailyApi(request('/api/daily/growth', session), env);
  assert.equal((await read()).status, 401);
  assert.equal((await (await read(user)).json()).speed, null);
  for (const [day, score, replay] of [
    ['2026-12-22T00',120,[]], ['2026-12-23T12',6,[[0,3,1,1,29999],[0,4,1,0,30000],[1,2,2,0,60000]]]
  ]) {
    env.sqlite.prepare('INSERT INTO daily_boards VALUES (?,?)').run(day,'5'.repeat(160));
    env.sqlite.prepare(`INSERT INTO daily_attempts(day,user_id,nickname,avatar,anonymous,board,score,started_at,expires_at,replay,revision)
      SELECT ?,id,username,avatar,1,'',?,0,90000,?,? FROM accounts`).run(day, score, JSON.stringify(replay), replay.length);
  }
  const data = await (await read(user)).json();
  assert.equal(data.streak, 2);
  assert.equal(data.bestRank, 1);
  assert.equal(data.speed, 0.7);
  assert.deepEqual(data.segments, [2,2,2]);
  assert.equal(data.samples, 1);
  assert.equal(data.centuries, 1);
  assert.equal(data.milestones[1].date,'2026-12-22');
  assert.equal(data.milestones[2].date,null);
});
