import { publicIdentity } from './identity.mjs';
import { cached } from './rank-cache.mjs';

// Round keys begin with the Beijing calendar date, including legacy archives.
const DAY = 86400000;
function shift(day, offset) {
  return new Date(Date.parse(day) + offset * DAY).toISOString().slice(0, 10);
}

export function monday(day) {
  return shift(day, -((new Date(day).getUTCDay() + 6) % 7));
}

// Only the best five days matter. Improving today either replaces today's
// previous best, replaces the fifth day, or fills an empty slot.
export function weeklyGoal(picks, today, rival, limit) {
  const others = Object.entries(picks).filter(([day]) => day !== today)
    .map(([, score]) => Number(score)).sort((a, b) => b - a);
  const floor = Math.max(1, Number(picks[today] ?? 0), others[4] ?? 0);
  const base = others.slice(0, 4).reduce((sum, score) => sum + score, 0);
  if (rival) {
    for (let points = floor + 1; points <= limit; points++) {
      const total = base + points;
      if (total > rival.score || (total === rival.score && Math.max(points, others[0] ?? 0) > rival.peak)) {
        return { points, rank: rival.rank, total };
      }
    }
  }
  return floor < limit ? { points: floor + 1, rank: null, total: base + floor + 1 } : null;
}

export async function weekly(db, account, today, now, requested, summaryOnly = false, offset = 0) {
  const current = monday(today);
  const { results } = summaryOnly ? { results: [] } : await cached(db, 'daily:weeks:' + current, now, 60000, async () => db.prepare(`
    SELECT DISTINCT date(substr(day,1,10), '-6 days', 'weekday 1') AS week
    FROM daily_boards WHERE day < ? ORDER BY week DESC
  `).bind(current).all());
  const weeks = [current, ...results.map(row => row.week)];
  const week = weeks.includes(requested) ? requested : current;
  const end = shift(week, 7);
  const { results: rows } = await cached(db, 'daily:week:' + week, now, 30000, async () => db.prepare(`
    WITH days AS (
      SELECT user_id, substr(day,1,10) AS date, MAX(score) AS best, MAX(anonymous) AS hidden
      FROM daily_attempts WHERE day >= ? AND day < ? AND score > 0 AND excluded = 0
        AND (finished_at IS NOT NULL OR expires_at <= ?)
      GROUP BY user_id, substr(day,1,10)
    ), picks AS (
      SELECT *, MAX(hidden) OVER (PARTITION BY user_id) AS private_week,
        ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY best DESC, date) AS pick FROM days
    ), totals AS (
      SELECT user_id, MAX(private_week) AS anonymous, SUM(best) AS score, COUNT(*) AS days, MAX(best) AS peak,
        GROUP_CONCAT(date || '=' || best) AS breakdown
      FROM picks WHERE pick <= 5 GROUP BY user_id
    ), ranked AS (
      SELECT username AS nickname, avatar, anonymous, user_id, score, days, peak, breakdown,
        RANK() OVER (ORDER BY score DESC, peak DESC) AS rank, COUNT(*) OVER () AS total,
        ROW_NUMBER() OVER (ORDER BY score DESC, peak DESC, user_id) AS place
      FROM totals JOIN accounts ON accounts.id = user_id WHERE unranked = 0
    )
    SELECT (SELECT title FROM player_profiles WHERE user_id = ranked.user_id) AS title,
      nickname, avatar, anonymous, score, days, rank, total, user_id, peak, breakdown
    FROM ranked ORDER BY place
  `).bind(week, end, now).all());
  const mine = account && rows.find(row => row.user_id === account.id);
  const picks = mine ? Object.fromEntries(mine.breakdown.split(',').map(pair => pair.split('='))) : {};
  // RANK() is the first position in a tie. The preceding row is the next higher score group.
  const rival = mine?.rank > 1 ? rows[mine.rank - 2] : null;
  const { BOARD_COLUMNS, BOARD_ROWS } = globalThis.FruitBoxEngine;
  const goal = mine && week === current ? weeklyGoal(picks, today, rival, BOARD_COLUMNS * BOARD_ROWS) : null;
  const active = week !== current && await cached(db, 'daily:active:' + week, now, 30000, async () => db.prepare(`
    SELECT 1 FROM daily_attempts JOIN accounts ON accounts.id = user_id
    WHERE day >= ? AND day < ? AND finished_at IS NULL AND expires_at > ?
      AND excluded = 0 AND unranked = 0 LIMIT 1
  `).bind(week, end, now).first());
  return {
    ...(!summaryOnly && !offset && { report: await cached(db, 'daily:report:' + week, now, 60000, () => weeklyReport(db, week, end, now)) }),
    week, weeks, settled: week !== current && !active, total: rows[0]?.total ?? 0,
    leaderboard: rows.slice(offset, offset + (summaryOnly ? 1 : 50)).map(row => ({
      ...publicIdentity(row), score: row.score, days: row.days, rank: row.rank, isMe: Number(account?.id === row.user_id)
    })),
    mine: mine ? { rank: mine.rank, score: mine.score, picks, goal } : null
  };
}

export async function personal(db, account, window, now) {
  const today = window.day;
  if (!account) return { today, account: null };
  const from = shift(today, -6);
  const summary = await db.prepare(`
    SELECT COUNT(*) AS rounds, COUNT(DISTINCT substr(day,1,10)) AS days, MAX(score) AS best,
      MAX(max_combo) AS combo, ROUND(AVG(CASE WHEN day >= ? THEN score END), 1) AS average
    FROM daily_attempts WHERE user_id = ? AND excluded = 0 AND (finished_at IS NOT NULL OR expires_at <= ?)
  `).bind(from, account.id, now).first();
  const streak = await db.prepare(`
    WITH dates AS (
      SELECT DISTINCT substr(day,1,10) AS date FROM daily_attempts
      WHERE user_id = ? AND excluded = 0 AND score > 0 AND (finished_at IS NOT NULL OR expires_at <= ?)
    ), runs AS (
      SELECT julianday(date) - ROW_NUMBER() OVER (ORDER BY date) AS run FROM dates
    )
    SELECT COUNT(*) AS days FROM runs GROUP BY run ORDER BY days DESC LIMIT 1
  `).bind(account.id, now).first();
  // Check only the rounds this player entered. The day/score index finds the
  // winner without ranking every historical attempt on each personal request.
  const wins = await db.prepare(`
    SELECT COUNT(*) AS count FROM daily_attempts me
    WHERE me.user_id = ? AND me.day < ? AND me.excluded = 0 AND me.score > 0
      AND me.day NOT IN (
        SELECT day FROM daily_attempts JOIN accounts ON accounts.id = user_id
        WHERE finished_at IS NULL AND expires_at > ? AND excluded = 0 AND unranked = 0
      )
      AND me.user_id = (
        SELECT user_id FROM daily_attempts JOIN accounts ON accounts.id = user_id
        WHERE day = me.day AND score > 0 AND excluded = 0 AND unranked = 0
        ORDER BY score DESC, COALESCE(last_score_at, expires_at) - started_at, started_at, user_id LIMIT 1
      )
      AND EXISTS (
        SELECT 1 FROM daily_attempts JOIN accounts ON accounts.id = user_id
        WHERE day = me.day AND user_id <> me.user_id AND score > 0 AND excluded = 0 AND unranked = 0
      )
  `).bind(account.id, window.roundId, now).first();
  const recent = await db.prepare(`
    SELECT day AS roundId, score, max_combo AS combo, anonymous FROM daily_attempts
    WHERE user_id = ? AND excluded = 0 AND (finished_at IS NOT NULL OR expires_at <= ?)
    ORDER BY day DESC LIMIT 16
  `).bind(account.id, now).all();
  const practice = await db.prepare(`
    SELECT COUNT(*) AS days, MAX(score) AS best, ROUND(AVG(CASE WHEN day >= ? THEN score END), 1) AS average
    FROM practice_records WHERE user_id = ? AND excluded = 0
  `).bind(from, account.id).first();
  const records = await db.prepare(`
    SELECT day, score FROM practice_records WHERE user_id = ? AND excluded = 0 ORDER BY day DESC LIMIT 14
  `).bind(account.id).all();
  return {
    today, account: { username: account.username, avatar: account.avatar, title: account.title },
    achievements: achievements(summary, wins.count, streak?.days ?? 0, practice),
    daily: { ...summary, wins: wins.count, recent: recent.results.map(({ anonymous, ...row }) => anonymous ? { ...row, anonymous: true } : row) },
    practice: { ...practice, recent: records.results }
  };
}

function achievements(daily, wins, streak, practice) {
  return [
    ['🌱', '初出茅庐', '完成挑战', daily.rounds, 1],
    ['🍎', '心算达人', '单场得分', daily.best, 80],
    ['💯', '百分选手', '单场得分', daily.best, 100],
    ['⚡', '眼疾手快', '单场得分', daily.best, 120],
    ['🧮', '人形计算器', '单场得分', daily.best, 140],
    ['💎', '完美主义者', '全盘消除', daily.best, 160],
    ['🌊', '行云流水', '最高连击', daily.combo, 10],
    ['🔥', '连消狂魔', '最高连击', daily.combo, 20],
    ['📅', '风雨无阻', '连续得分天数', streak, 5],
    ['🏆', '一战封神', '累计夺冠', wins, 1],
    ['👑', '常胜将军', '累计夺冠', wins, 5],
    ['🎯', '勤学苦练', '练习天数', practice.days, 7]
  ].map(([icon, name, label, value, target]) => ({
    icon, name, label, progress: Math.min(value ?? 0, target), target, earned: (value ?? 0) >= target
  }));
}

async function weeklyReport(db, start, end, now) {
  // Count every eligible round for the team, even days outside a player's best five.
  const { results } = await db.prepare(`
    SELECT user_id, username, accounts.avatar, MAX(anonymous) AS anonymous, substr(day,1,10) AS date, MAX(score) AS best,
      MAX(max_combo) AS combo, COUNT(*) AS rounds, SUM(score) AS points
    FROM daily_attempts JOIN accounts ON accounts.id = user_id
    WHERE day >= ? AND day < ? AND excluded = 0 AND unranked = 0 AND score > 0
      AND (finished_at IS NOT NULL OR expires_at <= ?)
    GROUP BY user_id, substr(day,1,10) ORDER BY date, username
  `).bind(start, end, now).all();
  const players = new Map();
  let rounds = 0, points = 0;
  for (const { user_id, username, avatar, anonymous, best, combo, ...day } of results) {
    if (!players.has(user_id)) players.set(user_id, { nickname: username, avatar, scores: [], combo: 0 });
    const player = players.get(user_id);
    if (anonymous) player.anonymous = true;
    player.scores.push(best);
    player.combo = Math.max(player.combo, combo);
    rounds += day.rounds;
    points += day.points;
  }
  const awards = {};
  function award(key, value, player, lowest = false) {
    const prev = awards[key];
    if (!prev || (lowest ? value < prev.value : value > prev.value)) {
      awards[key] = { ...publicIdentity(player), value, tied: 1 };
    } else if (value === prev.value) prev.tied++;
  }
  for (const player of players.values()) {
    const { scores, combo } = player;
    const peak = Math.max(...scores);
    const gain = scores.at(-1) - scores[0];
    award('peak', peak, player);
    award('days', scores.length, player);
    if (combo) award('combo', combo, player);
    if (gain > 0) award('gain', gain, player);
    if (scores.length >= 3) award('range', peak - Math.min(...scores), player, true);
  }
  return { rounds, points, awards };
}
