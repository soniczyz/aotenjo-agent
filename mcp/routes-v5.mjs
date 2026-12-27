import {category,splitSettled,selectedLayouts} from './hand-layout-v3.mjs';
import {tileKey} from './solver.mjs';
import {tileBonus,attr,numbered,corruption,materialFan,exposesMeld,hasBoss,suppressOnDiscard,cleanses} from './tiles-v5.mjs';
import {artifactTileFu} from './catalog-v3.mjs';
import {bossTactics} from './boss-tactics-v5.mjs';

export const owns=(s,id)=>s.artifacts?.includes('artifact_'+id+'_name')===true;
const frequency=(items,key)=>items.reduce((m,t)=>m.set(key(t),(m.get(key(t))||0)+1),new Map());
export function routesFor(s,hand=s.tiles||[],settled=s.knowledge?.settled||[]) {
  const prior=splitSettled(settled).blocks;
  const fixed=prior.flat(), suits=new Set(fixed.map(category));
  const has=k=>owns(s,k);
  const tactics=bossTactics(s);
  const levels=new Map((s.knowledge?.yaku_levels||[]).map(y=>[y.name,y.level]));
  const learned=y=>Math.min(3,Math.max(0,(levels.get(y)||1)-1));
  const deck=s.knowledge?.deck_counts||[];
  const routes=[];
  const suitScore=['Wan','Suo','Bing'].map(suit=>{
    const support=hand.filter(t=>category(t)===suit).length+fixed.filter(t=>category(t)===suit).length*2+
      deck.filter(t=>category(t)===suit).reduce((a,t)=>a+(t.unseen??t.total??0),0)*.05;
    return {suit,support};
  }).sort((a,b)=>b.support-a.support);
  const main=suitScore[0];
  const pure=suits.size<=1&&(!suits.size||suits.has(main.suit));
  if(pure)routes.push({id:'pure',suit:main.suit,weight:(has('gold_ingot')?2:0)+learned('QingYiSe')*.4+main.support/16});
  const runs=prior.filter(b=>b.length===3&&numbered(b[0])&&b[0].order!==b[1].order);
  const triplets=prior.length-runs.length;
  const seq=.55+learned('PingHu')*.2+(has('leaf')&&!triplets?1.4:0)+(has('silver_ring')?1:0)+(has('peach_wood_sword')?.65:0);
  const set=.55+learned('ShuangKe')*.2+(has('stone_lion')?1:0)+(has('ancient_scripture')?1.2:0);
  routes.push({id:'sequence',weight:seq},{id:'triplets',weight:set});
  if(has('kaleidoscope')&&suits.size<=3)routes.push({id:'three_categories',weight:1.9});
  if(has('blood_feather'))routes.push({id:'red',weight:1.2});
  if(has('weight'))routes.push({id:'high_wan',weight:1.1});
  if(has('green_orizulu'))routes.push({id:'suo_pair',weight:1.25});
  if(has('pipa'))routes.push({id:'pipa',weight:1,counter:s.inventory?.artifacts?.find(a=>a.key==='artifact_pipa_name')?.counter??s.artifact_details?.artifact_pipa_name?.counter});
  routes.sort((a,b)=>b.weight-a.weight);
  const runTargets=runs.flatMap(b=>{const start=Math.min(...b.map(t=>t.order));return [start-3,start+3].filter(n=>n>=1&&n<=7);});
  const pureWeight=routes.find(r=>r.id==='pure')?.weight||0;
  const counts=frequency(hand,tileKey);
  const suitFu=artifactTileFu(s.artifacts);
  const needPair=hasBoss(s,'Heartless')&&s.stage<s.max_stage-1;
  const suppress=suppressOnDiscard(s);
  function bonus(t) {
    if(attr(t,'mask')==='suppressed_mask')return tileBonus(t);
    const font=attr(t,'font');
    return tileBonus(t)+suitFu(t)+materialFan(t)*5+(font==='red_font'?15:font==='blue_font'?25:0)+
      (has('blood_feather')&&t.red?12:0)+(has('bronze_street_lamp')&&numbered(t)&&t.order%3===0?6:0)
      +(attr(t,'mask')==='corrupted_mask'?(has('amethyst_amulet')?1:-1)*8*corruption(s.level):0);
  }
  function keep(t) {
    const suit=category(t);
    let value=((t.base_fu||0)+bonus(t))*.055+tactics.retention(t);
    if(needPair&&!exposesMeld(s,[t,t]))value+=counts.get(tileKey(t))>=2?1.7:.6;
    if(suppress&&!cleanses(t)) {
      const vulnerable=u=>tileKey(u)===tileKey(t)&&attr(u,'mask')!=='suppressed_mask';
      value+=fixed.filter(vulnerable).length*2+hand.filter(u=>u.id!==t.id&&vulnerable(u)).length*.8;
    }
    if(suit===main.suit)value+=pureWeight*.5;
    if(has('weight')&&suit==='Wan')value+=t.order*.13;
    if(has('kaleidoscope')&&suits.size===3&&!suits.has(suit))value-=1.2;
    if(has('green_orizulu')&&suit==='Suo')value+=(counts.get(tileKey(t))>=2?1.3:.3);
    if(has('peach_wood_sword')&&numbered(t)&&t.order===5)value+=.8;
    if(has('silver_ring')&&numbered(t)&&runTargets.some(n=>t.order>=n&&t.order<n+3))value+=1;
    return value;
  }
  function growth(ts) {
    const b=selectedLayouts(ts)[0]?.blocks[0];if(!b)return 0;
    const run=b.length===3&&b[0].order!==b[1].order;
    let v=(run?seq:set)*.12;
    if(has('origami_bear')&&category(b[0])==='Wan'&&!s.artifact_details?.artifact_origami_bear_name?.origami_upgraded)v+=.7;
    if(has('lucky_seven')&&ts.some(t=>numbered(t)&&t.order===7))v+=.25;
    if(has('gold_ingot')&&pure&&category(b[0])===main.suit)v+=.35;
    return v;
  }
  return {routes,seq,set,keep,growth,priority:t=>(t.base_fu||0)+bonus(t)};
}

// Marginal loss of discarding one physical copy. The same face can have
// different fonts, masks and material. Retain one representative per variant.
export function discardCosts(tiles,profile) {
  return tiles.map(t=>{
    let cost=profile.keep(t);
    for(const other of tiles) {
      if(other.id===t.id||category(t)!==category(other))continue;
      const gap=Math.abs(t.order-other.order);
      if(!gap)cost+=1.4+profile.set*.42;
      else if(numbered(t)&&gap<=2)cost+=(gap===1?.7:.32)*(.6+profile.seq*.4);
    }
    return {tile:t,cost};
  }).sort((a,b)=>a.cost-b.cost||String(a.tile.id).localeCompare(String(b.tile.id)));
}
