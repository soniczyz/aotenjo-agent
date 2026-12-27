import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openRun, readRun, listRuns, pendingIntent, unlockRun, newId } from '../journal.mjs';
import { recoverIntents } from '../auto.mjs';
import { readReceipt, request, encodeRequest } from '../client.mjs';

async function temp() { return fs.mkdtemp(path.join(os.tmpdir(), 'aotenjo-journal-test-')); }
async function clean(dir) { for (const f of await fs.readdir(dir)) await fs.unlink(path.join(dir, f)); await fs.rmdir(dir); }
test('journal records intent, locks runs, and recovers only confirmed outcomes', async () => {
  const dir = await temp(), session = 'a'.repeat(32), id = newId(), req = newId();
  try {
    const run = await openRun({ id, dir, start: { session, steps: 4, policy: {} } });
    await run.append('intent', { request_id: req, plan: { action: 'play' } });
    await assert.rejects(() => openRun({ id, dir }), e => e.code === 'RUN_LOCKED');
    await assert.rejects(() => unlockRun(id, dir), e => e.code === 'RUN_LOCKED');
    const records = await readRun(id, dir);
    assert.equal(pendingIntent(records).length, 1);
    await assert.rejects(() => recoverIntents(records, { session }, { read: async () => ({ ok: true }) }), e => e.code === 'ACTION_UNCERTAIN');
    await assert.rejects(() => recoverIntents(records, { session: 'other' }), e => e.code === 'SESSION_CHANGED');
    await recoverIntents(records, { session, last_action: { id: req, status: 'observed' } }, { append: run.append });
    await run.close();
    assert.equal(pendingIntent(await readRun(id, dir)).length, 0);
    assert.equal((await listRuns(dir))[0].observed, 1);
  } finally { await clean(dir); }
});
test('partial journal remains blocked until inspected', async () => {
  const dir = await temp(), id = newId();
  try {
    const run = await openRun({ id, dir, start: { session: 's' } }); await run.close();
    const log = path.join(dir, id + '.jsonl');
    await fs.appendFile(log, '{partial');
    for (let i = 0; i < 2; i++) await assert.rejects(() => openRun({ id, dir }), e => e.code === 'PARTIAL_LOG');
    assert.ok((await fs.readFile(log, 'utf8')).endsWith('{partial'));
    assert.equal(await fs.readFile(log + '.partial', 'utf8'), '{partial');
  } finally { await clean(dir); }
});
test('complete final record without newline is preserved on resume', async () => {
  const dir = await temp(), id = newId();
  try {
    const run = await openRun({ id, dir, start: { session: 's' } }); await run.close();
    await fs.appendFile(path.join(dir, id + '.jsonl'), JSON.stringify({ type: 'intent', run_id: id, request_id: newId() }));
    const resumed = await openRun({ id, dir }); await resumed.append('stop'); await resumed.close();
    assert.equal((await readRun(id, dir)).length, 3);
  } finally { await clean(dir); }
});
test('receipt IDs and duplicate submissions are checked', async () => {
  const dir = await temp(), id = newId();
  try {
    await fs.writeFile(path.join(dir, id + '.res'), JSON.stringify({ request_id: newId(), ok: true }));
    await assert.rejects(() => readReceipt(id, dir), e => e.code === 'BAD_RESPONSE');
    await assert.rejects(() => request('discard', { session: 'a'.repeat(32), revision: 1, tiles: ['1:1'] },
      { dir, requestId: id }), e => e.code === 'DUPLICATE_REQUEST_ID');
    assert.match(encodeRequest('discard', { session: 'a'.repeat(32), revision: 1, tiles: ['1:1'] }, { deadlineMs: 2000 }), /2000\n$/);
  } finally { await clean(dir); }
});
