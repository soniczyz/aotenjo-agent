import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { observerLaunchSpec, openPlayObserver } from '../observer.mjs';

const id = 'a'.repeat(32);
test('Windows observer opens a visible console with the run log', () => {
  const spec = observerLaunchSpec(id, { platform: 'win32', env: {}, node: 'node.exe', directory: 'runs' });
  assert.equal(spec.command, 'powershell.exe');
  assert.match(spec.args.at(-1), /-WindowStyle Normal/);
  assert.ok(spec.options.env.AOTENJO_WATCH_LOG.endsWith(id + '.jsonl'));
  assert.equal(spec.options.windowsHide, true);
});
test('other platforms and invalid run IDs do not launch', () => {
  assert.equal(observerLaunchSpec(id, { platform: 'linux' }), null);
  assert.equal(observerLaunchSpec('../bad', { platform: 'win32' }), null);
});
test('observer launch does not hold the runner open', () => {
  let unref = false, calls = 0;
  const launch = () => { calls++; const child = new EventEmitter(); child.unref = () => { unref = true; }; return child; };
  assert.equal(openPlayObserver(id, { platform: 'win32', launch }), true);
  assert.equal(calls, 1);
  assert.equal(unref, true);
});
