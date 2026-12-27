import { promises as fs } from 'node:fs';
import path from 'node:path';
import { request, defaultBridgeDir } from './client.mjs';

import {MOD_VERSION} from './version.mjs';
import {levelCoverage} from './state-v5.mjs';
export const expected = Object.freeze({ bridge_version: 3, protocol_version: 2, mod_version: MOD_VERSION });
export async function diagnose({ dir = defaultBridgeDir(), gameDir } = {}) {
  const result = { expected, node: process.version, bridge_dir: dir, checks: {} };
  result.checks.node = { ok: Number(process.versions.node.split('.')[0]) >= 20 };
  try { result.checks.bridge_directory = { ok: (await fs.stat(dir)).isDirectory() }; }
  catch { result.checks.bridge_directory = { ok: false }; }
  if (gameDir) {
    const manifest = path.join(path.resolve(gameDir), 'Aotenjo_Data', 'StreamingAssets', 'mods', 'aotenjo_agent', 'modinfo.json');
    try {
      const data = JSON.parse(await fs.readFile(manifest, 'utf8'));
      result.checks.installed_mod = { ok: data.modID === 'aotenjo_agent' && data.version === expected.mod_version,
        version: data.version, manifest };
    } catch (e) { result.checks.installed_mod = { ok: false, manifest, error: e.code || 'INVALID_MANIFEST' }; }
  }
  try {
    const { state } = await request('state', {}, { dir, timeoutMs: 2500 });
    const compatible = Object.entries(expected).every(([key, value]) => state[key] === value);
    if(state.can_act) {
      const levels=levelCoverage(state);
      result.checks.scoring_data={ok:levels.complete&&!!state.knowledge?.deck_counts?.length,
        levels,error:state.knowledge_error};
    }
    result.checks.live_bridge = { ok: compatible, bridge_version: state.bridge_version,
      protocol_version: state.protocol_version, mod_version: state.mod_version, session: state.session,
      phase: state.phase, revision: state.revision };
  } catch (e) { result.checks.live_bridge = { ok: false, error: e.code || 'ERROR', message: e.message }; }
  result.ok = Object.values(result.checks).every(c => c.ok);
  return result;
}
