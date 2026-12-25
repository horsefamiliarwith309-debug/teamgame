import { createRankCache } from './rank-cache.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const migrations = new URL('../drizzle/', import.meta.url);

export function openDatabase(filename) {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS game_migrations (name TEXT PRIMARY KEY);
  `);

  function transaction(work) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(file, migrations), 'utf8');
    transaction(() => {
      if (sqlite.prepare('SELECT 1 FROM game_migrations WHERE name = ?').get(file)) return;
      sqlite.exec(sql);
      sqlite.prepare('INSERT INTO game_migrations (name) VALUES (?)').run(file);
    });
  }

  return {
    rankCache: createRankCache(sqlite),
    close: () => sqlite.close(),
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            first: () => statement.get(...params) ?? null,
            all: () => ({ results: statement.all(...params) }),
            run: () => statement.run(...params)
          };
        }
      };
    },
    batch(queries) {
      return transaction(() => queries.map(query => query.run()));
    }
  };
}
