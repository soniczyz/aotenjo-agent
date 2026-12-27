import {targetBudget} from './boss-risk-v3.mjs';
export function chapterThreat(state) {
  const p=state.boss_preview,level=Math.ceil((state.level||1)/4)*4;
  if(!p?.visible||p.level!==level||p.harder||typeof p.name!=='string')return null;
  const rules=[...new Set([p.name,...(p.inherited||[])])];
  return {name:p.name,level,rules,source:p.source,visible:true,
    avoidRed:rules.includes('Colorless'),conserveDiscards:rules.includes('Unyielding'),
    protectPairs:rules.includes('Heartless'),reuseSuit:rules.includes('Uncomplete'),
    alternateSuits:rules.includes('Unwashed'),tripleTarget:rules.includes('Undefeatable'),
    clearDebuffs:rules.some(n=>['Uncomplete','Heartless','Unstable','Unfuriten','Powerless'].includes(n))};
}
export function chapterForecast(state,floor,examples=[]) {
  const threat=chapterThreat(state);
  if(!threat)return null;
  const snapshot={...state,phase:'shop',level:threat.level,boss:threat.name,
    boss_rules:{name:threat.name,inherited:threat.rules,harder:false}};
  return {threat,budget:targetBudget(snapshot,floor,examples)};
}
