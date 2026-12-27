import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const manifest=JSON.parse(await fs.readFile(path.join(root,'docs/reports/v102-20games-manifest.json'),'utf8'));
const out=path.join(root,'mcp/tests/fixtures/v103');await fs.mkdir(out,{recursive:true});
for(const [number,step] of [[4,101],[15,317],[3,82]]) {
  const t=manifest.trials.find(t=>t.number===number);
  const bytes=await fs.readFile(path.join(os.homedir(),'AppData/Local/AotenjoAgent/runs',t.run_id+'.jsonl'));
  if(createHash('sha256').update(bytes).digest('hex')!==t.journal_sha256)throw Error('日志哈希不匹配');
  const rows=bytes.toString().trim().split(/\r?\n/).map(JSON.parse);
  const i=rows.find(x=>x.type==='intent'&&x.step===step),o=rows.find(x=>x.type==='observed'&&x.request_id===i.request_id);
  const state={...i.state,session:'fixture',revision:1};delete state.last_action;
  const value={source:{game:number,step,run_id:t.run_id,journal_sha256:t.journal_sha256,request_id:i.request_id},
    state,candidate:{...i.plan,planning:undefined,prediction:undefined,reason:undefined,score:i.plan.estimated_base_score},
    candidates:i.plan.planning.native_candidates,actual:o.state.score-i.state.score,
    finalScore:o.state.score,target:o.state.target};
  await fs.writeFile(path.join(out,`game${number}-step${step}.json`),JSON.stringify(value,null,2)+'\n');
}
console.log('已提取三份核验哈希的原始反例');
