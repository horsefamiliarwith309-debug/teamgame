// Round keys begin with the Beijing calendar date, including legacy archives.
const DAY = 86400000;
function shift(day, offset) {
  return new Date(Date.parse(day) + offset * DAY).toISOString().slice(0, 10);
}

function monday(day) {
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

export async function weekly(db, account, today, now, requested, summaryOnly = false) {
  const current = monday(today);
  const { results } = summaryOnly ? { results: [] } : await db.prepare(`
    SELECT DISTINCT date(substr(day,1,10), '-6 days', 'weekday 1') AS week
    FROM daily_boards WHERE day < ? ORDER BY week DESC
  `).bind(current).all();
  const weeks = [current, ...results.map(row => row.week)];
  const week = weeks.includes(requested) ? requested : current;
  const end = shift(week, 7);
  const { results: rows } = await db.prepare(`
    WITH days AS (
      SELECT user_id, substr(day,1,10) AS date, MAX(score) AS best
      FROM daily_attempts WHERE day >= ? AND day < ? AND score > 0 AND excluded = 0
        AND (finished_at IS NOT NULL OR expires_at <= ?)
      GROUP BY user_id, substr(day,1,10)
    ), picks AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY best DESC, date) AS pick FROM days
    ), totals AS (
      SELECT user_id, SUM(best) AS score, COUNT(*) AS days, MAX(best) AS peak,
        GROUP_CONCAT(date || '=' || best) AS breakdown
      FROM picks WHERE pick <= 5 GROUP BY user_id
    ), ranked AS (
      SELECT username AS nickname, avatar, user_id, score, days, peak, breakdown,
        RANK() OVER (ORDER BY score DESC, peak DESC) AS rank, COUNT(*) OVER () AS total,
        ROW_NUMBER() OVER (ORDER BY score DESC, peak DESC, user_id) AS place
      FROM totals JOIN accounts ON accounts.id = user_id WHERE unranked = 0
    ), rival AS (
      SELECT rank, score, peak FROM ranked
      WHERE rank < (SELECT rank FROM ranked WHERE user_id = ?)
      ORDER BY rank DESC LIMIT 1
    )
    SELECT nickname, avatar, score, days, rank, total, place, user_id = ? AS isMe,
      CASE WHEN user_id = ? THEN breakdown END AS picks,
      (SELECT rank FROM rival) AS aheadRank, (SELECT score FROM rival) AS aheadScore,
      (SELECT peak FROM rival) AS aheadPeak
    FROM ranked WHERE place <= ? OR isMe ORDER BY place
  `).bind(week, end, now, account?.id ?? '', account?.id ?? '', account?.id ?? '', summaryOnly ? 1 : 50).all();
  const mine = rows.find(row => row.isMe);
  const picks = mine ? Object.fromEntries(mine.picks.split(',').map(pair => pair.split('='))) : {};
  const rival = mine?.aheadRank ? { rank: mine.aheadRank, score: mine.aheadScore, peak: mine.aheadPeak } : null;
  const { BOARD_COLUMNS, BOARD_ROWS } = globalThis.FruitBoxEngine;
  const goal = mine && week === current ? weeklyGoal(picks, today, rival, BOARD_COLUMNS * BOARD_ROWS) : null;
  const active = week !== current && await db.prepare(`
    SELECT 1 FROM daily_attempts JOIN accounts ON accounts.id = user_id
    WHERE day >= ? AND day < ? AND finished_at IS NULL AND expires_at > ?
      AND excluded = 0 AND unranked = 0 LIMIT 1
  `).bind(week, end, now).first();
  return {
    week, weeks, settled: week !== current && !active, total: rows[0]?.total ?? 0,
    leaderboard: rows.filter(row => row.place <= 50).map(({ nickname, avatar, score, days, rank, isMe }) =>
      ({ nickname, avatar, score, days, rank, isMe })),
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
  const wins = await db.prepare(`
    WITH games AS (
      SELECT day, user_id, ROW_NUMBER() OVER (PARTITION BY day ORDER BY score DESC,
        COALESCE(last_score_at, expires_at) - started_at, started_at, user_id) AS rank,
        COUNT(*) OVER (PARTITION BY day) AS players
      FROM daily_attempts JOIN accounts ON accounts.id = user_id
      WHERE day < ? AND score > 0 AND excluded = 0 AND unranked = 0
    )
    SELECT COUNT(*) AS count FROM games WHERE user_id = ? AND rank = 1 AND players >= 2
    AND NOT EXISTS (
      SELECT 1 FROM daily_attempts a JOIN accounts ON accounts.id = a.user_id
      WHERE a.day = games.day AND a.finished_at IS NULL AND a.expires_at > ? AND a.excluded = 0 AND unranked = 0
    )
  `).bind(window.roundId, account.id, now).first();
  const recent = await db.prepare(`
    SELECT day AS roundId, score, max_combo AS combo FROM daily_attempts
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
    today, account: { username: account.username, avatar: account.avatar },
    daily: { ...summary, wins: wins.count, recent: recent.results },
    practice: { ...practice, recent: records.results }
  };
}
