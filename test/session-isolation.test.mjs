import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { BaseAdapter } from '../src/db/base-adapter.js';

const schema = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../schema.sql'), 'utf-8');

class MockAdapter extends BaseAdapter {
  constructor() {
    super();
    this.db = new Database(':memory:');
    this.db.exec(schema);
  }
  _run(sql, params) { return this.db.prepare(sql).run(...params); }
  _queryAll(sql, params) { return this.db.prepare(sql).all(...params); }
  _queryOne(sql, params) { return this.db.prepare(sql).get(...params) || null; }
  _batch(statements) {
    const txn = this.db.transaction((stmts) => {
      for (const { sql, params } of stmts) this.db.prepare(sql).run(...params);
    });
    txn(statements);
  }
}

describe('session upsert project isolation', () => {
  test('a known session id does not update another project', async () => {
    const adapter = new MockAdapter();
    await adapter.trackEvent({
      project: 'project-b',
      event: 'page',
      properties: { path: '/b' },
      user_id: 'user-victim',
      session_id: 'sess_victim',
      timestamp: 1_000,
    });
    await adapter.trackEvent({
      project: 'project-a',
      event: 'page',
      properties: { path: '/attacker' },
      user_id: 'attacker',
      session_id: 'sess_victim',
      timestamp: 5_000,
    });

    const session = adapter.db.prepare('SELECT project_id, user_id, exit_page, event_count FROM sessions WHERE session_id = ?').get('sess_victim');
    assert.deepEqual(session, {
      project_id: 'project-b',
      user_id: 'user-victim',
      exit_page: '/b',
      event_count: 1,
    });
    const events = adapter.db.prepare('SELECT project_id, user_id FROM events ORDER BY project_id').all();
    assert.deepEqual(events, [
      { project_id: 'project-a', user_id: 'attacker' },
      { project_id: 'project-b', user_id: 'user-victim' },
    ]);
  });

  test('a later event in the same project still updates that session', async () => {
    const adapter = new MockAdapter();
    await adapter.trackEvent({
      project: 'project-a',
      event: 'page',
      properties: { path: '/one' },
      user_id: 'user-a',
      session_id: 'sess_same',
      timestamp: 1_000,
    });
    await adapter.trackEvent({
      project: 'project-a',
      event: 'page',
      properties: { path: '/two' },
      user_id: 'user-a',
      session_id: 'sess_same',
      timestamp: 2_000,
    });

    const session = adapter.db.prepare('SELECT project_id, exit_page, event_count FROM sessions WHERE session_id = ?').get('sess_same');
    assert.deepEqual(session, {
      project_id: 'project-a',
      exit_page: '/two',
      event_count: 2,
    });
  });
});
