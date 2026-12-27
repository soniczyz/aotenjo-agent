import test from 'node:test';
import assert from 'node:assert/strict';
import { readBinaryKV } from '../steam-achievements.mjs';

test('binary KeyValues reads nested strings and signed bit masks', () => {
  const b = Buffer.concat([Buffer.from([0]), Buffer.from('root\0'), Buffer.from([1]), Buffer.from('name\0value\0'),
    Buffer.from([2]), Buffer.from('data\0'), Buffer.from([0,0,0,128]), Buffer.from([8,8])]);
  const result = readBinaryKV(b);
  assert.equal(result.root.name, 'value');
  assert.equal(result.root.data >>> 0, 2147483648);
  assert.throws(() => readBinaryKV(Buffer.from([0, 65])));
});
