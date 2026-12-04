import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schemaSql = readFileSync(resolve(root, 'schema.sql'), 'utf8');
const readme = readFileSync(resolve(root, 'README.md'), 'utf8');

const EXPECTED_INDEX_SQL = 'CREATE INDEX idx_events_session ON events(project_id, session_id) WHERE session_id IS NOT NULL';
const UPGRADE_SQL = `DROP INDEX IF EXISTS idx_events_session;
CREATE INDEX idx_events_session ON events(project_id, session_id) WHERE session_id IS NOT NULL;`;

const EVENTS_TABLE = `
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    event TEXT NOT NULL,
    session_id TEXT,
    timestamp INTEGER NOT NULL,
    date TEXT NOT NULL
  );
`;

function indexSql(db) {
  return db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_session'").get()?.sql;
}

test('schema.sql creates the composite partial session index', () => {
  const db = new Database(':memory:');
  try {
    db.exec(schemaSql);
    assert.equal(indexSql(db), EXPECTED_INDEX_SQL);
  } finally {
    db.close();
  }
});

test('re-running schema.sql leaves a legacy session index in place', () => {
  const db = new Database(':memory:');
  try {
    db.exec(EVENTS_TABLE);
    db.exec('CREATE INDEX idx_events_session ON events(session_id)');
    db.exec(schemaSql);
    assert.equal(indexSql(db), 'CREATE INDEX idx_events_session ON events(session_id)');
  } finally {
    db.close();
  }
});

test('the README upgrade replaces a legacy session index and can run twice', () => {
  assert.match(readme, new RegExp(UPGRADE_SQL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const db = new Database(':memory:');
  try {
    db.exec(EVENTS_TABLE);
    db.exec('CREATE INDEX idx_events_session ON events(session_id)');
    db.exec(UPGRADE_SQL);
    assert.equal(indexSql(db), EXPECTED_INDEX_SQL);
    db.exec(UPGRADE_SQL);
    assert.equal(indexSql(db), EXPECTED_INDEX_SQL);
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_session'").all();
    assert.deepEqual(indexes, [{ name: 'idx_events_session' }]);
  } finally {
    db.close();
  }
});
