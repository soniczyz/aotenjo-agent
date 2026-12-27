import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const ID = /^[0-9a-f]{32}$/;
export const TILE_ID = /^\d+:-?\d+$/;
export const GADGET_TILE_ID = /^(?:s?\d+):-?\d+$/;
export function validGadgetTarget(target) {
  if(typeof target!=='string')return false;
  const parts=target.split('|');
  if(parts.length>2||parts.length===2&&!['Wan','Bing','Suo'].includes(parts[1]))return false;
  const ids=parts[0].split(',');
  return (parts.length===1||ids.length===1)&&ids.every(id=>GADGET_TILE_ID.test(id))&&new Set(ids).size===ids.length;
}
export const CHOICE_ID = /^(?:(?:buy|upgrade|gadget|book|tile|add|pack):[1-9]\d*|new:[1-9]\d*:[1-9]\d*|left|right|leave|continue|resume|delete|new_game|endless|return_menu|boost:[1-9]\d*)$/;
export function defaultBridgeDir() {
  if (process.env.AOTENJO_AGENT_BRIDGE_DIR) return path.resolve(process.env.AOTENJO_AGENT_BRIDGE_DIR);
  const temp = process.platform === 'win32'
    ? path.join(os.homedir(), 'AppData', 'Local', 'Temp') : os.tmpdir();
  return path.join(temp, 'AotenjoAgent', 'bridge-v1');
}
export class BridgeError extends Error {
  constructor(code, message, requestId) { super(message); this.code = code; this.requestId = requestId; }
}
export function encodeRequest(op, { session = '', revision = '', tiles = [], choice_id = '', analysis_id = '', action = '', index = 0, target = '', focus = '' } = {}, { deadlineMs = Date.now() + 15000 } = {}) {
  const ops = ['state', 'play', 'discard', 'skip', 'resync', 'analyze', 'analysis', 'cancel', 'choose', 'inventory'];
  if (!ops.includes(op)) throw new BridgeError('BAD_REQUEST', 'Unknown operation.');
  if (['play', 'discard', 'skip', 'resync', 'analyze', 'choose', 'inventory'].includes(op)) {
    if (typeof session !== 'string' || !ID.test(session) || !Number.isSafeInteger(revision) || revision < 1)
      throw new BridgeError('BAD_REQUEST', 'A current session and revision are required.');
  }
  if (['play', 'discard'].includes(op)) {
    if (!Array.isArray(tiles) || tiles.some(t => typeof t !== 'string' || !TILE_ID.test(t)) || new Set(tiles).size !== tiles.length)
      throw new BridgeError('BAD_REQUEST', 'Tile IDs must be unique IDs from the latest state.');
    if ((op === 'play' ? tiles.length < 5 || tiles.length > 6 : tiles.length !== 1)) throw new BridgeError('BAD_REQUEST', 'Incorrect number of tile IDs.');
  }
  if (op === 'choose' && (typeof choice_id !== 'string' || !CHOICE_ID.test(choice_id)))
    throw new BridgeError('BAD_REQUEST', 'Invalid choice ID.');
  if (op === 'analyze' && !['', 'epic', 'legendary', 'impossible', 'transformed_honors', 'altered_hand', 'aka'].includes(focus))
    throw new BridgeError('BAD_REQUEST', 'Invalid achievement focus.');
  if (['analysis', 'cancel'].includes(op) && (typeof analysis_id !== 'string' || !ID.test(analysis_id)))
    throw new BridgeError('BAD_REQUEST', 'Invalid analysis ID.');
  if (op === 'inventory') {
    if (!['sell_artifact', 'move_artifact', 'sell_gadget', 'use_gadget'].includes(action) ||
        !Number.isSafeInteger(index) || index < 1 ||
        (action === 'move_artifact' && (typeof target !== 'string' || !/^[1-9]\d*$/.test(target))) ||
        (action === 'use_gadget' && !validGadgetTarget(target)) ||
        (['sell_artifact', 'sell_gadget'].includes(action) && target !== ''))
      throw new BridgeError('BAD_REQUEST', 'Invalid inventory action or target.');
  }
  const payload = op === 'analyze' ? focus : op === 'inventory' ? [action, index, ...(target ? [target] : [])].join(':') : op === 'choose' ? choice_id : ['analysis', 'cancel'].includes(op) ? analysis_id : tiles.join(',');
  if (op === 'state') return ['AOTENJO/1', op, '', '', ''].join('\n') + '\n';
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1) throw new BridgeError('BAD_REQUEST', 'Invalid deadline.');
  return ['AOTENJO/2', op, session, String(revision), payload, String(deadlineMs)].join('\n') + '\n';
}
export async function readReceipt(id, dir = defaultBridgeDir()) {
  if (typeof id !== 'string' || !ID.test(id)) throw new BridgeError('BAD_REQUEST', 'Invalid request ID.');
  try {
    const result = JSON.parse(await fs.readFile(path.join(dir, id + '.res'), 'utf8'));
    if (result?.request_id !== id) throw new BridgeError('BAD_RESPONSE', 'Receipt ID mismatch.', id);
    return result;
  }
  catch (error) {
    if (error.code === 'ENOENT') throw new BridgeError('RECEIPT_NOT_FOUND', 'No receipt is available yet.', id);
    throw error;
  }
}
export async function request(op, args = {}, { dir = defaultBridgeDir(), timeoutMs = 15000, requestId } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
    throw new BridgeError('BAD_REQUEST', 'Timeout must be 1..120000 milliseconds.');
  const body = encodeRequest(op, args, { deadlineMs: Date.now() + timeoutMs });
  try { await fs.access(dir); } catch {
    throw new BridgeError('GAME_NOT_CONNECTED', 'Bridge directory not found. Start Aotenjo with the agent mod enabled.');
  }
  const id = requestId ?? randomBytes(16).toString('hex');
  if (typeof id !== 'string' || !ID.test(id)) throw new BridgeError('BAD_REQUEST', 'Invalid request ID.');
  for (const suffix of ['.res', '.req']) {
    try { await fs.access(path.join(dir, id + suffix)); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw new BridgeError('DUPLICATE_REQUEST_ID', 'Request ID already exists. Inspect its receipt.', id);
  }
  const temp = path.join(dir, id + '.tmp');
  const file = path.join(dir, id + '.req');
  await fs.writeFile(temp, body, { flag: 'wx', encoding: 'utf8' });
  try { await fs.rename(temp, file); }
  catch (error) { await fs.unlink(temp).catch(() => {}); throw error; }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await readReceipt(id, dir);
      if (result.request_id !== id) throw new BridgeError('BAD_RESPONSE', 'Receipt ID mismatch.', id);
      if (!result.ok) throw new BridgeError(result.error?.code || 'BRIDGE_ERROR', result.error?.message || 'Bridge failed.', id);
      if (['state', 'analysis', 'analyze', 'cancel'].includes(op)) await fs.unlink(path.join(dir, id + '.res')).catch(() => {});
      return result;
    } catch (error) {
      if (!(error instanceof BridgeError) || error.code !== 'RECEIPT_NOT_FOUND') throw error;
    }
    await sleep(100);
  }
  throw new BridgeError('UNCERTAIN', 'No receipt before timeout. Check the receipt and state before retrying an action.', id);
}

