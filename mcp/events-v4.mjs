import {buildProfile,buildContextAt,reserveFor,tileAffinity,cleanCategory} from './context-v4.mjs';
import {fontFu} from './tiles-v5.mjs';
const plain=x=>!x || /^(plain|none|normal)(?:_(?:material|font|mask))?$/i.test(String(x).replace(/^tile_(material|font|mask)_/,''));
const text=x=>String(x||'').replace(/<[^>]+>/g,'').replace(/\s+/g,' ');
const supportedGadgets=new Set(['rice','red_marker','whisk','ink_brush','whistle','mini_brush',
  'magic_brush_wan','magic_brush_suo','magic_brush_bing']);
const choose=(o,reason,evaluation)=>({action:'choose',choice_id:o.id,reason,event_evaluation:evaluation});
const leave=(state,reason,evaluation)=>{
  const o=(state.options||[]).find(o=>o.id==='leave');return o?choose(o,reason,evaluation):null;
};
export function gadgetOfferValue(o,state,context={}) {
  if(!supportedGadgets.has(o.key))return null;
  const p=buildProfile(state,context), debuffs=Number(p.knowledge.deck_debuffs)||0;
  if(o.key==='whisk') return debuffs>0?.18+Math.min(.25,debuffs*.025):.025;
  if(o.key==='mini_brush')return .14+Math.min(.12,p.remaining*.008);
  if(o.key==='whistle')return .11+(p.threat?.protectPairs?.16:0);
  if(o.key==='ink_brush')return .07+(p.share.wanzi+p.share.honor)*.12;
  if(o.key.startsWith('magic_brush_'))return .16+(p.threat?.reuseSuit?.12:0);
  return .09+Math.min(.10,p.remaining*.007);
}
function routeValue(o,state,policy,context) {
  const p=buildProfile(state,context), cash=Number(state.money)||0, free=o.on_sale===true;
  const kind=o.destination_type, variant=String(o.variant_type||o.event_name||'').toLowerCase();
  let value=.01, reason='Unknown destination', known=true;
  if(kind==='TileModifyShopDestination') {
    value=.22+Math.min(.15,p.remaining*.012);reason='Permanent tile scoring improvements';
    if(cash<reserveFor(state,policy.moneyReserve||0)+2&&!free)value*=.25;
    if(variant==='fissuring') {value=.26;reason='Free enhancement with fractured-tile cost';}
    if(variant==='heavenly')value+=.12;
    if(variant==='thundering')value-=.08;
  } else if(kind==='TileDeleteShopDestination') {
    value=policy.deleteTiles===false?0:.15+Math.min(.2,Math.max(0,p.total-65)*.003);
    reason='Improve future draws by removing weak tiles';
    if(/purifying|exorcising/.test(variant))value+=.13;
    if(variant==='cleaving')value-=.10;
    if(cash<4&&!free)value*=.5;
  } else if(kind==='TileAddShopDestination') {
    value=.10+Math.max(...Object.values(p.share))*.10;reason='Add tiles aligned with the build';
    if(variant==='corrupted')value-=.20;
    if(variant==='wild')value-=.035;
    if(variant==='psionic')value+=.06;
    if(cash<3&&!free)value*=.3;
  } else if(kind==='GadgetsShopDestination') {
    const slots=state.inventory?.gadget_free_slots;
    value=slots===0?.025:.12;reason='Acquire supported, usable gadgets';
    if(variant==='unguarded')value+=slots===0?0:.30;
    if(variant==='toolshop'||free)value+=.10;
    if(cash<3&&variant!=='unguarded'&&!free)value*=.3;
  } else if(kind==='ArtifactShopDestination') {
    value=cash>=6?.38:.13;reason='Improve artifact combinations';
  } else if(kind==='WastelandDestination') {value=.015;reason='No supported scoring gain';}
  else known=false;
  if(free&&kind!=='GadgetsShopDestination')value+=.08;
  if(Number.isFinite(policy.pathWeights?.[kind])) {value+=policy.pathWeights[kind];reason+=' with configured route preference';}
  return {id:o.id,value,kind,variant,known,reason};
}
export function planPathV4(state,policy={},context={}) {
  if(!state.can_choose||state.phase!=='path')return null;
  const ranked=(state.options||[]).filter(o=>o.kind==='path'&&o.enabled!==false).map(o=>{
    const nodes=o.destinations?.length?o.destinations:[o];
    const parts=nodes.map(n=>routeValue({...n,id:o.id},state,policy,context));
    return {o,value:parts.reduce((s,n,i)=>s+n.value*Math.pow(.8,i),0),parts};
  }).sort((a,b)=>b.value-a.value||a.o.id.localeCompare(b.o.id));
  return ranked.length?choose(ranked[0].o,'Choose the visible route using build needs, event effects and available funds.',
    {kind:'route',alternatives:ranked.map(x=>({id:x.o.id,value:x.value,parts:x.parts}))}):null;
}
export function planGadgetShopV4(state,policy={},context={}) {
  const p=buildProfile(state,context), reserve=reserveFor(state,policy.moneyReserve??3);
  const options=(state.options||[]).filter(o=>o.kind==='gadget'&&o.affordable&&o.enabled!==false&&o.can_obtain!==false&&
    Number.isFinite(o.price)&&o.price>=0&&state.money-o.price>=reserve);
  const ranked=options.map(o=>({o,value:gadgetOfferValue(o,state,context)})).filter(x=>x.value!==null)
    .map(x=>({...x,net:x.value-x.o.price/Math.max(12,state.money+8)*.35}))
    .sort((a,b)=>b.net-a.net||a.o.price-b.o.price);
  const best=ranked[0], ev={kind:'gadget',alternatives:ranked.map(x=>({id:x.o.id,net:x.net})),reserve};
  return best&&best.net>.015?choose(best.o,'Acquire a supported gadget with positive expected use value.',ev):leave(state,'No usable gadget justifies its price or inventory space.',ev);
}
export function propertyValue(properties={},tile,profile) {
  let fu=0,fan=0,mult=1,known=false,risk=0;
  for(const k of ['material','font','mask']) {
    const part=properties[k];if(!part||plain(part.key??part))continue;
    const desc=text(part.description), key=String(part.key||part).toLowerCase();
    if(profile.v5&&k==='font'&&key==='red_font'){fan+=3;known=true;continue;}
    if(profile.v5&&k==='font'&&key==='blue_font'){mult*=1.5;known=true;continue;}
    if(profile.v5&&k==='material') {
      if(key==='copper_material'){fan+=4;known=true;continue;}
      if(key==='crystal_material'){fu+=30;known=true;continue;}
      if(key==='golden_material'&&profile.invest)continue;
    }
    if(part.debuff===true || /fractured|corrupted|suppressed|colorless/.test(key)) {risk+=.22;known=true;continue;}
    const fs=desc.match(/\+(\d+(?:\.\d+)?)符/), ns=desc.match(/\+(\d+(?:\.\d+)?)番/), ms=desc.match(/[Xx×](\d+(?:\.\d+)?)番/);
    if(fs){fu+=Number(fs[1]);known=true;}if(ns){fan+=Number(ns[1]);known=true;}
    if(ms){mult*=Number(ms[1]);known=true;}
    if(fontFu(key)&&!fs){fu+=fontFu(key);known=true;}
    if(/获得.*钱|金币/.test(desc)){fan+=.2;known=true;}
  }
  // Weight tile effects by their chance of appearing in selected or accumulated tiles.
  const utility=(Math.log1p(fu/profile.fu)+Math.log1p(fan/profile.fan)+Math.log(Math.max(1,mult)))*tileAffinity(tile,profile);
  return {value:utility-risk,known,risk};
}
function combinations(items,n) {
  if(!Number.isSafeInteger(n)||n<1||n>items.length||n>8)return [];
  const result=[];function visit(at,a){if(result.length>=6000)return;if(a.length===n){result.push(a);return;}
    for(let i=at;i<=items.length-(n-a.length);i++)visit(i+1,[...a,items[i]]);}
  visit(0,[]);return result;
}
export function planModifyV4(state,policy={},context={}) {
  const profile=buildProfile(state,context), reserve=reserveFor(state,policy.moneyReserve??3),options=state.options||[];
  profile.invest=context.invest;
  const tiles=options.filter(o=>o.kind==='shop_tile'&&!o.unavailable&&(o.enabled!==false||o.selected));
  const packs=options.filter(o=>o.kind==='modify_pack'&&o.affordable&&o.blueprint&&Number.isFinite(o.price)&&o.price>=0&&state.money-o.price>=reserve);
  const choices=[];
  for(const pack of packs)for(const targets of combinations(tiles,pack.required_count)) {
    if(profile.v5&&targets.some(t=>Object.values(t.properties||{}).some(p=>!plain(p.key??p))&&
       !propertyValue(t.properties,t,profile).known))continue;
    const delta=targets.reduce((sum,t)=>sum+propertyValue(pack.blueprint,t,profile).value-propertyValue(t.properties||{},t,profile).value,0);
    const penalty=String(state.event?.variant_type||context.eventRoute?.route?.variant_type||'').toLowerCase()==='fissuring'?.22*targets.length:0;
    const value=(delta-penalty)*Math.min(1,profile.remaining*.18)-pack.price/Math.max(12,state.money+8)*(context.invest?.12:.35);
    if(targets.every(t=>propertyValue(pack.blueprint,t,profile).known))choices.push({pack,targets,value});
  }
  choices.sort((a,b)=>b.value-a.value||a.pack.price-b.pack.price||a.pack.id.localeCompare(b.pack.id));
  const best=choices[0], ev={kind:'modify',reserve,best:best&&{pack:best.pack.id,targets:best.targets.map(t=>t.id),value:best.value}};
  if(!best||best.value<=.02)return leave(state,'No identified enhancement has sufficient benefit after its cost and drawbacks.',ev);
  const ids=new Set(best.targets.map(t=>t.id)), extra=tiles.find(t=>t.selected&&!ids.has(t.id));
  if(extra)return choose(extra,'Adjust enhancement targets to the evaluated set.',ev);
  const missing=best.targets.find(t=>!t.selected);
  if(missing)return missing.enabled!==false?choose(missing,'Select a tile that benefits from this enhancement.',ev):null;
  return best.pack.enabled!==false?choose(best.pack,'Apply the evaluated enhancement to the selected tiles.',ev):null;
}
function parseTiles(o) {
  if(o.tiles?.length)return o.tiles;
  const tokens=String(o.label||'').trim().split(/\s+/),out=[];
  for(const token of tokens){const m=token.match(/^([1-9])([mpsz])$/);if(!m)return [];
    const n=Number(m[1]),category=({m:'Wan',p:'Bing',s:'Suo',z:n>4?'Jian':'Feng'})[m[2]];
    out.push({category,order:n,base_fu:n===1||n===9?9:6});}
  return out;
}
export function planAddV4(state,policy={},context={}) {
  const profile=buildProfile(state,context),reserve=reserveFor(state,policy.moneyReserve??3);
  const ranked=(state.options||[]).filter(o=>o.kind==='tile_add'&&o.affordable&&o.enabled!==false&&Number.isFinite(o.price)&&o.price>=0&&state.money-o.price>=reserve)
    .map(o=>{
      const tiles=parseTiles(o);if(!tiles.length||tiles.some(t=>t.unavailable))return null;
      let value=0;for(const t of tiles){value+=(tileAffinity(t,profile)-1)*.07;
        value+=propertyValue(t.properties||{},t,profile).value*.22;}
      if(tiles.length>=3&&tiles.every(t=>t.category===tiles[0].category))value+=.07;
      const prior=profile.knowledge.deck_counts||[];
      for(const t of tiles)if(prior.some(u=>cleanCategory(u)===cleanCategory(t)&&u.order===t.order&&u.total>=2))value+=.02;
      if(String(state.event?.variant_type||context.eventRoute?.route?.variant_type||'').toLowerCase()==='corrupted')value-=tiles.length*.12;
      value-=tiles.length/Math.max(30,profile.total)*.20;
      value-=o.price/Math.max(12,state.money+8)*.30;
      return {o,value};
    }).filter(Boolean).sort((a,b)=>b.value-a.value||a.o.price-b.o.price);
  const best=ranked[0],ev={kind:'add',reserve,alternatives:ranked.map(x=>({id:x.o.id,value:x.value}))};
  return best&&best.value>.025?choose(best.o,'Add a visible group aligned with current scoring and deck composition.',ev):leave(state,'Visible additions do not improve the build enough to justify dilution or cost.',ev);
}
export function planDeleteV4(state,policy={},context={}) {
  if(policy.deleteTiles===false)return leave(state,'Tile deletion is disabled by the configured policy.');
  const profile=buildProfile(state,context), reserve=reserveFor(state,policy.moneyReserve??3);
  const tiles=(state.options||[]).filter(o=>o.kind==='shop_tile'&&!o.unavailable&&(o.enabled!==false||o.selected));
  const event=state.event||context.eventRoute?.route||{}, variant=String(event.variant_type||'').toLowerCase();
  const deck=profile.knowledge.deck_counts||[];
  if(!deck.length)return null; // Existing structural selection remains the fallback for older observations.
  const avg=deck.reduce((v,t)=>v+t.total*tileAffinity(t,profile),0)/profile.total;
  const priceFor=ts=>{
    const surcharge=profile.total<65?4:profile.total<85?2:profile.total<115?1:0,unit=1+surcharge;
    if(event.on_sale)return 0;
    if(variant==='purifying'&&new Set(ts.map(cleanCategory)).size===ts.length)return 0;
    return ts.reduce((n,t)=>n+(variant==='exorcising'&&(cleanCategory(t)==='feng'||cleanCategory(t)==='jian'||[1,9].includes(t.order))?0:unit),0);
  };
  const ranked=combinations(tiles,state.required_count).map(ts=>{
    const unique=new Set();let value=0;
    for(const t of ts){
      const key=cleanCategory(t)+'/'+t.order;if(variant==='cleaving'&&unique.has(key))continue;unique.add(key);
      const count=variant==='cleaving'?(deck.find(d=>cleanCategory(d)===cleanCategory(t)&&d.order===t.order)?.total||1):1;
      const props=propertyValue(t.properties||{},t,profile);
      value+=count*((avg-tileAffinity(t,profile))*.14+(7-(t.base_fu||7))*.006-props.value*.35);
    }
    const estimatedPrice=priceFor(ts);
    value-=estimatedPrice/Math.max(12,state.money+8)*.25;
    return {targets:ts,value,estimatedPrice};
  }).filter(x=>state.money-x.estimatedPrice>=reserve).sort((a,b)=>b.value-a.value||a.estimatedPrice-b.estimatedPrice);
  const best=ranked[0],evaluation={kind:'delete',reserve,best:best&&{targets:best.targets.map(t=>t.id),value:best.value,estimatedPrice:best.estimatedPrice}};
  if(!best||best.value<=.01)return leave(state,'Deletion would remove useful tiles or cost more than its expected benefit.',evaluation);
  const selected=new Set(best.targets.map(t=>t.id)),extra=tiles.find(t=>t.selected&&!selected.has(t.id));
  if(extra)return choose(extra,'Adjust the removal to the evaluated set.',evaluation);
  const missing=best.targets.find(t=>!t.selected);if(missing)return missing.enabled!==false?choose(missing,'Select a weak tile for this removal event.',evaluation):null;
  const confirm=(state.options||[]).find(o=>o.id==='delete'&&o.enabled&&Number.isFinite(o.price)&&state.money-o.price>=reserve);
  return confirm?choose(confirm,'Confirm the removal at the actual native price.',evaluation):leave(state,'The actual removal price exceeds the available budget.',evaluation);
}
export function planEventV4(state,policy={},context={}) {
  if(!state?.can_choose)return null;
  const c=buildContextAt(context,state);
  if(state.phase==='path')return planPathV4(state,policy,c);
  if(state.phase==='gadget_shop')return planGadgetShopV4(state,policy,c);
  if(state.phase==='tile_modify')return planModifyV4(state,policy,c);
  if(state.phase==='tile_add')return planAddV4(state,policy,c);
  if(state.phase==='tile_delete')return planDeleteV4(state,policy,c);
  return null;
}
