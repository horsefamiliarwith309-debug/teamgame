import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openDatabase } from '../server/sqlite.mjs';

const [filename] = process.argv.slice(2);
if (!filename || process.argv.length !== 3) {
  throw new Error('Usage: npm run import-data -- /path/to/cougeshi.sqlite < private-snapshot.json');
}

const tables = ['accounts', 'daily_boards', 'daily_attempts'];
const snapshot = JSON.parse(readFileSync(0, 'utf8'));
if (!snapshot || tables.some(table => !Array.isArray(snapshot[table]))) {
  throw new Error('The snapshot must contain the accounts, daily_boards and daily_attempts arrays.');
}

const destination = resolve(filename);
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
process.umask(0o077);
const db = openDatabase(destination);
try {
  const operations = [];
  for (const table of tables) {
    if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).bind().first()) {
      throw new Error('The destination already has game data. Import into an empty database.');
    }
    const columns = db.prepare(`PRAGMA table_info(${table})`).bind().all().results.map(column => column.name);
    const parameters = columns.map(() => '?').join(', ');
    const insert = db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${parameters})`);
    for (const row of snapshot[table]) {
      if (table === 'daily_attempts' && row && !Object.hasOwn(row, 'replay')) row.replay = '[]';
      if (table === 'daily_attempts' && row && !Object.hasOwn(row, 'anonymous')) row.anonymous = 0;
      if (!row || columns.some(column => !Object.hasOwn(row, column))) {
        throw new Error(`Incomplete row in ${table}.`);
      }
      operations.push(insert.bind(...columns.map(column => row[column])));
    }
  }
  db.batch(operations);
  for (const table of tables) console.log(`${table}: ${snapshot[table].length} imported`);
} finally {
  db.close();
}
