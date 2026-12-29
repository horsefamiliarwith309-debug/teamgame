import { anonymousPlayer } from './identity.mjs';

// One cache per single-writer SQLite database. Other database bindings bypass
// it because writes from another instance cannot invalidate local entries.
export function createRankCache(sqlite) {
  const entries = new Map();
  // A 90-second round may straddle Beijing midnight. Limit the scan to
  // recent dates using the existing day index, including yesterday.
  const deadline = sqlite.prepare(`
    SELECT MIN(expires_at) AS expiry FROM daily_attempts
    WHERE day >= date(? / 1000, 'unixepoch', '+8 hours', '-1 day')
      AND finished_at IS NULL AND expires_at > ? AND expires_at <= ?
  `);
  const roundDeadline = sqlite.prepare(`
    SELECT MIN(expires_at) AS expiry FROM daily_attempts
    WHERE day = ? AND finished_at IS NULL AND expires_at > ? AND expires_at <= ?
  `);
  return {
    get(key, now, ttl, load) {
      const previous = entries.get(key);
      if (previous && previous.created <= now && now < previous.expires) return previous.value;
      entries.delete(key);
      if (entries.size >= 24) entries.delete(entries.keys().next().value);
      // Expiry finishes a challenge without a write. Never cache across it.
      const until = now + ttl;
      let expires = until;
      if (key.startsWith('daily:round:')) {
        expires = roundDeadline.get(key.slice('daily:round:'.length), now, until).expiry ?? until;
      } else if (/^daily:(week|active|report|honors|month|monthReport|pendingMonth):/.test(key)) {
        expires = deadline.get(now, now, until).expiry ?? until;
      }
      const value = load();
      const entry = { created: now, expires, value };
      entries.set(key, entry);
      value.catch(() => { if (entries.get(key) === entry) entries.delete(key); });
      return value;
    },
    invalidateKeys(...keys) {
      for (const key of keys) entries.delete(key);
    },
    invalidate(group) {
      for (const key of entries.keys()) {
        if (!group || key.startsWith(group + ':')) entries.delete(key);
      }
    }
  };
}

export function cached(db, key, now, ttl, load) {
  return db.rankCache ? db.rankCache.get(key, now, ttl, load) : load();
}

// Shared rows stay on the server. Project only the requested page and the
// caller's own row, which may be outside that list.
export function personalize(rows, account, limit = 50, offset = 0, winners = []) {
  function visible({ user_id, anonymous, ...row }) {
    if (!anonymous && winners.some(winner => !winner.anonymous && winner.user_id === user_id)) {
      row.seasonTitle = '月度冠军';
    }
    return { ...row, ...(anonymous && anonymousPlayer), isMe: Number(user_id === account?.id) };
  }
  const mine = account && rows.find(row => row.user_id === account.id);
  return { leaderboard: rows.slice(offset, offset + limit).map(visible), myRank: mine ? visible(mine) : null };
}
