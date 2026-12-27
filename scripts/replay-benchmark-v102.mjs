import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {VERSION} from '../mcp/version.mjs';
const exec=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const runs=process.argv[2]||join(homedir(),'AppData/Local/AotenjoAgent/runs');
const outDir=process.argv[3]||join(root,'logs','v102-replay');
const input=JSON.parse(readFileSync(join(root,'docs/audit/v5-evidence.json')));
mkdirSync(outDir,{recursive:true});
const pending=[...input.games];
const report={version:VERSION,games:[],large_errors:[],ranking:[]};
async function worker() {
  while(pending.length) {
    const {trial,journal,sha256,level}=pending.shift(),file=join(runs,journal+'.jsonl');
    if(createHash('sha256').update(readFileSync(file)).digest('hex')!==sha256)throw Error('Journal changed '+journal);
    const {stdout}=await exec(process.execPath,['scripts/replay-v5.mjs',file,'--all-hands','--menus'],
      {cwd:root,maxBuffer:40*1024*1024,windowsHide:true});
    const r=JSON.parse(stdout);
    writeFileSync(join(outDir,trial+'.json'),stdout);
    const samples=r.scores.map(s=>({...s,trial,before:Math.abs(s.old/s.actual-1),after:Math.abs(s.revised/s.actual-1)}));
    report.large_errors.push(...samples.filter(x=>x.before>.3||x.after>.3));
    const checks=input.discard_evidence.filter(x=>x.trial===trial);
    for(const x of checks){
      const step=r.changes.find(c=>c.step===x.step);
      if(!step)throw Error('Missing historical alternative');
      report.ranking.push({trial,step:x.step,now:step.now,dominated:step.chosen_dominated,probability:step.probability});
    }
    const shops=[level-1,level].map(k=>{
      const steps=r.shopAudit.filter(x=>x.level===k);
      return {level:k,visits:steps.length,first:steps[0],last:steps.at(-1),changed:steps.filter(x=>x.old!==x.now).map(x=>[x.step,x.old,x.now])};
    });
    const target_errors=r.bossTargets.filter(x=>Math.abs(x.predicted/x.actual-1)>1e-5);
    report.games.push({trial,journal,plays:r.plays,levels:r.levelsComplete,before:r.original,after:r.replay,
      candidates:r.candidates,matched:r.patternMatches,plans:r.changes.length,changed:r.changes.filter(x=>x.old[0]!==x.now[0]).length,
      gadgets:r.changes.filter(x=>x.gadget).length,menus:r.menus,menu_changes:r.menuChanged,
      targets:r.bossTargets.length,target_errors,unknown:r.unknown,shops});
    console.log('trial',trial,'done',r.changes.length,'plans',r.menuChanged,'menu changes');
  }
}
await Promise.all(Array.from({length:4},worker));
for(const rows of [report.games,report.large_errors,report.ranking])rows.sort((a,b)=>a.trial-b.trial||a.step-b.step);
const sum=f=>report.games.reduce((n,g)=>n+f(g),0),hands=sum(g=>g.plays);
const counts=['levels','candidates','matched','plans','changed','gadgets','menus','menu_changes','targets'];
report.total={...Object.fromEntries(counts.map(k=>[k,sum(g=>g[k])])),hands,
  before:sum(g=>g.before.mean*g.plays)/hands,after:sum(g=>g.after.mean*g.plays)/hands,
  over30:sum(g=>g.after.over30),target_errors:sum(g=>g.target_errors.length),
  dominated:report.ranking.filter(x=>x.dominated).length,ranking_cases:report.ranking.length};
writeFileSync(join(outDir,'report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report.total));
