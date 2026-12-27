import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);

// Steam's local binary KeyValues cache. This reader never writes to Steam files.
export function readBinaryKV(bytes) {
  let offset = 0;
  function string() {
    const end = bytes.indexOf(0, offset);
    if (end < 0) throw new Error('Unterminated KeyValues string.');
    const value = bytes.toString('utf8', offset, end); offset = end + 1; return value;
  }
  function object(depth = 0) {
    if (depth > 64) throw new Error('KeyValues nesting limit exceeded.');
    const value = Object.create(null);
    while (offset < bytes.length) {
      const type = bytes[offset++];
      if (type === 8) return value;
      const key = string();
      if (type === 0) value[key] = object(depth + 1);
      else if (type === 1) value[key] = string();
      else if (type === 2) { value[key] = bytes.readInt32LE(offset); offset += 4; }
      else if (type === 3) { value[key] = bytes.readFloatLE(offset); offset += 4; }
      else if (type === 7) { value[key] = bytes.readBigUInt64LE(offset).toString(); offset += 8; }
      else throw new Error('Unsupported KeyValues type ' + type + '.');
    }
    throw new Error('Incomplete KeyValues object.');
  }
  return object();
}

async function registryValue(key, name) {
  const { stdout } = await exec('reg.exe', ['query', key, '/v', name], { windowsHide: true });
  const line = stdout.split(/\r?\n/).find(x => x.trimStart().startsWith(name + ' '));
  return line?.trim().split(/\s+REG_\w+\s+/)[1]?.trim() || null;
}
export async function steamStatsDirectory() {
  if (process.env.AOTENJO_STEAM_STATS_DIR) return process.env.AOTENJO_STEAM_STATS_DIR;
  if (process.platform !== 'win32') throw new Error('Set AOTENJO_STEAM_STATS_DIR.');
  const root = await registryValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (!root) throw new Error('Steam installation path unavailable.');
  return path.join(root, 'appcache', 'stats');
}
export async function readSteamAchievements({ dir, language = 'schinese' } = {}) {
  dir ||= await steamStatsDirectory();
  const names = (await fs.readdir(dir)).filter(n => /^UserGameStats_\d+_3066570\.bin$/.test(n));
  if (!names.length) throw new Error('No local Aotenjo Steam achievement cache.');
  let active;
  if (process.platform === 'win32') {
    try {
      const value = await registryValue('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser');
      if (value) active = String(Number(value) >>> 0);
    } catch { /* A single cache can still be selected safely. */ }
  }
  let file = active && active !== '0' ? names.find(n => n === 'UserGameStats_' + active + '_3066570.bin') : null;
  let selection = file ? 'active_user' : 'single_cache';
  if (!file && active && active !== '0') throw new Error('No cache for the active Steam user.');
  if (!file && names.length === 1) file = names[0];
  if (!file) {
    const files = await Promise.all(names.map(async name => ({ name, time: (await fs.stat(path.join(dir, name))).mtimeMs })));
    file = files.sort((a, b) => b.time - a.time)[0].name;
    selection = 'most_recent_cache';
  }
  const [schemaBytes, cacheBytes, stat] = await Promise.all([
    fs.readFile(path.join(dir, 'UserGameStatsSchema_3066570.bin')),
    fs.readFile(path.join(dir, file)), fs.stat(path.join(dir, file))
  ]);
  const schema = readBinaryKV(schemaBytes)['3066570']?.stats;
  const cache = readBinaryKV(cacheBytes).cache;
  if (!schema || !cache) throw new Error('Invalid Aotenjo Steam cache.');
  const achievements = [];
  for (const [group, definition] of Object.entries(schema)) {
    if (!definition.bits) continue;
    const mask = Number(cache[group]?.data || 0) >>> 0;
    for (const [bitString, entry] of Object.entries(definition.bits)) {
      const bit = Number(bitString);
      if (!Number.isInteger(bit) || bit < 0 || bit > 31 || !entry?.name) continue;
      const display = entry.display || {};
      achievements.push({ id: entry.name, name: display.name?.[language] || display.name?.english || entry.name,
        description: display.desc?.[language] || display.desc?.english || '',
        unlocked: Boolean(mask & (1 << bit)) });
    }
  }
  return { source: 'steam_local_cache', selection, cache_updated: stat.mtime.toISOString(),
    unlocked: achievements.filter(a => a.unlocked).length, total: achievements.length, achievements };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { console.log(JSON.stringify(await readSteamAchievements(), null, 2)); }
  catch (error) { console.error(JSON.stringify({ error: error.message })); process.exitCode = 1; }
}

