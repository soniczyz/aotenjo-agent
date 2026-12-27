import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {chineseAction} from './log-zh-v103.mjs';
import os from 'node:os';
import path from 'node:path';
import { ID, BridgeError } from './client.mjs';

export const newId = () => randomBytes(16).toString('hex');
export function logDirectory() {
  if (process.env.AOTENJO_AGENT_LOG_DIR) return path.resolve(process.env.AOTENJO_AGENT_LOG_DIR);
  const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'AotenjoAgent', 'runs');
}
function paths(id, dir) {
  if (typeof id !== 'string' || !ID.test(id)) throw new BridgeError('BAD_REQUEST', 'Invalid run ID.');
  return { log: path.join(dir, id + '.jsonl'), lock: path.join(dir, id + '.lock') };
}
export async function readRun(id, dir = logDirectory()) {
  const { log } = paths(id, dir);
  const raw = await fs.readFile(log, 'utf8');
  const lines = raw.split('\n'), records = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    try { records.push(JSON.parse(lines[i])); }
    catch {
      if (i === lines.length - 1) break;
      throw new BridgeError('CORRUPT_LOG', 'Invalid journal record at line ' + (i + 1));
    }
  }
  if (!records.length || records[0].type !== 'start' || records.some(r => r.run_id !== id))
    throw new BridgeError('CORRUPT_LOG', 'Invalid run journal.');
  return records;
}
export function pendingIntent(records) {
  const pending = new Map();
  for (const r of records) {
    if (r.type === 'intent') pending.set(r.request_id, r);
    if (['observed', 'rejected'].includes(r.type)) pending.delete(r.request_id);
  }
  return [...pending.values()];
}
// A crash can leave the final write incomplete. Preserve it before resuming.
async function repairTail(id, dir, log) {
  await readRun(id, dir); // Validate every complete record before changing the file.
  const bytes = await fs.readFile(log);
  if (!bytes.length || bytes.at(-1) === 10) return;
  const boundary = bytes.lastIndexOf(10) + 1;
  const tail = bytes.subarray(boundary);
  let record;
  try { record = JSON.parse(tail.toString('utf8')); } catch { /* Incomplete write. */ }
  if (record?.run_id === id && record.type) {
    const f = await fs.open(log, 'a');
    try { await f.writeFile('\n'); await f.sync(); } finally { await f.close(); }
    return;
  }
  // Leave the original intact so that every subsequent resume still requires review.
  const partial = log + '.partial';
  try { await fs.writeFile(partial, tail, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  throw new BridgeError('PARTIAL_LOG', 'An incomplete journal record was preserved at ' + partial +
    '. Inspect the game and journal before resuming.');
}
export async function openRun({ id = newId(), start, dir = logDirectory() } = {}) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const { log, lock } = paths(id, dir), token = newId();
  let handle;
  try { handle = await fs.open(lock, 'wx', 0o600); }
  catch (e) { if (e.code === 'EEXIST') throw new BridgeError('RUN_LOCKED', 'Run is locked. Inspect it before unlocking.'); throw e; }
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, host: os.hostname(), token }));
    await handle.sync(); await handle.close();
    if (start) {
      const file = await fs.open(log, 'wx', 0o600); await file.close();
    } else await repairTail(id, dir, log);
  } catch (e) { await handle.close().catch(() => {}); await fs.unlink(lock).catch(() => {}); throw e; }
  let closed = false;
  async function append(type, data = {}) {
    if (closed) throw new Error('Journal is closed.');
    const record = { ...data, type, run_id: id, time: new Date().toISOString() };
    const f = await fs.open(log, 'a', 0o600);
    try { await f.writeFile(JSON.stringify(record) + '\n'); await f.sync(); } finally { await f.close(); }
  }
  async function close() {
    if (closed) return;
    closed = true;
    try {
      const owner = JSON.parse(await fs.readFile(lock, 'utf8'));
      if (owner.token === token) await fs.unlink(lock);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  try { if (start) await append('start', start); }
  catch (e) { await close(); throw e; }
  async function appendChinese(input) {
    await fs.appendFile(path.join(dir,id+'.中文.jsonl'),JSON.stringify(chineseAction(input))+'\n',{encoding:'utf8',mode:0o600});
  }
  return { id, append, appendChinese, close };
}
export async function listRuns(dir = logDirectory()) {
  let files;
  try { files = await fs.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const ids = files.filter(f => /^[0-9a-f]{32}\.jsonl$/.test(f)).map(f => f.slice(0, 32));
  const result = [];
  for (const id of ids) {
    const records = await readRun(id, dir);
    result.push({ id, started: records[0].time, session: records[0].session,
      observed: records.filter(r => r.type === 'observed').length,
      pending: pendingIntent(records).map(r => r.request_id), last: records.at(-1)?.type });
  }
  return result.sort((a, b) => b.started.localeCompare(a.started));
}
export async function unlockRun(id, dir = logDirectory()) {
  const { lock } = paths(id, dir);
  const owner = JSON.parse(await fs.readFile(lock, 'utf8'));
  if (owner.host !== os.hostname() || !Number.isSafeInteger(owner.pid) || owner.pid < 1)
    throw new BridgeError('RUN_LOCKED', 'Cannot verify the lock owner on this host.');
  try { process.kill(owner.pid, 0); }
  catch (e) {
    if (e.code === 'ESRCH') { await fs.unlink(lock); return true; }
    throw new BridgeError('RUN_LOCKED', 'Cannot verify the lock owner.');
  }
  throw new BridgeError('RUN_LOCKED', 'The owning process is still running.');
}
export function stateSummary(s) {
  return { session: s.session, revision: s.revision, phase: s.phase, level: s.level, stage: s.stage,
    play_selection_mode:s.play_selection_mode,last_action:s.last_action,
    blockers:s.blockers,
    required_count:s.required_count, can_choose:s.can_choose, can_act:s.can_act, can_inventory:s.can_inventory,
    can_skip:s.can_skip, skip_discard_reward:s.skip_discard_reward, settled_tiles:s.settled_tiles,base_target:s.base_target,
    score: s.score, target: s.target, money: s.money, discards: s.discards, max_stage: s.max_stage,
    boss: s.boss, boss_rules:s.boss_rules, boss_preview:s.boss_preview,event:s.event, artifacts: s.artifacts, round_score: s.round_score, result: s.result,
    ...(s.mod_version ? {mod_version:s.mod_version} : {}),
    ...(s.knowledge ? {tiles:s.tiles,knowledge:s.knowledge} : {}),knowledge_error:s.knowledge_error,
    ...(s.inventory ? {inventory:s.inventory} : {}),
    ...(s.can_choose && Array.isArray(s.options) ? {options:s.options} : {}) };
}

