import { splitSettled, selectedLayouts } from '../hand-layout-v3.mjs';
import test from 'node:test';
import { packValue } from '../yaku-packs-v3.mjs';
import assert from 'node:assert/strict';
import { findYaku, findArtifact, catalogFan, artifactAdjustments, projectedYakus, predictScore, createFanEstimator } from '../catalog-v3.mjs';
import { observeArtifacts, observeArtifactPlay, attachArtifactDetails } from '../artifact-memory.mjs';
import { evaluatePlay, historySample, transitionEstimate } from '../ledger-v3.mjs';
import { planRoundV3, inspectProjection } from '../planner-v3.mjs';
import { planBuildV3, planGadgetV3 } from '../build-v3.mjs';
import { planFlowV3, restoreDeckHistory } from '../flow-v3.mjs';
import { planHand, planMenu, policyOf } from '../strategy.mjs';

const tile=(s,n,i)=>({category:s+': 0',order:n,id:String(i)+':'+i,base_fu:10-n});
const tiles=[tile('Wan',1,1),tile('Wan',2,2),tile('Wan',3,3),tile('Wan',4,4),
  tile('Wan',5,5),tile('Wan',6,6),tile('Suo',2,7),tile('Suo',2,8),tile('Suo',2,9),
  tile('Bing',7,10),tile('Bing',8,11),tile('Bing',9,12)];
const state={can_act:true,session:'s',revision:1,level:2,stage:0,max_stage:4,score:0,target:500,
  discards:3,tiles,artifacts:[],boss:'',knowledge:{settled:[],active_yakus:[],
    deck_counts:[{category:'Wan: 0',order:2,unseen:2},{category:'Suo: 0',order:3,unseen:2}]}};
const c={tiles:tiles.slice(0,6).map(t=>t.id),score:120,fu:30,fan:4,yakus:['Base','PingHu']};
const analysis={status:'done',session:'s',revision:1,candidates:[c]};
test('native collection keys and raw values are available',()=>{
  assert.equal(findYaku('PingHu').name,'平和');
  assert.equal(findYaku('BaXianGuoHai').fullFan,88);
  assert.equal(findArtifact('artifact_bank_card_name').name,'银行卡');
  assert.ok(catalogFan(['Base','PingHu'])>=1);
});
test('simple suit bonuses combine with fu and fan',()=>{
  const s={...state,artifacts:['artifact_bank_card_name','unknown']};
  const e=artifactAdjustments(s,tiles.slice(0,3));
  assert.equal(e.fu,36); assert.deepEqual(e.unknown,['unknown']);
  const p=predictScore(s,c,tiles.slice(0,6),{predict:()=>({mean:120,low:80,high:200,confidence:'low'})});
  assert.ok(p.mean>120 && p.low<=p.mean && p.high>=p.mean);
});
test('hypothetical patterns use sequence structures',()=>{
  const y=projectedYakus(tiles.slice(0,6),[tiles.slice(0,3),tiles.slice(3,6)]);
  assert.ok(y.includes('PingHu') && y.includes('QingYiSe'));
});
test('audit retains target changes and excludes uncertain recovered samples',()=>{
  const p={action:'play',estimated_base_score:100,predicted_score:220,fu:10,fan:10,yakus:['Base']};
  const after={...state,stage:1,score:200,target:540,discards:8};
  const e=evaluatePlay(state,p,after);
  assert.equal(e.actual,200);assert.equal(e.target_changed,true);assert.equal(e.discard_gain,5);
  assert.equal(historySample(state,p,after).ratio,2);
  assert.equal(historySample(state,p,after,true),null);
  const t=transitionEstimate(state,[{boss:'',artifacts:'',stage:0,discard_gain:5,discard_gain_version:2,target_ratio:1.08},
    {boss:'',artifacts:'',stage:0,discard_gain:5,discard_gain_version:2,target_ratio:1.08}]);
  assert.equal(t.discardGain,5);assert.ok(Math.abs(t.targetRatio-1.08)<1e-8);
});
test('planner only returns native legal actions and rejects stale analysis',()=>{
  const model={samples:[],predict:(_,x)=>({mean:x.score,low:x.score,high:x.score,confidence:'high'})};
  const p=planRoundV3(state,analysis,{model,trials:8,maxPlays:2});
  assert.ok(['play','discard','skip'].includes(p.action));
  assert.equal(p.planning.trials,8);
  if(p.action==='play') assert.deepEqual(p.tiles,c.tiles);
  assert.equal(planRoundV3(state,{...analysis,revision:0},{model}),null);
  assert.equal(policyOf({decisionMode:'v3'}).decisionMode,'v3');
  assert.ok(planHand(state,analysis,{decisionMode:'v3',rolloutTrials:8},{scoreModel:model}));
});
test('flow resumes saved progress, starts available games and handles defeat',()=>{
  assert.equal(planFlowV3({can_choose:true,phase:'main_menu',options:[{id:'new_game'},{id:'resume'}]}).choice_id,'resume');
  assert.equal(planMenu({can_choose:true,phase:'deck_selection',options:[{id:'new:2:1',kind:'new_run'},
    {id:'new:1:1',kind:'new_run'}]},{decisionMode:'v3',allowNewRun:true}).choice_id,'new:1:1');
  assert.equal(planFlowV3({can_choose:true,phase:'run_end',result:'defeat',options:[{id:'return_menu'}]}).choice_id,'return_menu');
});
test('build and gadget decisions respect native availability',()=>{
  const shop={can_choose:true,phase:'shop',money:30,tiles,options:[
    {id:'buy:1',kind:'artifact',key:'artifact_bank_card_name',price:5,affordable:true,enabled:true},
    {id:'leave',kind:'continue'}],inventory:{artifacts:[]}};
  assert.equal(planBuildV3(shop).choice_id,'buy:1');
  assert.equal(planBuildV3({...shop,money:0}).choice_id,'leave');
  assert.equal(planGadgetV3({...state,can_inventory:true,inventory:{gadgets:[
    {key:'unknown',can_use:true,uses:1,max_targets:1,targets:[tiles[0].id],index:1}]}}),null);
});

test('unmodified native scores start at the observed unit ratio',()=>{
  const pred=predictScore({...state,artifacts:[],boss:''},c,tiles.slice(0,6),
    {samples:[],predict:()=>({mean:c.score*2.5,low:c.score,high:c.score*8})});
  assert.equal(pred.mean,c.score);
  const local=predictScore({...state,artifacts:[],boss:''},c,tiles.slice(0,6),
    {samples:[{artifacts:'',boss:'',stage:0,ratio:1}],predict:()=>({mean:300})});
  assert.equal(local.mean,c.score);
});

test('native fan model accounts for locked patterns and partial blocks',()=>{
  const fan=createFanEstimator({...state,knowledge:{learned_yakus:['Base','PingHu']}});
  assert.ok(Math.abs(fan(['Base','PingHu'],1)-(1+3/1.5**3))<1e-8);
  assert.ok(fan(['Base','QingYiSe'],1)<fan(['Base','QingYiSe'],4));
  const learned=createFanEstimator({...state,knowledge:{learned_yakus:['Base','QingYiSe']}});
  assert.ok(learned(['Base','QingYiSe'],1)>fan(['Base','QingYiSe'],1));
  assert.ok(inspectProjection(state,[c],{samples:[],predict:()=>({mean:120,low:100,high:150})}));
});
test('abundant discards prevent premature skipping',()=>{
  const p=planRoundV3({...state,discards:15,can_skip:true,skip_discard_reward:3},analysis,
    {model:{samples:[],predict:(_,x)=>({mean:x.score,low:x.score,high:x.score})},trials:8});
  assert.ok(!p.planning.alternatives.some(x=>x.action==='skip'));
});

test('unknown artifact effects do not inflate native scores without evidence',()=>{
  const pred=predictScore({...state,artifacts:['unknown'],boss:''},c,tiles.slice(0,6),
    {samples:[],predict:()=>({mean:c.score*2.5,low:c.score,high:c.score*8})});
  assert.equal(pred.mean,c.score);
});

test('a short final play preserves its legal fallback while discarding',()=>{
  const final={...state,stage:3,score:0,target:500,discards:3};
  const p=planRoundV3(final,analysis,{model:{samples:[],predict:(_,x)=>({mean:x.score,low:x.score,high:x.score})},trials:8});
  assert.equal(p.action,'discard');
  assert.ok(!c.tiles.includes(p.tile_id));
});

test('a strong scoring artifact can replace a weak utility artifact',()=>{
  const shop={can_choose:true,can_inventory:true,phase:'shop',money:40,
    inventory:{artifacts:[{key:'artifact_toolbox_name',index:1,can_sell:true,price:2}]},
    options:[{id:'buy:1',kind:'artifact',key:'artifact_kaleidoscope_name',price:11,
      affordable:true,enabled:false,has_space:false,can_obtain:true},{id:'leave',kind:'continue'}]};
  const p=planBuildV3(shop);
  assert.equal(p.action,'inventory');assert.equal(p.index,1);
});
test('free yaku packs are applied when no worthwhile artifact is offered',()=>{
  const p=planBuildV3({can_choose:true,phase:'shop',money:8,options:[
    {id:'book:1',kind:'book',key:'yakupack_fire_name',price:0,affordable:true},
    {id:'leave',kind:'continue'}]});
  assert.equal(p.choice_id,'book:1');
});

test('fixed fan and random multipliers are included in score distributions',()=>{
  const s={...state,artifacts:['artifact_orizulu_name','artifact_ivory_d3_dice_name']};
  const e=artifactAdjustments(s,tiles.slice(0,5),c);
  assert.equal(e.fan,3);assert.equal(e.multiplier,2);
  assert.deepEqual(e.outcomes,[1,2,3]);
  const p=predictScore(s,c,tiles.slice(0,5),{samples:[]});
  assert.equal(p.mean,420);assert.deepEqual(p.outcomes,[210,420,630]);
});
test('head-dependent fan follows the chosen pair',()=>{
  const ts=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Wan',9,4),tile('Wan',9,5)];
  const e=artifactAdjustments({...state,artifacts:['artifact_black_orizulu_name']},ts);
  assert.equal(e.fan,6);
});

test('pair artifacts count shifted and mirrored numbered melds',()=>{
  const prior=[tile('Bing',1,21),tile('Bing',2,22),tile('Bing',3,23),
    tile('Bing',8,24),tile('Bing',8,25)];
  const ts=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',9,4),tile('Suo',9,5)];
  const keys=['artifact_ice_axe_name','artifact_copper_mirror_name'];
  const details=Object.fromEntries(keys.map(k=>[k,{description:'+40符'}]));
  const e=artifactAdjustments({...state,artifacts:keys,artifact_details:details,
    knowledge:{settled:prior}},ts);
  assert.equal(e.fu,40);
});
test('decaying artifact values follow the acquisition level',()=>{
  const ctx={memory:{t:{description:'+8番 小局结束时: 番数-1'}},acquired:{}};
  observeArtifacts(ctx,{phase:'shop',level:4,artifacts:['t']});
  assert.equal(attachArtifactDetails(ctx,{level:7,artifacts:['t']}).artifact_details.t.description,'+5番');
});

test('a reached target skips an available remaining hand',()=>{
  const won={...state,score:600,target:500,can_skip:true};
  assert.equal(planHand(won,analysis,{decisionMode:'v3'}).action,'skip');
});

test('native lock, tile categories, head fu and distinct category fan combine',()=>{
  const selected=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',5,4),tile('Suo',5,5)];
  const settled=[tile('Bing',1,21),tile('Bing',2,22),tile('Bing',3,23),tile('Bing',8,24),tile('Bing',8,25)];
  const artifacts=['artifact_golden_lock_name','artifact_kaleidoscope_name','artifact_green_orizulu_name',
    'artifact_zhou_pi_book_name','artifact_xiaolongbao_name','artifact_origami_bear_name'];
  const s={...state,artifacts,knowledge:{settled},artifact_details:{
    artifact_origami_bear_name:{origami_upgraded:true},artifact_xiaolongbao_name:{xiaolongbao_fu:19}}};
  const e=artifactAdjustments(s,selected);
  assert.equal(e.multiplier,9);
  assert.equal(e.fan,15/9);
  assert.equal(e.fu,60+70+19*2);
});

test('origami upgrades only from confirmed selected wan melds',()=>{
  const ctx={acquired:{},memory:{}};
  const key='artifact_origami_bear_name';
  const s={...state,phase:'hand',artifacts:[key]};
  observeArtifacts(ctx,s);
  const plan={action:'play',tiles:[tiles[0],tiles[1],tiles[2],tiles[6],tiles[7]].map(t=>t.id)};
  for(let n=0;n<3;n++)observeArtifactPlay(ctx,s,plan);
  assert.equal(attachArtifactDetails(ctx,s).artifact_details[key].origami_upgraded,false);
  observeArtifactPlay(ctx,s,plan);
  assert.equal(attachArtifactDetails(ctx,s).artifact_details[key].origami_upgraded,true);
});
test('fan additions follow native artifact order and random outcomes',()=>{
  const candidate={score:120,fu:30,fan:4};
  const gold='artifact_golden_lock_name', sweet='artifact_tanghulu_name', dice='artifact_ivory_d3_dice_name';
  const details={[sweet]:{description:'+6番'}};
  const score=artifacts=>predictScore({...state,artifacts,artifact_details:details},candidate,tiles.slice(0,5),{samples:[]});
  assert.equal(score([gold,sweet]).mean,540);
  assert.equal(score([sweet,gold]).mean,900);
  assert.deepEqual(score([dice,sweet]).outcomes,[300,420,540]);
});

test('bicolor checks the selected meld and numbered pair',()=>{
  const selected=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',5,4),tile('Suo',5,5)];
  const e=artifactAdjustments({...state,artifacts:['artifact_bicolor_orizulu_name']},selected);
  assert.equal(e.multiplier,2);
  const same=selected.map(t=>({...t,category:'Wan: 0'}));
  assert.equal(artifactAdjustments({...state,artifacts:['artifact_bicolor_orizulu_name']},same).multiplier,1);
});
test('yaku packs prioritize the observed and learned patterns',()=>{
  const context={knowledge:{learned_yakus:['Base','DuanYao','PingHu'],active_yakus:['DuanYao']},
    samples:[{yakus:['Base','DuanYao','PingHu'],fan:6}],level:5};
  assert.ok(packValue('yakupack_jushu_name',context)>packValue('yakupack_yaojiu_name',context));
  assert.equal(packValue('unknown',context),null);
  const p=planBuildV3({phase:'shop',can_choose:true,money:30,level:5,options:[
    {id:'book:1',kind:'book',key:'yakupack_yaojiu_name',price:0,affordable:true},
    {id:'book:2',kind:'book',key:'yakupack_jushu_name',price:0,affordable:true},
    {id:'leave',kind:'continue'}]},context);
  assert.equal(p.choice_id,'book:2');
});
test('instrument and mirror score newly selected melds and mirrored blocks',()=>{
  const selected=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',5,4),tile('Suo',5,5)];
  const settled=[tile('Bing',2,21),tile('Bing',3,22),tile('Bing',4,23),tile('Bing',8,24),tile('Bing',8,25)];
  const keys=['artifact_erhu_name','artifact_crystal_mirror_name'];
  const s={...state,artifacts:keys,knowledge:{settled},artifact_details:{artifact_erhu_name:{erhu_blocks:1}}};
  const e=artifactAdjustments(s,selected);
  assert.equal(e.fu,60);
  assert.equal(e.fan,12);
  const ctx={acquired:{},memory:{}};
  observeArtifacts(ctx,{...s,phase:'hand'});
  observeArtifactPlay(ctx,s,{action:'play',tiles:selected.map(t=>t.id)});
  assert.equal(attachArtifactDetails(ctx,s).artifact_details.artifact_erhu_name.erhu_blocks,1);
});
test('native block and wind artifacts score the complete permutation',()=>{
  const selected=[tile('Wan',4,1),tile('Wan',5,2),tile('Wan',6,3),tile('Feng',2,4),tile('Feng',2,5)];
  const s={...state,level:2,artifacts:['artifact_peach_wood_sword_name','artifact_wind_vane_name','artifact_sky_book_name']};
  const e=artifactAdjustments(s,selected);
  assert.equal(e.fu,120);assert.equal(e.fan,4);
  const simple=[tile('Wan',1,1),tile('Wan',2,2),tile('Wan',3,3),tile('Suo',9,4),tile('Suo',9,5)];
  const low=artifactAdjustments({...state,artifacts:['artifact_symbol_small_name','artifact_sky_book_name']},simple);
  assert.equal(low.fan,10);
});
test('starting boosts avoid score penalties and prioritize a relic slot',()=>{
  const pick=options=>planFlowV3({phase:'starter_boost',can_choose:true,options:options.map((description,i)=>
    ({id:'boost:'+(i+1),kind:'starter_boost',description}))}).choice_id;
  assert.equal(pick(['获得25，所有关卡的目标得分+20%','获得2种随机可重复使用小道具']), 'boost:2');
  assert.equal(pick(['获得15','获取一个遗物格，失去5']), 'boost:2');
  assert.equal(pick(['获得一个橡皮擦，获得12枚随机腐化牌','获得15']), 'boost:2');
});
test('lead and silver ingots apply per meld and lead maximizes dice',()=>{
  const selected=[tile('Wan',7,1),tile('Wan',8,2),tile('Wan',9,3),tile('Wan',2,4),tile('Wan',2,5)];
  const s={...state,artifacts:['artifact_lead_block_name','artifact_silver_ingot_name','artifact_symbol_big_name','artifact_ivory_d3_dice_name']};
  const e=artifactAdjustments(s,selected);
  assert.equal(e.fu,20);assert.equal(e.fan,14);assert.deepEqual(e.outcomes,[3]);
  const mixed=selected.map((t,i)=>i>=3?{...t,category:'Suo: 1'}:t);
  assert.equal(artifactAdjustments(s,mixed).fan,8);
});
test('pack upgrades use the target pool and favor frequently scored yaku',()=>{
  const context={knowledge:{learned_yakus:['PingHu'],active_yakus:['PingHu']},
    samples:[{yakus:['Base','PingHu'],fan:5}],level:6};
  const pick=planMenu({can_choose:true,phase:'upgrade',level:6,options:[
    {id:'upgrade:1',kind:'upgrade',label:'yakupack_wind_name -> yakupack_qimen_name'},
    {id:'upgrade:2',kind:'upgrade',label:'yakupack_wind_name -> yakupack_forest_name'}]},
    {decisionMode:'v3'},{buildContext:context});
  assert.equal(pick.choice_id,'upgrade:2');
});
test('projected yaku include outside blocks, number ranges and wind triplets',()=>{
  const a=[tile('Wan',1,1),tile('Wan',2,2),tile('Wan',3,3),tile('Feng',2,4),tile('Feng',2,5)];
  const outside=projectedYakus(a,[a.slice(0,3)]);
  assert.ok(outside.includes('QuanDaiYao'));
  const b=[tile('Feng',2,1),tile('Feng',2,2),tile('Feng',2,3),tile('Wan',4,4),tile('Wan',4,5)];
  const wind=projectedYakus(b,[b.slice(0,3)],[],{level:2});
  assert.ok(wind.includes('MenFengKe'));
  assert.ok(!wind.includes('QuanFengKe'));
  const c=[tile('Wan',1,1),tile('Wan',2,2),tile('Wan',3,3),tile('Suo',1,4),tile('Suo',1,5)];
  const low=projectedYakus(c,[c.slice(0,3)]);
  assert.ok(low.includes('QuanXiao') && !low.includes('WuZi'));
});
test('deck selection explores untested decks and restores only confirmed choices',()=>{
  const history=restoreDeckHistory([
    {type:'intent',request_id:'a',state:{phase:'deck_selection'},plan:{choice_id:'new:1:1'}},
    {type:'observed',request_id:'a'},
    {type:'run_finished',result:'defeat',level:12,score:50,target:100},
    {type:'intent',request_id:'b',state:{phase:'deck_selection'},plan:{choice_id:'new:2:1'}}
  ]);
  assert.equal(history.results.length,1);assert.equal(history.activeDeck,null);
  const state={can_choose:true,phase:'deck_selection',options:['new:1:1','new:2:1'].map(id=>({id,kind:'new_run',ascension:0}))};
  assert.equal(planFlowV3(state,{deckResults:history.results}).choice_id,'new:2:1');
});
test('verified native relic scoring and tricolor progression', () => {
  const selected=[tile('Suo',1,1),tile('Suo',1,2),tile('Suo',1,3),tile('Wan',5,4),tile('Wan',5,5)];
  const keys=['artifact_ancient_scripture_name','artifact_leaf_name','artifact_copper_ring_name',
    'artifact_copper_ingot_name','artifact_tricolor_flower_name'];
  const ctx={acquired:{},memory:{}};
  const s={...state,phase:'hand',artifacts:keys,tiles:selected};
  observeArtifacts(ctx,s);
  const e=artifactAdjustments(attachArtifactDetails(ctx,s),selected);
  assert.equal(e.fu,40+16);
  assert.equal(e.fan,4);
  observeArtifactPlay(ctx,s,{action:'play',tiles:selected.map(t=>t.id)});
  const details=attachArtifactDetails(ctx,s).artifact_details;
  assert.equal(details.artifact_tricolor_flower_name.tricolor_level,3);
  assert.equal(details.artifact_tricolor_flower_name.tricolor_bounty,'Wan');
  const next=artifactAdjustments(attachArtifactDetails(ctx,s),selected);
  assert.equal(next.fan,7);
  const sequence=[tile('Suo',1,1),tile('Suo',2,2),tile('Suo',3,3),tile('Wan',5,4),tile('Wan',5,5)];
  const seq=artifactAdjustments({...s,artifacts:keys.slice(0,2)},sequence);
  assert.equal(seq.fu,60);
});

test('native settlement phases and tile effects', () => {
  const selected=[tile('Wan',7,1),tile('Wan',8,2),tile('Wan',9,3),tile('Suo',5,4),tile('Suo',5,5)];
  const candidate={score:120,fu:30,fan:4};
  const gold='artifact_golden_lock_name', symbol='artifact_symbol_big_name';
  const p=predictScore({...state,artifacts:[gold,symbol]},candidate,selected,{samples:[]});
  assert.equal(p.mean,1080);
  const settled=[tile('Wan',1,21),tile('Wan',3,22),tile('Wan',5,23),tile('Suo',5,24),tile('Suo',5,25)];
  const effects=artifactAdjustments({...state,artifacts:['artifact_bank_card_name','artifact_mobius_ring_name'],
    knowledge:{settled}},selected);
  assert.equal(effects.fu,6*12+12);
  const nonTerminal=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',5,4),tile('Suo',5,5)];
  assert.equal(artifactAdjustments({...state,artifacts:['artifact_white_orizulu_name']},nonTerminal).fan,4);
});
test('lock artifacts suppress rare projected yaku', () => {
  const names=['Base','QingYiSe'];
  const normal=createFanEstimator({...state,max_stage:4})(names,4);
  const locked=createFanEstimator({...state,max_stage:4,artifacts:['artifact_golden_lock_name']})(names,4);
  assert.ok(normal>locked);
});

test('jigsaw progression and Fire Axe initialization', () => {
  const high=[tile('Wan',7,1),tile('Wan',8,2),tile('Wan',9,3),tile('Suo',1,4),tile('Suo',1,5)];
  const low=[tile('Wan',1,1),tile('Wan',2,2),tile('Wan',3,3),tile('Suo',1,4),tile('Suo',1,5)];
  const two=[tile('Wan',2,1),tile('Wan',3,2),tile('Wan',4,3),tile('Suo',2,4),tile('Suo',2,5)];
  assert.equal(artifactAdjustments({...state,artifacts:['artifact_jigsaw_19_name']},high).fu,20);
  assert.equal(artifactAdjustments({...state,artifacts:['artifact_jigsaw_12_name']},low).fan,12);
  assert.equal(artifactAdjustments({...state,artifacts:['artifact_jigsaw_3_name']},two).multiplier,2);
  const ctx={acquired:{},memory:{}}, s={...state,phase:'hand',artifacts:['artifact_jigsaw_19_name','artifact_fire_axe_name'],tiles:high};
  observeArtifacts(ctx,s);
  assert.equal(attachArtifactDetails(ctx,s).artifact_details.artifact_fire_axe_name.fire_axe_fan,5);
  observeArtifactPlay(ctx,s,{action:'play',tiles:high.map(t=>t.id)});
  assert.equal(attachArtifactDetails(ctx,s).artifact_details.artifact_jigsaw_19_name.jigsaw_level,2);
});

test('normal plays contain one meld or kong and a new pair', () => {
  const kong=[tile('Wan',7,1),tile('Wan',7,2),tile('Wan',7,3),tile('Wan',7,4)];
  const pair=[tile('Suo',2,5),tile('Suo',2,6)];
  const sequence=[tile('Bing',1,7),tile('Bing',2,8),tile('Bing',3,9)];
  assert.equal(selectedLayouts([...kong,...pair]).length,1);
  assert.equal(selectedLayouts([...sequence,...sequence.map((t,i)=>({...t,id:'other'+i}))]).length,0);
  const old=splitSettled([...kong,...sequence,...pair]);
  assert.equal(old.valid,true);
  assert.deepEqual(old.blocks.map(b=>b.length),[4,3]);
  const s={...state,artifacts:['artifact_lead_block_name','artifact_ancient_scripture_name']};
  const e=artifactAdjustments(s,[...kong,...pair]);
  assert.equal(e.fu,20+40);
});

test('queued discard rewards are not mistaken for zero refill', () => {
  const before={...state,discards:4}, after={...before,stage:1,score:200};
  const e=evaluatePlay(before,{action:'play',predicted_score:200},after);
  assert.equal(e.discard_gain,null);
  assert.equal(transitionEstimate(state,[{boss:'',artifacts:'',stage:0,discard_gain:0,target_ratio:1}]).discardGain,5);
});
