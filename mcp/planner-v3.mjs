import { splitSettled } from './hand-layout-v3.mjs';
// P11/P12: hypothetical draw search using only public aggregate tile counts.
import { tileKey } from './solver.mjs';
import { tileSuit, projectedYakus, createFanEstimator, artifactAdjustments, predictScore } from './catalog-v3.mjs';
import { transitionEstimate } from './ledger-v3.mjs';
import { bossRiskFor, bossPlayRatio, bossPlayTarget } from './boss-risk-v3.mjs';

const sumFu = ts => ts.reduce((n,t)=>n+(Number(t.base_fu)||0),0);
const k = t => tileKey(t);
export function generate(tiles,priority=t=>t.base_fu||0) {
  const groups=new Map();
  for (const t of [...tiles].sort((a,b)=>priority(b)-priority(a))) {
    const key=k(t); if(!groups.has(key)) groups.set(key,[]); groups.get(key).push(t);
  }
  const pairs=[], melds=[], kongs=[];
  for(const [key,g] of groups) {
    if(g.length>=2) pairs.push([key,key]);
    if(g.length>=3) melds.push([key,key,key]);
    if(g.length>=4) kongs.push([key,key,key,key]);
    const t=g[0], s=tileSuit(t);
    if(s!=='honor' && t.order>=1 && t.order<=7) {
      const prefix=String(t.category).trim()+'/';
      const b=prefix+(t.order+1), c=prefix+(t.order+2);
      if(groups.has(b)&&groups.has(c)) melds.push([key,b,c]);
    }
  }
  const out=[], seen=new Set();
  function add(blockKeys) {
    const used=new Map(), blocks=[];
    for(const keys of blockKeys) {
      const block=[];
      for(const key of keys) {
        const i=used.get(key)||0, t=groups.get(key)?.[i];
        if(!t) return;
        block.push(t); used.set(key,i+1);
      }
      blocks.push(block);
    }
    const sig=blockKeys.map(a=>[...a].sort().join(',')).sort().join('|');
    if(seen.has(sig)) return; seen.add(sig);
    out.push({tiles:blocks.flat(),blocks});
  }
  for(const m of melds) for(const p of pairs) add([m,p]);
  for(const kong of kongs) for(const pair of pairs) add([kong,pair]);
  return out;
}
function handKey(tiles,settled) {
  const f=t=>k(t)+'/'+(t.base_fu||0);
  return tiles.map(f).sort().join('|')+'#'+settled.map(f).sort().join('|');
}
function similarity(a,b) {
  const aa=new Set(a.map(x=>String(x).toLowerCase())), bb=new Set(b.map(x=>String(x).toLowerCase()));
  let common=0; for(const x of aa) if(bb.has(x)) common++;
  return common/Math.max(1,new Set([...aa,...bb]).size);
}
function estimator(state,candidates,model) {
  const byId=new Map(state.tiles.map(t=>[t.id,t]));
  const anchors=candidates.map(c=>{
    const tiles=c.tiles.map(id=>byId.get(id));
    const prediction=predictScore(state,c,tiles,model);
    return {c,tiles,prediction, rawFu:sumFu(tiles),
      effect:artifactAdjustments(state,tiles,c)};
  });
  const fanFor=createFanEstimator(state);
  const initialSettled=state.knowledge?.settled||[];
  const blockCount=(settled,blocks)=>
    splitSettled(settled).blocks.length+blocks.filter(b=>b.length>=3).length;
  function shapeBlocks(tiles,settled,exact=false) {
    return generate(tiles).filter(s=>(!exact || s.tiles.length===tiles.length) &&
      blockCount(settled,s.blocks)<=state.max_stage);
  }
  for(const a of anchors) {
    const shapes=shapeBlocks(a.tiles,initialSettled,true);
    const count=shapes.length?blockCount(initialSettled,shapes[0].blocks):
      Math.min(state.max_stage,splitSettled(initialSettled).blocks.length+1);
    a.rawFan=fanFor(a.c.yakus,count);
  }
  const closestCache=new Map(), handCache=new Map();
  function anchor(yakus) {
    const key=[...yakus].sort().join('|');
    if(closestCache.has(key)) return closestCache.get(key);
    let best=null, value=-Infinity;
    for(const a of anchors) {
      const s=similarity(yakus,a.c.yakus||[]);
      if(s>value){value=s;best=a;}
    }
    closestCache.set(key,best); return best;
  }
  function virtual(tiles,settled) {
    const key=handKey(tiles,settled);
    if(handCache.has(key)) return handCache.get(key);
    let best=null;
    const layout=splitSettled(settled);
    if(!layout.valid) return null;
    const oldBlocks=layout.blocks, oldPair=layout.pair;
    const initialFu=sumFu(splitSettled(initialSettled).blocks.flat());
    for(const shape of shapeBlocks(tiles,settled)) {
      const newPair=shape.blocks.find(b=>b.length===2);
      if(!newPair && oldPair.length!==2) continue;
      const prior=oldBlocks.flat().concat(newPair?[]:oldPair);
      const blocks=[...oldBlocks,...shape.blocks.filter(b=>b.length>=3)];
      const yakus=projectedYakus(shape.tiles,blocks,prior,state), a=anchor(yakus);
      if(!a) continue;
      const raw=fanFor(yakus,blockCount(settled,shape.blocks));
      // Adjust for effects absent from the static catalog using a native anchor.
      const scale=a.rawFan>.01 ? Math.max(.25,Math.min(4,(a.c.fan||1)/a.rawFan)) : 1;
      const fan=Math.max(.1,raw>0?raw*scale:(a.c.fan||1)*.5);
      const fu=Math.max(1,sumFu(shape.tiles)+sumFu(oldBlocks.flat())-initialFu+Math.max(-20,Math.min(300,(a.c.fu||0)-a.rawFu)));
      const base=fu*fan, ef=artifactAdjustments(state,shape.tiles,{yakus,settled});
      const effectFactor=(f,n,e)=>(f+e.fu)/Math.max(1,f)*(n+e.fan)/Math.max(.01,n)*e.multiplier;
      const effectRatio=effectFactor(fu,fan,ef)/Math.max(.01,effectFactor(a.c.fu,a.c.fan,a.effect));
      const ratio=Math.max(.1,a.prediction.mean/Math.max(.01,a.c.score));
      const mean=base*ratio*effectRatio;
      if(!best || mean>best.mean) best={tiles:shape.tiles,blocks:shape.blocks,fu,fan,yakus,mean,
        low:Math.max(0,mean*a.prediction.low/Math.max(.01,a.prediction.mean)),
        high:Math.max(mean,mean*a.prediction.high/Math.max(.01,a.prediction.mean)),virtual:true};
    }
    if(handCache.size>=3000) handCache.clear();
    handCache.set(key,best); return best;
  }
  return {anchors,virtual,shapeBlocks};
}
function retention(tiles) {
  let n=sumFu(tiles)*.035;
  for(let i=0;i<tiles.length;i++) for(let j=i+1;j<tiles.length;j++) {
    const a=tiles[i],b=tiles[j];
    if(k(a)===k(b)) n+=2;
    else if(tileSuit(a)!=='honor' && tileSuit(a)===tileSuit(b)) {
      const d=Math.abs(a.order-b.order); n+=d===1?1:d===2?.35:0;
    }
  }
  return n;
}
function discards(tiles, anchors=[]) {
  const seen=new Set(), ranked=[];
  for(const t of tiles) {
    const key=k(t)+'/'+(t.base_fu||0); if(seen.has(key)) continue; seen.add(key);
    const rest=tiles.filter(x=>x.id!==t.id);
    let preserved=0;
    for(const a of anchors) if(!a.c.tiles.includes(t.id)) preserved=Math.max(preserved,a.prediction.mean);
    ranked.push({tile:t,value:retention(rest)+Math.log1p(preserved)*.7});
  }
  return ranked.sort((a,b)=>b.value-a.value || String(a.tile.id).localeCompare(String(b.tile.id)));
}
function rng(seed) {
  let x=seed>>>0;
  return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};
}
function shuffle(a,r) {
  a=[...a]; for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a;
}
function deckFrom(state) {
  const out=[], byType=new Map();
  for(const t of state.tiles) {
    const key=k(t); if(!byType.has(key)) byType.set(key,[]); byType.get(key).push(Number(t.base_fu)||0);
  }
  const values=state.tiles.map(t=>Number(t.base_fu)||0).filter(x=>x>0).sort((a,b)=>a-b);
  const fallback=values[Math.floor(values.length/2)]||6;
  for(const d of state.knowledge?.deck_counts||[]) {
    if(!Number.isSafeInteger(d.unseen)||d.unseen<0||d.unseen>128||!Number.isSafeInteger(d.order)) return null;
    const fu=byType.has(k(d))?Math.min(...byType.get(k(d))):fallback;
    for(let i=0;i<d.unseen;i++) out.push({category:d.category,order:d.order,base_fu:fu});
  }
  return out.length && out.length<=300 ? out : null;
}
function sampleScore(p,r) {
  const u=r();
  if(p.outcomes?.length) return p.outcomes[Math.min(p.outcomes.length-1,Math.floor(u*p.outcomes.length))];
  return u<.12?p.low:u>.88?p.high:p.mean;
}
function draw(w,n) {
  for(let i=0;i<n&&w.cursor<w.deck.length;i++) {
    const t=w.deck[w.cursor++]; w.tiles.push({...t,id:'sim'+w.cursor});
  }
}
function apply(w,a,est,transition,r) {
  if(a.action==='discard') {
    w.tiles=w.tiles.filter(t=>t.id!==a.tile_id); w.discards--; w.seeks++;
    if(w.risk.unyielding) w.target*=1.03;
    draw(w,1); return;
  }
  if(a.action==='skip') {w.stage++;w.discards+=a.gain||0;w.seeks=0;return;}
  const ts=a.virtual ? a.tiles : w.tiles.filter(t=>a.tiles.includes(t.id));
  const ids=new Set(ts.map(t=>t.id));
  w.score+=sampleScore(a.prediction,r);
  if(ts.length===6) w.discards+=2; // Native kong reward.
  const yp=a.virtual ? a.prediction.yakus : a.candidate?.yakus;
  const bt=bossPlayTarget(w.risk,ts,w.settled,yp||[]);
  const specific=['straightless','desireless','colorless','unobstinate','directionless','unyielding','unwashed','greedless'].some(k=>w.risk[k]);
  w.target*=specific?bt.ratio:transition.targetRatio; w.risk=bt.risk;
  w.discards+=transition.discardGain;
  w.tiles=w.tiles.filter(t=>!ids.has(t.id));
  const shapes=a.prediction.blocks?[{blocks:a.prediction.blocks}]:est.shapeBlocks(ts,w.settled,true);
  const shape=shapes.sort((x,y)=>similarity(projectedYakus(y.tiles||ts,y.blocks,w.settled),a.candidate?.yakus||[])
    -similarity(projectedYakus(x.tiles||ts,x.blocks,w.settled),a.candidate?.yakus||[]))[0];
  if(shape) {
    const prior=splitSettled(w.settled).blocks.flat();
    const pair=shape.blocks.find(b=>b.length===2)||[];
    w.settled=[...prior,...shape.blocks.filter(b=>b.length>=3).flat(),...pair];
  } else w.settled.push(...ts);
  w.stage++;w.seeks=0;draw(w,ts.length);
}
function rollout(state,action,deck,est,samples,seed,bossMemory) {
  const r=rng(seed), w={tiles:[...state.tiles],settled:[...(state.knowledge?.settled||[])],
    deck,cursor:0,stage:state.stage,score:state.score,target:state.target,discards:state.discards||0,seeks:0,
    risk:bossRiskFor(state,bossMemory)};
  const transitions=new Map();
  function transition() {
    if(!transitions.has(w.stage)) transitions.set(w.stage,transitionEstimate({...state,stage:w.stage},samples));
    return transitions.get(w.stage);
  }
  apply(w,action,est,transition(),r);
  for(let i=0;i<64 && w.stage<state.max_stage && w.score<w.target;i++) {
    const v=est.virtual(w.tiles,w.settled);
    const remaining=Math.max(1,state.max_stage-w.stage);
    const need=(w.target-w.score)/remaining;
    const canSeek=w.discards>Math.max(0,remaining-1) && w.cursor<w.deck.length && w.seeks<16;
    if((!v || v.mean<need*1.08) && canSeek) {
      const d=discards(w.tiles)[0]; if(!d) break;
      apply(w,{action:'discard',tile_id:d.tile.id},est,transition(),r);
    } else if(v) {
      apply(w,{action:'play',tiles:v.tiles,virtual:true,prediction:v},est,transition(),r);
    } else if(w.discards>0 && w.cursor<w.deck.length) {
      const d=discards(w.tiles)[0]; if(!d) break;
      apply(w,{action:'discard',tile_id:d.tile.id},est,transition(),r);
    } else break;
  }
  return {win:w.score>=w.target?1:0,progress:Math.min(2,w.score/Math.max(1,w.target))};
}
// Generate standard shapes omitted from the native shortlist. The bridge validates
// every selection again before play. These estimates are suitable for shadow review.
function projectedPlays(state,est,candidates,model) {
  const prior=state.knowledge?.settled||[];
  const key=ids=>[...ids].sort().join('|');
  const seen=new Set(candidates.map(c=>key(c.tiles)));
  const nativeBest=Math.max(0,...est.anchors.map(a=>a.prediction.mean));
  const result=[];
  for(const shape of est.shapeBlocks(state.tiles,prior)) {
    const ids=shape.tiles.map(t=>t.id), sig=key(ids);
    if(seen.has(sig)) continue;
    seen.add(sig);
    const v=est.virtual(shape.tiles,prior);
    if(!v || !Number.isFinite(v.mean) || v.mean<=nativeBest*1.12 || v.low<nativeBest*.90) continue;
    const c={tiles:ids,score:v.fu*v.fan,fu:v.fu,fan:v.fan,yakus:v.yakus,projected:true};
    const p=predictScore(state,{...c,settled:prior},shape.tiles,model);
    const scale=v.mean/Math.max(.01,p.mean);
    const prediction={...p,mean:v.mean,low:v.low,high:v.high,confidence:'low',
      outcomes:p.outcomes?.map(x=>x*scale)||null};
    result.push({c,tiles:shape.tiles,prediction});
  }
  return result.sort((a,b)=>b.prediction.mean-a.prediction.mean).slice(0,3);
}
export function inspectProjectedPlays(state,candidates,model) {
  if(!state?.tiles?.length || !candidates?.length) return [];
  return projectedPlays(state,estimator(state,candidates,model),candidates,model);
}
export function planRoundV3(state,analysis,{model,trials=48,maxPlays=6,seed=421,bossMemory}={}) {
  if(!state?.can_act || analysis?.status!=='done' || analysis.session!==state.session ||
    analysis.revision!==state.revision || !(state.target>0) || !Number.isFinite(state.score) ||
    !Number.isInteger(state.stage) || !Number.isInteger(state.max_stage) || state.stage>=state.max_stage) return null;
  const byId=new Map(state.tiles.map(t=>[t.id,t]));
  const candidates=(analysis.candidates||[]).filter(c=>c.score>0 && Array.isArray(c.tiles) &&
    [5,6].includes(c.tiles.length) && new Set(c.tiles).size===c.tiles.length && c.tiles.every(id=>byId.has(id)));
  const deck=deckFrom(state); if(!deck || !candidates.length) return null;
  const est=estimator(state,candidates,model);
  const risk=bossRiskFor(state,bossMemory);
  const targetRatio=a=>bossPlayTarget(risk,a.tiles,state.knowledge?.settled||[],a.c.yakus||[]).ratio;
  const utility=a=>(state.score+a.prediction.mean)/targetRatio(a)+.08*retention(state.tiles.filter(t=>!a.c.tiles.includes(t.id)));
  const ranked=[...est.anchors].sort((a,b)=>utility(b)-utility(a));
  const actions=ranked.slice(0,Math.max(1,Math.min(8,maxPlays))).map(a=>({
    action:'play',tiles:a.c.tiles,prediction:a.prediction,candidate:a.c}));
  if(state.discards>0) {
    // Preselect by retained structure, then score the actual possible draws.
    const rankedDiscards=discards(state.tiles,est.anchors);
    const top=ranked[0];
    const preserve=state.max_stage-state.stage===1 && top.prediction.mean<state.target*targetRatio(top)-state.score;
    const safe=rankedDiscards.filter(d=>!top.c.tiles.includes(d.tile.id));
    const pool=preserve && safe.length ? safe : rankedDiscards;
    const ds=pool.slice(0,5).map(d=>{
      const rest=state.tiles.filter(t=>t.id!==d.tile.id);
      let value=0;
      const counts=new Map();
      for(const t of deck) {const key=k(t); if(!counts.has(key)) counts.set(key,{t,n:0}); counts.get(key).n++;}
      for(const {t,n} of counts.values()) {
        const v=est.virtual([...rest,{...t,id:'hyp'}],state.knowledge?.settled||[]);
        value+=n*(v?.mean||0)/deck.length;
      }
      return {id:d.tile.id,value};
    }).sort((a,b)=>b.value-a.value);
    for(const d of ds.slice(0,3)) actions.push({action:'discard',tile_id:d.id});
  }
  if(state.can_skip && state.skip_discard_reward>0 && state.max_stage-state.stage>1 &&
    state.discards<Math.max(4,2*(state.max_stage-state.stage)))
    actions.push({action:'skip',gain:state.skip_discard_reward});
  const initial=Math.max(8,Math.min(128,trials)), results=actions.map(a=>({a,wins:0,progress:0,outcomes:[]}));
  let n=0;
  const started=Date.now(), budget=state.max_stage-state.stage<=1 ? 6000 : 2500;
  function sampleUntil(limit) {
    while(n<limit && (n<8 || Date.now()-started<budget)) {
      const s=(seed+Math.imul(n+1,2654435761))>>>0, order=shuffle(deck,rng(s));
      for(const x of results) {
        const o=rollout(state,x.a,order,est,model?.samples||[],s^0x9e3779b9,bossMemory);
        x.wins+=o.win;x.progress+=o.progress;x.outcomes.push(o.win);
      }
      n++;
    }
  }
  sampleUntil(initial);
  if(state.max_stage-state.stage<=1 && actions.length>1) {
    sampleUntil(256);
    while(n<1024 && Date.now()-started<budget) {
      const top=[...results].sort((a,b)=>b.wins-a.wins || b.progress-a.progress).slice(0,2);
      const dif=top[0].outcomes.map((v,i)=>v-top[1].outcomes[i]);
      const mean=dif.reduce((a,b)=>a+b,0)/n;
      const se=Math.sqrt(dif.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,n-1)/n);
      if(mean>1.96*se || (mean===0 && top[0].progress-top[1].progress>.10*n)) break;
      sampleUntil(Math.min(1024,n*2));
    }
  }
  for(const x of results){x.prob=x.wins/n;x.progress/=n;}
  results.sort((a,b)=>b.prob-a.prob || b.progress-a.progress ||
    Number(a.a.action!=='play')-Number(b.a.action!=='play'));
  let best=results[0], bestPlay=results.find(x=>x.a.action==='play');
  if(best.a.action!=='play' && bestPlay) {
    const diff=best.outcomes.map((v,i)=>v-bestPlay.outcomes[i]);
    const mean=diff.reduce((a,b)=>a+b,0)/n;
    const se=Math.sqrt(diff.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,n-1)/n);
    if((mean>0 && mean<.5*se) || (mean===0 && best.progress<bestPlay.progress*1.04)) best=bestPlay;
  }
  // On the final play, drawing while keeping a legal fallback can only help
  // when its expected score is short of the target and discards remain.
  if(state.max_stage-state.stage===1 && state.discards>0) {
    const top=ranked[0];
    const risk=bossRiskFor(state,bossMemory);
    const target=state.target*bossPlayTarget(risk,top.tiles,state.knowledge?.settled||[],top.c.yakus||[]).ratio;
    if(!risk.unyielding && top.prediction.mean < (target-state.score)*.98) {
      const safe=results.find(x=>x.a.action==='discard' && !top.c.tiles.includes(x.a.tile_id));
      if(safe) best=safe;
    }
  }
  const a=best.a, planning={trials:n,probability:best.prob,progress:best.progress,
    elapsed_ms:Date.now()-started, native_candidates:candidates.map(c=>({tiles:c.tiles,score:c.score,fu:c.fu,fan:c.fan,yakus:c.yakus||[],yaku_fan:c.yaku_fan||[]})),
    bossRisk:bossRiskFor(state,bossMemory),alternatives:results.map(x=>({action:x.a.action,tiles:x.a.tiles,tile_id:x.a.tile_id,
      probability:x.prob,progress:x.progress})),model:'v3-public-draws'};
  if(a.action==='discard') return {action:'discard',tile_id:a.tile_id,planning,reason:'Multi-step draw search.'};
  if(a.action==='skip') return {action:'skip',planning,reason:'Preserve resources for later plays.'};
  const c=a.candidate;
  const target_ratio=targetRatio(ranked.find(x=>x.c===c));
  return {target_prediction:{before:state.target,ratio:target_ratio,after:state.target*target_ratio,source:risk.source},action:'play',tiles:c.tiles,estimated_base_score:c.score,fu:c.fu,fan:c.fan,
    yakus:c.yakus||[],predicted_score:a.prediction.mean,prediction:a.prediction,planning,
    reason:'Native legal play selected by score and public-draw search.'};
}

export function inspectProjection(state,candidates,model) {
  if(!candidates?.length || !state?.tiles?.length) return null;
  const est=estimator(state,candidates,model);
  const native=Math.max(...est.anchors.map(a=>a.prediction.mean));
  const v=est.virtual(state.tiles,state.knowledge?.settled||[]);
  return v ? {native,virtual:v.mean,ratio:v.mean/Math.max(.01,native),yakus:v.yakus} : null;
}
