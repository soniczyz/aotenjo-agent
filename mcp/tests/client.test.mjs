import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { encodeRequest, request, readReceipt, BridgeError } from '../client.mjs';
import { callTool } from '../tools.mjs';

const session = 'a'.repeat(32);
const tiles = ['1:1', '2:-2', '3:3', '4:4', '5:5'];
const isCode = code => error => error instanceof BridgeError && error.code === code;

async function clean(dir) {
  for (const name of await fs.readdir(dir)) await fs.unlink(path.join(dir, name));
  await fs.rmdir(dir);
}
test('encodes only supported operations and valid targets', () => {
  assert.match(encodeRequest('play', { session, revision: 3, tiles }), /^AOTENJO\/2\nplay\n/);
  assert.throws(() => encodeRequest('exec'), isCode('BAD_REQUEST'));
  assert.throws(() => encodeRequest('play', { session, revision: 3, tiles: tiles.slice(1) }), isCode('BAD_REQUEST'));
  assert.throws(() => encodeRequest('discard', { session, revision: 3, tiles: ['../x'] }), isCode('BAD_REQUEST'));
  assert.throws(() => encodeRequest('play', { session, revision: 3, tiles: Array(5).fill('1:1') }), isCode('BAD_REQUEST'));
  assert.throws(() => encodeRequest('resync', { session, revision: 0 }), isCode('BAD_REQUEST'));
});
test('round trip and receipt validation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aotenjo-test-'));
  let stopped = false;
  const game = (async () => {
    while (!stopped) {
      for (const name of await fs.readdir(dir)) {
        if (!name.endsWith('.req')) continue;
        const id = name.slice(0, -4);
        const body = await fs.readFile(path.join(dir, name), 'utf8');
        assert.match(body, /AOTENJO\/1\nstate\n/);
        const tmp = path.join(dir, id + '.tmp');
        await fs.writeFile(tmp, JSON.stringify({ request_id: id, ok: true, state: { phase: 'menu' } }));
        await fs.rename(tmp, path.join(dir, id + '.res'));
        await fs.unlink(path.join(dir, name));
      }
      await sleep(10);
    }
  })();
  try {
    const result = await request('state', {}, { dir, timeoutMs: 2000 });
    assert.equal(result.state.phase, 'menu');
    await assert.rejects(() => readReceipt('../x', dir), isCode('BAD_REQUEST'));
    await assert.rejects(() => callTool('aotenjo_discard', { session, revision: 1, tile_id: 'bad' }, { dir }), isCode('BAD_REQUEST'));
  } finally {
    stopped = true;
    await game;
    await clean(dir);
  }
});
test('a timeout is uncertain and includes the request ID', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aotenjo-test-'));
  try {
    await assert.rejects(
      () => request('discard', { session, revision: 1, tiles: ['1:1'] }, { dir, timeoutMs: 30 }),
      error => isCode('UNCERTAIN')(error) && /^[0-9a-f]{32}$/.test(error.requestId)
    );
    assert.equal((await fs.readdir(dir)).filter(n => n.endsWith('.req')).length, 1);
  } finally { await clean(dir); }
});
test('tool arguments are strict', async () => {
  await assert.rejects(() => callTool('aotenjo_get_state', { extra: true }), isCode('BAD_REQUEST'));
  await assert.rejects(() => callTool('unknown', {}), isCode('UNKNOWN_TOOL'));
});


test('settled gadget IDs are accepted only for gadget use', () => {
  const context = { session: 'a'.repeat(32), revision: 1 };
  assert.match(encodeRequest('inventory', { ...context, action: 'use_gadget', index: 1, target: 's1:-42' }), /s1:-42/);
  assert.throws(() => encodeRequest('play', { ...context, tiles: ['s1:1', '2:2', '3:3', '4:4', '5:5'] }));
});

test('native skip requires a current session and revision', () => {
  assert.match(encodeRequest('skip', { session, revision: 3 }), /^AOTENJO\/2\nskip\n/);
  assert.throws(() => encodeRequest('skip', { session, revision: 0 }), isCode('BAD_REQUEST'));
});
