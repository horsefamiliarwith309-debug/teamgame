import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { beijingDay, dailyApi, decodeBoard } from '../server/daily.mjs';
import { accountApi } from '../server/account.mjs';

const origin = 'https://game.example';
const sql = await readFile(new URL('../drizzle/0000_daily_challenges.sql', import.meta.url), 'utf8');
const dailyTime = Date.parse('2026-12-24T08:00:00+08:00');
const password = 'Sample-test-password-39';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(sql);
  const DB = { async batch(queries) { return Promise.all(queries.map(query => query.run())); }, prepare(query) {
    const statement = sqlite.prepare(query);
    return { bind(...values) { return {
      first: async () => statement.get(...values) ?? null,
      all: async () => ({ results: statement.all(...values) }),
      run: async () => statement.run(...values)
    }; } };
  } };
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
  const start = { day: '2026-12-24' };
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

  now += 1000;
  const selection = globalThis.FruitBoxEngine.findAvailableMove(decodeBoard(started.attempt.board));
  const move = { day: start.day, revision: 0, selection };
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

  now = dailyTime + 89_999;
  const lastMillisecond = await (await api('', alice)).json();
  assert.equal(lastMillisecond.attempt.status, 'playing');
  assert.equal(lastMillisecond.attempt.remainingMs, 1);
  now++;
  const finished = await (await api('', alice)).json();
  assert.equal(finished.attempt.status, 'finished');
  assert.equal(finished.attempt.board, null);
  assert.equal(finished.leaderboard[0].nickname, '玩家一');
  assert.equal(finished.leaderboard[0].avatar, '🐼');
  assert.equal(finished.leaderboard[0].score, saved.score);
  assert.equal(finished.leaderboard[0].elapsedMs, 1000);
  assert.equal((await (await api('/start', sameAlice, start)).json()).attempt.status, 'finished');
  assert.equal((await (await api('/move', alice, { ...move, revision: 1 })).json()).accepted, false);

  now = Date.parse('2026-12-25T00:00:00+08:00');
  const next = await (await api('', alice)).json();
  assert.equal(next.day, '2026-12-25');
  assert.equal(next.attempt, null);
  assert.deepEqual(next.leaderboard, []);
  assert.equal((await api('/start', alice, start)).status, 409);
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
