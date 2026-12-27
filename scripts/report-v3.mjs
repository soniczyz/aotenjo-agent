// P14: report observed outcomes and score calibration. Optional shadow replay
// measures decision disagreement, never counterfactual win rates.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { listRuns, readRun } from '../mcp/journal.mjs';
import { evaluatePlay, makeHistoryModel } from '../mcp/ledger-v3.mjs';
import { planRoundV3 } from '../mcp/planner-v3.mjs';
import { wilson, policyId } from '../mcp/evaluate.mjs';

export function summarizeV3(journals) {
  const groups=new Map(), levels=new Map(), decisions={play:0,discard:0,skip:0};
  const totals={plays:0,measured:0,predicted:0,recovered:0,targetChanges:0,intervals:0,covered:0};
  for(const records of journals) {
    const start=records[0]||{}, intents=new Map(), recovery=new Set(records.filter(r=>r.type==='recovered_action').map(r=>r.request_id));
    const seen=new Set(), groupKey=policyId(start.policy,start.mode,start.agent_version||'legacy');
    if(!groups.has(groupKey)) groups.set(groupKey,{id:groupKey,version:start.agent_version||'legacy',mode:start.mode||'legacy',wins:0,completed:0});
    const group=groups.get(groupKey);
    for(const r of records) {
      if(r.type==='intent') {
        intents.set(r.request_id,r);
        if(r.plan?.planning && r.plan.action in decisions) decisions[r.plan.action]++;
      }
      if(r.type==='run_finished' && ['victory','defeat'].includes(r.result)) {
        const key=r.attempt_id || r.key || r.time;
        if(!seen.has(key)){seen.add(key);group.completed++;if(r.result==='victory')group.wins++;}
      }
      if(r.type!=='observed') continue;
      const i=intents.get(r.request_id);
      if(!i || i.plan?.action!=='play') continue;
      const e=evaluatePlay(i.state,i.plan,r.state,{recovered:Boolean(r.recovered||recovery.has(r.request_id))});
      totals.plays++; if(e.recovered){totals.recovered++;continue;}
      if(!e.measured) continue;
      totals.measured++; if(e.target_changed) totals.targetChanges++;
      const key=String(i.state?.level ?? '?');
      if(!levels.has(key)) levels.set(key,{level:key,n:0,errors:[],intervals:0,covered:0});
      const l=levels.get(key);
      if(e.relative_error!==null) {
        totals.predicted++;l.n++;l.errors.push(Math.abs(e.relative_error));
        const p=i.plan.prediction;
        if(Number.isFinite(p?.low)&&Number.isFinite(p?.high)) {
          totals.intervals++;l.intervals++;
          if(e.actual>=p.low && e.actual<=p.high){totals.covered++;l.covered++;}
        }
      }
    }
  }
  return {groups:[...groups.values()].map(g=>({...g,winRate:g.completed?g.wins/g.completed:null,
    wilson95:wilson(g.wins,g.completed)})),totals,decisions,
    levels:[...levels.values()].map(l=>({...l,errors:undefined,meanAbsoluteRelativeError:l.errors.length?
      l.errors.reduce((a,b)=>a+b,0)/l.errors.length:null})).sort((a,b)=>Number(a.level)-Number(b.level))};
}
async function shadow(records,count) {
  const model=makeHistoryModel(), variants=[{trials:24,maxPlays:4},{trials:48,maxPlays:6},{trials:96,maxPlays:8}];
  const samples=records.filter(r=>r.type==='intent' && r.state?.knowledge && r.plan?.planning?.native_candidates).slice(-count);
  const out=[];
  for(const variant of variants) {
    let compared=0,changed=0;
    for(const r of samples) {
      const state={...r.state,can_act:true};
      const analysis={status:'done',session:state.session,revision:state.revision,candidates:r.plan.planning.native_candidates};
      const p=planRoundV3(state,analysis,{model,...variant});
      if(!p) continue;
      const key=x=>x.action==='play'?x.action+':'+[...(x.tiles||[])].sort().join(','):x.action+':'+(x.tile_id||'');
      compared++; if(key(p)!==key(r.plan))changed++;
    }
    out.push({...variant,compared,changed});
  }
  return {note:'Shadow actions use historical visible states. Disagreement does not measure counterfactual wins.',variants:out};
}
async function main(args) {
  const ids=args.filter(x=>!x.startsWith('--') && !/^\d+$/.test(x));
  const n=args.includes('--shadow')?Math.max(1,Math.min(100,Number(args[args.indexOf('--shadow')+1])||5)):0;
  const list=ids.length?ids:(await listRuns()).map(x=>x.id);
  const journals=await Promise.all(list.map(id=>readRun(id)));
  const report=summarizeV3(journals);
  if(n) report.shadow=await shadow(journals.flat(),n);
  console.log(JSON.stringify(report,null,2));
}
if(process.argv[1] && fileURLToPath(import.meta.url)===path.resolve(process.argv[1])) {
  try {await main(process.argv.slice(2));} catch(e){console.error(e.message);process.exitCode=1;}
}
