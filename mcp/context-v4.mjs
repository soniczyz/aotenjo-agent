import { tileSuit,artifactTileFu } from './catalog-v3.mjs';
import {chapterThreat} from './chapter-v103.mjs';
export const cleanCategory=t=>String(t?.category||'').split(':')[0].trim().toLowerCase();
export function currentSamples(context={}) {
  return (context.attemptSamples ?? context.samples ?? []).filter(s=>Array.isArray(s.yakus)).slice(-64);
}
export function reserveFor(state,requested=3) {
  const level=Number(state.level)||1;
  return level>=15?0:level>=12?Math.min(1,requested):requested;
}
export function buildProfile(state,context={}) {
  const knowledge=state.knowledge||context.knowledge||{}, samples=currentSamples(context);
  const suits={wanzi:0,suozi:0,bingzi:0,honor:0}, counts=knowledge.deck_counts||[];
  for(const t of counts) suits[tileSuit(t)]+=Math.max(0,Number(t.total)||0);
  if(!Object.values(suits).some(Boolean)) for(const t of state.tiles||[]) suits[tileSuit(t)]++;
  const total=Object.values(suits).reduce((a,b)=>a+b,0)||1;
  const share=Object.fromEntries(Object.entries(suits).map(([k,v])=>[k,v/total]));
  const mean=(key,fallback)=>samples.length?samples.reduce((n,s)=>n+(Number(s[key])||fallback),0)/samples.length:fallback;
  const yakus=new Map();for(const s of samples)for(const y of new Set(s.yakus))yakus.set(y,(yakus.get(y)||0)+1);
  const triplet=samples.length?samples.filter(s=>(s.yakus||[]).some(y=>/Ke|Gang|Peng/i.test(y))).length/samples.length:.35;
  const knowledgeSnapshot={...knowledge};
  return {knowledge:knowledgeSnapshot,samples,share,total,fu:Math.max(25,mean('fu',45)),fan:Math.max(3,mean('fan',5)),
    triplet,sequence:1-triplet,frequency:y=>(yakus.get(y)||0)/Math.max(1,samples.length),
    remaining:Math.max(1,17-(Number(state.level)||1)),artifacts:state.artifacts||[],v5:context.v5,threat:chapterThreat(state)};
}
export function tileAffinity(tile,profile) {
  const suit=tileSuit(tile), n=Number(tile.order)||0, keys=profile.artifacts.join('|');
  let value=.7+profile.share[suit]*1.3;
  if(suit==='wanzi' && /origami_bear/.test(keys))value+=.6;
  if(profile.v5) {
    value+=artifactTileFu(profile.artifacts)(tile)*.055;
    if(/blood_feather/.test(keys)&&tile.red)value+=.55;
    if(/green_orizulu/.test(keys)&&suit==='suozi')value+=.32;
    if(/weight/.test(keys)&&suit==='wanzi')value+=n*.065;
    if(/peach_wood_sword/.test(keys)&&n===5&&suit!=='honor')value+=.52;
    if(/gold_ingot/.test(keys)&&profile.share[suit]===Math.max(...Object.values(profile.share)))value+=.45;
    if(/bronze_street_lamp/.test(keys)&&suit!=='honor'&&n%3===0)value+=.34;
    if(/stone_lion|ancient_scripture/.test(keys)&&profile.knowledge.deck_counts?.some(t=>
      t.order===n&&cleanCategory(t)===cleanCategory(tile)&&t.total>=3))value+=.23;
  } else {
    if(suit==='suozi' && /leaf/.test(keys))value+=.4;
    if(suit==='bingzi' && /ancient_scripture/.test(keys))value+=.4;
  }
  if([1,9].includes(n)&&/black_orizulu/.test(keys))value+=.3;
  if(profile.threat?.avoidRed&&tile.red===true)value-=.35;
  if(profile.threat?.protectPairs&&[1,9].includes(n)&&suit!=='honor')value+=.2;
  if(n>1&&n<9&&/white_orizulu/.test(keys))value+=.2;
  return value;
}
export function buildContextAt(context={},state={}) {
  return {...context,samples:currentSamples(context),knowledge:state.knowledge||context.knowledge||{}};
}
