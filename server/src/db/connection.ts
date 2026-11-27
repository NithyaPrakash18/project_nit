import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveDbPath(): string {
  if (process.env.DB_PATH) {
    return process.env.DB_PATH;
  }
  const dataDir = path.resolve(__dirname, '../../data');
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'factory.db');
}

export function createDatabase(dbPath: string = resolveDbPath()): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  const candidateA = path.resolve(__dirname, 'schema.sql');
  const candidateB = path.resolve(__dirname, '../../src/db/schema.sql');
  const schemaPath = fs.existsSync(candidateA) ? candidateA : candidateB;
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schemaSql);
  return db;
}

let sharedDb: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!sharedDb) {
    sharedDb = createDatabase();
  }
  return sharedDb;
}

export function resetSharedDb(newDb?: DatabaseSync): void {
  if (sharedDb) {
    try {
      sharedDb.close();
    } catch {
      // ignore close errors
    }
  }
  sharedDb = newDb ?? null;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error if already rolled back
    }
    throw err;
  }
}
