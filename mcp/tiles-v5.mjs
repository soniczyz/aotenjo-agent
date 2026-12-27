import {category} from './hand-layout-v3.mjs';
import {tileKey} from './solver.mjs';

export const attr=(tile,kind)=>tile.properties?.[kind]?.key ?? tile.property_keys?.[kind] ?? '';
export const variant=t=>[tileKey(t),t.base_fu,attr(t,'font'),attr(t,'material'),attr(t,'mask'),
  Number(t.red===true),Number(t.debuffed===true)].join(':');
export const numbered=t=>['Wan','Bing','Suo'].includes(category(t));
export function fontFu(font) {
  return font==='neon_font'?10:font==='colorless_font'?-3:0;
}
export function tileBonus(t) {
  return attr(t,'mask')==='suppressed_mask'?-(t.base_fu||0):
    fontFu(attr(t,'font'))+(attr(t,'material')==='crystal_material'?30:0);
}
export const materialFan=t=>attr(t,'mask')!=='suppressed_mask'&&attr(t,'material')==='copper_material'?4:0;
export function corruption(level) {
  const chapter=1+Math.floor((Math.max(1,level||1)-1)/4);
  return [0,1,2,6,12][chapter]??(chapter-3)*6;
}
export function withMask(t,key) {
  const debuff=key!=='none_mask';
  return {...t,properties:{...t.properties,mask:{key,debuff}},
    debuffed:debuff||!!t.properties?.font?.debuff||!!t.properties?.material?.debuff};
}
export function hasBoss(state,key) {
  return state.boss===key||state.boss_rules?.inherited?.includes(key)===true;
}
export function exposesMeld(state,pair) {
  if(!hasBoss(state,'Heartless')||pair?.length!==2)return false;
  const t=pair[0];
  if(!['Wan','Suo','Bing','Feng','Jian'].includes(category(t)))return false;
  return state.boss_rules?.harder ? !numbered(t)||t.order%2===1 :
    numbered(t)&&t.order!==1&&t.order!==9;
}
export function unstableSuppresses(state,t) {
  if(state.boss_rules?.harder||!hasBoss(state,'Unstable'))return false;
  const odd=(state.stage||0)%2;
  return numbered(t)?t.order%2===odd:category(t)===(odd?'Jian':'Feng');
}
export function nextBlock(state,previous,block,pair) {
  const suppress=!state.boss_rules?.harder&&hasBoss(state,'Uncomplete')&&block.length&&
    !previous.some(t=>category(t)===category(block[0]));
  const mask=suppress?'suppressed_mask':exposesMeld(state,pair)?'corrupted_mask':null;
  if(mask)return block.map(t=>withMask(t,mask));
  if(hasBoss(state,'Unstable'))return block.map(t=>unstableSuppresses(state,t)?withMask(t,'suppressed_mask'):t);
  return block;
}
// Only the meld persists. A replaced pair cannot cause a second fan loss.
export function retainedLoss(state,block,pair) {
  const future=state.max_stage-state.stage-1;
  if(!block?.length||future<=0)return {fan:0,fu:0,future:0,trigger:false};
  const trigger=exposesMeld(state,pair);
  const previous=splitPrevious(state.knowledge?.settled||state.settled||[]);
  const firstSuit=!state.boss_rules?.harder&&hasBoss(state,'Uncomplete')&&
    !previous.some(t=>category(t)===category(block[0]));
  let fan=0,fu=0;
  for(const t of block) {
    const mask=attr(t,'mask');
    if((firstSuit||mask==='suppressed_mask'||unstableSuppresses(state,t))&&!trigger)fu+=t.base_fu||0;
    else {
      if((trigger||mask==='corrupted_mask')&&!state.artifacts?.includes('artifact_amethyst_amulet_name'))fan+=corruption(state.level);
      fu+=Math.max(0,-fontFu(attr(t,'font')));
    }
  }
  return {fan,fu,future,trigger,...(firstSuit?{first_suit_suppression:true}:{})};
}
function splitPrevious(tiles) { return tiles.length>=2?tiles.slice(0,-2):[]; }
// PreDiscard on a corrupt tile clears its mask and cancels the draw.
export const cleanses=t=>attr(t,'mask')==='corrupted_mask';
export const suppressOnDiscard=w=>hasBoss(w,'Unfuriten')&&!w.boss_rules?.harder;
export function discardTransition(w,tile) {
  const key=tileKey(tile);
  if(cleanses(tile)) {
    w.tiles=w.tiles.map(t=>t.id===tile.id?withMask(t,'none_mask'):t);
    return false;
  }
  w.tiles=w.tiles.filter(t=>t.id!==tile.id);
  if(suppressOnDiscard(w)) {
    w.suppressed=new Set(w.suppressed).add(key);
    const suppress=t=>tileKey(t)===key?withMask(t,'suppressed_mask'):t;
    w.tiles=w.tiles.map(suppress);
    w.settled=w.settled.map(suppress);
  }
  return true;
}
export const drawnTile=(w,t)=>w.suppressed?.has(tileKey(t))?withMask(t,'suppressed_mask'):t;
export function corruptUnused(hand,rolls) {
  const pool=hand.filter(t=>attr(t,'mask')!=='corrupted_mask'),chosen=new Set();
  for(let i=0;i<3&&pool.length;i++) {
    const index=Math.min(pool.length-1,Math.floor((rolls?.[i]??.5)*pool.length));
    chosen.add(pool.splice(index,1)[0].id);
  }
  return hand.map(t=>chosen.has(t.id)?withMask(t,'corrupted_mask'):t);
}
export function randomizeUnusedSuits(hand,rolls) {
  let index=0;
  return hand.map(t=>{
    if(!numbered(t))return t;
    const category=['Wan','Suo','Bing'][Math.min(2,Math.floor((rolls?.[index++%rolls.length]??.5)*3))];
    const n=t.order;
    const plain=!attr(t,'font')||attr(t,'font')==='plain_font';
    const red=plain?(category==='Wan'||category==='Suo'&&[1,5,7,9].includes(n)||
      category==='Bing'&&[1,3,5,6,7,9].includes(n)):undefined;
    return {...t,category,red,...(!plain?{uncertain:true}:{})};
  });
}
export function suppressUnused(hand,rolls) {
  const pool=hand.slice(),chosen=new Set();
  for(let i=0;i<4&&pool.length;i++) {
    const index=Math.min(pool.length-1,Math.floor((rolls?.[i]??.5)*pool.length));
    chosen.add(pool.splice(index,1)[0].id);
  }
  return hand.map(t=>chosen.has(t.id)?withMask(t,'suppressed_mask'):t);
}

// Old journals have aggregate totals only. Never assign a known visible copy
// to the draw pile or infer the live draw order from the template list.
export function publicDeck(state) {
  const groups=new Map(), visible=new Map();
  for(const t of [...state.tiles,...(state.knowledge?.settled||[])]) {
    const k=variant(t); visible.set(k,(visible.get(k)||0)+1);
  }
  for(const t of state.knowledge?.tile_templates||[]) {
    const k=tileKey(t);
    if(!groups.has(k))groups.set(k,[]);
    const v=variant(t), used=Math.min(t.total,visible.get(v)||0);
    visible.set(v,(visible.get(v)||0)-used);
    groups.get(k).push({...t,n:t.unseen??(t.total-used)});
  }
  const deck=[];
  for(const d of state.knowledge?.deck_counts||[]) {
    if(!Number.isSafeInteger(d.unseen)||d.unseen<0||d.unseen>128||!Number.isInteger(d.order))return null;
    if(!d.unseen)continue;
    const source=groups.get(tileKey(d))||[];
    const rows=source.filter(t=>Number.isSafeInteger(t.n)&&t.n>0);
    const total=rows.reduce((n,t)=>n+t.n,0);
    if(total!==d.unseen) {
      // A stale or incomplete breakdown must never change public face counts.
      const fu=source[0]?.base_fu??state.tiles.find(t=>tileKey(t)===tileKey(d))?.base_fu??6;
      for(let j=0;j<d.unseen;j++)deck.push({category:d.category,order:d.order,base_fu:fu,uncertain:true});
    } else for(const t of rows)for(let j=0;j<t.n;j++)deck.push(t);
    if(deck.length>300)return null;
  }
  return deck;
}
