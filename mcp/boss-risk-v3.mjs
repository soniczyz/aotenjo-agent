import { tileSuit } from './catalog-v3.mjs';
import { splitSettled,selectedLayouts } from './hand-layout-v3.mjs';
import {attr,hasBoss} from './tiles-v5.mjs';

// Native target effects. Lossless can inherit any of these bosses.
const rules=['straightless','desireless','colorless','unobstinate','directionless','unwashed','greedless'];
const category=t=>String(t?.category||'').split(':')[0].trim().toLowerCase();
const tileKey=t=>category(t)+'/'+t?.order;
const key=s=>[s?.session,s?.level,s?.boss].join(':');
function ranks(tiles) {
  return [...new Set((tiles||[]).filter(t=>tileSuit(t)!=='honor' && Number.isInteger(t.order)).map(t=>t.order))];
}
function red(t) {
  if(attr(t,'mask')==='suppressed_mask')return false;
  if(typeof t?.red==='boolean') return t.red;
  const c=category(t), n=t?.order;
  return c==='wan' || c==='suo'&&[1,5,7,9].includes(n) || c==='bing'&&[1,3,5,6,7,9].includes(n) ||
    c==='jian'&&n===7 || ['siji','junzi','siyi','yi'].includes(c);
}
export function bossRiskFor(state,memory={}) {
  const m=memory?.key===key(state)?memory:{};
  const name=String(state?.boss||'').toLowerCase(), info=state?.boss_rules;
  const disclosed=new Set((info?.harder?[]:info?.inherited||[]).map(n=>String(n).toLowerCase()));
  const direct=info?.harder?'':name;
  return {...Object.fromEntries(rules.map(r=>[r,direct===r||disclosed.has(r)||Boolean(m[r])])),
    unyielding:direct==='unyielding'||disclosed.has('unyielding')||Boolean(m.unyielding),seen:[...(m.seen||[])],
    seenYakus:[...(m.seenYakus||[])],learned:[...(state?.knowledge?.learned_yakus||[])],
    money:Number(state?.money)||0,level:Number(state?.level)||1,
    source:info?.inherited?.length?'native-disclosure':'observations',unsupported_harder:info?.harder===true};
}
export function bossPlayRatio(tiles,seen=[]) {
  const fresh=ranks(tiles).filter(n=>!seen.includes(n));
  return {ratio:1.1**fresh.length,seen:[...seen,...fresh],fresh};
}
export function bossPlayTarget(risk,tiles,settled=[],yakus=[],estimateAll=false) {
  const p=bossPlayRatio(tiles,risk.seen), unique=[...new Set(yakus)];
  const freshYakus=unique.filter(y=>risk.learned.includes(y)&&!risk.seenYakus.includes(y));
  const prior=risk.unobstinate||risk.unwashed||estimateAll?splitSettled(settled).blocks.flat():[];
  const compatible=risk.unobstinate||estimateAll?tiles.filter((t,i)=>tiles.some((u,j)=>i!==j&&tileKey(u)===tileKey(t))||prior.some(u=>tileKey(u)===tileKey(t))).length:0;
  const old=splitSettled(settled).blocks;
  const selected=selectedLayouts(tiles)[0]?.blocks||[];
  const sameSuit=selected.length?old.filter(b=>category(b[0])===category(selected[0][0])).length:0;
  const cost=(Math.floor(((risk.level||1)-1)/8)+1)*tiles.length;
  const money=(Number(risk.money)||0)-(risk.greedless?cost:0);
  const debtRatio=(1+.05*Math.max(0,-money))/(1+.05*Math.max(0,-(Number(risk.money)||0)));
  const counts={unwashed:1.2**sameSuit,greedless:debtRatio,straightless:p.ratio,desireless:1.05**tiles.filter(t=>tileSuit(t)!=='honor'&&t.order<5||category(t)==='jian').length,
    colorless:1.06**tiles.filter(red).length,unobstinate:1.04**compatible,directionless:1.08**freshYakus.length};
  const ratio=rules.reduce((v,r)=>v*(risk[r]?counts[r]:1),1);
  return {ratio,counts,risk:{...risk,seen:p.seen,seenYakus:[...new Set([...risk.seenYakus,...unique])],money}};
}
export const discardFactor=(risk,refill=true)=>risk.unyielding&&refill?1.03:1;

// Before a round the HUD may show the last target. Once in hand the game
// already includes fixed multipliers, previous plays and discard penalties.
export function targetBudget(state,base,examples=[]) {
  if(state.phase==='hand'&&state.target>0)
    return {start:state.target,target:state.target,source:'live',adjustment:1};
  const fixed=!state.boss_rules?.harder&&hasBoss(state,'Undefeatable')?3:1;
  const start=base*fixed;
  const initial=bossRiskFor(state);
  // Replay recent actual blocks against the announced rules. Avoid using
  // knowledge of the upcoming draws or applying old bosses' target changes.
  const groups=new Map();
  for(const e of examples) {
    if(!e.tiles?.length||!(e.state?.level<state.level))continue;
    const level=e.state.level;
    if(!groups.has(level))groups.set(level,[]);
    groups.get(level).push(e);
  }
  const factors=[];
  for(const rows of [...groups.values()].slice(-3)) {
    let risk={...initial,learned:initial.learned.length?initial.learned:rows.at(-1).state.knowledge?.learned_yakus||[]};
    let factor=1;
    for(const e of rows) {
      const step=bossPlayTarget(risk,e.tiles,e.state.knowledge?.settled||[],e.candidate?.yakus||[]);
      risk=step.risk;factor*=step.ratio;
    }
    factors.push(factor);
  }
  // Planning allowance of two paid swaps per stage, not a mandatory spend.
  const draws=initial.unyielding?2*(state.max_stage||4):0;
  const adjustment=(factors.length?factors.reduce((a,b)=>a+b)/factors.length:1)*discardFactor(initial)**draws;
  return {start,target:start*adjustment,adjustment,fixed,draws,factors,
    source:state.boss_rules?.harder?'unsupported_harder':fixed>1?'fixed_boss':adjustment!==1?'recent_boss_scenarios':'base'};
}
export function observeBossRisk(context,before,plan,after) {
  if(before?.phase!=='hand' || before.level!==after?.level || !['play','discard'].includes(plan?.action)) return;
  const isPlay=plan.action==='play';
  if(isPlay && !(after.stage>before.stage) || !isPlay && !(after.discards<before.discards)) return;
  const m=context.bossRisk?.key===key(before)?context.bossRisk:{key:key(before),seen:[],seenYakus:[]};
  const byId=new Map((before.tiles||[]).map(t=>[t.id,t]));
  const played=isPlay?(plan.tiles||[]).map(id=>byId.get(id)).filter(Boolean):[];
  const risk=bossRiskFor(before,m), p=bossPlayTarget(risk,played,before.knowledge?.settled||[],plan.yakus||[],before.boss==='Lossless');
  const ratio=after.target/before.target, close=(a,b)=>Number.isFinite(a)&&Math.abs(a/b-1)<1e-6;
  if(before.boss==='Lossless') {
    if(!isPlay && close(ratio,1.03)) m.unyielding=true;
    if(isPlay) {
      const unknown=rules.filter(r=>!risk[r]&&Math.abs(p.counts[r]-1)>1e-8), matches=[];
      for(let mask=1;mask<(1<<unknown.length);mask++) {
        let expected=p.ratio;const names=[];
        for(let i=0;i<unknown.length;i++) if(mask&(1<<i)){expected*=p.counts[unknown[i]];names.push(unknown[i]);}
        if(close(ratio,expected)) matches.push(names);
      }
      if(matches.length===1) for(const r of matches[0]) m[r]=true;
    }
  }
  if(isPlay) {m.seen=p.risk.seen;m.seenYakus=p.risk.seenYakus;}
  context.bossRisk=m;
}
