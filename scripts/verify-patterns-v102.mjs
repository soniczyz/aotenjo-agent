// Compare the simulated yaku set to the engine's candidate list at the SAME state.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { prepareV5 } from '../mcp/state-v5.mjs';
import { splitSettled, selectedLayouts } from '../mcp/hand-layout-v3.mjs';
import { normalize, projectedYakus, createFanEstimator } from '../mcp/catalog-v3.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

const runs = process.argv[2] || join(homedir(), 'AppData/Local/AotenjoAgent/runs');
const manifest = JSON.parse(readFileSync(join(root, 'docs/reports/v1.0.1-benchmark-manifest.json')));
const tally = {candidates:0, no_layout:0, mismatches:0, missing:{}, extra:{}, substitutions:0,
  changed_fan:0, fan_up:0, fan_down:0, substitutions_changed_fan:0, trials:[], examples:[]};
const add = (bag, key) => { bag[key] = (bag[key] || 0) + 1; };
for (const {number, run_id} of manifest.trials) {
  const local = {trial:number, candidates:0, mismatches:0, affected_steps:[], missing:{}, extra:{}};
  const rows = readFileSync(join(runs, run_id+'.jsonl'), 'utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x));
  const settled = new Set(rows.filter(r=>r.type==='observed').map(r=>r.request_id));
  for (const {type,request_id,step,state,plan} of rows) {
    if(type!=='intent' || !settled.has(request_id) || !plan.planning?.native_candidates?.length) continue;
    const s = prepareV5(state), prior = splitSettled(s.knowledge.settled);
    const fan = createFanEstimator(s,plan.planning.native_candidates);
    for(const c of plan.planning.native_candidates) {
      const tiles = c.tiles.map(id=>s.tiles.find(t=>t.id===id));
      const layout = selectedLayouts(tiles)[0];
      if(!layout || !prior.valid) {tally.no_layout++; continue;}
      const blocks = [...prior.blocks,...layout.blocks];
      const projected = projectedYakus(tiles,blocks,prior.blocks.flat(),s);
      const predicted = new Set(projected.map(normalize));
      const actual = new Set(c.yakus.map(normalize));
      const missing = [...actual].filter(x=>!predicted.has(x));
      const extra = [...predicted].filter(x=>!actual.has(x));
      tally.candidates++; local.candidates++;
      if(!missing.length && !extra.length) continue;
      const substitution = missing.includes('quandaiyao') && extra.includes('chunquandaiyao');
      if(substitution) tally.substitutions++;
      // Isolate the set difference by keeping estimator, state and stage fixed.
      const withNativeNames = fan(c.yakus,blocks.length), withProjectedNames = fan(projected,blocks.length);
      const delta = withProjectedNames - withNativeNames;
      if(Math.abs(delta)>1e-6) {
        tally.changed_fan++;
        if(substitution) tally.substitutions_changed_fan++;
        tally[delta>0?'fan_up':'fan_down']++;
      }
      for(const row of [local,tally]) {
        row.mismatches++;
        for(const y of missing) add(row.missing,y);
        for(const y of extra) add(row.extra,y);
      }
      if(local.affected_steps.at(-1)!==step) {
        local.affected_steps.push(step);
        if(local.affected_steps.length<=3)
          tally.examples.push({trial:number,step,level:s.level,stage:s.stage,tiles:c.tiles,missing,extra,
            withNativeNames,withProjectedNames,engine_fan:c.fan});
      }
    }
  }
  tally.trials.push(local);
}
const data = JSON.stringify(tally,null,2)+'\n';
if(process.argv[3]) writeFileSync(process.argv[3],data);
else process.stdout.write(data);
