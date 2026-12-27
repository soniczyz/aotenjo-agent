import {buildValue,artifactMarginalValue,buildMarginalV103,planOrderV3} from './build-v3.mjs';
import {findYaku,findArtifact,normalize} from './catalog-v3.mjs';
import {packValue} from './yaku-packs-v3.mjs';
import {buildProfile,reserveFor,buildContextAt} from './context-v4.mjs';
import {routesFor,owns} from './routes-v5.mjs';
import {targetBudget} from './boss-risk-v3.mjs';
import {chapterForecast,chapterThreat} from './chapter-v103.mjs';

const average=xs=>xs.reduce((a,b)=>a+b,0)/Math.max(xs.length,1);
const saleRisk=/售出|出售|移除|销毁|摧毁|破坏|when sold|destroy|break/i;
const priceOk=o=>Number.isFinite(o.price)&&o.price>=0;
const incomeOnly=new Set(['train_ticket','golden_orizulu']);
const multiplier=new Set(['pipa','gold_ingot','kaleidoscope','weight','all_seeing_eye','copper_lock','golden_lock','silver_lock','bicolor_orizulu','demon_statue','void_teapot','jade_ring','paint_bucket','nylon_rope']);
const additive=new Set(['silver_ring','copper_ingot','zhou_pi_book','shopping_trolley','tanghulu','crystal_mirror','tricolor_flower','tuning_bianzhong']);
const normal=n=>450*(5**Math.floor((n-1)/4))*[1,4/3,2,4][(n-1)%4]*(n>=5&&n<=8?1.25:1);

// Project a normal chapter from the *visible* base. Future bosses are not
// inferred from the journal. Keep separate floor and adverse scenarios.
export function chapterPlan(s,base,forecast,scores,examples=[]) {
  const level=s.level||1,bossLevel=Math.ceil(level/4)*4,lead=bossLevel-level;
  const floor=lead?base*normal(bossLevel)/normal(level):forecast.start;
  const disclosed=chapterForecast(s,floor,examples);
  const stress=disclosed?disclosed.budget.target:lead?floor*1.5:Math.max(floor,forecast.target);
  const capacity=scores.length?average([...scores,scores.at(-1)]):null;
  const peak=scores.length?Math.max(...scores):null;
  // Crude scenario allowance for one modest upgrade per shop. No guarantee
  // the required combination will be offered.
  const projected=capacity===null?null:capacity*1.12**lead;
  const gap=projected===null||!(stress>0)?0:Math.max(0,1-projected/stress);
  return {bossLevel,lead,floor,stress,capacity,peak,projected,gap,
    requiredFactor:projected>0?stress/projected:null,announced:!!disclosed||!lead&&!!s.boss,
    threat:disclosed?.threat,forecast:disclosed?.budget};
}

// Shop snapshots can still show the previous target. The schedule fallback
// applies only to recorded normal-mode levels and does not predict boss effects.
export function economy(s,ctx={},reserve=3) {
  const level=s.level||1;
  const base=s.base_target>0?s.base_target:level<=16?normal(level):s.target;
  const forecast=targetBudget(s,base,ctx.attemptExamples);
  const target=forecast.target;
  const recent=new Map();
  for(const e of ctx.attemptExamples||[]) {
    const k=e.state?.level;
    if(k>=level||!(e.total>0))continue;
    const left=Math.max(0,(e.state.max_stage||4)-e.state.stage-1);
    // Early clears leave spare stages. Discount their contribution.
    recent.set(k,e.total+left*.6*(e.actual||0));
  }
  const scores=[...recent.values()].slice(-3);
  const chapter=chapterPlan(s,base,forecast,scores,ctx.attemptExamples);
  const capacity=chapter.capacity;
  const pressure=capacity!==null&&target>0?Math.max(0,Math.min(1,1-capacity/target)):0;
  const prepare=chapter.lead<=3&&chapter.gap>.22;
  const danger=pressure>.12||prepare,rich=s.money>=30;
  const debtBoss=!s.boss_rules?.harder&&(s.boss==='Greedless'||s.boss_rules?.inherited?.includes('Greedless'));
  const keep=debtBoss?Math.min(s.money,5*(1+Math.floor((level-1)/8))*2):danger&&level>=8?0:reserveFor(s,reserve);
  const invest=rich&&(danger||level>=8)||prepare&&s.money>=8;
  return {target,forecast,chapter,prepare,target_source:s.base_target>0?'native':'schedule',capacity,pressure,rich,danger,invest,
    reserve:keep,threshold:rich?.001:danger?.004:level>=15?.005:.018,
    costRate:rich?.035:danger?.08:.16};
}
export function eventContextV5(s,context,policy) {
  const budget=economy(s,context,policy.moneyReserve);
  const pathWeights={...policy.pathWeights};
  if(budget.invest) {
    // At full capacity permanent enhancements need no artifact sale.
    const full=s.inventory?.artifacts?.length>=6;
    pathWeights.TileModifyShopDestination=(pathWeights.TileModifyShopDestination||0)+(full?.19:.09);
  }
  if(budget.prepare) {
    const boost=budget.chapter.gap*.42;
    pathWeights.ArtifactShopDestination=(pathWeights.ArtifactShopDestination||0)+boost;
    if((s.knowledge?.deck_debuffs||0)>5)pathWeights.TileDeleteShopDestination=(pathWeights.TileDeleteShopDestination||0)+.16;
  }
  if(budget.danger&&s.money>=5) {
    for(const [name,v] of Object.entries({ArtifactShopDestination:.14,TileModifyShopDestination:.09,
      GadgetsShopDestination:.06,TileAddShopDestination:-.04}))pathWeights[name]=(pathWeights[name]||0)+v;
  }
  return {context:{...context,v5:true,invest:budget.invest,chapter:budget.chapter},policy:{...policy,pathWeights,moneyReserve:budget.reserve}};
}
function bookBias(s) {
  const bias={};
  if(owns(s,'gold_ingot'))Object.assign(bias,{qingyise:.46,hunyise:.2});
  if(owns(s,'silver_ring')||owns(s,'leaf'))Object.assign(bias,{pinghu:.74,lianliu:.34,yibangao:.25});
  if(owns(s,'stone_lion')||owns(s,'ancient_scripture'))Object.assign(bias,{shuangke:.46,sanke:.22,gang:.18});
  if(owns(s,'weight'))bias.baiwanshi=.28;
  return bias;
}
function synergy(key,s,profile) {
  const id=findArtifact(key)?.key;
  switch(id) {
    case 'silver_ring':return .18*profile.sequence;
    case 'stone_lion':return Math.log1p(30*profile.triplet/profile.fu);
    case 'blood_feather':return Math.log1p(12*3/profile.fu);
    case 'gold_ingot':return .27*Math.max(...Object.values(profile.share));
    case 'pipa':return Math.log(5)*.32;
    case 'copper_loudspeaker':return .14;
    case 'bronze_pocket_watch':return owns(s,'xiaolongbao')||owns(s,'tanghulu')?-.12:0;
    case 'weight':return profile.share.wanzi>.48?.12:.015;
    default:return 0;
  }
}
export function planShopV5(s,policy={},context={}) {
  if(s.phase!=='shop'||!s.can_choose||!Array.isArray(s.options))return null;
  const ctx=buildContextAt({...context,v5:true},s),profile=buildProfile(s,ctx);
  const budget=economy(s,ctx,policy.moneyReserve);
  const cost=o=>o.price/Math.max(12,s.money+12)*budget.costRate;
  const offers=s.options.filter(o=>priceOk(o)&&['book','artifact'].includes(o.kind));
  const ranked=[],swaps=[];
  const estimate=(key,description)=>buildValue(key,s,ctx.memory,ctx.samples,description,ctx.acquired);
  const available=o=>o.affordable&&o.enabled!==false&&o.has_space!==false&&o.can_obtain!==false&&s.money-o.price>=budget.reserve;
  const routeWeights=bookBias(s);
  const future=value=>budget.chapter.projected===null?null:Math.round(budget.chapter.projected*Math.exp(value));
  for(const o of offers) {
    if(o.kind==='book') {
      if(!available(o))continue;
      const y=findYaku(o.key);
      const n=y?ctx.samples.filter(a=>a.yakus.some(name=>normalize(name)===normalize(y.asset.slice(5)))).length/Math.max(1,ctx.samples.length):0;
      const value=packValue(o.key,{knowledge:profile.knowledge,samples:ctx.samples,level:s.level,routeWeights})
        ??(y?Math.max(.06,n)*Math.log1p(y.levelingFactor/profile.fan):null);
      if(Number.isFinite(value))ranked.push({o,value,net:value-cost(o)});
      continue;
    }
    if(budget.invest&&incomeOnly.has(findArtifact(o.key)?.key))continue;
    const f=estimate(o.key,o.description);
    if(f.risky)continue;
    const bonus=synergy(o.key,s,profile);
    const valueOf=(remove=null)=>{
      const removeKey=remove&&typeof remove==='object'?remove.key:remove;
      const x=buildMarginalV103(o.key,s,ctx,remove)||artifactMarginalValue(o.key,s,ctx,removeKey);
      const old=removeKey?estimate(removeKey):null;
      const prior=f.value*.6+bonus*.4-(removeKey?old.value*.6+synergy(removeKey,s,profile)*.4:0);
      if(!x)return f.known||bonus>0?prior:null;
      const w=Math.min(.85,x.examples/(x.examples+3));
      const upside=budget.prepare?Math.min(.4,budget.chapter.gap*.45):0;
      // Upside only counts if the replacement remains viable on ordinary
      // samples. Favor reliable improvements when the budget is comfortable.
      const weightHigh=x.value>0?upside:0;
      const marginal=x.value+weightHigh*(x.high-x.value)+(budget.prepare?.08:.24)*(x.low-x.value);
      return marginal*w+(1-w)*prior;
    };
    if(available(o)) {
      const value=valueOf();
      if(Number.isFinite(value))ranked.push({o,value,net:value-cost(o)});
    } else if(s.can_inventory&&!ctx.replacement&&(ctx.sales||0)<(budget.invest?2:1)&&o.has_space===false&&o.can_obtain===true) {
      for(const old of s.inventory?.artifacts||[]) {
        if(!old.can_sell||!Number.isSafeInteger(old.index)||old.index<1||old.key===o.key||
          s.money+(old.price||0)-o.price<budget.reserve)continue;
        const held=estimate(old.key,old.description);
        const bank=findArtifact(old.key)?.key==='piggy_bank';
        if(!held.known||held.risky||!bank&&saleRisk.test(held.description))continue;
        const gain=valueOf(old);
        const margin=budget.invest?.035:budget.danger?.05:.09;
        if(Number.isFinite(gain)&&gain-cost(o)>margin)swaps.push({o,old,gain,net:gain-cost(o)});
      }
    }
  }
  ranked.sort((a,b)=>b.net-a.net||a.o.price-b.o.price||a.o.id.localeCompare(b.o.id));
  const pairs=[];
  const free=s.inventory?.artifact_free_slots??Math.max(0,6-(s.artifacts||[]).length);
  const jointOffers=offers.filter(o=>o.kind==='artifact'&&available(o)&&!estimate(o.key,o.description).risky).slice(0,4);
  if(free>=2)for(let i=0;i<jointOffers.length;i++)for(let j=i+1;j<jointOffers.length;j++) {
    const a=jointOffers[i],b=jointOffers[j];
    if(s.money-a.price-b.price<budget.reserve)continue;
    const joint=buildMarginalV103([a.key,b.key],s,ctx);
    if(joint)pairs.push({a,b,joint,net:joint.value-cost(a)-cost(b)});
  }
  pairs.sort((a,b)=>b.net-a.net);
  swaps.sort((a,b)=>b.net-a.net);
  const evidence={...budget,routes:routesFor(s).routes,samples:ctx.samples.length,
    alternatives:ranked.map(x=>({id:x.o.id,key:x.o.key,price:x.o.price,net:x.net,value:x.value,scenario:future(x.value)})),
    swaps:swaps.map(x=>({id:x.o.id,key:x.o.key,sold:x.old.key,net:x.net,scenario:future(x.gain)})),
    joint:pairs.map(p=>({choices:[p.a.id,p.b.id],keys:[p.a.key,p.b.key],net:p.net,evaluation:p.joint}))};
  const pending=ctx.replacement;
  const replacement=pending?.session===s.session&&pending?.level===s.level&&
    offers.find(o=>o.key===pending.key&&available(o));
  if(replacement)return {action:'choose',choice_id:replacement.id,reason:'Complete the verified replacement after a confirmed sale.',build:evidence};
  const best=ranked[0],swap=swaps[0];
  if(pairs[0]?.net>Math.max(budget.threshold,best?.net||0,swap?.net||0))
    return {action:'choose',choice_id:pairs[0].a.id,reason:'购买经重新选牌比较的可见组合首件，确认后重新评估第二件。',build:evidence};
  if(swap&&swap.net>(best?.net??0))return {action:'inventory',inventory_action:'sell_artifact',index:swap.old.index,
    reason:'Replace a sellable artifact after comparing the full set of legal substitutions.',
    build:{...evidence,sold:swap.old.key,replacement:swap.o.key,estimatedGain:swap.gain}};
  if(best&&(best.net>budget.threshold||best.o.kind==='book'&&best.o.price===0))return {
    action:'choose',choice_id:best.o.id,reason:'Improve expected scoring against the next target within the current budget.',build:evidence};
  const leave=s.options.find(o=>o.id==='leave'&&o.enabled!==false);
  return leave?{action:'choose',choice_id:'leave',reason:'No supported purchase exceeds its cost and reserve.',build:evidence}:null;
}
export function orderV5(s) {
  if(!s.can_act||!s.can_inventory)return null;
  if(owns(s,'parasite'))return planOrderV3(s);
  const items=[...(s.inventory?.artifacts||[])].sort((a,b)=>a.index-b.index);
  for(let i=1;i<items.length;i++){
    const left=items[i-1],right=items[i];
    if(!multiplier.has(findArtifact(left.key)?.key)||!additive.has(findArtifact(right.key)?.key))continue;
    if(findArtifact(right.key)?.key==='tanghulu'&&right.level===0)continue;
    if(!Number.isSafeInteger(left.index)||right.index!==left.index+1)continue;
    // The 1.0.0 bridge passes target-1 to a directional native API.
    // A positive argument moves one place right. Swap the left item right.
    return {action:'inventory',inventory_action:'move_artifact',index:left.index,target:String(right.index),
      reason:'Resolve a known additive fan effect before an adjacent multiplier in the same scoring phase.'};
  }
  return null;
}
