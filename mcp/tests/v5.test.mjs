import test from 'node:test';
import assert from 'node:assert/strict';
import {predictScore,projectedYakus,createFanEstimator} from '../catalog-v3.mjs';
import {levelCoverage,prepareV5,updateV5} from '../state-v5.mjs';
import {publicDeck,variant,nextBlock,attr,retainedLoss,discardTransition,drawnTile,exposesMeld} from '../tiles-v5.mjs';
import {planHand,planMenu} from '../strategy.mjs';
import {planRoundV5} from '../planner-v5.mjs';
import {economy,orderV5,planShopV5} from '../shop-v5.mjs';
import {observeConfirmedDecision,resetAttempt} from '../gains-v4.mjs';
import {makeDecision,recoverUnchangedMoney} from '../auto.mjs';
import {reportV5} from '../report-v5.mjs';
import {VERSION,MOD_VERSION,V5_DEFAULTS} from '../version.mjs';
import {readFileSync} from 'node:fs';
import {buildValue} from '../build-v3.mjs';
import {bossTactics,knowledgeAfterBossPlay} from '../boss-tactics-v5.mjs';
import {corruptUnused,randomizeUnusedSuits,suppressUnused} from '../tiles-v5.mjs';
import {rememberArtifacts} from '../build-policy.mjs';
import {routesFor} from '../routes-v5.mjs';

let id=0;
function tile(n,s='Wan',font='plain_font',mask='none_mask') {
  return {id:String(++id),category:s,order:n,base_fu:6,red:s==='Wan',
    properties:{font:{key:font},mask:{key:mask},material:{key:'plain_material'}}};
}
const basic=()=>[1,2,3,7,7].map(n=>tile(n));
const state=(tiles=basic())=>({session:'a',revision:1,phase:'hand',can_act:true,stage:0,max_stage:4,level:1,
  discards:2,tiles,score:0,target:500,artifacts:[],knowledge:{settled:[],deck_counts:[{category:'Wan',order:5,unseen:2}]}});
const artifact=x=>'artifact_'+x+'_name';
const prediction=(s,ts=s.tiles)=>predictScore({...s,v5:true},{score:150,fu:30,fan:5,yakus:['Base']},ts);
test('native fan by stage and per-yaku evidence override missing or stale levels',()=>{
  const s=state();s.knowledge.learned_yakus=['Base','WuZi'];
  assert.equal(levelCoverage(s).complete,false);
  s.knowledge.yaku_levels=[{name:'Base',level:1,fan_by_blocks:[1,2,3,4]},{name:'WuZi',level:4,fan_by_blocks:[2,4,6,8]}];
  const fn=createFanEstimator(s,[{yaku_fan:[{name:'WuZi',fan:7}]}]);
  assert.equal(fn(['Base','WuZi'],1),8);assert.equal(fn(['Base','WuZi'],3),9);
  assert.equal(levelCoverage(s).complete,true);
});
test('attribute scoring and public draws distinguish same face variants',()=>{
  const s=state();const t=tile(5,'Wan','neon_font');
  s.tiles[0]=t;
  assert.equal(prediction(s).mean,200);
  s.knowledge.tile_templates=[{...t,total:2,unseen:1},{...tile(5),total:1,unseen:1}];
  const d=publicDeck(s);assert.equal(d.length,2);assert.notEqual(variant(d[0]),variant(d[1]));
  s.knowledge.deck_counts[0].unseen=1;
  assert.equal(publicDeck(s).length,1);assert.ok(publicDeck(s)[0].uncertain);
});
test('Pipa, additive fan and pure suit multipliers follow inventory order',()=>{
  const s=state();s.inventory={artifacts:[{key:artifact('pipa'),counter:0}]};
  s.artifacts=['pipa','copper_ingot','gold_ingot'].map(artifact);
  assert.equal(prediction(s).mean,30*(5*5+4)*2.5);
  s.artifacts.reverse();assert.equal(prediction(s).mean,30*(5*2.5+4)*5);
});
test('red tiles, colorless retriggers and corrupted fan are scored separately',()=>{
  const s=state();s.artifacts=['blood_feather','bloody_film_roll'].map(artifact);
  s.tiles[0]=tile(1,'Wan','colorless_font');
  assert.equal(prediction(s).mean,(30-3+3+6*12)*5);
  s.tiles[0]=tile(1,'Wan','plain_font','corrupted_mask');
  s.level=9;assert.ok(prediction(s).mean<1);
});
test('silver ring uses two consecutive sequences across suits and discards the old pair',()=>{
  const s=state([4,5,6,8,8].map(n=>tile(n,'Suo')));
  s.artifacts=[artifact('silver_ring')];s.knowledge.settled=basic();
  assert.equal(prediction(s).mean,30*17);
});
test('shopping trolley and decaying foods prefer current live counters over static text',()=>{
  const s=state();s.artifacts=['shopping_trolley','xiaolongbao','tanghulu'].map(artifact);
  s.inventory={artifacts:[{key:s.artifacts[0],bought_count:8,description:'当前+0番'},
    {key:s.artifacts[1],level:11},{key:s.artifacts[2],level:3}]};
  assert.equal(prediction(s).mean,(30+11)*(5+8+3));
});
test('copper lock applies 1.5 times in inventory order to the native post-suppression fan',()=>{
  const s=state();
  s.artifacts=['copper_lock','tanghulu'].map(artifact);
  s.inventory={artifacts:[{key:s.artifacts[1],level:8}]};
  const c=candidate(s.tiles,33,25/9);
  const p=predictScore(prepareV5(s),c,s.tiles);
  assert.equal(Math.floor(p.mean),401);
  assert.deepEqual(p.effects.unknown,[]);
  assert.equal(orderV5({...s,can_inventory:true,inventory:{artifacts:s.artifacts.map((key,i)=>({key,index:i+1}))}}).index,1);
  s.artifacts.reverse();
  assert.equal(Math.floor(predictScore(prepareV5(s),c,s.tiles).mean),533);
});
test('settled kong is distinct from four distributed copies',()=>{
  const b=[1,1,1,1].map(n=>tile(n)),pair=[tile(2),tile(2)];
  const y=projectedYakus([...b,...pair],[b]);assert.ok(y.includes('Gang'));assert.ok(!y.includes('SiGuiYi'));
});
test('Uncomplete suppresses only the first meld of each category on later scores',()=>{
  const s=state();s.boss='Uncomplete';
  const ctx={};updateV5(ctx,s,{action:'play',tiles:s.tiles.map(t=>t.id)},{...s,stage:1});
  s.knowledge.settled=s.tiles.map(({category,order})=>({category,order}));
  const next=prepareV5({...s,stage:1},ctx);
  assert.equal(prediction(next).effects.fu,-18);
  assert.equal(nextBlock(s,ctx.roundBlocks,s.tiles)[0].debuffed,undefined);
  assert.equal(prepareV5({...s,level:2},ctx).knowledge.settled[0].properties,undefined);
});
const candidate=(ts,fu=30,fan=5)=>({tiles:ts.map(t=>t.id),score:fu*fan,fu,fan,yakus:['Base']});
const analysis=(...cs)=>({status:'done',session:'a',revision:1,candidates:cs});
const policy={decisionMode:'v5',rolloutTrials:4,rolloutPlays:3};
test('Powerless samples four unused physical copies without replacement and preserves the caller',()=>{
  const hand=[1,2,3,4,5].map(n=>tile(n));
  const changed=suppressUnused(hand,[0,.99,.5,.5]);
  assert.equal(changed.filter(t=>attr(t,'mask')==='suppressed_mask').length,4);
  assert.equal(hand.filter(t=>attr(t,'mask')==='suppressed_mask').length,0);
  assert.deepEqual(changed.map(t=>t.id),hand.map(t=>t.id));
  assert.equal(suppressUnused(hand.slice(0,2),[0]).filter(t=>attr(t,'mask')==='suppressed_mask').length,2);
});
test('Undetermined resamples only numbered unused tiles and preserves ranks, variants and physical identity',()=>{
  const hand=[tile(2),tile(3),tile(4),tile(2,'Jian')];
  hand[1].properties.material.key='copper_material';
  const out=randomizeUnusedSuits(hand,[.01,.4,.9]);
  assert.deepEqual(out.map(t=>t.category),['Wan','Suo','Bing','Jian']);
  assert.deepEqual(out.map(t=>t.order),hand.map(t=>t.order));
  assert.deepEqual(out.map(t=>t.id),hand.map(t=>t.id));
  assert.equal(out[1].properties.material.key,'copper_material');
  assert.equal(hand[1].category,'Wan');
  assert.equal(out[3],hand[3]);
});
test('Glitched Orizulu multiplies honor pairs and corrupts up to three unused physical copies without mutating input',()=>{
  const s=state([tile(1),tile(2),tile(3),tile(2,'Jian'),tile(2,'Jian')]);
  s.artifacts=[artifact('glitched_orizulu')];
  assert.equal(prediction(s).effects.multiplier,3);
  const hand=[tile(1),tile(2),tile(3),tile(4),tile(5,'Wan','plain_font','corrupted_mask')];
  const changed=corruptUnused(hand,[0,.9,.5]);
  assert.equal(changed.filter(t=>attr(t,'mask')==='corrupted_mask').length,4);
  assert.equal(hand.filter(t=>attr(t,'mask')==='corrupted_mask').length,1);
  assert.deepEqual(changed.map(t=>t.id),hand.map(t=>t.id));
  assert.equal(corruptUnused(hand.slice(0,1),[0]).length,1);
});
test('boss draw preferences favor reused numbers and lower penalty tiles',()=>{
  const s={...state(),boss:'Straightless',risk:{seen:[2]}};
  const a=tile(2),b=tile(3),c=tile(2,'Jian');
  assert.ok(bossTactics(s).retention(a)>bossTactics(s).retention(b));
  assert.ok(bossTactics(s).retention(c)>bossTactics(s).retention(b));
  assert.ok(bossTactics({...s,boss:'Desireless'}).retention(tile(8))>
    bossTactics({...s,boss:'Desireless'}).retention(tile(2)));
  assert.ok(bossTactics({...s,boss:'Colorless'}).retention({...a,red:false})>
    bossTactics({...s,boss:'Colorless'}).retention({...a,red:true}));
  assert.deepEqual(bossTactics({...s,boss_rules:{harder:true}}).rules,[]);
});
test('Knowledgeless removes rare learned levels after each play without changing common levels or caller state',()=>{
  const s={...state(),boss:'Knowledgeless'};
  s.knowledge={learned_yakus:['Base','QingYiSe'],yaku_levels:[{name:'Base',level:2},{name:'QingYiSe',level:3,fan_by_blocks:[8,12,16,20]}]};
  const k=knowledgeAfterBossPlay(s,['Base','QingYiSe']);
  assert.deepEqual(k.learned_yakus,['Base']);
  assert.equal(k.yaku_levels[0].level,2);
  assert.deepEqual(k.yaku_levels[1],{name:'QingYiSe',level:0});
  assert.equal(s.knowledge.yaku_levels[1].level,3);
  assert.equal(knowledgeAfterBossPlay({...s,boss:'Straightless'},['QingYiSe']),s.knowledge);
});
test('money resync requires a matching accepted receipt and stable unchanged economy',async()=>{
  const before={session:'s',phase:'money',level:1,score:600,target:450,stage:4,discards:20,money:0,
    artifacts:[],inventory:{artifacts:[]},options:[{id:'continue'}]};
  const pending={...before,revision:10,phase:'unconfirmed',last_action:{id:'req',status:'unconfirmed'}};
  const plan={action:'choose',choice_id:'continue'},calls=[];
  const transport=async op=>{calls.push(op);return {state:calls.includes('resync')?
    {...before,can_choose:true,last_action:{status:'resynced'}}:pending};};
  const opts={transport,pause:async()=>{},read:async()=>({request_id:'req',accepted:true,ok:true})};
  assert.equal((await recoverUnchangedMoney(before,plan,'req',opts)).phase,'money');
  assert.deepEqual(calls,['state','state','resync','state']);
  for(const delta of [{money:8},{score:700},{level:2},{inventory:{artifacts:[{}]}},{last_action:{id:'other'}}]) {
    let sync=0;
    const changed=async op=>{if(op==='resync')sync++;return {state:{...pending,...delta}};};
    assert.equal(await recoverUnchangedMoney(before,plan,'req',{...opts,transport:changed}),null);
    assert.equal(sync,0);
  }
});
test('resumed shop values expired food from live counters and prefers productive replacements',()=>{
  const s={...state(),level:12,artifacts:['tanghulu','xiaolongbao'].map(artifact)};
  s.inventory={artifacts:s.artifacts.map((key,i)=>({key,index:i+1,level:0}))};
  for(const key of s.artifacts)assert.equal(buildValue(key,s).value,0);
  s.inventory.artifacts[0].level=5;
  assert.ok(buildValue(s.artifacts[0],s).value>0);
});
test('Mobius ring counts even numbered active tiles and ignores honors and suppressed copies',()=>{
  const s=state([tile(2),tile(4,'Suo'),tile(6,'Bing'),tile(2,'Jian'),tile(2,'Jian')]);
  s.artifacts=[artifact('mobius_ring')];
  assert.equal(prediction(s).effects.fu,36);
  s.tiles[0].properties.mask.key='suppressed_mask';
  assert.equal(prediction(s).effects.fu,18);
});
test('Heartless evaluates the pair after scoring and carries only the meld into two future scores',()=>{
  const block=[1,2,3].map(n=>tile(n,'Suo')), bad=[tile(6),tile(6)],good=[tile(9,'Suo'),tile(9,'Suo')];
  const s={...state([...block,...bad,...good]),level:12,boss:'Heartless',stage:1,discards:0,target:45000};
  s.knowledge.deck_counts=[];
  assert.deepEqual(retainedLoss(s,block,bad),{fan:18,fu:0,future:2,trigger:true});
  assert.deepEqual(retainedLoss(s,block,good),{fan:0,fu:0,future:2,trigger:false});
  const unsafe=candidate([...block,...bad],60,12), safe=candidate([...block,...good],60,11);
  const choose=()=>planRoundV5(s,analysis(unsafe,safe),{trials:4,maxPlays:1});
  assert.deepEqual(choose().tiles,safe.tiles);
  const ctx={};
  updateV5(ctx,s,{action:'play',tiles:unsafe.tiles},{...s,stage:2});
  assert.equal(ctx.roundBlocks.length,3);
  assert.ok(ctx.roundBlocks.every(t=>attr(t,'mask')==='corrupted_mask'));
  assert.ok(block.every(t=>attr(t,'mask')==='none_mask'));
  s.stage=3;
  assert.equal(retainedLoss(s,block,bad).fan,0);
  assert.deepEqual(choose().tiles,unsafe.tiles);
  assert.equal(exposesMeld(s,[tile(2,'Jian'),tile(2,'Jian')]),false);
  const harder={boss_rules:{inherited:['Heartless'],harder:true}};
  assert.equal(exposesMeld(harder,bad),false);
  assert.equal(exposesMeld(harder,good),true);
});
test('Unfuriten affects matching copies across current, fixed and later drawn tiles without mutating the scenario',()=>{
  const s={...state(),boss:'Unfuriten',settled:basic()};
  const original=s.settled,copy=tile(1),discard=s.tiles[0];
  s.tiles.push(copy);
  assert.equal(discardTransition(s,discard),true);
  assert.equal(attr(s.settled[0],'mask'),'suppressed_mask');
  assert.equal(attr(s.tiles.at(-1),'mask'),'suppressed_mask');
  assert.equal(attr(drawnTile(s,tile(1)),'mask'),'suppressed_mask');
  assert.equal(attr(drawnTile(s,tile(1,'Suo')),'mask'),'none_mask');
  assert.equal(attr(original[0],'mask'),'none_mask');
  assert.equal(attr(copy,'mask'),'none_mask');
});
test('discarding a corrupted tile clears the mask without drawing a new tile',()=>{
  const t=tile(3,'Bing','plain_font','corrupted_mask'),w=state([t]);
  assert.equal(discardTransition(w,t),false);
  assert.equal(attr(w.tiles[0],'mask'),'none_mask');
  assert.equal(w.tiles[0].id,t.id);
  assert.equal(attr(t,'mask'),'corrupted_mask');
});
test('persistent debuffs and materials exclude expired pairs and suppressed effects',()=>{
  const t=tile(3,'Bing','colorless_font'),s=state();
  t.properties.material.key='crystal_material';
  s.tiles[0].properties.material.key='copper_material';
  assert.equal(retainedLoss(s,[t],[]).fu,3);
  s.knowledge.settled=[t,t,t,t,t];
  assert.equal(prediction(s).mean,(30+27*3)*9);
  t.properties.mask.key='suppressed_mask';
  assert.equal(prediction(s).structural,(30-18)*9);
});
test('localization keys cannot replace artifact rules or valid shop text',()=>{
  const s=state([tile(1,'Suo'),tile(2,'Suo'),tile(3,'Suo'),tile(9,'Bing'),tile(9,'Bing')]);
  s.artifacts=['bamboo_pen_container','ancient_copper_coin'].map(artifact);
  s.inventory={artifacts:s.artifacts.map(key=>({key,description:key.replace('_name','_description')}))};
  const memory=rememberArtifacts({options:[{...s.inventory.artifacts[0],kind:'artifact'}]},
    {[s.artifacts[0]]:{description:'保留动态文本'}});
  assert.equal(memory[s.artifacts[0]].description,'保留动态文本');
  const p=predictScore(prepareV5(s,{memory}),candidate(s.tiles),s.tiles,{samples:[{
    effect_version:5,residual:2,artifacts:s.artifacts.join('|'),boss:'?'}]});
  assert.equal(p.context_samples,0);
  assert.equal(p.mean,(30+30+16)*5);
  assert.deepEqual(p.effects.unknown,[]);
  assert.equal(routesFor(s).priority(s.tiles[0]),16);
});
test('v5 refuses stale, duplicate, foreign or unavailable hands',()=>{
  const s=state(),c=candidate(s.tiles);
  assert.equal(planHand({...s,can_act:false},analysis(c),policy),null);
  assert.equal(planHand({...s,revision:2},analysis(c),policy),null);
  assert.equal(planHand(s,analysis({...c,tiles:Array(5).fill(s.tiles[0].id)}),policy),null);
  assert.equal(planHand(s,analysis({...c,tiles:[...c.tiles,'foreign']}),policy),null);
});
test('v5 never plays a synthetic draw and protects a better copy',()=>{
  const held=[tile(5,'Suo','neon_font'),tile(5,'Suo'),tile(7,'Wan','neon_font'),tile(8,'Wan','neon_font'),tile(1,'Jian')];
  const s={...state(held),stage:3,discards:1,can_skip:true,skip_discard_reward:10};
  s.knowledge.deck_counts=[{category:'Wan',order:9,unseen:2}];
  const p=planHand(s,analysis(),policy);
  assert.equal(p.action,'discard');assert.equal(p.tile_id,held.at(-1).id);assert.equal(p.planning.mode,'rescue');
  assert.equal(p.planning.alternatives[0].draw_hits,2);
});
test('v5 immediate clearance uses actual adjusted targets and does not spend draws',()=>{
  const s={...state(),target:125};
  const c=candidate(s.tiles);
  const p=planHand(s,analysis(c),policy);
  assert.equal(p.planning.mode,'secure');assert.equal(p.planning.trials,0);
  assert.deepEqual(p.tiles,c.tiles);
  const b=planHand({...s,boss:'Desireless'},analysis(c),policy);
  assert.notEqual(b.planning.mode,'secure');
});
test('v5 shortlist preserves different faces ahead of redundant IDs',()=>{
  const t=basic(),more=[tile(7),tile(7),tile(8),tile(8)];
  const s={...state([...t,...more]),stage:3,discards:0};
  const cs=[t,[...t.slice(0,3),...more.slice(0,2)],[...t.slice(0,3),...more.slice(2)]].map(a=>candidate(a));
  const p=planRoundV5(s,analysis(...cs),{maxPlays:2});
  assert.equal(p.planning.alternatives.length,2);
  assert.ok(p.planning.alternatives.some(a=>a.tiles.includes(more[3].id)));
});
test('v5 requires explicit new and end policy',()=>{
  const menu={phase:'main_menu',can_choose:true,options:[{id:'new_game'}]};
  assert.equal(planMenu(menu,policy),null);
  assert.equal(planMenu(menu,{...policy,allowNewRun:true}).choice_id,'new_game');
  assert.equal(planMenu({...menu,phase:'run_end',result:'defeat',options:[{id:'return_menu'}]},policy),null);
});
const shop=()=>({...state(),can_act:false,can_choose:true,phase:'shop',money:90,level:11,target:15000,
  options:[{id:'book:1',kind:'book',key:'yakupack_lianshun_name',price:5,affordable:true},{id:'leave'}]});
test('economy uses the upcoming stage rather than the stale target shown in a shop',()=>{
  const s=shop(),ctx={attemptExamples:[{state:{level:10,max_stage:4,stage:3},total:16000,actual:3000}]};
  assert.equal(economy(s,ctx).target,22500);assert.equal(economy(s,ctx).danger,true);
  assert.equal(economy({...s,base_target:18000},ctx).target,18000);
  const p=planMenu(s,policy,{buildContext:ctx});
  assert.equal(p.choice_id,'book:1');assert.equal(p.build.reserve,0);
  assert.equal(planShopV5({...s,money:1},policy).choice_id,'leave');
  s.options[0].enabled=false;
  assert.equal(planShopV5(s,policy).choice_id,'leave');
});
test('sell recommendations require a legal replacement, and confirmed sales recheck the offer',()=>{
  const s=shop(),ctx={};
  const offer={id:'buy:1',kind:'artifact',key:artifact('kaleidoscope'),price:5,enabled:false,
    affordable:true,can_obtain:true,has_space:false};
  s.options=[offer,{id:'leave'}];s.artifacts=[artifact('copper_loudspeaker')];
  s.inventory={artifacts:[{key:s.artifacts[0],index:1,can_sell:true,price:2}]};
  assert.equal(planShopV5(s,policy).choice_id,'leave');s.can_inventory=true;
  const sell=planShopV5(s,policy);
  assert.equal(sell.inventory_action,'sell_artifact');
  const after={...s,artifacts:[],inventory:{artifacts:[]},options:[{...offer,enabled:true,has_space:true},{id:'leave'}]};
  observeConfirmedDecision(ctx,s,sell,after,'sale');
  assert.equal(ctx.replacement.key,offer.key);
  assert.equal(planShopV5(after,policy,ctx).choice_id,offer.id);
  after.options[0].can_obtain=false;
  assert.equal(planShopV5(after,policy,ctx).choice_id,'leave');
  resetAttempt(ctx);assert.equal(ctx.replacement,null);
  offer.can_obtain=false;assert.equal(planShopV5(s,policy).choice_id,'leave');
});
test('adjacent ordering puts additions first and stops when the snapshot reflects the move',()=>{
  const s=state();s.artifacts=['gold_ingot','copper_ingot'].map(artifact);
  s.inventory={artifacts:s.artifacts.map((key,i)=>({key,index:i+1}))};
  assert.equal(orderV5(s),null);
  s.can_inventory=true;
  const order=orderV5(s);assert.equal(order.index,1);assert.equal(order.target,'2');
  s.inventory.artifacts.forEach(a=>a.index=3-a.index);assert.equal(orderV5(s),null);
});
test('expired food never causes a no-benefit reorder and active food moves the left multiplier right',()=>{
  const s={...state(),can_inventory:true,artifacts:['golden_lock','tanghulu'].map(artifact)};
  s.inventory={artifacts:s.artifacts.map((key,i)=>({key,index:i+1,level:0}))};
  assert.equal(orderV5(s),null);
  s.inventory.artifacts[1].level=1;
  assert.deepEqual([orderV5(s).index,orderV5(s).target],[1,'2']);
});
test('daggers use artifact names and active tile materials, censer counts unlocked yakus',()=>{
  const s=state();s.knowledge.learned_yakus=['Base'];
  s.artifacts=['copper_dagger','copper_lock','golden_dagger','golden_lock','censer'].map(artifact);
  const p=prediction(s);
  // Copper dagger counts the censer as well as the dagger and lock.
  assert.equal(p.effects.fu,90);
  assert.ok(Math.abs(p.structural-(30+90)*(5*1.5+10)*3*2)<1e-8);
  assert.deepEqual(p.effects.unknown,[]);
  s.tiles[0].properties.material.key='golden_material';
  assert.ok(Math.abs(prediction(s).structural-(30+90)*((5+5)*1.5+10)*3*2)<1e-8);
  s.tiles[0].properties.mask.key='suppressed_mask';
  assert.ok(Math.abs(prediction(s).structural-(30+90-6)*(5*1.5+10)*3*2)<1e-8);
});
test('a funded late shop favors known scoring upgrades, protects unknown materials and checks confirmation',()=>{
  const s={...shop(),phase:'tile_modify',artifacts:[artifact('bamboo_pen_container')]};
  s.knowledge.deck_counts=[{category:'Wan',total:4},{category:'Suo',total:4}];
  const tiles=[tile(5),tile(3,'Suo'),tile(9,'Suo')].map(t=>({...t,kind:'shop_tile',enabled:true}));
  tiles[2].properties.material.key='unpriced_material';
  const pack={id:'pack:1',kind:'modify_pack',required_count:1,affordable:true,price:0,enabled:false,
    blueprint:{material:{key:'copper_material',description:'tile_copper_material_description'}}};
  s.options=[...tiles,pack,{id:'leave'}];
  assert.equal(planMenu(s,policy).choice_id,tiles[1].id);
  tiles[1].selected=true;pack.enabled=true;
  assert.equal(planMenu(s,policy).choice_id,pack.id);
  pack.blueprint.material.key='crystal_material';
  assert.equal(planMenu(s,policy).choice_id,pack.id);
  pack.blueprint.material.key='golden_material';
  assert.equal(planMenu(s,policy).choice_id,'leave');
});
test('funded builds skip income-only offers and allow a second verified scoring upgrade',()=>{
  const s={...shop(),can_inventory:true,artifacts:[artifact('symbol_small')]};
  const offer={id:'buy:1',kind:'artifact',key:artifact('golden_orizulu'),price:3,affordable:true,can_obtain:true};
  s.options=[offer,{id:'leave'}];
  assert.equal(planShopV5(s,policy).choice_id,'leave');
  s.inventory={artifacts:[{key:s.artifacts[0],index:1,can_sell:true,price:2}]};
  Object.assign(offer,{key:artifact('shopping_trolley'),description:'当前+12番',enabled:false,has_space:false});
  assert.equal(planShopV5(s,policy,{sales:1}).inventory_action,'sell_artifact');
  assert.equal(planShopV5(s,policy,{sales:2}).choice_id,'leave');
});
test('a full funded build can realize the bank selling price for a verified scoring replacement',()=>{
  const s={...shop(),can_inventory:true,artifacts:[artifact('piggy_bank')]};
  s.inventory={artifacts:[{key:s.artifacts[0],index:1,can_sell:true,price:24}]};
  s.options=[{id:'buy:1',kind:'artifact',key:artifact('kaleidoscope'),price:5,affordable:true,
    enabled:false,has_space:false,can_obtain:true},{id:'leave'}];
  assert.equal(buildValue(s.artifacts[0],s).value,0);
  const p=planShopV5(s,policy);
  assert.equal(p.inventory_action,'sell_artifact');
  assert.equal(p.build.sold,s.artifacts[0]);
  assert.equal(p.build.replacement,artifact('kaleidoscope'));
  s.options[0].can_obtain=false;
  assert.equal(planShopV5(s,policy).choice_id,'leave');
});
test('automatic decision performs native analyze, polls and verifies a fresh snapshot',async()=>{
  const s={...state(),target:100},c=candidate(s.tiles),calls=[];
  const transport=async op=>{
    calls.push(op);
    if(op==='analyze')return {analysis:{status:'running',id:'a'}};
    if(op==='analysis')return {analysis:analysis(c)};
    if(op==='state')return {state:s};
    throw Error(op);
  };
  const p=await makeDecision(s,{policy,transport,pause:async()=>{}});
  assert.deepEqual(calls,['analyze','analysis','state']);
  assert.equal(p.planning.model,'v5');assert.equal(p.action,'play');
});
test('report keeps interrupted attempts and pending actions separate from completed losses',()=>{
  const s=state(),before={...s,score:10},after={...s,score:210,stage:1};
  const r=reportV5([{type:'start',agent_version:VERSION},{type:'attempt_started'},
    {type:'intent',state:before,request_id:'i',plan:{action:'play',predicted_score:100}},
    {type:'observed',request_id:'i',state:after},
    {type:'run_finished',result:'defeat',level:1,score:210,target:300},
    {type:'attempt_started'},{type:'intent',request_id:'j',state:before,plan:{action:'discard'}}]);
  assert.equal(r.completed,1);assert.equal(r.losses[0].shortfall,90);
  assert.equal(r.predictions.median_abs_relative,.5);
  assert.deepEqual(r.pending,['j']);assert.equal(r.unfinished_attempt,true);
});
test('version and standard policy stay aligned across Node, Lua and manifest',()=>{
  const content=file=>readFileSync(new URL('../../mod/aotenjo_agent/'+file,import.meta.url),'utf8');
  assert.equal(JSON.parse(content('modinfo.json')).version,MOD_VERSION);
  assert.ok(content('script/aotenjo_agent/bridge.lua').includes('mod_version = "'+MOD_VERSION+'"'));
  assert.equal(V5_DEFAULTS.decisionMode,'v5');assert.equal(V5_DEFAULTS.allowNewRun,false);
  assert.equal(V5_DEFAULTS.endAction,'stop');
});
test('a late state change cancels a decision even if the new snapshot is already above target',async()=>{
  const s=state(),c=candidate(s.tiles);
  const transport=async op=>op==='analyze'?{analysis:analysis(c)}:
    {state:{...s,revision:2,can_skip:true,score:999}};
  await assert.rejects(makeDecision(s,{policy,transport}),{code:'STALE_STATE'});
});
test('missing deck observations retain visible tile bonuses and surface the data error',()=>{
  const s=state([tile(5),tile(5,'Wan','neon_font')]);
  delete s.knowledge;s.knowledge_error='unavailable';
  const p=planHand(s,analysis(),policy);
  assert.equal(p.tile_id,s.tiles[0].id);
  assert.equal(p.planning.level_status.complete,false);
  assert.equal(p.planning.knowledge_error,'unavailable');
});
