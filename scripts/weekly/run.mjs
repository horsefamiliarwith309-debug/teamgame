// Trusted scheduled runner. Never log boards, solution steps, credentials or HTTP bodies.
import { weeklyCandidate } from '../../server/weekly-board.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scoreSpecial, moveLimit } from '../../server/special.mjs';

const endpoint = new URL('/internal/weekly-optimum', process.env.GAME_ORIGIN);
if (endpoint.protocol !== 'https:' && endpoint.hostname !== '127.0.0.1') throw Error('HTTPS required');
const key = process.env.WEEKLY_SOLVER_KEY;
if (!key) throw Error('Missing job credential');
const solver = fileURLToPath(new URL('./solve.py', import.meta.url));

async function request(result) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch(endpoint, {
      method: result ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(30000),
      body: result ? JSON.stringify(result) : undefined
    }).catch(() => null);
    if (response?.ok) return response.json();
    if (response && response.status < 500) throw Error('Job rejected, HTTP ' + response.status);
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 5000));
  }
  throw Error('Game unavailable');
}

const { tasks, limit, current, refresh } = await request();
if (refresh) tasks.unshift({ week: refresh, refresh: true });
if (limit !== moveLimit) throw Error('Scoring rules have changed');
console.log('Pending weekly puzzles:', tasks.length);
for (const task of tasks) {
  try {
    // A future board remains private until solver and server have verified it.
    // Never replace an existing puzzle, even if solving it takes longer.
    if (!task.board) {
      const { board, score, moves } = weeklyCandidate();
      if (scoreSpecial(board, moves) !== score) throw Error('Invalid generated solution');
      await request({ week: task.week, refresh: task.refresh, board, moves, score, excludedFrom: score + 1 });
      console.log('Generated and verified', task.week);
      continue;
    }
    const board = task.board;
    const child = spawnSync('python3', [solver, process.argv[2]], {
      input: board, encoding: 'utf8', env: { PATH: process.env.PATH },
      timeout: (task.week === current ? 3600 : 1800) * 1000, killSignal: 'SIGKILL'
    });
    if (child.status !== 0) throw Error(child.error?.code ?? 'Solver did not finish');
    const { score, moves, excludedFrom } = JSON.parse(child.stdout);
    if (excludedFrom !== score + 1 || scoreSpecial(board, moves) !== score) throw Error('Invalid solution');
    await request({ week: task.week, board, moves, score, excludedFrom });
    console.log('Verified and saved', task.week);
  } catch (error) {
    console.error('Weekly job failed', task.week, error instanceof SyntaxError ? 'Invalid response' : error.message);
    process.exitCode = 1;
  }
}
