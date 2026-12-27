import { promises as fs } from 'node:fs';
import { listRuns, readRun } from '../mcp/journal.mjs';
import { historySample, evaluatePlay } from '../mcp/ledger-v3.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ids=(await listRuns()).map(r=>r.id).reverse();
const samples=[], stats={plays:0,measured:0,targetChanges:0,recovered:0,predicted:0};
for (const id of ids) {
  const records=await readRun(id), intents=new Map();
  const recoveredIds=new Set(records.filter(r=>r.type==='recovered_action').map(r=>r.request_id));
  for (const r of records) {
    if (r.type==='intent') intents.set(r.request_id,r);
    if (r.type!=='observed') continue;
    const i=intents.get(r.request_id);
    if (!i || i.plan?.action!=='play') continue;
    const e=evaluatePlay(i.state,i.plan,r.state,{recovered:Boolean(r.recovered || recoveredIds.has(r.request_id))});
    stats.plays++; if(e.measured) stats.measured++;
    if(e.target_changed) stats.targetChanges++;
    if(e.recovered) stats.recovered++;
    if(e.predicted!==null && e.measured) stats.predicted++;
    const s=historySample(i.state,i.plan,r.state,Boolean(r.recovered || recoveredIds.has(r.request_id)));
    if(s) samples.push({...s,time:r.time,run_id:id});
  }
}
const dest=process.argv[2] || fileURLToPath(new URL('../data/decision-calibration-v3.json',import.meta.url));
const tmp=dest+'.tmp-'+process.pid;
await fs.writeFile(tmp,JSON.stringify({schema:3,stats,samples:samples.slice(-2000)},null,2)+'\n',{flag:'wx'});
await fs.rename(tmp,path.resolve(dest));
console.log(JSON.stringify({output:dest,...stats,samples:Math.min(samples.length,2000)}));
