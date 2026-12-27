import { readRun } from '../mcp/journal.mjs';
import { observeArtifacts, observeArtifactPlay, attachArtifactDetails } from '../mcp/artifact-memory.mjs';
import { predictScore } from '../mcp/catalog-v3.mjs';

const id=process.argv[2];
if(!id) { console.error('Usage: node scripts/audit-native-v3.mjs RUN_ID'); process.exit(1); }
const records=await readRun(id);
const evaluations=new Map(records.filter(r=>r.type==='decision_evaluation'&&r.measured&&r.actual>0)
  .map(r=>[r.request_id,r]));
const context={memory:{},acquired:{}}, intents=new Map(), errors=[], unknown={};
for(const r of records) {
  if(r.type==='attempt_started') {
    context.acquired={}; context.origamiWanMelds=0; context.erhuBlocks=0; context.knowledge={};
  }
  if(r.type==='artifact_catalog') Object.assign(context.memory,r.entries||{});
  if(r.type==='intent') {
    observeArtifacts(context,r.state); intents.set(r.request_id,r);
    const e=evaluations.get(r.request_id), p=r.plan;
    if(!e || p?.action!=='play' || !(p.estimated_base_score>0)) continue;
    const state=attachArtifactDetails(context,r.state);
    const tiles=(p.tiles||[]).map(id=>state.tiles?.find(t=>t.id===id));
    if(!tiles.length || tiles.some(t=>!t)) continue;
    const prediction=predictScore(state,{score:p.estimated_base_score,fu:p.fu,fan:p.fan,yakus:p.yakus},tiles,{samples:[]});
    const error=Math.abs(prediction.structural-e.actual)/e.actual;
    errors.push(error);
    if(error>.35) for(const key of prediction.effects.unknown) unknown[key]=(unknown[key]||0)+1;
  }
  if(r.type==='observed' && !r.recovered) {
    const intent=intents.get(r.request_id);
    if(intent) observeArtifactPlay(context,intent.state,intent.plan);
  }
}
errors.sort((a,b)=>a-b);
const quantile=q=>errors.length?errors[Math.floor((errors.length-1)*q)]:null;
console.log(JSON.stringify({samples:errors.length,median:quantile(.5),p75:quantile(.75),
  within_10_percent:errors.filter(e=>e<=.1).length,
  frequent_unknowns:Object.entries(unknown).sort((a,b)=>b[1]-a[1]).slice(0,12)},null,2));