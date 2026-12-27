import fs from 'node:fs';
import {predictScore,projectedYakus,normalize} from '../mcp/catalog-v3.mjs';
import {splitSettled,selectedLayouts} from '../mcp/hand-layout-v3.mjs';
import {observeArtifacts,observeArtifactPlay} from '../mcp/artifact-memory.mjs';
import {resetAttempt,addAttemptSample,observeConfirmedDecision} from '../mcp/gains-v4.mjs';
import {observeBossRisk,bossRiskFor,bossPlayTarget} from '../mcp/boss-risk-v3.mjs';
import {historySample} from '../mcp/ledger-v3.mjs';
import {levelCoverage,prepareV5,updateV5} from '../mcp/state-v5.mjs';
import {planHand,planMenu} from '../mcp/strategy.mjs';
import {VERSION} from '../mcp/version.mjs';
import {discardApplied,tileVisitAfter} from '../mcp/auto.mjs';
import {retainedLoss} from '../mcp/tiles-v5.mjs';

const file=process.argv[2];
if(!file)throw Error('Usage: node scripts/replay-v5.mjs JOURNAL.jsonl [--hands=20,38] [--menus] [--detail]');
const rows=fs.readFileSync(file,'utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x));
const steps=new Set((process.argv.find(v=>v.startsWith('--hands='))||'').slice(8).split(',').map(Number));
const menus=process.argv.includes('--menus'),detail=process.argv.includes('--detail');
const ctx={memory:{},sales:0}, model={samples:[]}, pending=new Map(), baseline=[], revised=[], unknown={},changes=[];
const counters={hands:0,levelsComplete:0,plays:0,candidates:0,patternMatches:0,menus:0,menuChanged:0};
resetAttempt(ctx);
const signature=ys=>[...new Set(ys.map(normalize))].sort().join('/');
const policy=JSON.parse(fs.readFileSync(new URL('../config/v5.json',import.meta.url),'utf8'));
const full=process.argv.includes('--all-hands');
const scores=[],menuChanges=[],discardChecks=[],shopAudit=[],bossTargets=[];
let visit=null;
for(const row of rows) {
  if(row.type==='attempt_started'){resetAttempt(ctx);continue;}
  if(row.type==='artifact_catalog'){Object.assign(ctx.memory,row.entries);continue;}
  if(row.type==='intent'){pending.set(row.request_id,row);continue;}
  if(row.type!=='observed')continue;
  const item=pending.get(row.request_id); if(!item)continue;
  pending.delete(row.request_id);
  const {state:before,plan,step}=item, after=row.state;
  if(!before||!after)continue;
  const tileChanges=visit?.phase===before.phase?visit.count:0;
  visit=tileVisitAfter(visit,before,plan,after);
  if(plan.action==='discard'&&row.recovered)
    discardChecks.push({step,replacement:discardApplied(before,plan,after)});
  observeArtifacts(ctx,before);
  if(before.phase!=='shop')ctx.sales=0;
  let evaluated=plan;
  if(before.phase==='hand'&&before.can_act!==false&&before.tiles&&before.knowledge) {
    counters.hands++;
    const s=prepareV5(before,ctx);
    if(levelCoverage(s).complete)counters.levelsComplete++;
    const candidates=plan.planning?.native_candidates||[];
    const prior=splitSettled(s.knowledge.settled);
    for(const c of candidates) {
      const tiles=c.tiles.map(id=>s.tiles.find(t=>t.id===id));
      const layout=selectedLayouts(tiles)[0];if(!layout||!prior.valid)continue;
      counters.candidates++;
      const projected=projectedYakus(tiles,[...prior.blocks,...layout.blocks],prior.blocks.flat(),s);
      if(signature(c.yakus)===signature(projected))counters.patternMatches++;
    }
    if(before.can_act&&(full||steps.has(step))&&(Array.isArray(plan.planning?.native_candidates)||plan.reason?.startsWith('No scored'))) {
      const start=Date.now();
      const p=planHand(s,{status:'done',session:s.session,revision:s.revision,candidates},policy,
        {scoreModel:model,buildContext:ctx,bossMemory:ctx.bossRisk,considerGadgets:true});
      const gadget=p?.inventory_action==='use_gadget'&&s.can_inventory&&
        s.inventory?.gadgets?.some(g=>g.index===p.index&&g.can_use&&g.uses>0&&
          p.target.split('|')[0].split(',').every(id=>g.targets?.includes(id)));
      if(!p||!gadget&&(!p.planning||!['play','discard','skip'].includes(p.action))||
        p.action==='play'&&!candidates.some(c=>JSON.stringify(c.tiles)===JSON.stringify(p.tiles))||
        p.action==='discard'&&!(s.discards>0&&s.tiles.some(t=>t.id===p.tile_id))||
        p.action==='skip'&&!s.can_skip)throw Error('Invalid recommendation '+step);
      const names=p=>(p?.tiles||[p?.tile_id]).map(id=>s.tiles.find(t=>t.id===id)?.name);
      const risk=q=>{
        if(q.action!=='play')return;
        const layout=selectedLayouts(q.tiles.map(id=>s.tiles.find(t=>t.id===id)))[0];
        if(layout)return retainedLoss(s,layout.blocks[0],layout.pair);
      };
      changes.push({step,level:s.level,old:[plan.action,...names(plan)],now:[p?.action,...names(p)],mode:p?.planning?.mode,
        old_loss:risk(plan),new_loss:risk(p),safe_candidates:p.planning?.safe_pairs,gadget:p.gadget_evaluation,
        probability:p.planning?.probability,progress:p.planning?.progress,
        chosen_dominated:p.action==='discard'&&p.planning?.alternatives.find(x=>x.tile_id===p.tile_id)?.dominated===true,
        selected:p.action==='discard'?s.tiles.find(t=>t.id===p.tile_id)?.properties?.font?.key:undefined,
        alternatives:p.planning?.alternatives.length,trials:p.planning?.trials,ms:Date.now()-start});
    }
    if(plan.action==='play') {
      const candidate={...plan,score:plan.estimated_base_score};
      const tiles=plan.tiles.map(id=>s.tiles.find(t=>t.id===id));
      const pred=predictScore(s,candidate,tiles,model);
      const actual=after.score-before.score;
      if(s.boss) {
        const risk=bossRiskFor(s,ctx.bossRisk);
        const predicted=s.target*bossPlayTarget(risk,tiles,s.knowledge.settled,plan.yakus).ratio;
        bossTargets.push({step,boss:s.boss,old:plan.target_prediction?.after,predicted,actual:after.target});
      }
      evaluated={...plan,predicted_score:pred.mean,prediction:pred};
      if(!row.recovered&&before.level===after.level&&after.stage>before.stage&&actual>0&&plan.predicted_score>0) {
        counters.plays++;
        scores.push({step,level:s.level,actual,old:plan.predicted_score,revised:pred.mean,
          low:pred.low,high:pred.high,safe_low:pred.safe_low,unknown:pred.effects.unknown,
          incomplete:pred.effects.incomplete,random:pred.effects.detail.some(e=>e.range),
          pre_scoring:pred.pre_scoring});
        baseline.push(Math.abs(plan.predicted_score/actual-1));
        revised.push(Math.abs(pred.mean/actual-1));
        for(const k of pred.effects.unknown)unknown[k]=(unknown[k]||0)+1;
        if(detail)console.log(step,actual,Math.round(pred.mean),Math.round(pred.structural),Math.round(revised.at(-1)*100));
      }
    }
  } else if(menus&&before.can_choose&&['shop','path','tile_modify','tile_add','tile_delete'].includes(before.phase)) {
    const p=planMenu(before,policy,{buildContext:ctx,tileChanges});
    if(before.phase==='shop')shopAudit.push({step,level:before.level,old:plan.choice_id||plan.inventory_action,
      now:p?.choice_id||p?.inventory_action,reason:p?.reason,build:p?.build,money:before.money});
    if(detail)console.log('shop',step,plan.choice_id||plan.inventory_action,p?.choice_id||p?.inventory_action,p?.build?.target,p?.build?.pressure);
    counters.menus++;if(p?.choice_id!==plan.choice_id||p?.index!==plan.index){
      counters.menuChanged++;
      menuChanges.push({step,phase:before.phase,old:plan.choice_id||plan.inventory_action,
        now:p?.choice_id||p?.inventory_action,sold:p?.build?.sold,replacement:p?.build?.replacement,
        upgrade:p?.event_evaluation?.best});
    }
    if(p?.action==='choose'&&!before.options.some(o=>o.id===p.choice_id))throw Error('Unknown choice '+step);
    if(p?.action==='inventory'&&(!before.can_inventory||!before.inventory.artifacts.some(a=>a.index===p.index&&a.can_sell)))
      throw Error('Invalid inventory action '+step);
  }
  // Update only after computing the prediction. Simulated actions never
  // replace actions in the factual timeline.
  updateV5(ctx,before,evaluated,after);
  observeArtifactPlay(ctx,before,plan);
  observeBossRisk(ctx,before,plan,after);
  observeConfirmedDecision(ctx,before,plan,after,row.request_id);
  if(plan.inventory_action==='sell_artifact')ctx.sales++;
  const sample=historySample(before,evaluated,after,row.recovered);
  if(sample){model.samples.push(sample);addAttemptSample(ctx,sample);}
}
function metrics(xs){
  if(!xs.length)return null;
  const a=[...xs].sort((a,b)=>a-b);
  return {median:((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2),mean:xs.reduce((a,b)=>a+b)/xs.length,
    over30:xs.filter(x=>x>.3).length};
}
console.log(JSON.stringify({version:VERSION,...counters,original:metrics(baseline),replay:metrics(revised),
  unknown,scores,menuChanges,discardChecks,changes,shopAudit,bossTargets},null,2));
