import {generate} from './planner-v3.mjs';
import {projectedYakus,createFanEstimator,predictScore} from './catalog-v3.mjs';
import {splitSettled,selectedLayouts} from './hand-layout-v3.mjs';
import {tileKey} from './solver.mjs';
import {bossRiskFor,bossPlayTarget,discardFactor,targetBudget} from './boss-risk-v3.mjs';
import {transitionEstimate} from './ledger-v3.mjs';
import {prepareV5,levelCoverage} from './state-v5.mjs';
import {routesFor,discardCosts} from './routes-v5.mjs';
import {nextBlock,variant,publicDeck,retainedLoss,discardTransition,drawnTile,cleanses,exposesMeld,hasBoss,corruptUnused,randomizeUnusedSuits,suppressUnused,attr,numbered,withMask} from './tiles-v5.mjs';
import {observeArtifactPlay} from './artifact-memory.mjs';
import {bossTactics,knowledgeAfterBossPlay} from './boss-tactics-v5.mjs';

const sumFu=tiles=>tiles.reduce((v,t)=>v+(t.base_fu??(Number.isInteger(t.order)?5+Math.abs(t.order-5):6)),0);
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const unique=(xs,key)=>[...new Map(xs.map(x=>[key(x),x])).values()];
const signature=(tiles,f)=>tiles.map(f).sort().join('|');
const remaining=w=>w.max_stage-w.stage;
const ids=ts=>ts.map(t=>t.id);
const riskRules=['straightless','desireless','colorless','unobstinate','directionless','unwashed','greedless'];
const stableSort=(a,b)=>b.value-a.value;
function shuffle(deck,seed) {
  let x=seed>>>0;
  const rand=()=>((x=(Math.imul(x,1664525)+1013904223)>>>0)/4294967296);
  const a=deck.slice();
  for(let i=a.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
  return {deck:a,rolls:Array.from({length:12},rand)};
}
function sample(p,r) {
  if(p.outcomes?.length)return p.outcomes[Math.floor(r*p.outcomes.length)];
  return r<.15?p.low:r>.85?p.high:p.mean;
}
function makePlay(w,ts,c,p,profile,blocks) {
  const change=bossPlayTarget(w.risk,ts,w.settled,c.yakus||[]);
  const ratio=riskRules.some(k=>w.risk[k])?change.ratio:w.transition.targetRatio;
  const target=w.target*ratio, growth=profile.growth(ts);
  blocks??=selectedLayouts(ts)[0];
  const loss=retainedLoss(w,blocks?.blocks[0],blocks?.pair);
  // Use a rough future cost for pruning only. Rollouts settle each actual
  // retained tile again on later stages and never deduct this estimate.
  const futureCost=loss.future*(loss.fan*(c.fu+(p.effects?.fu||0))+loss.fu*c.fan);
  const clears=Number.isFinite(p.safe_low)&&w.score+p.safe_low>=target;
  const value=(w.score+p.mean-(clears?0:futureCost))/target+.012*growth;
  return {action:'play',ts,c,p,change,target,growth,value,blocks,loss,futureCost};
}
function shortlist(plays,limit) {
  const ordered=[...plays].sort(stableSort);
  const faces=new Set(),variants=new Set(),first=[],extra=[];
  for(const a of ordered) {
    const face=signature(a.ts,tileKey),sig=signature(a.ts,variant);
    if(variants.has(sig))continue;
    variants.add(sig);
    if(!faces.has(face)){first.push(a);faces.add(face);}else extra.push(a);
  }
  return [...first,...extra].slice(0,limit);
}
function advanceArtifacts(w,a) {
  const fresh={...w.artifact_details};
  const items=(w.inventory?.artifacts||[]).map(item=>{
    if(item.key==='artifact_dart_name'&&a.p.pre_scoring?.dart)
      return {...item,target_suit:({Suo:'Wan',Wan:'Bing',Bing:'Suo'})[a.p.pre_scoring.dart]};
    if(['artifact_jade_ring_name','artifact_void_teapot_name'].includes(item.key)&&
      a.p.effects?.detail.some(e=>e.key===item.key&&e.upgrade)&&!w.upgraded?.has(item.key)) {
      w.upgraded=new Set(w.upgraded).add(item.key);
      return {...item,level:item.level+1};
    }
    if(item.key==='artifact_origami_bear_name'&&Number.isInteger(item.level)&&
       String(a.blocks?.blocks[0]?.[0].category).startsWith('Wan'))return {...item,level:Math.max(0,item.level-1)};
    if(item.key==='artifact_pipa_name'&&Number.isInteger(item.counter))
      return {...item,active:item.active||item.counter===0,counter:item.counter===0?4:Math.max(0,item.counter-1)};
    return item;
  });
  const pipa=fresh.artifact_pipa_name;
  if(Number.isInteger(pipa?.counter))fresh.artifact_pipa_name={...pipa,active:pipa.active||pipa.counter===0,counter:pipa.counter===0?4:pipa.counter-1};
  if(w.artifacts?.some(k=>/jigsaw_|tricolor_flower|fire_axe|erhu|origami_bear/.test(k))) {
    const memory={...w.memory,jigsawLevels:{...w.memory.jigsawLevels},tricolor:w.memory.tricolor?{...w.memory.tricolor}:undefined};
    observeArtifactPlay(memory,{...w,knowledge:{...w.knowledge,settled:w.settled}},{action:'play',tiles:ids(a.ts)});
    w.memory=memory;
    for(const [k,d] of Object.entries(fresh))fresh[k]={...d,
      ...(k.includes('origami_bear')?{origami_upgraded:d.origami_upgraded||memory.origamiWanMelds>=4}:{}),
      ...(k.includes('fire_axe')?{fire_axe_fan:memory.fireAxeLevel}:{}),
      ...(k.includes('tricolor_flower')?{tricolor_level:memory.tricolor?.level}:{}),
      ...(k.includes('erhu')?{erhu_blocks:memory.erhuBlocks}:{}),
      ...(k.includes('jigsaw_')?{jigsaw_level:memory.jigsawLevels[k]}:{})};
  }
  w.artifact_details=fresh;
  if(a.p.pre_scoring?.dart)w.artifact_details={...fresh,artifact_dart_name:{...fresh.artifact_dart_name,
    target_suit:({Suo:'Wan',Wan:'Bing',Bing:'Suo'})[a.p.pre_scoring.dart]}};
  w.inventory={artifacts:items};
}
function advance(w,a,scenario) {
  function draw(n) {
    for(let i=0;i<n&&w.cursor<scenario.deck.length;i++) {
      const t=drawnTile(w,scenario.deck[w.cursor++]);w.tiles.push({...t,id:'sim:'+w.cursor});
    }
  }
  if(a.action==='discard') {
    const refill=discardTransition(w,a.tile);
    w.discards--;w.seeks++;
    if(!refill)return;
    w.target*=discardFactor(w.risk);
    draw(1);return;
  }
  if(a.action==='skip'){w.stage++;w.discards+=w.skip_discard_reward||0;w.seeks=0;return;}
  w.score+=sample(a.p,scenario.rolls[w.stage%12]);w.target=a.target;
  w.risk=a.change.risk;
  w.discards+=w.transition.discardGain+(a.ts.length===6?2:0);
  advanceArtifacts(w,a);
  const knowledge=knowledgeAfterBossPlay(w,a.c.yakus);
  if(knowledge!==w.knowledge){w.knowledge=knowledge;w.skillEpoch=(w.skillEpoch||0)+1;}
  const used=new Set(ids(a.ts));
  w.tiles=w.tiles.filter(t=>!used.has(t.id));
  if(a.p.effects?.detail.some(d=>d.corrupt_unused))
    w.tiles=corruptUnused(w.tiles,scenario.rolls.slice((w.stage*3)%9));
  if(!w.boss_rules?.harder&&hasBoss(w,'Undetermined'))
    w.tiles=randomizeUnusedSuits(w.tiles,scenario.rolls.slice(w.stage%9));
  if(!w.boss_rules?.harder&&hasBoss(w,'Powerless'))
    w.tiles=suppressUnused(w.tiles,scenario.rolls.slice(w.stage%9));
  const prior=splitSettled(w.settled).blocks.flat();
  const transformed=new Set(a.p.effects?.detail.filter(e=>e.transformed).flatMap(e=>e.transformed)||[]);
  const applyTransform=t=>transformed.has(t.id)?{...t,properties:{...t.properties,
    material:{key:'copper_material',debuff:false}}}:t;
  w.settled=a.blocks?[...prior,...nextBlock(w,prior,a.blocks.blocks.flat().map(applyTransform),a.blocks.pair),...a.blocks.pair.map(applyTransform)]:[...prior,...a.ts.map(applyTransform)];
  w.stage++;w.seeks=0;draw(a.ts.length);
}

// Use the native evidence for the exact yaku, never the total multiplier of
// the most similar hand. Hypothetical tiles never become executable actions.
function projector(s,cs,model) {
  const fan=createFanEstimator(s,cs), cache=new Map();
  return function project(w,hand,profile) {
    const currentFan=w.skillEpoch?createFanEstimator(w):fan;
    const old=splitSettled(w.settled);
    if(!old.valid)return [];
    const key=signature(w.settled,variant)+'#'+w.stage+'#'+JSON.stringify(w.knowledge?.yaku_levels)+'#'+JSON.stringify(w.artifact_details)+'#'+
      (w.inventory?.artifacts||[]).map(a=>[a.level,a.counter,a.active].join('/')).join(',');
    const rows=[];
    for(const shape of generate(hand,profile.priority)) {
      const ts=shape.tiles;
      const sig=key+'#'+signature(ts,variant);
      let entry=cache.get(sig);
      const block=shape.blocks[0],pair=shape.blocks[1];
      if(!entry) {
        const blocks=[...old.blocks,block];
        const yakus=projectedYakus(ts,blocks,old.blocks.flat(),w);
        const f=currentFan(yakus,blocks.length),fu=sumFu([...old.blocks.flat(),...ts]);
        if(!(f>0&&fu>0))continue;
        const c={fu,fan:f,score:f*fu,yakus,settled:w.settled};
        const p=predictScore(w,c,ts,model);
        entry={c,p};if(cache.size>5000)cache.clear();cache.set(sig,entry);
      }
      rows.push(makePlay(w,ts,entry.c,entry.p,profile,{blocks:[block],pair}));
    }
    return rows.sort(stableSort);
  };
}
function drawOptions(w,plays,profile,deck,project,mode) {
  const costs=unique(discardCosts(w.tiles,profile),d=>variant(d.tile));
  const rows=costs.map(d=>({...d,action:'discard',hits:0,finish:0,value:0,peak:0}));
  const groups=new Map();
  for(const t of deck) {
    const k=variant(t);
    if(!groups.has(k))groups.set(k,{tile:t,count:0});
    groups.get(k).count++;
  }
  const short=remaining(w)===1;
  for(const d of rows.filter(d=>cleanses(d.tile))) {
    const child={...w};
    discardTransition(child,d.tile);
    const best=project(child,child.tiles,routesFor(child,child.tiles,child.settled))[0];
    if(best) {
      d.peak=(w.score+best.p.mean)/best.target;
      d.value=Math.min(1.3,d.peak);
      d.hits=deck.length;
      if(d.peak>=1)d.finish=deck.length;
    }
  }
  for(const {tile,count} of groups.values()) {
    const next={...tile,id:'draw'};
    const improved=project(w,[...w.tiles,next],profile).filter(a=>a.ts.some(t=>t.id==='draw'));
    const options=[...plays,...improved].sort(stableSort);
    for(const d of rows) {
      if(cleanses(d.tile))continue;
      const best=options.find(a=>!a.ts.some(t=>t.id===d.tile.id));
      if(!best)continue;
      const ratio=(w.score+best.p.mean)/(best.target*discardFactor(w.risk));
      d.value+=count*Math.min(1.3,ratio-(ratio>=1?0:best.futureCost/best.target))/deck.length;
      d.hits+=count;
      if(ratio>=1)d.finish+=count;
      d.peak=Math.max(d.peak,ratio);
    }
  }
  for(const d of rows) {
    d.value+=d.hits/deck.length*.12+d.finish/deck.length*(short?3:.6)-d.cost*(short?.006:.018);
    if(mode==='rescue')d.value+=.07*Math.min(1.4,d.peak);
  }
  rows.sort(stableSort);
  const best=rows.slice(0,3);
  // Keep a structural alternative when one-draw score rankings concentrate
  // on the same local route. Every option is evaluated on paired scenarios.
  const structural=costs.slice(0,2).map(d=>rows.find(r=>r.tile.id===d.tile.id));
  for(const d of structural)if(d&&!best.includes(d))best.push(d);
  if(plays.length) {
    const safe=rows.find(d=>!plays[0].ts.some(t=>t.id===d.tile.id));
    if(safe&&!best.includes(safe))best.push(safe);
    if(mode==='rescue') {
      const split=rows.find(d=>plays[0].ts.some(t=>t.id===d.tile.id));
      if(split&&!best.includes(split))best.push(split);
    }
  }
  return best;
}
function continuation(w,profile,project,canDraw) {
  const plays=project(w,w.tiles,profile),best=plays[0];
  const last=remaining(w)===1;
  const need=best?(best.target-w.score)/remaining(w):Infinity;
  if(canDraw&&w.discards>0&&w.seeks<16&&(!best||
    (best.loss.trigger&&w.score+best.p.low<best.target&&w.discards>=remaining(w)&&!w.risk.unyielding)||
    (best.p.mean<need*(last?1:.86)&&w.discards>=remaining(w)&&!w.risk.unyielding))) {
    const ds=discardCosts(w.tiles,profile);
    const protectedTiles=best?.loss.trigger?best.blocks.blocks.flat():best?.ts;
    const safe=best&&ds.find(d=>!protectedTiles.some(t=>t.id===d.tile.id));
    const d=safe||ds[0];if(d)return [{action:'discard',tile:d.tile}];
  }
  if(best)return shortlist(plays,2);
  if(!last&&w.can_skip&&w.skip_discard_reward>0)return [{action:'skip'}];
  return [];
}
function simulate(root,first,scenario,project,depth) {
  const w={...root,cursor:0,seeks:0};
  advance(w,first,scenario);
  // Compare two continuations on retained tiles only. Using the sampled
  // refill to decide which branch to take would bias clearance upward.
  let branches=0;
  for(let i=0;i<64&&w.score<w.target&&remaining(w)>0;i++) {
    const profile=routesFor(w,w.tiles,w.settled);
    const options=continuation(w,profile,project,w.cursor<scenario.deck.length);
    if(!options.length)break;
    let chosen=options[0];
    if(depth>1&&branches<depth-1&&remaining(w)>1&&options.length>1&&w.score+chosen.p.low<chosen.target) {
      branches++;
      const beam=options.slice(0,depth).map(a=>{
        const child={...w};
        advance(child,a,{deck:[],rolls:Array(12).fill(.5)});
        const retained=project(child,child.tiles,routesFor(child,child.tiles,child.settled))[0];
        const value=a.value+.45*(retained?.p.mean||0)/(retained?.target||a.target);
        return {a,value};
      });
      chosen=beam.sort(stableSort)[0].a;
    }
    advance(w,chosen,scenario);
  }
  const progress=Math.min(1.5,w.score/w.target);
  return {win:Number(progress>=1),progress};
}
// Draw lookahead ranks which tiles to simulate. Its absolute score includes
// the whole hand and must never be added again when comparing play vs draw.
export function rankRoundV5(metrics,w,mode) {
  const plays=metrics.filter(m=>m.a.action==='play');
  for(const m of metrics) {
    const a=m.a,draw=a.action==='discard',paid=draw&&w.risk.unyielding&&!cleanses(a.tile);
    const upside=mode==='push'||mode==='rescue';
    const weight=upside?(w.risk.unyielding?.32:.60):.15;
    m.tie=weight*m.tail+(1-weight)*m.progress;
    // The target increase is already in the rollout. Price only the lost
    // option of spending this finite discard later, not the 3% a second time.
    if(draw)m.tie-=(paid?.012:.003)/Math.max(1,w.discards);
    if(a.action==='play'&&remaining(w)>1)
      m.tie+=.01*a.growth+(mode==='develop'&&!a.loss.trigger?.035:0);
    m.dominated=paid&&m.probability===0&&plays.some(p=>p.progress>=m.progress&&p.tail>=m.tail);
  }
  metrics.sort((a,b)=>b.probability-a.probability||Number(a.dominated)-Number(b.dominated)||b.tie-a.tie);
  return metrics[0];
}
// Compare a limited number of legal single-tile transformations against the
// selected action on identical draws. Never execute the projected follow-up.
export function gadgetScenarios(w) {
  const out=[];
  if(!w.can_inventory||!w.can_act)return out;
  for(const g of w.inventory?.gadgets||[]) {
    if(!g.can_use||!(g.uses>0)||!Number.isSafeInteger(g.index))continue;
    const allowed=new Set(g.targets||[]);
    const recolor=(t,category,order=t.order)=>({...t,category,order,
      // Native GetBaseFu reads the physical base, not temporary transforms.
      base_fu:t.base_fu,
      uncertain:t.uncertain||!!attr(t,'font')&&attr(t,'font')!=='plain_font',
      red:attr(t,'font')&&attr(t,'font')!=='plain_font'?undefined:
        category==='Jian'?order===7:category==='Wan'||(category==='Suo'?[1,5,7,9]:[1,3,5,6,7,9]).includes(order)});
    if(g.key==='whistle'&&w.settled.length>=2&&g.max_targets>=2) {
      for(let i=0;i<w.tiles.length;i++)for(let j=i+1;j<w.tiles.length;j++) {
        const a=w.tiles[i],b=w.tiles[j];
        if(!allowed.has(a.id)||!allowed.has(b.id)||tileKey(a)!==tileKey(b))continue;
        const pair=w.settled.slice(-2).map((t,k)=>({...t,id:'sim:pair:'+k}));
        out.push({g,id:[a.id,b.id].join(','),child:{...w,tiles:w.tiles.filter(t=>t!==a&&t!==b).concat(pair),
          settled:[...w.settled.slice(0,-2),a,b]}});
      }
      continue;
    }
    if(g.key.startsWith('magic_brush_')&&g.max_targets>=3) {
      const category=({wan:'Wan',suo:'Suo',bing:'Bing'})[g.key.slice(12)];
      if(!category)continue;
      const groups=generate(w.tiles).map(x=>({block:x.blocks[0],settled:false}));
      for(const block of splitSettled(w.settled).blocks)groups.push({settled:true,block:block.map(t=>{
        const index=w.settled.indexOf(t);return {...t,id:w.settled_tiles?.[index]?.id};
      })});
      const seen=new Set();
      for(const group of groups) {
        const {block}=group;
        const ids=block.map(t=>t.id),key=[...ids].sort().join(',');
        if(seen.has(key)||block.length>g.max_targets||!block.every(t=>numbered(t)&&allowed.has(t.id)))continue;
        seen.add(key);const changed=new Set(ids);
        const boost=block.every(t=>String(t.category).split(':')[0].trim()===category);
        const artifacts=(w.inventory.artifacts||[]).map(a=>boost&&a.key==='artifact_paint_bucket_name'&&Number.isInteger(a.level)?{...a,level:a.level+1}:a);
        out.push({g,id:ids.join(','),child:{...w,
          tiles:group.settled?w.tiles:w.tiles.map(t=>changed.has(t.id)?recolor(t,category):t),
          settled:group.settled?w.settled.map((t,i)=>changed.has(w.settled_tiles?.[i]?.id)?recolor(t,category):t):w.settled,
          inventory:{...w.inventory,artifacts}}});
      }
      continue;
    }
    if(g.key==='ink_brush'||g.key==='mini_brush') {
      for(const t of w.tiles.filter(t=>allowed.has(t.id))) {
        if(g.key==='ink_brush') {
          if(!['Wan','Feng'].includes(String(t.category).split(':')[0].trim()))continue;
          out.push({g,id:t.id,children:[5,6,7].map(order=>({...w,tiles:w.tiles.map(x=>x===t?recolor(x,'Jian',order):x)}))});
        } else if(numbered(t))for(const category of ['Wan','Bing','Suo']) {
          if(String(t.category).split(':')[0].trim()===category)continue;
          out.push({g,id:t.id+'|'+category,child:{...w,tiles:w.tiles.map(x=>x===t?recolor(x,category):x)}});
        }
      }
      continue;
    }
    if(g.max_targets!==1)continue;
    const delta=g.key==='rice'?-1:g.key==='red_marker'?1:0;
    if(!delta&&g.key!=='whisk')continue;
    for(const id of g.targets||[]) {
      const i=w.tiles.findIndex(t=>t.id===id);
      const j=(w.settled_tiles||[]).findIndex(t=>t.id===id);
      const t=i>=0?w.tiles[i]:w.settled[j];
      if(!t||i<0&&(j<0||j>=w.settled.length-2||delta))continue;
      let next;
      if(delta) {
        const order=t.order+delta;
        if(!numbered(t)||order<1||order>9)continue;
        const suit=t.category.split(':')[0].trim();
        const red=suit==='Wan'||(suit==='Suo'?[1,5,7,9]:[1,3,5,6,7,9]).includes(order);
        next={...t,order,red};
      } else {
        if(!t.debuffed&&!t.properties?.mask?.debuff&&!t.properties?.font?.debuff)continue;
        if(cleanses(t)&&w.artifacts?.includes('artifact_amethyst_amulet_name'))continue;
        next=t.properties?.mask?.debuff?withMask(t,'none_mask'):{...t};
        if(t.properties?.font?.debuff)next.properties={...next.properties,font:{key:'plain_font',debuff:false}};
        if(attr(next,'mask')===attr(t,'mask')&&attr(next,'font')===attr(t,'font'))continue;
        next.debuffed=false;
      }
      const child=i>=0?{...w,tiles:w.tiles.with(i,next)}:{...w,settled:w.settled.with(j,next)};
      out.push({g,id,child});
    }
  }
  return out;
}
function compareGadget(w,base,deck,seed,project) {
  const choices=gadgetScenarios(w).map(x=>{
    const branches=(x.children||[x.child]).map(child=>({child,play:project(child,child.tiles,routesFor(child,child.tiles,child.settled))[0]}));
    return {...x,branches,value:branches.reduce((n,b)=>n+(b.play?.value||0),0)/branches.length};
  }).filter(x=>x.branches.some(b=>b.play)).sort((a,b)=>b.value-a.value).slice(0,4);
  if(!choices.length)return null;
  const n=8;
  const scenarios=Array.from({length:n},(_,i)=>shuffle(deck,seed+Math.imul(i+1,2654435761)));
  const measure=(s,action)=>{
    const results=scenarios.map(sc=>simulate(s,action,sc,project,2));
    return {wins:results.reduce((a,b)=>a+b.win,0),progress:results.reduce((a,b)=>a+b.progress/n,0)};
  };
  const before=measure(w,base);
  if(before.wins===n)return null;
  let best;
  for(const x of choices) {
    const outcomes=x.branches.map(b=>b.play?measure(b.child,b.play):{wins:0,progress:b.child.score/b.child.target});
    const after={wins:outcomes.reduce((n,b)=>n+b.wins,0)/outcomes.length,
      progress:outcomes.reduce((n,b)=>n+b.progress,0)/outcomes.length};
    const level=w.level||1,lead=Math.ceil(level/4)*4-level;
    const reservation=x.g.uses===1?lead*.025:0;
    if(after.wins<before.wins||after.wins===before.wins&&after.progress<before.progress+.08+reservation)continue;
    if(!best||after.wins>best.after.wins||after.wins===best.after.wins&&after.progress>best.after.progress)
      best={...x,after,reservation};
  }
  if(!best)return null;
  return {action:'inventory',inventory_action:'use_gadget',index:best.g.index,target:best.id,
    gadget_evaluation:{key:best.g.key,trials:n,before,after:best.after,baseline:base.action,
      reservation_cost:best.reservation,random_branches:best.branches.length},
    reason:'Improve simulated round outcomes, then reanalyze the observed hand.'};
}
export function planRoundV5(input,analysis,{model,bossMemory,buildContext={},trials=32,maxPlays=8,seed=421,budgetMs=1800,considerGadgets=false}={}) {
  if(!input?.can_act||analysis?.status!=='done'||input.session!==analysis.session||input.revision!==analysis.revision||
    !Number.isInteger(input.stage)||!Number.isInteger(input.max_stage)||input.stage>=input.max_stage||
    !(input.target>0)||!Number.isFinite(input.score)||!input.tiles?.length)return null;
  const start=Date.now(),s=input.v5?input:prepareV5(input,buildContext);
  const byId=new Map(s.tiles.map(t=>[t.id,t]));
  const cs=(analysis.candidates||[]).filter(c=>c.score>0&&c.fu>0&&c.fan>0&&Array.isArray(c.tiles)&&
    [5,6].includes(c.tiles.length)&&new Set(c.tiles).size===c.tiles.length&&c.tiles.every(id=>byId.has(id)));
  if(!cs.length&&analysis.candidates?.length)return null;
  const deck=publicDeck(s)||[];
  const w={...s,target:targetBudget(s,s.target).target,settled:s.knowledge.settled,discards:s.discards||0,risk:bossRiskFor(s,bossMemory),
    transition:transitionEstimate(s,model?.samples||[]),memory:buildContext};
  const profile=routesFor(w);
  const all=cs.map(c=>{
    const ts=c.tiles.map(id=>byId.get(id));
    return makePlay(w,ts,c,predictScore(s,c,ts,model),profile);
  }).sort(stableSort);
  const last=remaining(w)===1;
  const best=all[0];
  const bank=all.filter(a=>Number.isFinite(a.p.safe_low)&&w.score+a.p.safe_low>=a.target)
    .sort((a,b)=>b.growth-a.growth||stableSort(a,b))[0];
  const urgency=hasBoss(w,'Undefeatable')?1.1:.75;
  const mode=bank?'secure':last&&(!best||w.score+best.p.high<best.target)?'rescue':
    !best?'draw':best.p.mean*remaining(w)<(best.target-w.score)*urgency?'push':'develop';
  const actions=shortlist(all,clamp(maxPlays,1,16)), project=projector(s,cs,model);
  if(!last&&!bank&&hasBoss(s,'Heartless')) {
    const safe=all.find(a=>a.blocks&&!a.loss.trigger);
    if(safe&&!actions.includes(safe))actions[actions.length-1]=safe;
  }
  if(bank&&!actions.includes(bank))actions[actions.length-1]=bank;
  if(!bank&&deck.length&&w.discards>0)actions.push(...drawOptions(w,all,profile,deck,project,mode));
  if(!best&&!deck.length&&w.discards>0&&(!s.knowledge.deck_counts?.length||s.knowledge_error)) {
    const spare=discardCosts(w.tiles,profile)[0];
    if(spare)actions.push({action:'discard',tile:spare.tile,value:0});
  }
  if(!bank&&s.can_skip&&s.skip_discard_reward>0&&!last&&w.discards<remaining(w))actions.push({action:'skip'});
  if(!actions.length)return null;
  const metrics=actions.map(a=>({a,wins:0,total:0,tail:0,results:[]}));
  let n=0;
  const cap=clamp(trials,4,128);
  const close=best&&Math.abs(best.target-w.score-best.p.mean)/best.target<.15;
  const uncertain=all.slice(0,2).some(a=>a.p.confidence==='low'||a.p.effects?.unknown.length||a.p.effects?.incomplete.length);
  const critical=last||!!s.boss||close||uncertain;
  const searchBudget=critical?budgetMs:budgetMs*.65;
  const trialTarget=critical?cap:Math.min(cap,24);
  if(!bank&&deck.length&&(!last||w.discards>0)) {
    while(n<trialTarget&&(n<4||Date.now()-start<searchBudget)) {
      const scenario=shuffle(deck,seed+Math.imul(n+1,2654435761));
      for(const m of metrics) {
        const r=simulate(w,m.a,scenario,project,critical?3:2);
        m.wins+=r.win;m.total+=r.progress;m.results.push(r.progress);
      }
      n++;
    }
  }
  for(const m of metrics) {
    const a=m.a;
    m.probability=n?m.wins/n:!a.p?0:a.p.outcomes?.length?
      a.p.outcomes.filter(v=>w.score+v>=a.target).length/a.p.outcomes.length:
      w.score+a.p.low>=a.target?1:w.score+a.p.high<a.target?0:w.score+a.p.mean>=a.target?.85:.15;
    m.progress=n?m.total/n:a.p?Math.max(0,w.score+a.p.mean-(bank?0:a.futureCost))/a.target:0;
    m.tail=n?m.results.sort((x,y)=>y-x)[Math.floor(n*.1)]:m.progress;
  }
  let winner=rankRoundV5(metrics,w,mode);
  if(bank)winner=metrics.find(m=>m.a===bank)||{a:bank,probability:1,progress:(w.score+bank.p.mean)/bank.target};
  if(last&&!bank&&w.discards>0&&!w.risk.unyielding&&best&&w.score+best.p.high<best.target) {
    const draw=metrics.find(m=>m.a.action==='discard');
    if(draw)winner=draw;
  }
  const a=winner.a;
  if(considerGadgets&&!bank&&w.can_inventory&&w.inventory?.gadgets?.length) {
    const use=compareGadget(w,a,deck,seed,project);
    if(use)return use;
  }
  const planning={model:'v5',mode,routes:profile.routes,boss_tactics:bossTactics(w).rules,level_status:levelCoverage(s),native_candidates:cs,
    remaining:remaining(w),safe_pairs:hasBoss(s,'Heartless')&&!last?
      all.filter(x=>x.blocks&&!exposesMeld(s,x.blocks.pair)).length:undefined,
    public_draws:deck.length,knowledge_error:s.knowledge_error,
    probability:winner.probability,progress:winner.progress,bossRisk:w.risk,trials:n,elapsed_ms:Date.now()-start,
    search_allocation:{critical,close,uncertain,requested:cap,allocated:trialTarget,budget_ms:searchBudget,branch_stages:critical?2:1,
      stop_reason:n>=trialTarget?'sample_limit':n?'time_limit':'verified_or_no_draw'},
    alternatives:metrics.map(m=>({action:m.a.action,tiles:m.a.ts&&ids(m.a.ts),tile_id:m.a.tile?.id,
      predicted_score:m.a.p?.mean,retained_loss:m.a.loss,
      probability:m.probability,progress:m.progress,tail:m.tail,rank_score:m.tie,dominated:m.dominated||undefined,
      draw_hits:m.a.hits,draw_finishes:m.a.finish}))};
  if(a.action==='skip')return {action:'skip',planning,reason:'Recover discards for the remaining scoring stages.'};
  if(a.action==='discard')return {action:'discard',tile_id:a.tile.id,planning,
    reason:mode==='rescue'?'Seek a winning draw, including splits of a losing combination.':'Choose draws using visible variants, scoring routes and remaining stages.'};
  const c=a.c;
  return {action:'play',tiles:c.tiles,estimated_base_score:c.score,fu:c.fu,fan:c.fan,yakus:c.yakus||[],
    predicted_score:a.p.mean,prediction:a.p,planning,
    target_prediction:{before:w.target,after:a.target,ratio:a.target/w.target,source:w.risk.source},
    reason:bank?'Clear the adjusted target while preserving growth.':'Choose a native legal play by simulated round clearance.'};
}
