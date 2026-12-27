// P13: estimate marginal build value from the local collection and visible tiles.
// Unknown or destructive effects receive a conservative prior.
import { findArtifact, findYaku, tileSuit, projectedYakus, catalogFan } from './catalog-v3.mjs';
import { packValue } from './yaku-packs-v3.mjs';
import { buildContextAt,buildProfile,reserveFor } from './context-v4.mjs';
import { artifactAdjustments,createFanEstimator,lockFan } from './catalog-v3.mjs';
import { attachArtifactDetails,observeArtifacts } from './artifact-memory.mjs';
import { splitSettled } from './hand-layout-v3.mjs';
import {artifactText} from './artifact-text.mjs';
import {generate} from './planner-v3.mjs';
import {predictScore} from './catalog-v3.mjs';
import {chapterThreat} from './chapter-v103.mjs';
import {bossRiskFor,bossPlayTarget} from './boss-risk-v3.mjs';

export function buildMarginalV103(keys,state,context={},remove=null) {
  keys=Array.isArray(keys)?keys:[keys];
  const examples=(context.attemptExamples||[]).filter(e=>e.state?.tiles?.length&&e.tiles?.length>=5).slice(-4);
  const index=remove&&typeof remove==='object'?remove.index:null,removeKey=typeof remove==='string'?remove:remove?.key;
  const held=state.artifacts||[],removeAt=index?index-1:held.indexOf(removeKey);
  const artifacts=held.filter((_,i)=>i!==removeAt).concat(keys),rows=[];
  const threat=chapterThreat(state);
  const inventory=artifacts.map((key,i)=>{
    const old=i<artifacts.length-keys.length?(state.inventory?.artifacts||[]).find(a=>a.key===key&&a.index===(i>=removeAt&&removeAt>=0?i+2:i+1)):null;
    return {...old,key,index:i+1};
  });
  for(const e of examples) {
    const base={...e.state,...state,phase:'hand',level:threat?.level||state.level,
      boss:threat?.name||state.boss,boss_rules:threat?{inherited:threat.rules}:state.boss_rules,
      knowledge:{...e.state.knowledge,...state.knowledge,settled:e.state.knowledge?.settled||[]}};
    const prior=splitSettled(base.knowledge.settled);
    if(!prior.valid)continue;
    const variants=generate(e.state.tiles).slice(0,20);
    const best=(s)=>{
      const estimator=createFanEstimator(s),risk=bossRiskFor(s);let top=null;
      for(const shape of variants) {
        const ts=shape.tiles,blocks=[...prior.blocks,shape.blocks[0]],yakus=projectedYakus(ts,blocks,prior.blocks.flat(),s);
        const fan=estimator(yakus,blocks.length),fu=[...prior.blocks.flat(),...ts].reduce((n,t)=>n+(t.base_fu||0),0);
        if(!(fan>0&&fu>0))continue;
        const p=predictScore(attachArtifactDetails(context,s),{fu,fan,score:fu*fan,yakus},ts);
        if(keys.some(key=>p.effects.unknown.includes(key)))continue;
        if(removeKey&&p.effects.unknown.includes(removeKey))continue;
        const targetFactor=bossPlayTarget(risk,ts,s.knowledge.settled,yakus).ratio;
        const utility=p.mean/targetFactor;
        if(!top||utility>top.value)top={value:utility,tiles:ts.map(t=>t.id),yakus};
      }
      return top;
    };
    const before=best(base),after=best({...base,artifacts,inventory:{...state.inventory,artifacts:inventory}});
    if(before?.value>0&&after?.value>0)rows.push({before:before.value,after:after.value,
      changed:before.tiles.join('|')!==after.tiles.join('|'),gain:Math.log(after.value/before.value)});
  }
  const gains=rows.map(x=>x.gain).sort((a,b)=>a-b);
  return gains.length?{value:gains.reduce((a,b)=>a+b,0)/gains.length,low:gains[0],high:gains.at(-1),
    examples:gains.length,reoptimized:true,changed:rows.filter(r=>r.changed).length,threat,rows}:null;
}

export function buildValue(key,state,memory={},samples=[],resolved='',acquired={}) {
  const row=findArtifact(key), description=artifactText(resolved,memory[key]?.description,row?.description);
  const text=description.replace(/<[^>]+>/g,'').replace(/\s+/g,' ');
  if(!text) return {value:0,known:false,risky:false,description};
  const profile=buildProfile(state,{samples});
  const recent=samples.filter(s=>Number.isFinite(s.fan)&&s.fan>0).slice(-24);
  const median=(a,fallback)=>a.length ? [...a].sort((x,y)=>x-y)[Math.floor(a.length/2)] : fallback;
  const fan=Math.max(3,median(recent.map(s=>s.fan),5));
  const fu=Math.max(25,median(recent.map(s=>s.fu).filter(x=>x>0),45));
  // Values are expected log score gains. Use native rules for known artifacts.
  const remaining=Math.max(1,16-(state.level||1)+1);
  const own=(state.artifacts||[]).includes(key);
  const age=own && Number.isFinite(acquired[key]) ? Math.max(0,(state.level||0)-acquired[key]) : 0;
  const live=state.inventory?.artifacts?.find(a=>a.key===key);
  let nativeValue=null;
  switch(row?.key) {
    case 'demon_statue': nativeValue=Math.log(2)-Math.min(.32,.04*(remaining-1));break;
    case 'tuning_bianzhong': nativeValue=Math.log1p(8/fan);break;
    case 'void_teapot': nativeValue=Math.log1p((1+.5*(live?.level||0))*(recent.length?
      recent.filter(e=>e.yakus?.length<=2).length/recent.length:.35));break;
    case 'blood_feather': nativeValue=Math.log1p(12*4/fu);break;
    case 'copper_dagger': nativeValue=Math.log1p(30*((own?0:1)+(state.artifacts||[]).filter(k=>/copper|bronze|wind_vane|censer/.test(k)).length)/fu);break;
    case 'golden_dagger': nativeValue=Math.log1p(5*((own?0:1)+(state.artifacts||[]).filter(k=>/gold|mobius_ring/.test(k)).length)/fan);break;
    case 'piggy_bank': nativeValue=0; break; // Its entire accrued value is already in the native selling price.
    case 'tanghulu': {
      const current=live?.level??Math.max(0,8-age);
      const n=Math.min(remaining,4);
      nativeValue=Array.from({length:n},(_,i)=>Math.log1p(Math.max(0,current-i)/fan)).reduce((a,b)=>a+b,0)/n;
      break;
    }
    case 'shopping_trolley': {
      const current=state.inventory?.artifacts?.find(a=>a.key===key)?.bought_count??
        Number(/当前\s*\+(\d+)番/.exec(text)?.[1]);
      if(Number.isFinite(current))nativeValue=Math.log1p(current/fan);
      break;
    }
    case 'erhu': nativeValue=Math.log1p(60*profile.triplet*2.7/fu); break;
    case 'crystal_mirror': nativeValue=Math.log1p(12*.65/fan); break;
    case 'vermilion_bird_fan': {
      const expired=(state.artifacts||[]).filter(k=>{
        const r=findArtifact(k)?.key, age=Number.isFinite(acquired[k])?(state.level||0)-acquired[k]:0;
        return (r==='tanghulu' && age>=8) || (r==='xiaolongbao' && age>=13);
      }).length;
      nativeValue=expired*Math.log(2)+Math.min(.5,remaining*.04); break;
    }
    case 'zhou_pi_book': nativeValue=Math.log1p(15/fan); break;
    case 'copper_lock':
    case 'golden_lock':
    case 'silver_lock': {
      // All three locks suppress rare-or-higher yaku before applying their own multiplier.
      const shares=recent.map(s=>{
        const rows=(s.yakus||[]).map(findYaku).filter(Boolean);
        const total=rows.reduce((n,y)=>n+y.fullFan,0);
        return total>0 ? rows.filter(y=>y.rarity===0).reduce((n,y)=>n+y.fullFan,0)/total : null;
      }).filter(x=>x!==null);
      const retained=(3*.75+shares.reduce((a,b)=>a+b,0))/(3+shares.length);
      nativeValue=Math.log(Math.max(.01,lockFan(row.key)*retained)); break;
    }
    case 'kaleidoscope': nativeValue=Math.log1p(2*.60); break;
    case 'all_seeing_eye': nativeValue=Math.log1p(4*.12); break;
    case 'origami_bear': nativeValue=Math.log1p(40/fu)+Math.min(.10,remaining*.006); break;
    case 'xiaolongbao': {
      const n=Math.min(6,remaining);
      const current=live?.level??Math.max(0,25-2*age);
      const per=Array.from({length:n},(_,i)=>Math.max(0,current-2*i)).reduce((a,b)=>a+b,0)/n;
      nativeValue=Math.log1p(per*2.7/fu); break;
    }
    case 'fire_axe': nativeValue=Math.log1p((own?5+age*.35:Math.min(20,5+Math.max(0,remaining-2)*.35))/fan); break;
    case 'tricolor_flower': nativeValue=Math.log1p(Math.min(18,Math.max(1,remaining*1.05))/fan); break;
    case 'ancient_scripture': nativeValue=Math.log1p(20*profile.share.bingzi*2.7/fu); break;
    case 'leaf': nativeValue=Math.log1p(60*profile.share.suozi/fu); break;
    case 'copper_ring': nativeValue=Math.log1p(8*4/fu); break;
    case 'copper_ingot': nativeValue=Math.log1p(4*.85/fan); break;
    case 'jigsaw_19': nativeValue=Math.log1p(20*.18*2.7/fu)+Math.min(.16,remaining*.012); break;
    case 'jigsaw_12': nativeValue=Math.log1p(12*.10/fan)+Math.min(.14,remaining*.01); break;
    case 'jigsaw_3': nativeValue=Math.log1p(.07)+Math.min(.16,remaining*.012); break;
    case 'amethyst_amulet': nativeValue=Math.log1p(1.5/fan); break;
    case 'lead_block': nativeValue=Math.log1p(20*2.7/fu)+((state.artifacts||[]).some(k=>/dice/.test(k)) ? .35 : 0); break;
    case 'silver_ingot': nativeValue=Math.log1p(6*2.7*.4/fan); break;
    case 'symbol_big':
    case 'symbol_mid':
    case 'symbol_small': nativeValue=Math.log1p(8*.35/fan); break;
    case 'wind_vane': nativeValue=Math.log1p(30*.5/fu)+Math.log1p(2*.5/fan); break;
    case 'sky_book': nativeValue=Math.log1p(2*2.7*.48/fan); break;
    case 'peach_wood_sword': nativeValue=Math.log1p(30*.65/fu); break;
    case 'compass': nativeValue=Math.log1p(12*.15/fan); break;
  }
  if(nativeValue!==null) return {value:nativeValue,known:true,risky:false,description};
  const scoreAt=text.search(/X\d|X\{|\+\s*(?:\d|\{)|增加番数/i);
  const condition=/若|每|当|时|后|含|由|全部|仅有/.test(scoreAt<0?text:text.slice(0,scoreAt));
  let probability=condition ? .52 : 1;
  if(/仅有三个种类/.test(text)) probability=.70;
  else if(/全部五个种类/.test(text)) probability=.12;
  else if(/雀头/.test(text)) probability=.58;
  else if(/幺九/.test(text)) probability=.42;
  else if(/刻子|杠子/.test(text)) probability=.40;
  else if(/顺子/.test(text)) probability=.72;
  let value=0, known=false;
  const mul=text.match(/X(\d+(?:\.\d+)?)番/i);
  const plus=text.match(/\+\s*(\d+(?:\.\d+)?)番/);
  const fuBonus=text.match(/\+\s*(\d+(?:\.\d+)?)符/);
  if(mul) {value+=Math.log1p(Math.max(0,Number(mul[1])-1)*probability);known=true;}
  if(plus) {value+=Math.log1p(Number(plus[1])*probability/fan);known=true;}
  if(fuBonus) {
    const repeats=/每|额外/.test(text) ? 1.3 : 1;
    value+=Math.log1p(Number(fuBonus[1])*probability*repeats/fu);known=true;
  }
  if(/X\{0\}番/i.test(text)) {value+=Math.log1p(.7*probability);known=true;}
  if(/\+\{0\}番|增加番数/.test(text)) {value+=Math.log1p(4*probability/fan);known=true;}
  if(/\+\{0\}符/.test(text)) {value+=Math.log1p(15*probability/fu);known=true;}
  if(/永久/.test(text) && known) value*=1.35;
  if(!known) {
    if(/升级|解锁.*番种/.test(text)) {value=.20;known=true;}
    else if(/手牌上限/.test(text)) {value=.17;known=true;}
    else if(/牌运/.test(text)) {value=.065;known=true;}
    else if(/使用小道具|获得.*钱|金币|利息|奖励翻倍/.test(text)) {value=.045;known=true;}
    else if(/额外计分|重复触发|额外触发/.test(text)) {value=.16;known=true;}
  }
  const risky=/无法出售|无法卖出|不可出售|售出时|出售时|卖出时|销毁自身|摧毁自身/.test(text);
  if(risky) value-=.12;
  if(/番数-\d|符数-\d/.test(text)) value*=.55;
  return {value:Math.max(0,value),known,risky,description};
}
export function artifactMarginalValue(key,state,context={},removeKey=null) {
  context={acquired:{},memory:{},...context};
  const examples=(context.attemptExamples||[]).filter(e=>e.tiles?.length>=5&&e.candidate?.fu>0&&e.candidate?.fan>0).slice(-12);
  const deltas=[];
  for(const e of examples) {
    const base={...e.state,...state,knowledge:{...e.state.knowledge,...state.knowledge,settled:e.state.knowledge?.settled||[]}};
    const beforeState=attachArtifactDetails(context,base);
    const before=artifactAdjustments(beforeState,e.tiles,e.candidate);
    const artifacts=(state.artifacts||[]).filter(k=>k!==removeKey).concat(key);
    const nextContext={...context,acquired:{...context.acquired},jigsawLevels:{...context.jigsawLevels}};
    observeArtifacts(nextContext,{...base,phase:'shop',artifacts});
    const afterState=attachArtifactDetails(nextContext,{...base,artifacts});
    const after=artifactAdjustments(afterState,e.tiles,e.candidate);
    if(after.unknown.includes(key)||removeKey&&before.unknown.includes(removeKey))continue;
    const blocks=splitSettled(base.knowledge?.settled||[]).blocks.length+1;
    const oldFan=createFanEstimator(beforeState)(e.candidate.yakus,blocks);
    const newFan=createFanEstimator(afterState)(e.candidate.yakus,blocks);
    const adjustedFan=oldFan>0?e.candidate.fan*newFan/oldFan:e.candidate.fan;
    const score=(x,fan)=>(e.candidate.fu+x.fu)*(fan+x.fan)*x.multiplier;
    if(score(before,e.candidate.fan)>0&&score(after,adjustedFan)>0)deltas.push(Math.log(score(after,adjustedFan)/score(before,e.candidate.fan)));
  }
  deltas.sort((a,b)=>a-b);
  return deltas.length?{value:deltas.reduce((a,b)=>a+b,0)/deltas.length,examples:deltas.length,
    low:deltas[Math.floor(.2*deltas.length)],high:deltas[Math.floor(.8*deltas.length)]}:null;
}
export function planBuildV3(state,context={}) {
  if(!state?.can_choose||state.phase!=='shop')return null;
  context=buildContextAt(context,state);
  const {memory={},sales=0,samples=[],acquired={},knowledge={}}=context;
  const reserve=reserveFor(state,context.moneyReserve??3),profile=buildProfile(state,context);
  const cost=o=>o.price/Math.max(12,(state.money||0)+12)*(state.level>=15?.08:.15);
  const choices=(state.options||[]).filter(o=>o.kind==='artifact'&&o.affordable&&o.enabled!==false&&o.has_space!==false&&
    Number.isFinite(o.price)&&o.price>=0&&state.money-o.price>=reserve).map(o=>{
      const fallback=buildValue(o.key,state,memory,samples,o.description,acquired),joint=artifactMarginalValue(o.key,state,context);
      return {o,value:joint?.value??fallback.value,known:joint!==null||fallback.known,joint,fallback};
    });
  const active=new Set((knowledge.active_yakus||[]).map(x=>findYaku(x)?.fixed).filter(x=>x!=null));
  for(const o of (state.options||[]).filter(o=>o.kind==='book'&&o.affordable&&o.enabled!==false&&Number.isFinite(o.price)&&
    o.price>=0&&state.money-o.price>=reserve)) {
    const y=findYaku(o.key), pack=packValue(o.key,{knowledge,samples,level:state.level});
    const value=y&&active.has(y.fixed)?Math.log1p(y.levelingFactor/profile.fan):pack;
    if(value!==null)choices.push({o,value,known:true,book:true});
  }
  const ranked=choices.filter(x=>x.known).map(x=>({...x,net:x.value-cost(x.o)})).sort((a,b)=>b.net-a.net||a.o.price-b.o.price||a.o.id.localeCompare(b.o.id));
  const best=ranked[0], threshold=state.level>=15?.005:.02;
  const evidence={reserve,scope:context.attemptSamples?'current-attempt':'provided-samples',samples:samples.length,
    alternatives:ranked.map(x=>({id:x.o.id,value:x.value,net:x.net,examples:x.joint?.examples||0}))};
  if(best&&(best.net>threshold||best.book&&best.o.price===0))return {action:'choose',choice_id:best.o.id,
    reason:best.book?'Upgrade useful patterns under the current build and spending horizon.':'Choose an artifact by its combined scoring gain and remaining-game value.',build:evidence};
  if(state.can_inventory&&sales<1) {
    const offers=(state.options||[]).filter(o=>o.kind==='artifact'&&o.has_space===false&&o.can_obtain===true&&Number.isFinite(o.price)&&o.price>=0);
    for(const o of offers)for(const old of state.inventory?.artifacts||[]) {
      if(!old.can_sell||!Number.isSafeInteger(old.index)||state.money+(old.price||0)-o.price<reserve)continue;
      const oldValue=buildValue(old.key,state,memory,samples,'',acquired),newValue=buildValue(o.key,state,memory,samples,o.description,acquired);
      if(!oldValue.known||oldValue.risky||/售出|出售|移除|销毁|摧毁|破坏/.test(oldValue.description))continue;
      const joint=artifactMarginalValue(o.key,state,context,old.key),gain=joint?.value??newValue.value-oldValue.value;
      if((joint||newValue.known)&&gain>Math.max(.06,cost(o)))return {action:'inventory',inventory_action:'sell_artifact',index:old.index,
        reason:'Replace a weak artifact using combined scoring gain.',build:{...evidence,sold:old.key,replacement:o.key,estimatedGain:gain}};
    }
  }
  return (state.options||[]).some(o=>o.id==='leave')?{action:'choose',choice_id:'leave',reason:'No visible offer has sufficient expected benefit.',build:evidence}:null;
}
function potential(tiles) {
  const suits={wanzi:0,suozi:0,bingzi:0}; let fu=0, connect=0;
  for(let i=0;i<tiles.length;i++) {
    const a=tiles[i],s=tileSuit(a); if(s in suits) suits[s]++;
    fu+=Number(a.base_fu)||0;
    for(let j=0;j<i;j++) {
      const b=tiles[j],d=Math.abs(a.order-b.order);
      if(a.category===b.category && (d===0 || (s!=='honor' && d===1))) connect+=d===0?2:1;
    }
  }
  const concentration=Math.max(0,...Object.values(suits));
  return Math.max(1,fu)*(.8+connect/Math.max(5,tiles.length)+concentration/Math.max(1,tiles.length));
}
export function planGadgetV3(state) {
  if(!state?.can_act || !state.can_inventory || !Array.isArray(state.tiles)) return null;
  const tiles=state.tiles, byId=new Map([...tiles,...(state.settled_tiles||[])].map(t=>[t.id,t])), base=potential(tiles);
  for(const g of state.inventory?.gadgets||[]) if(g.key==='whisk'&&g.can_use&&g.uses>0&&g.max_targets>=1) {
    const targets=(g.targets||[]).map(id=>byId.get(id)).filter(t=>t&&t.debuffed===true)
      .sort((a,b)=>Number(b.id.startsWith('s'))-Number(a.id.startsWith('s'))||(b.base_fu||0)-(a.base_fu||0));
    if(targets.length)return {action:'inventory',inventory_action:'use_gadget',index:g.index,target:targets[0].id,
      reason:'Remove confirmed negative tile effects from an eligible scoring tile.'};
  }
  let best=null;
  for(const g of state.inventory?.gadgets||[]) {
    const step=g.key==='rice'?-1:g.key==='red_marker'?1:0;
    if(!step || !g.can_use || g.uses<=0 || g.max_targets!==1) continue;
    for(const id of g.targets||[]) {
      const t=byId.get(id); if(!t || t.order+step<1 || t.order+step>9) continue;
      const changed=tiles.map(x=>x.id===id?{...x,order:x.order+step}:x);
      const value=potential(changed)/base;
      if(value>1.10 && (!best || value>best.value)) best={g,id,value};
    }
  }
  return best ? {action:'inventory',inventory_action:'use_gadget',index:best.g.index,target:best.id,
    reason:'Visible tile transformation improves hand structure.',gadget_gain:best.value} : null;
}

export function planOrderV3(state) {
  if(!state?.can_act || !state.can_inventory) return null;
  const items=[...(state.inventory?.artifacts||[])].sort((a,b)=>a.index-b.index);
  const parasite=items.find(a=>findArtifact(a.key)?.key==='parasite');
  if(!parasite || items.length<3) return null;
  const pos=items.indexOf(parasite);
  const val=a=>a && a!==parasite ? (buildValue(a.key,state).known ? buildValue(a.key,state).value : 0) : 0;
  const current=val(items[pos-1]);
  const best=items.filter(a=>a!==parasite).sort((a,b)=>val(b)-val(a))[0];
  if(!best || val(best)<current+.07) return null;
  const j=items.indexOf(best), destination= j<pos ? j+2 : j+1;
  if(destination===parasite.index || destination>items.length) return null;
  return {action:'inventory',inventory_action:'move_artifact',index:parasite.index,target:String(destination),
    reason:'Place a known scoring artifact to the left of Parasite.'};
}
