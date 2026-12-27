import { splitSettled, selectedLayouts } from './hand-layout-v3.mjs';
import { jigsawCounts } from './jigsaw-v3.mjs';
import {artifactText} from './artifact-text.mjs';
const V5_EFFECT_VERSION=506;
const lockMultiplier=new Map([['copper_lock',1.5],['silver_lock',3],['golden_lock',3]]);
export const lockFan=key=>lockMultiplier.get(key);
import { tileBonus, attr, numbered, corruption, materialFan,hasBoss } from './tiles-v5.mjs';
// Versioned, read-only collection data extracted from the installed game.
// Native scores remain authoritative. Dynamic effects are explicitly uncertain.
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('../data/collection-zh-hans.json', import.meta.url), 'utf8'));
export const collection = data;
export const normalize = s => String(s ?? '').toLowerCase().replace(/:\s*-?\d+\s*$/, '').replace(/[^a-z0-9]/g, '');
const yakuIndex = new Map(), fixedIndex = new Map(), artifactIndex = new Map();
for (const y of data.yakus) {
  const name = y.asset.replace(/^yaku_/, '');
  for (const k of [name, y.asset, String(y.fixed)]) yakuIndex.set(normalize(k), y);
  fixedIndex.set(y.fixed, y);
}
for (const a of data.artifacts) {
  for (const k of [a.key, 'artifact_' + a.key, 'artifact_' + a.key + '_name']) artifactIndex.set(normalize(k), a);
}
export const findYaku = name => yakuIndex.get(normalize(name));
export const findArtifact = name => artifactIndex.get(normalize(name));
export function catalogFan(names) {
  const rows = [...new Set((names || []).map(findYaku).filter(Boolean))];
  const excluded = new Set();
  function visit(y, seen) {
    if (!y || seen.has(y.fixed)) return;
    seen.add(y.fixed);
    for (const id of [...(y.legacyIncluded || []), ...(y.included || []).map(x => x.fixed)]) {
      excluded.add(id); visit(fixedIndex.get(id), seen);
    }
  }
  for (const y of rows) visit(y, new Set());
  return rows.filter(y => !excluded.has(y.fixed)).reduce((n,y) => n + y.fullFan, 0);
}
export function tileSuit(tile) {
  const s = String(tile?.category || '').split(':')[0].trim().toLowerCase();
  if (s === 'wan') return 'wanzi';
  if (s === 'suo') return 'suozi';
  if (s === 'bing') return 'bingzi';
  return 'honor';
}
const simpleFu = /^<style="(wanzi|suozi|bingzi|jian)">[^<]*<\/style>在计分时额外\+(\d+)符$/;
const faceFu=new Map(data.artifacts.flatMap(row=>{
  const m=row.description?.match(simpleFu);
  return m?[[row.key,{suit:m[1],fu:Number(m[2])}]]:[];
}));
const audited=new Set(['orizulu','wooden_crutch','green_orizulu','peach_wood_sword','mobius_ring',
  'symbol_big','symbol_mid','symbol_small','copper_ring','lead_block','copper_ingot','silver_ingot',
  'bicolor_orizulu','gold_ingot','blood_feather','tuning_bianzhong','demon_statue','copper_lock',
  'silver_lock','golden_lock','zhou_pi_book','kaleidoscope','all_seeing_eye','travel_bag','climbing_kit']);
const fuSuit=t=>/^jian$/i.test(String(t.category).split(':')[0].trim())?'jian':tileSuit(t);
export function artifactTileFu(keys=[]) {
  const bonuses=new Map();
  for(const key of keys) {
    const rule=faceFu.get(findArtifact(key)?.key);
    if(rule)bonuses.set(rule.suit,(bonuses.get(rule.suit)||0)+rule.fu);
  }
  return t=>attr(t,'mask')==='suppressed_mask'?0:bonuses.get(fuSuit(t))||0;
}
export function artifactAdjustments(state, tiles, candidate={}) {
  let fu=0, fan=0, multiplier=1, known=0;
  let outcomes=[1], branches=[{multiplier:1,add:0}], phase=2;
  const operations=[], unknown=[], detail=[],events=[];
  // Tile effects precede block effects, which precede self effects in native settlement.
  const blockEffects=new Set(['ancient_scripture','erhu','lead_block','silver_ingot','xiaolongbao',
    'peach_wood_sword','symbol_mid','symbol_small','symbol_big','compass','sky_book','jigsaw_19','jigsaw_12','jigsaw_3']);
  function addFan(n) { operations.push({phase,type:'add',n}); }
  function multiply(n) { operations.push({phase,type:'multiply',n}); }
  function resolveOperations() {
    for(const op of operations.sort((a,b)=>a.phase-b.phase)) {
      if(op.type==='add') {
        fan+=op.n/multiplier;
        branches=branches.map(b=>({...b,add:b.add+op.n}));
      } else {
        const values=op.type==='random' ? Array.from({length:op.hi-op.lo+1},(_,i)=>op.lo+i) : [op.n];
        const mean=values.reduce((a,b)=>a+b,0)/values.length;
        multiplier*=mean;
        const nextBranches=[];
        for(const b of branches) for(const n of values)
          nextBranches.push({multiplier:b.multiplier*n,add:b.add*n});
        branches=nextBranches.length<=81 ? nextBranches : [{
          multiplier:nextBranches.reduce((a,b)=>a+b.multiplier,0)/nextBranches.length,
          add:nextBranches.reduce((a,b)=>a+b.add,0)/nextBranches.length}];
        const next=[]; for(const x of outcomes) for(const n of values) next.push(x*n);
        outcomes=next.length<=81 ? next : outcomes.map(x=>x*mean);
      }
    }
  }
  const tileId=t=>String(t.category).split(':')[0].trim().toLowerCase()+'/'+t.order;
  const terminal=t=>tileSuit(t)==='honor' || t.order===1 || t.order===9;
  const prior=candidate.settled || state.knowledge?.settled || [];
  const previous=prior.length>=2 ? prior.slice(0,-2) : prior;
  const whole=[...previous,...tiles];
  const tileFu=whole.reduce((n,t)=>n+tileBonus(t),0);
  const activeTiles=whole.filter(t=>attr(t,'mask')!=='suppressed_mask');
  const copper=activeTiles.reduce((n,t)=>n+materialFan(t),0);
  const agateCount=whole.filter(t=>attr(t,'material')==='agate_material').length;
  const agateTriggers=activeTiles.filter(t=>attr(t,'material')==='agate_material').length;
  if(agateTriggers) {
    operations.push({phase:0,type:'add',n:3*agateCount*agateTriggers});
    detail.push({key:'agate_material',count:agateCount,triggers:agateTriggers,fan:3*agateCount*agateTriggers});
  }
  if(copper) {
    operations.push({phase:0,type:'add',n:copper});
    detail.push({key:'copper_material',fan:copper});
  }
  const amethyst=state.artifacts?.includes('artifact_amethyst_amulet_name');
  const penalty=activeTiles.filter(t=>attr(t,'mask')==='corrupted_mask').length*corruption(state.level);
  if(penalty) {
    const change=amethyst?penalty:-Math.min(penalty,candidate.fan??Infinity);
    operations.push({phase:0,type:'add',n:change});detail.push({key:'corruption',fan:change});
  }
  fu+=tileFu;
  if(tileFu)detail.push({key:'tile_attributes',fu:tileFu});
  const incomplete=new Set();
  for(const t of activeTiles) {
    const font=attr(t,'font');
    if(font==='red_font'||font==='blue_font') {
      const red=font==='red_font';
      operations.push({phase:0,type:red?'add':'multiply',n:red?3:1.5});
      detail.push(red?{key:font,fan:3}:{key:font,multiplier:1.5});
    }
  }
  for(const t of whole) {
    for(const kind of ['font','mask','material']) {
      const k=attr(t,kind);
      if(k&&!['neon_font','colorless_font','plain_font','red_font','blue_font','none_mask','plain_material','golden_material','copper_material','crystal_material','agate_material','suppressed_mask','corrupted_mask'].includes(k))
        incomplete.add(k);
    }
    if(t.uncertain)incomplete.add('tile_variant');
  }
  const oldBlocks=splitSettled(prior).blocks;
  const layouts=selectedLayouts(tiles);
  const categoryCount=new Set(whole.map(t=>String(t.category).split(':')[0].trim())).size;
  const blockCount=oldBlocks.length+(layouts.length?1:0);
  function blockLayouts() { return layouts.map(l=>[...oldBlocks,...l.blocks]); }
  function pairs() { return layouts.map(l=>l.pair); }
  let pairsCache;
  function pairCounts() {
    const block=ts=>{
      if(![3,4].includes(ts.length) || ts.some(t=>tileSuit(t)==='honor')) return null;
      const a=[...ts].sort((x,y)=>x.order-y.order);
      if(a.every(t=>tileId(t)===tileId(a[0]))) return {kind:'aaa',rank:a[0].order};
      if(a.length===3 && a.every(t=>tileSuit(t)===tileSuit(a[0])) && a.every((t,i)=>t.order===a[0].order+i))
        return {kind:'abc',rank:a[0].order};
      return null;
    };
    const results=[];
    for(const bs of blockLayouts()) {
      const blocks=bs.map(block).filter(Boolean);
      let same=0,shift=0;
      for(let i=0;i<blocks.length;i++) for(let j=i+1;j<blocks.length;j++) {
        const a=blocks[i], b=blocks[j];if(a.kind!==b.kind) continue;
        const d=Math.abs(a.rank-b.rank); if(d===0) same++; else if(d===1) shift++;
      }
      results.push({same,shift});
    }
    return results.length ? {same:results.reduce((n,x)=>n+x.same,0)/results.length,
      shift:results.reduce((n,x)=>n+x.shift,0)/results.length} : null;
  }
  const jigsaws=(state.artifacts||[]).filter(k=>['jigsaw_19','jigsaw_12','jigsaw_3'].includes(findArtifact(k)?.key));
  const jigCounts=jigsaws.length ? jigsawCounts(tiles,candidate.settled||state.knowledge?.settled||[]) : {};
  const jigInfo=new Map(jigsaws.map(k=>{
    const kind=findArtifact(k).key.slice(7), level=state.artifact_details?.[k]?.jigsaw_level??3;
    const eligible=jigCounts[kind]||0, used=level>0?Math.min(level,eligible):eligible;
    return [k,{kind,level,used,remaining:Math.max(0,level-eligible)}];
  }));
  const completed=(kind,after=false)=>[...jigInfo.values()].some(j=>j.kind===kind && (after?j.remaining:j.level)===0);
  const positions=state.artifacts||[];
  const hasBag=positions.some(k=>['travel_bag','climbing_kit'].includes(findArtifact(k)?.key));
  for(const [position,key] of positions.entries()) {
    const liveAtPosition=state.inventory?.artifacts?.find(a=>a.index===position+1&&a.key===key);
    const suppressed=liveAtPosition?.suppressed===true||hasBag&&position<3;
    const oldFu=fu,opStart=operations.length,detailStart=detail.length;
    try {
    const row=findArtifact(key), description=artifactText(state.artifact_details?.[key]?.description,row?.description);
    phase=row?.key==='wind_vane' ? 0 : blockEffects.has(row?.key) ? 1 : 2;
    const plain=description.replace(/<[^>]+>/g,'').trim();
    const live=liveAtPosition||state.inventory?.artifacts?.find(a=>a.key===key);
    const id=row?.key;
    if(['travel_bag','climbing_kit'].includes(id)) {
      known++;detail.push({key,indirect:true,suppresses_first:3});continue;
    }
    if(id==='big_encyclopedia') {
      const count=live?.non_native_yaku_count??state.knowledge?.non_native_yaku_count;
      if(!Number.isSafeInteger(count)||count<0){unknown.push(key);continue;}
      addFan(count);known++;detail.push({key,fan:count});continue;
    }
    if(id==='dart'&&candidate.pre_scoring?.dart) {
      known++;detail.push({key,indirect:true,target_suit:candidate.pre_scoring.dart});continue;
    }
    if(id==='copper_statue') {
      known++;detail.push({key,indirect:true,transformed:tiles.filter(t=>numbered(t)&&tileSuit(t)==='wanzi'&&t.order>=7).map(t=>t.id)});
      continue;
    }
    if(id==='tuning_bianzhong') {
      addFan(8);known++;detail.push({key,fan:8});continue;
    }
    if(id==='demon_statue') {
      multiply(2);known++;detail.push({key,multiplier:2,round_end_corruption:4});continue;
    }
    if(id==='nylon_rope') {
      const factor=1.5**(pairCounts()?.shift||0);
      multiply(factor);known++;detail.push({key,multiplier:factor});continue;
    }
    if(id==='void_teapot'||id==='jade_ring'||id==='paint_bucket') {
      const level=live?.level;
      if(!Number.isInteger(level)||level<0){unknown.push(key);continue;}
      const learned=state.knowledge?.learned_yakus;
      if(id==='void_teapot'&&(!Array.isArray(learned)||!candidate.yakus)){unknown.push(key);continue;}
      const triggered=id==='void_teapot'?candidate.yakus.filter(n=>learned.includes(n)).length<=2:
        id==='jade_ring'?new Set(whole.filter(numbered).map(t=>t.order)).size===9:level>0;
      const factor=!triggered?1:id==='void_teapot'?2+.5*level:id==='jade_ring'?1.5+.3*level:2**level;
      if(factor!==1)multiply(factor);
      known++;detail.push({key,multiplier:factor,level,upgrade:triggered&&id!=='paint_bucket'});continue;
    }
    if(id==='opal_dagger') {
      const ores=activeTiles.filter(t=>attr(t,'material')==='ore_material').length;
      if(ores)operations.push({phase:0,type:'multiply',n:2**ores});
      known++;detail.push({key,ores,multiplier:2**ores});continue;
    }
    if(['brush','saw','silver_loudspeaker','amethyst_amulet','guqin'].includes(id)) {
      // These modify tiles, draw resources or future levels. Amethyst changes
      // the sign of the tile penalty above, never the artifact fan phase.
      if(id==='brush'&&tiles.some(t=>['plain_font','colorless_font'].includes(attr(t,'font'))))
        incomplete.add('random_brush_font');
      if(id==='guqin')incomplete.add('future_guqin_level');
      known++;detail.push({key,indirect:true});continue;
    }
    if(id==='glitched_orizulu') {
      const ps=pairs();
      const chance=ps.length?ps.filter(p=>p.every(t=>['Feng','Jian'].includes(String(t.category).split(':')[0].trim()))).length/ps.length:0;
      const factor=1+2*chance;
      multiply(factor);known++;detail.push({key,multiplier:factor,corrupt_unused:chance?3:0});continue;
    }
    if(id==='mobius_ring') {
      const count=activeTiles.filter(t=>numbered(t)&&t.order%2===0).length;
      const gain=count*12;fu+=gain;known++;detail.push({key,fu:gain,count});continue;
    }
    if(id==='copper_dagger'||id==='golden_dagger') {
      const copper=id==='copper_dagger';
      const count=(state.artifacts||[]).filter(k=>copper?/copper|bronze|wind_vane|censer/.test(k):/gold|mobius_ring/.test(k)).length;
      const tileCount=activeTiles.filter(t=>attr(t,'material')===(copper?'copper_material':'golden_material')).length;
      if(copper)fu+=30*(count+tileCount);
      else {
        operations.push({phase:0,type:'add',n:5*tileCount});
        addFan(5*count);
      }
      known++;detail.push({key,count,tile_count:tileCount,[copper?'fu':'fan']:(copper?30:5)*(count+tileCount)});
      continue;
    }
    if(id==='censer') {
      const learned=state.knowledge?.learned_yakus;
      if(!Array.isArray(learned)){unknown.push(key);continue;}
      const factor=new Set(learned).size<24?2:1;
      multiply(factor);known++;detail.push({key,multiplier:factor});continue;
    }
    if(['babbling_book','piggy_bank'].includes(id)) {
      known++;detail.push({key,indirect:true});continue;
    }
    if(id==='blood_feather'||id==='bronze_street_lamp'||id==='bloody_film_roll') {
      phase=0;
      const replay=state.artifacts.includes('artifact_bloody_film_roll_name');
      const repeated=t=>replay&&tiles.includes(t)&&attr(t,'font')==='colorless_font'&&attr(t,'mask')!=='suppressed_mask';
      const scored=activeTiles.concat(tiles.filter(repeated));
      const extra=id==='bloody_film_roll'?tiles.filter(repeated).reduce((n,t)=>n+(t.base_fu||0)+tileBonus(t),0):
        id==='blood_feather'?12*scored.filter(t=>t.red).length:0;
      const bonus=id==='bronze_street_lamp'?scored.filter(t=>numbered(t)&&t.order%3===0).length:0;
      if(id==='blood_feather'&&whole.some(t=>t.red==null))incomplete.add('red');
      fu+=extra; if(bonus)addFan(bonus); known++;detail.push({key,fu:extra,fan:bonus});continue;
    }
    if(id==='gold_ingot'||id==='weight'||id==='pipa') {
      const pipa=state.artifact_details?.[key];
      const active=live?.active??pipa?.active;
      const counter=live?.counter??pipa?.counter;
      if(id==='pipa'&&active!==true&&!Number.isInteger(counter)) {unknown.push(key);continue;}
      const factor=id==='gold_ingot'?(categoryCount===1?2.5:1):
        id==='weight'?(whole.reduce((n,t)=>n+(tileSuit(t)==='wanzi'?t.order:0),0)>60?2:1):
        active||counter===0?5:1;
      if(factor!==1)multiply(factor);
      known++;detail.push({key,multiplier:factor});continue;
    }
    if(id==='silver_ring') {
      const hit=blockLayouts().some(bs=>{
        const starts=bs.filter(b=>b.length===3&&numbered(b[0])&&new Set(b.map(t=>t.order)).size===3)
          .map(b=>Math.min(...b.map(t=>t.order)));
        return starts.some(n=>starts.includes(n+3));
      });
      if(hit)addFan(12); known++;detail.push({key,fan:hit?12:0});continue;
    }
    if(id==='stone_lion'||id==='stepper_motor') {
      const n=id==='stepper_motor'?20:30*Math.max(0,...blockLayouts().map(bs=>bs.filter(b=>
        b.length===3&&numbered(b[0])&&b.every(t=>tileId(t)===tileId(b[0]))).length));
      fu+=n;known++;detail.push({key,fu:n});continue;
    }
    if(id==='shopping_trolley'||id==='tanghulu') {
      const n=id==='shopping_trolley'?Number(live?.bought_count??state.artifact_details?.[key]?.trolley_count??
        /当前\s*\+(\d+)番/.exec(artifactText(live?.description,description))?.[1]):
        live?.level??state.artifact_details?.[key]?.tanghulu_level;
      if(Number.isFinite(n)) {addFan(n);known++;detail.push({key,fan:n});continue;}
    }
    if(['bronze_pocket_watch','copper_loudspeaker','lucky_seven'].includes(id)) {
      known++;detail.push({key,indirect:true});continue;
    }
    // These callbacks apply after Permutation.GetScore, which only reads raw fu and fan.
    if(jigInfo.has(key)) {
      const j=jigInfo.get(key);
      if(j.level===0 && completed('19')) {
        const gain=20*blockCount; fu+=gain; detail.push({key,fu:gain});
      } else {
        if(j.kind==='19') fu+=20*j.used;
        if(j.kind==='12') addFan(12*j.used);
        if(j.kind==='3') multiply(2**j.used);
      }
      if(j.remaining===0) {
        phase=2;
        if(completed('12',true)) addFan(12);
        if(completed('3',true)) multiply(2);
      }
      known++; detail.push({key,remaining:j.remaining,used:j.used}); continue;
    }
    if(row?.key==='tricolor_flower') {
      const level=state.artifact_details?.[key]?.tricolor_level ?? 0;
      addFan(level); known++; detail.push({key,fan:level}); continue;
    }
    if(row?.key==='leaf' || row?.key==='ancient_scripture') {
      const layouts=blockLayouts();
      const gains=layouts.map(bs=>row.key==='leaf'
        ? (bs.every(b=>!b.every(t=>tileId(t)===tileId(b[0]))) ? 60 : 0)
        : bs.reduce((n,b)=>n+(b.every(t=>tileId(t)===tileId(b[0]))
            ? 20*(b.length===4?2:1)*(b.every(terminal)?2:1) : 0),0));
      const gain=gains.length ? gains.reduce((a,b)=>a+b,0)/gains.length : 0;
      fu+=gain; known++; detail.push({key,fu:gain}); continue;
    }
    if(row?.key==='copper_ring') {
      const count=new Set(whole.filter(t=>tileSuit(t)!=='honor').map(t=>t.order)).size;
      const gain=8*count; fu+=gain; known++; detail.push({key,fu:gain,count}); continue;
    }
    if(row?.key==='copper_ingot') {
      const count=new Set(whole.map(tileSuit).filter(s=>s!=='honor')).size;
      const gain=count<3?4:0; addFan(gain); known++; detail.push({key,fan:gain,count}); continue;
    }
    if(lockFan(id)) {
      const factor=lockFan(id);
      multiply(factor); known++; detail.push({key,multiplier:factor}); continue;
    }
    if(row?.key==='origami_bear') {
      const wan=layouts.some(l=>l.blocks.some(b=>tileSuit(b[0])==='wanzi'));
      const gain=(live?.level!=null?live.level<=Number(wan):state.artifact_details?.[key]?.origami_upgraded) ? 70 : 40;
      fu+=gain; known++; detail.push({key,fu:gain}); continue;
    }
    if(row?.key==='kaleidoscope') {
      const prior=candidate.settled || state.knowledge?.settled || [];
      const old=previous;
      const count=new Set([...old,...tiles].map(t=>String(t.category).split(':')[0].trim())).size;
      if(count===3) multiply(3);
      known++; detail.push({key,multiplier:count===3?3:1,count}); continue;
    }
    if(row?.key==='erhu') {
      const prior=state.artifact_details?.[key]?.erhu_blocks || 0;
      const count=layouts.length?1:0;
      const gain=60*Math.floor((prior+count)/2);
      fu+=gain; known++; detail.push({key,fu:gain,count}); continue;
    }
    if(row?.key==='crystal_mirror') {
      pairsCache??=pairCounts();
      const count=pairsCache?.same||0, gain=12*count;
      addFan(gain); known++; detail.push({key,fan:gain,count}); continue;
    }
    if(row?.key==='bicolor_orizulu') {
      const hits=layouts.filter(({blocks,pair})=>pair.every(t=>tileSuit(t)!=='honor') &&
        blocks.some(b=>b.every(t=>tileSuit(t)!=='honor') && tileSuit(b[0])!==tileSuit(pair[0]))).length;
      const factor=1+(layouts.length?hits/layouts.length:0);
      if(factor>1) multiply(factor);
      known++; detail.push({key,multiplier:factor}); continue;
    }
    if(row?.key==='vermilion_bird_fan') {
      const exhausted=(state.artifacts||[]).filter(k=>{
        const r=findArtifact(k)?.key, d=state.artifact_details?.[k];
        return (r==='tanghulu' && /^\+0番$/.test(d?.description||'')) ||
          (r==='xiaolongbao' && d?.xiaolongbao_fu===0);
      }).length;
      if(exhausted) multiply(2**exhausted);
      known++; detail.push({key,multiplier:2**exhausted,count:exhausted,partial:true}); continue;
    }
    if(row?.key==='zhou_pi_book') {
      const gain=Math.floor(.5*categoryCount*categoryCount+3.5*categoryCount);
      addFan(gain); known++; detail.push({key,fan:gain}); continue;
    }
    if(row?.key==='all_seeing_eye') {
      if(categoryCount===5) multiply(5);
      known++; detail.push({key,multiplier:categoryCount===5?5:1,count:categoryCount}); continue;
    }
    if(row?.key==='xiaolongbao') {
      const per=live?.level??state.artifact_details?.[key]?.xiaolongbao_fu ?? 25;
      const count=blockCount, gain=per*count;
      fu+=gain; known++; detail.push({key,fu:gain,count}); continue;
    }
    if(row?.key==='fire_axe') {
      const gain=state.artifact_details?.[key]?.fire_axe_fan ?? 0;
      const extra=gain>20?80:0;
      addFan(gain); fu+=extra; known++; detail.push({key,fan:gain,fu:extra}); continue;
    }
    if(row?.key==='lead_block' || row?.key==='silver_ingot') {
      const blocks=blockCount;
      if(row.key==='lead_block') {
        fu+=20*blocks; known++; detail.push({key,fu:20*blocks,count:blocks});
      } else {
        const suits=new Set(whole.map(tileSuit).filter(s=>s!=='honor')).size;
        const gain=suits===1?6*blocks:0;
        addFan(gain); known++; detail.push({key,fan:gain,count:blocks});
      }
      continue;
    }
    if(row?.key==='mobius_ring') {
      const count=whole.filter(t=>tileSuit(t)!=='honor' && t.order%2===0).length;
      const gain=12*count; fu+=gain; known++; detail.push({key,fu:gain,count}); continue;
    }
    if(row?.key==='wind_vane') {
      const wind=((Math.max(1,state.level||1)-1)%4)+1;
      const count=activeTiles.filter(t=>/^feng$/i.test(String(t.category).split(':')[0].trim()) && t.order===wind).length;
      fu+=30*count; addFan(2*count); known++; detail.push({key,fu:30*count,fan:2*count,count}); continue;
    }
    if(row?.key==='sky_book') {
      const count=whole.every(t=>tileSuit(t)!=='honor') ? blockCount : 0;
      addFan(2*count); known++; detail.push({key,fan:2*count,count}); continue;
    }
    if(row?.key==='peach_wood_sword') {
      const layouts=blockLayouts();
      const gains=layouts.map(bs=>bs.reduce((n,b)=>{
        const hasFive=b.some(t=>tileSuit(t)!=='honor' && t.order===5);
        const middle=b.every(t=>tileSuit(t)!=='honor') && [...b].sort((a,c)=>a.order-c.order)
          .every((t,i)=>t.order===i+4);
        return n+(hasFive?30:0)+(middle?30:0);
      },0));
      const gain=gains.length ? gains.reduce((a,b)=>a+b,0)/gains.length : 0;
      fu+=gain; known++; detail.push({key,fu:gain}); continue;
    }
    if(row?.key==='symbol_mid' || row?.key==='symbol_small' || row?.key==='symbol_big' || row?.key==='compass') {
      const layouts=blockLayouts();
      const matches=b=>b.every(t=>row.key==='symbol_mid'
        ? tileSuit(t)!=='honor' && t.order>=4 && t.order<=6
        : row.key==='symbol_small' ? tileSuit(t)!=='honor' && t.order<=3
        : row.key==='symbol_big' ? tileSuit(t)!=='honor' && t.order>=7
        : /^(feng|wind)/i.test(String(t.category).split(':')[0].trim()));
      const count=layouts.length ? Math.max(...layouts.map(bs=>bs.filter(matches).length)) : 0;
      const gain=count*(row.key==='compass'?12:8);
      addFan(gain); known++; detail.push({key,fan:gain,count}); continue;
    }
    const suit=faceFu.get(row?.key)??description.match(simpleFu);
    if(suit) {
      const count=activeTiles.filter(t=>fuSuit(t)===(suit.suit??suit[1])).length;
      const gain=count*Number(suit.fu??suit[2]);fu+=gain;known++;
      detail.push({key,fu:gain,count});continue;
    }
    if(row?.key==='ice_axe' || row?.key==='copper_mirror') {
      pairsCache??=pairCounts();
      const amount=plain.match(/\+(\d+)符$/);
      const value=amount?Number(amount[1]):row.key==='ice_axe'?40:null;
      if(pairsCache&&value!==null) {
        const count=row.key==='ice_axe' ? pairsCache.shift : pairsCache.same;
        const gain=count*value;fu+=gain;known++;
        detail.push({key,fu:gain,count});continue;
      }
    }
    const flat=plain.match(/^\+(\d+(?:\.\d+)?)番$/);
    if(flat) {
      const gain=Number(flat[1]);addFan(gain);known++;
      detail.push({key,fan:gain});continue;
    }
    const dice=plain.match(/^随机X(\d+)\s*~\s*X(\d+)番$/i);
    if(dice && Number(dice[2])-Number(dice[1])<=9 && Number(dice[1])>0) {
      const hi=Number(dice[2]);
      const lo=(state.artifacts||[]).some(k=>findArtifact(k)?.key==='lead_block') ? hi : Number(dice[1]);
      const mean=(lo+hi)/2;
      if(hi>=lo) {
        operations.push({phase,type:'random',lo,hi});
        known++;detail.push({key,multiplier:mean,range:[lo,hi]});continue;
      }
    }
    const head=plain.match(/雀头.*?\+(\d+(?:\.\d+)?)(符|番)$/);
    if(head) {
      const ps=pairs();
      let condition=null;
      if(plain.includes('不为幺九牌')) condition=t=>!terminal(t);
      else if(plain.includes('幺九牌')) condition=terminal;
      else if(plain.includes('万子牌')) condition=t=>tileSuit(t)==='wanzi';
      else if(plain.includes('索子牌')) condition=t=>tileSuit(t)==='suozi';
      else if(plain.includes('饼子牌')) condition=t=>tileSuit(t)==='bingzi';
      if(condition && ps.length) {
        const chance=ps.filter(p=>condition(p[0])).length/ps.length;
        const gain=Number(head[1])*chance;
        if(head[2]==='符') fu+=gain; else addFan(gain);
        known++; detail.push({key,[head[2]==='符'?'fu':'fan']:gain}); continue;
      }
    }
    const terminalTriplet=plain.match(/每个由幺九牌组成的刻子\+(\d+(?:\.\d+)?)番$/);
    if(terminalTriplet) {
      // Native WoodenCrutch observes actual triplet blocks. A pair and a tile
      // inside a sequence must not be merged into a fictitious triplet.
      const count=blockLayouts().length?Math.max(...blockLayouts().map(bs=>bs.filter(b=>
        [3,4].includes(b.length)&&b.every(t=>tileId(t)===tileId(b[0])&&terminal(t))).length)):0;
      const gain=count*Number(terminalTriplet[1]);addFan(gain);known++;
      detail.push({key,fan:gain,count});continue;
    }
    unknown.push(key);
    } finally {
      const added=operations.slice(opStart).map(op=>({...op,source:key,index:position+1}));
      events.push({source:key,index:position+1,suppressed,fu:fu-oldFu,operations:added});
      if(suppressed) {
        fu=oldFu;operations.splice(opStart);
        for(const d of detail.slice(detailStart))d.score_suppressed=true;
      }
    }
  }
  resolveOperations();
  return {fu,fan,multiplier,known,unknown,detail,events,outcomes,branches,incomplete:[...incomplete]};
}
export function predictScore(state, candidate, tiles, legacy) {
  const dartKey='artifact_dart_name';
  if(state.artifacts?.includes(dartKey)&&!candidate.pre_scoring?.dart) {
    const target=state.inventory?.artifacts?.find(a=>a.key===dartKey)?.target_suit??state.artifact_details?.[dartKey]?.target_suit;
    const layout=selectedLayouts(tiles)[0];
    if(['Wan','Suo','Bing'].includes(target)&&layout?.blocks[0]?.every(numbered)) {
      const meld=new Set(layout.blocks.flat().map(t=>t.id)),plain=t=>!attr(t,'font')||attr(t,'font')==='plain_font';
      const transformed=tiles.map(t=>!meld.has(t.id)?t:{...t,category:target,
        red:plain(t)?target==='Wan'||(target==='Suo'?[1,5,7,9]:[1,3,5,6,7,9]).includes(t.order):undefined,
        uncertain:t.uncertain||!plain(t)});
      const prior=splitSettled(candidate.settled||state.knowledge?.settled||[]);
      const transformedLayout=selectedLayouts(transformed)[0];
      if(prior.valid&&transformedLayout) {
        // Score(Permutation, Player) captures raw Fu/Fan before animation
        // effects ingest. The transform changes later tile/block effects,
        // not that already captured native score.
        candidate={...candidate,pre_scoring:{dart:target}};
        tiles=transformed;
      }
    }
  }
  const base = Number(candidate.score ?? candidate.estimated_base_score) || 0;
  const fu = Number(candidate.fu) || 0, fan = Number(candidate.fan) || 0;
  if (!(base > 0) || !(fu > 0) || !(fan > 0))
    return { mean:0, low:0, high:0, confidence:'none', base, effects:null };
  const effects = artifactAdjustments(state, tiles, candidate);
  const structural = Math.max(0,fu + effects.fu) * Math.max(0,fan + effects.fan) * effects.multiplier;
  const artifacts=(state.artifacts||[]).join('|'), boss=String(state.boss??'?');
  // Older ratios predate explicit artifact rules and cannot calibrate their residuals.
  const matches=(legacy?.samples||[]).filter(s=>s.effect_version===(state.v5?V5_EFFECT_VERSION:1) &&
    s.artifacts===artifacts && s.boss===boss && Number.isFinite(s.residual) &&
    s.residual>0 && s.residual<=100).slice(-80);
  const cleanContext=!artifacts && boss==='' && effects.fu===0 && effects.fan===0 && !effects.incomplete.length;
  // Native scores already include most game effects. Unknown artifacts are
  // neutral until confirmed observations support a different multiplier.
  const prior=cleanContext ? 1 : structural/base;
  const uncertainty=effects.unknown.length+effects.incomplete.length;
  const priorWeight=state.v5?(uncertainty?1:6):3;
  let weight=priorWeight, total=priorWeight*prior;
  const ratios=[], wanted=new Set(candidate.yakus||[]);
  for(const s of matches) {
    const other=new Set(s.yakus||[]);
    let common=0; for(const y of wanted) if(other.has(y)) common++;
    const overlap=common/Math.max(1,new Set([...wanted,...other]).size);
    const w=(.25+.75*overlap)/(1+Math.abs((s.stage||0)-(state.stage||0))*.4);
    const ratio=prior*s.residual; total+=w*ratio; weight+=w; ratios.push(ratio);
  }
  const ratio=total/weight, mean=Math.max(.01,base*ratio);
  ratios.sort((a,b)=>a-b);
  const quant=q=>ratios[Math.round((ratios.length-1)*q)];
  const spread=cleanContext ? .04 : state.v5&&uncertainty ? .4 : effects.unknown.length || boss!=='' ? .15 : .10;
  const measured=ratios.length>=3;
  const low=Math.max(0,measured ? Math.min(mean*.97,base*quant(.10)) : mean*(1-spread));
  const high=Math.max(mean,measured ? Math.max(mean*1.03,base*quant(.90)) : mean*(1+spread));
  const outcomes=effects.branches.length>1 ? effects.branches.map(b=>
    mean*(fu+effects.fu)*(fan*b.multiplier+b.add)/Math.max(.01,structural)) : null;
  // A residual percentile is an empirical interval, not a proved lower bound.
  // Only audited deterministic rule families can bypass search. Use raw rule
  // results, never a learned upward correction, for this early-exit decision.
  const auditedRules=(state.artifacts||[]).every(k=>audited.has(findArtifact(k)?.key)||faceFu.has(findArtifact(k)?.key));
  const exact=auditedRules&&!effects.unknown.length&&!effects.incomplete.length&&selectedLayouts(tiles).length<=1;
  const ruleLow=Math.max(0,fu+effects.fu)*Math.max(0,Math.min(...effects.branches.map(b=>fan*b.multiplier+b.add)));
  const safeLow=exact?Math.max(0,Math.floor(Math.min(ruleLow,low,structural))-1):null;
  return {mean,model_version:state.v5?V5_EFFECT_VERSION:1,low:outcomes?Math.min(low,...outcomes):low,high:outcomes?Math.max(high,...outcomes):high,
    safe_low:safeLow,safe_reason:exact?'audited_rules':'uncertain_rules',
    outcomes,confidence:state.v5&&uncertainty?'low':weight>=12?'high':weight>=6?'medium':'low',
    base,structural,effects,pre_scoring:candidate.pre_scoring,context_samples:matches.length};
}
// These predicates are used only for hypothetical draws. Native GetYakus is
// used for every real action. Unsupported patterns remain uncertain.
export function projectedYakus(tiles, blocks, settled = [], state = {}) {
  const all = [...settled, ...tiles], suits = new Set(all.map(tileSuit).filter(s=>s!=='honor'));
  const honors = all.filter(t=>tileSuit(t)==='honor').length;
  const y = ['Base'];
  const numbered=t=>tileSuit(t)!=='honor';
  const yaoJiu=t=>!numbered(t)||t.order===1||t.order===9;
  const allNumbered=all.length>0 && all.every(numbered);
  if(allNumbered) {
    if(all.every(t=>t.order>=1&&t.order<=3)) y.push('QuanXiao');
    if(all.every(t=>t.order>=4&&t.order<=6)) y.push('QuanZhong');
    if(all.every(t=>t.order>=7&&t.order<=9)) y.push('QuanDa');
    if(all.every(t=>t.order<5)) y.push('XiaoYuWu');
    if(all.every(t=>t.order>5)) y.push('DaYuWu');
  }
  const setsForPair=blocks.filter(b=>b.length>=3);
  const used=new Set(setsForPair.flat()), pair=all.filter(t=>!used.has(t));
  if(pair.length===2 && setsForPair.length) {
    const outside=setsForPair.every(b=>b.some(yaoJiu)) && pair.some(yaoJiu);
    if(outside) {
      y.push('QuanDaiYao');
      // The normal deck excludes this parent. Only enable it with positive
      // deck evidence. Otherwise it wrongly removes both QuanDaiYao and WuZi.
      if(!honors&&(state.knowledge?.learned_yakus?.includes('ChunQuanDaiYao')||
        state.knowledge?.available_yakus?.includes('ChunQuanDaiYao')))y.push('ChunQuanDaiYao');
    }
    const five=t=>numbered(t)&&t.order===5;
    if(setsForPair.every(b=>b.every(numbered)&&b.some(five)) && pair.every(five)) y.push('QuanDaiWu');
  }
  const copies=new Map();
  for(const t of all) {const k=String(t.category)+'/'+t.order;copies.set(k,(copies.get(k)||0)+1);}
  if(setsForPair.some(b=>b.length===4))y.push('Gang');
  const kongs=setsForPair.filter(b=>b.length===4).length;
  if(kongs>=2)y.push('ShuangGang');
  if(kongs>=3)y.push('SanGang');
  if(kongs>=4)y.push('SiGang');
  if([...copies.values()].some(n=>n>=6))y.push('DuoGuiYi');
  else if([...copies.values()].some(n=>n>=5)) y.push('WuGuiYi');
  else if([...copies].some(([k,n])=>n>=4&&!setsForPair.some(b=>b.length===4&&String(b[0].category)+'/'+b[0].order===k))) y.push('SiGuiYi');
  if(all.length && all.every(yaoJiu)) {
    y.push('HunYaoJiu');
    if(!honors) y.push('QingYaoJiu');
  }
  if(allNumbered && all.every(t=>t.order%2===1)) y.push('QuanDan');
  if(allNumbered && all.every(t=>t.order%2===0)) y.push('QuanShuangKe');
  if(allNumbered && all.every(t=>[2,5,8].includes(t.order)))y.push('JiangDui');
  if(all.length&&all.every(t=>tileSuit(t)==='suozi'&&[2,3,4,6,8].includes(t.order)||
    String(t.category).split(':')[0].trim()==='Jian'&&t.order===6))y.push('LyuYiSe');
  if(new Set(all.map(t=>String(t.category).split(':')[0].trim())).size===5) y.push('WuMenQi');
  const symmetric=t=>{
    const c=String(t.category).split(':')[0].trim();
    return c==='Bing' ? [1,2,3,4,5,8,9].includes(t.order) :
      c==='Suo' ? [2,4,5,6,8,9].includes(t.order) : c==='Jian' && t.order===5;
  };
  if(all.length && all.every(symmetric)) y.push('TuiBuDao');
  if (suits.size < 3) y.push('QueYiMen');
  if (!honors) y.push('WuZi');
  if (suits.size === 1) y.push(honors ? 'HunYiSe' : 'QingYiSe');
  if(all.length && honors===all.length) y.push('ZiYiSe');
  if (all.every(t=>tileSuit(t)!=='honor' && t.order>=2 && t.order<=8)) y.push('DuanYao');
  const sets = blocks.filter(b=>b.length>=3);
  const sequence = b => b.length===3 && tileSuit(b[0])!=='honor' &&
    b.every(t=>tileSuit(t)===tileSuit(b[0])) &&
    [...b].sort((a,c)=>a.order-c.order).every((t,i,arr)=>t.order===arr[0].order+i);
  const triplets = sets.filter(b=>b.every(t=>tileSuit(t)===tileSuit(b[0]) && t.order===b[0].order));
  if (triplets.length>=2) y.push('ShuangKe');
  const repeatedTriplets=new Map();
  for(const b of triplets.filter(b=>numbered(b[0]))) {
    const key=tileSuit(b[0])+'/'+b[0].order;
    repeatedTriplets.set(key,(repeatedTriplets.get(key)||0)+1);
  }
  const repeated=Math.max(0,...repeatedTriplets.values());
  if(repeated>=2)y.push('YiSeShuangTongKe');
  if(repeated>=3)y.push('YiSeSanTongKe');
  if(repeated>=4)y.push('YiSeSiTongKe');
  for(const block of triplets.filter(b=>numbered(b[0]))) {
    const kinds=new Set(triplets.filter(b=>numbered(b[0])&&b[0].order===block[0].order).map(b=>tileSuit(b[0])));
    if(kinds.size>=2)y.push('ShuangSeShuangTongKe');
    if(kinds.size===3)y.push('SanSeSanTongKe');
  }
  const category=t=>String(t.category).split(':')[0].trim();
  const dragon=triplets.filter(b=>category(b[0])==='Jian');
  const dragons=new Set(dragon.map(b=>b[0].order));
  if(dragons.size) y.push('JianKe');
  if(dragons.size>=2) y.push('ShuangJianKe');
  if(dragons.size===3) y.push('DaSanYuan');
  else if(dragons.size===2 && pair.length===2 && category(pair[0])==='Jian' &&
    !dragons.has(pair[0].order)) y.push('XiaoSanYuan');
  if(Number.isFinite(state.level) && state.level>0) {
    const playerWind=(state.level-1)%4+1, roundWind=Math.floor(((state.level-1)%16)/4)+1;
    const wind=triplets.filter(b=>category(b[0])==='Feng');
    if(wind.some(b=>b[0].order===playerWind)) y.push('MenFengKe');
    if(wind.some(b=>b[0].order===roundWind)) y.push('QuanFengKe');
  }
  if (!honors && sets.length && sets.every(sequence) && !triplets.length) y.push('PingHu');
  if(triplets.length>=3) y.push('SanKe');
  const seqs=sets.filter(sequence);
  const seqGroups=new Map();
  for(const b of seqs) {
    const suit=tileSuit(b[0]),rank=Math.min(...b.map(t=>t.order));
    if(!seqGroups.has(suit))seqGroups.set(suit,new Map());
    const g=seqGroups.get(suit);g.set(rank,(g.get(rank)||0)+1);
  }
  for(const g of seqGroups.values())for(const start of g.keys())for(const step of [1,2])
    if([1,2,3].every(i=>g.has(start+step*i)))y.push('YiSeSiBuGao');
  const groups=[...seqGroups.values()];
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++)
    if([...groups[i]].reduce((n,[rank,count])=>n+Math.min(count,groups[j].get(rank)||0),0)>=2)y.push('JingTongShun');
  if(seqs.length>=4) {
    const groups=new Map();
    for(const b of seqs) {
      const key=tileSuit(b[0])+'/'+Math.min(...b.map(t=>t.order));
      groups.set(key,(groups.get(key)||0)+1);
    }
    if([...groups.values()].reduce((v,n)=>v+Math.floor(n/2),0)>=2)y.push('LiangBanGao');
  }
  for(let i=0;i<seqs.length;i++) for(let j=i+1;j<seqs.length;j++) for(let k=j+1;k<seqs.length;k++) {
    const three=[seqs[i],seqs[j],seqs[k]], ranks=three.map(b=>Math.min(...b.map(t=>t.order))).sort((a,b)=>a-b);
    const colors=new Set(three.map(b=>tileSuit(b[0]))).size;
    if(ranks[0]===1 && ranks[1]===4 && ranks[2]===7) {
      if(colors===1) y.push('QingLong');
      if(colors===3) y.push('HuaLong');
    }
    if(colors===3 && ranks[1]===ranks[0]+1 && ranks[2]===ranks[0]+2) y.push('SanSeSanBuGao');
    if(colors===1&&[1,2].includes(ranks[1]-ranks[0])&&ranks[2]-ranks[1]===ranks[1]-ranks[0])y.push('YiSeSanBuGao');
    if(colors===3&&ranks[0]===ranks[2])y.push('SanSeSanTongShun');
  }
  for(let i=0;i<triplets.length;i++) for(let j=i+1;j<triplets.length;j++) for(let k=j+1;k<triplets.length;k++) {
    const three=[triplets[i],triplets[j],triplets[k]], ranks=three.map(b=>b[0].order).sort((a,b)=>a-b);
    if(three.every(b=>numbered(b[0])) && new Set(three.map(b=>tileSuit(b[0]))).size===3 &&
      ranks[1]===ranks[0]+1 && ranks[2]===ranks[0]+2) y.push('SanSeSanJieGao');
  }
  for (let i=0;i<sets.length;i++) for (let j=i+1;j<sets.length;j++) {
    const a=sets[i], b=sets[j];
    if (!sequence(a) || !sequence(b)) continue;
    const x=Math.min(...a.map(t=>t.order)), z=Math.min(...b.map(t=>t.order));
    const same=tileSuit(a[0])===tileSuit(b[0]);
    if (same && x===z) y.push('YiBanGao');
    if (!same && x===z) y.push('XiXiangFeng');
    if (same && Math.abs(x-z)===3) y.push('LianLiu');
    if (same && Math.min(x,z)===1 && Math.max(x,z)===7) y.push('LaoShaoFu');
  }
  if(sets.length>=(state.max_stage||4)&&y.every(name=>name==='Base'))y.push('WuFanHu');
  const unique=[...new Set(y)], excluded=new Set();
  function visit(row,seen) {
    if(!row || seen.has(row.fixed)) return;
    seen.add(row.fixed);
    for(const id of [...(row.legacyIncluded||[]),...(row.included||[]).map(x=>x.fixed)]) {
      excluded.add(id); visit(fixedIndex.get(id),seen);
    }
  }
  for(const name of unique) visit(findYaku(name),new Set());
  return unique.filter(name=>!excluded.has(findYaku(name)?.fixed));
}

// Reproduce SkillSet.CalculateFan, including locked yaku inheritance. Native
// multipliers can change the result, so the planner calibrates against candidates.
export function createFanEstimator(state, candidates=[]) {
  const levels = new Map(), memo = new Map();
  const native = new Map();
  if(state.v5)levels.set(findYaku('Base').fixed,1);
  const current = splitSettled(state.knowledge?.settled||[]).blocks.length+1;
  for (const name of state.knowledge?.learned_yakus || []) {
    const row=findYaku(name); if(row) levels.set(row.fixed,1);
  }
  for (const entry of [...(state.knowledge?.fan_hints||[]),...(state.knowledge?.yaku_levels||[])]) {
    const row=findYaku(entry.name);
    if(row && Number.isFinite(entry.level)) levels.set(row.fixed,entry.level);
    if(row&&Array.isArray(entry.fan_by_blocks))native.set(row.fixed,entry.fan_by_blocks.slice());
  }
  for(const c of candidates)for(const y of c.yaku_fan||[]) {
    const row=findYaku(y.name);
    if(!row||!Number.isFinite(y.fan)) continue;
    const values=native.get(row.fixed)||[];
    values[current-1]=y.fan;
    native.set(row.fixed,values);
  }
  const max=Math.max(1,Number(state.max_stage)||4);
  const level=y=>levels.get(y.fixed)||0;
  const children=y=>(y.included||[]).map(x=>fixedIndex.get(x.fixed)).filter(Boolean);
  function increment(y,n) {
    const l=level(y), growth=y.growthFactor||1;
    return l ? (l-1)*(y.levelingFactor||0)*Math.pow(1/growth,4-n) : 0;
  }
  function inherited(y,n,path) {
    if(path.has(y.fixed)) return 0;
    const next=new Set(path); next.add(y.fixed);
    return children(y).reduce((sum,c)=>sum+(!level(y)&&n<4
      ? fan(c,n,next) : increment(c,n)+inherited(c,n,next)),0);
  }
  function fan(y,n,path=new Set()) {
    if(!y || path.has(y.fixed)) return 0;
    const key=y.fixed+'/'+n;
    if(memo.has(key)) return memo.get(key);
    const inheritedFan=inherited(y,n,path);
    if(!level(y)&&n!==max) return inheritedFan;
    const full=level(y)?y.fullFan:Math.floor(y.fullFan/2);
    const value=(full+increment(y,n))*Math.pow(1/(y.growthFactor||1),max-n)+inheritedFan;
    memo.set(key,value); return value;
  }
  return (names,count)=>{
    const n=Math.max(1,Math.min(max,count));
    const rows=[...new Set((names||[]).map(findYaku).filter(Boolean))], excluded=new Set();
    function visit(y,seen) {
      if(seen.has(y.fixed)) return;
      seen.add(y.fixed);
      for(const c of children(y)) {excluded.add(c.fixed);visit(c,seen);}
    }
    for(const row of rows) visit(row,new Set());
    const locked=(state.artifacts||[]).some(k=>lockFan(findArtifact(k)?.key));
    return rows.filter(y=>!excluded.has(y.fixed) && (!locked || y.rarity<1)).reduce((sum,y)=>{
      const values=native.get(y.fixed);
      if(Number.isFinite(values?.[n-1]))return sum+values[n-1];
      const factor=!state.boss_rules?.harder&&hasBoss(state,'Knowledgeless')&&y.rarity>=1?2:1;
      const raw=fan(y,n)*factor;
      if(values?.[current-1]>0&&fan(y,current)>0&&!state.knowledge?.level_status?.complete)
        return sum+raw*values[current-1]/fan(y,current);
      return sum+raw;
    },0);
  };
}
