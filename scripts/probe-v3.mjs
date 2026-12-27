// Diagnose hypothetical versus native candidate scoring on recorded visible hands.
import { readRun } from '../mcp/journal.mjs';
import { makeHistoryModel } from '../mcp/ledger-v3.mjs';
import { inspectProjection } from '../mcp/planner-v3.mjs';
const id=process.argv[2];
if(!id) throw new Error('Usage: node scripts/probe-v3.mjs RUN_ID');
const records=await readRun(id), model=makeHistoryModel(), out=[];
for(const r of records) {
  if(r.type!=='intent' || !r.state?.knowledge || !r.plan?.planning?.native_candidates) continue;
  const p=inspectProjection(r.state,r.plan.planning.native_candidates,model);
  if(p) out.push({step:r.step,level:r.state.level,stage:r.state.stage,...p});
}
console.log(JSON.stringify(out.slice(-40),null,2));
