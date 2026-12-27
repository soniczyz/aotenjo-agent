import test from 'node:test';
import assert from 'node:assert/strict';
import {planMenu} from '../strategy.mjs';
import {planEventV4,planModifyV4} from '../events-v4.mjs';
import {reserveFor,currentSamples} from '../context-v4.mjs';
import {planBuildV3,planGadgetV3,artifactMarginalValue} from '../build-v3.mjs';
import {resetAttempt,addAttemptSample,observeConfirmedDecision} from '../gains-v4.mjs';
import {bossRiskFor,bossPlayTarget} from '../boss-risk-v3.mjs';
const policy={decisionMode:'v3',moneyReserve:3};
const knowledge={deck_counts:[{category:'Wan: 0',order:2,total:8},{category:'Wan: 0',order:3,total:8},
  {category:'Wan: 0',order:4,total:8},{category:'Bing: 2',order:9,total:2}],learned_yakus:['Base','PingHu'],deck_debuffs:2};
const route=(id,destination_type,variant_type)=>({id,kind:'path',destination_type,variant_type});
const state={session:'a',level:9,phase:'path',can_choose:true,money:30,knowledge,artifacts:[],inventory:{gadget_free_slots:2}};
const leave={id:'leave',kind:'continue'};
const tile=(id,order,properties={},category='Wan: 0')=>({id,kind:'shop_tile',category,order,properties,base_fu:6,enabled:true,selected:false});
const plus=n=>({material:{key:'test_material',description:'计分时+'+n+'符',debuff:false}});
test('free usable gadget route beats an ordinary addition, independently of screen side',()=>{
 for(const ids of [['left','right'],['right','left']]){
  const s={...state,options:[route(ids[0],'TileAddShopDestination'),route(ids[1],'GadgetsShopDestination','Unguarded')]};
  const p=planMenu(s,policy);assert.equal(p.choice_id,ids[1]);assert.equal(p.event_evaluation.kind,'route');
 }
});
test('route uses inventory capacity and all disclosed nodes',()=>{
 const s={...state,inventory:{gadget_free_slots:0},options:[route('left','GadgetsShopDestination','Unguarded'),route('right','TileDeleteShopDestination','Purifying')]};
 assert.equal(planMenu(s,policy).choice_id,'right');
 const full={...state,options:[{...route('left','WastelandDestination'),destinations:[route('a','WastelandDestination'),route('b','GadgetsShopDestination','Unguarded')]},route('right','TileAddShopDestination')]};
 assert.equal(planMenu(full,policy).choice_id,'left');
});
test('buy a supported free gadget and honor native acquisition rejection',()=>{
 const g={id:'gadget:1',kind:'gadget',key:'whisk',price:0,affordable:true,can_obtain:true};
 const s={...state,phase:'gadget_shop',options:[g,leave]};
 assert.equal(planMenu(s,policy).choice_id,g.id);
 assert.equal(planMenu({...s,options:[{...g,can_obtain:false},leave]},policy).choice_id,'leave');
 assert.equal(planMenu({...s,options:[{...g,key:'unknown'},leave]},policy).choice_id,'leave');
});
test('enhancement target selection preserves a stronger existing tile',()=>{
 const pack={id:'pack:1',kind:'modify_pack',blueprint:plus(40),price:0,affordable:true,required_count:1,enabled:false};
 const a=tile('tile:1',2),b=tile('tile:2',3,plus(80));
 const s={...state,phase:'tile_modify',options:[a,b,pack,leave]};
 assert.equal(planMenu(s,policy).choice_id,a.id);
 assert.equal(planMenu({...s,options:[{...a,selected:true},b,{...pack,enabled:true},leave]},policy).choice_id,pack.id);
});
test('fractured enhancement drawback and unknown effects can justify leaving',()=>{
 const pack={id:'pack:1',kind:'modify_pack',blueprint:plus(1),price:0,affordable:true,required_count:1};
 const s={...state,phase:'tile_modify',event:{variant_type:'Fissuring'},options:[tile('tile:1',2),pack,leave]};
 assert.equal(planMenu(s,policy).choice_id,'leave');
 assert.equal(planMenu({...s,event:null,options:[tile('tile:1',2),{...pack,blueprint:{material:{key:'unidentified'}}},leave]},policy).choice_id,'leave');
});
test('aligned visible addition can be bought while incomplete previews are rejected',()=>{
 const a={id:'add:1',kind:'tile_add',affordable:true,price:0,tiles:[tile('a',2),tile('b',3),tile('c',4)]};
 const s={...state,phase:'tile_add',options:[a,leave]};assert.equal(planMenu(s,policy).choice_id,a.id);
 assert.equal(planMenu({...s,options:[{...a,tiles:[{unavailable:true}]},leave]},policy).choice_id,'leave');
});
test('whisk uses a confirmed debuff and a native eligible settled target',()=>{
 const s={can_act:true,can_inventory:true,tiles:[tile('1:1',2)],settled_tiles:[{...tile('s1:1',3),debuffed:true}],
  inventory:{gadgets:[{index:1,key:'whisk',can_use:true,uses:1,max_targets:1,targets:['s1:1']}]}};
 assert.equal(planGadgetV3(s).target,'s1:1');
 assert.equal(planGadgetV3({...s,settled_tiles:[{...s.settled_tiles[0],debuffed:false}]}),null);
});
test('attempt statistics exclude previous runs and are restored by samples',()=>{
 const c={samples:[{yakus:['QingYiSe'],fan:100}],attemptSamples:[]};assert.deepEqual(currentSamples(c),[]);
 addAttemptSample(c,{yakus:['PingHu'],fan:5});assert.equal(currentSamples(c).length,1);
 resetAttempt(c);assert.equal(currentSamples(c).length,0);assert.deepEqual(c.attemptExamples,[]);
});
test('confirmed event journal records resources without claiming an unobserved score benefit',()=>{
 const c={},b={...state,phase:'gadget_shop',options:[],inventory:{gadgets:[]}};
 const a={...b,inventory:{gadgets:[{key:'whisk',uses:3}]}};
 const o=observeConfirmedDecision(c,b,{action:'choose',choice_id:'gadget:1'},a,'request');
 assert.equal(o.actual.gadget_inventory_changed,true);assert.equal(o.actual.money_delta,0);
 assert.equal(observeConfirmedDecision(c,b,{action:'choose'}, {...a,session:'b'},'request'),null);
});
test('native Lossless disclosure predicts first-hand target growth before observation',()=>{
 const ts=[tile('a',2),tile('b',3),tile('c',4),tile('d',9),tile('e',9)];
 const s={...state,level:16,boss:'Lossless',boss_rules:{inherited:['Straightless','Unyielding','Sightless'],harder:false}};
 const risk=bossRiskFor(s);assert.equal(risk.unyielding,true);assert.equal(risk.straightless,true);
 assert.ok(Math.abs(bossPlayTarget(risk,ts,[],['Base']).ratio-1.1**4)<1e-10);
 assert.equal(bossRiskFor({...s,boss_rules:{...s.boss_rules,harder:true}}).straightless,false);
});
test('Unwashed counts the selected block without relying on selection order',()=>{
 const ts=[tile('a',9),tile('b',2),tile('c',9),tile('d',3),tile('e',4)];
 const prior=[tile('u',5),tile('v',6),tile('w',7),tile('x',1),tile('y',1)];
 const risk=bossRiskFor({...state,boss:'Unwashed'});
 assert.ok(Math.abs(bossPlayTarget(risk,ts,prior).ratio-1.2)<1e-10);
});
test('Greedless target follows accumulated debt and per-tile cost',()=>{
 const risk=bossRiskFor({...state,level:16,boss:'Greedless',money:6});
 const first=bossPlayTarget(risk,[tile('a',2),tile('b',3),tile('c',4),tile('d',9),tile('e',9)]);
 assert.equal(first.risk.money,-4);assert.ok(Math.abs(first.ratio-1.2)<1e-10);
 const second=bossPlayTarget(first.risk,[tile('a',2)]);assert.ok(Math.abs(second.ratio-1.3/1.2)<1e-10);
});
test('endgame funds can buy a useful offer below the early-game reserve',()=>{
 const offer={id:'buy:1',kind:'artifact',key:'artifact_kaleidoscope_name',price:3,affordable:true,enabled:true};
 const s={...state,phase:'shop',money:3,options:[offer,leave]};
 assert.equal(planBuildV3({...s,level:2}, {moneyReserve:3}).choice_id,'leave');
 assert.equal(planBuildV3({...s,level:16}, {moneyReserve:3}).choice_id,offer.id);
 assert.equal(reserveFor({level:16},3),0);
});
import {planRoundV3} from '../planner-v3.mjs';
import {evaluatePlay} from '../ledger-v3.mjs';
test('final play prefers clearing the post-play target over a larger raw score',()=>{
 const a=[tile('a',1),tile('b',2),tile('c',3),tile('d',5),tile('e',5)];
 const b=[tile('f',6),tile('g',7),tile('h',8),tile('i',9),tile('j',9)];
 const s={session:'a',revision:1,can_act:true,phase:'hand',boss:'Straightless',level:12,score:0,target:100,stage:3,max_stage:4,discards:0,
  tiles:[...a,...b],artifacts:[],knowledge:{settled:[],deck_counts:[{category:'Wan: 0',order:2,unseen:2}],learned_yakus:['Base']}};
 const analysis={status:'done',session:'a',revision:1,candidates:[{tiles:a.map(t=>t.id),score:105,fu:15,fan:7,yakus:['Base']},
  {tiles:b.map(t=>t.id),score:108,fu:18,fan:6,yakus:['Base']}]};
 const memory={key:'a:12:Straightless',seen:[1,2,3,5,6,7,8],seenYakus:[]};
 const p=planRoundV3(s,analysis,{model:{samples:[]},bossMemory:memory,trials:8});
 assert.equal(p.action,'play');assert.deepEqual(p.tiles,a.map(t=>t.id));assert.equal(p.target_prediction.after,100);
 const e=evaluatePlay(s,p,{...s,stage:4,score:105});assert.equal(e.target_prediction_error,0);
});
test('free removal event selects weak categories and preserves scoring tiles',()=>{
 const a=tile('tile:a',2,plus(80)),b=tile('tile:b',9,{},'Bing: 2');
 const s={...state,phase:'tile_delete',required_count:1,event:{variant_type:'Purifying'},options:[a,b,leave]};
 assert.equal(planMenu(s,policy).choice_id,b.id);
 const confirm={id:'delete',enabled:true,price:0};
 assert.equal(planMenu({...s,options:[a,{...b,selected:true},confirm,leave]},policy).choice_id,'delete');
});
test('combined artifact scoring recognizes an inactive multiplier',()=>{
 const ts=[tile('a',1),tile('b',2),tile('c',3),tile('d',5),tile('e',5)];
 const s={...state,phase:'shop',knowledge:{...knowledge,settled:[]},artifacts:[]};
 const c={attemptExamples:[{state:s,tiles:ts,candidate:{fu:30,fan:5,yakus:['Base']}}]};
 assert.equal(artifactMarginalValue('artifact_kaleidoscope_name',s,c).value,0);
});
test('current-attempt relic valuation retains dynamic state without modifying live context',()=>{
 const key='artifact_origami_bear_name',ts=[tile('a',1),tile('b',2),tile('c',3),tile('d',5),tile('e',5)];
 const s={...state,artifacts:[key],knowledge:{...knowledge,settled:[]}};
 const c={acquired:{[key]:2},origamiWanMelds:4,attemptExamples:[{state:s,tiles:ts,candidate:{fu:30,fan:5,yakus:['Base']}}]};
 const before=JSON.stringify(c);
 assert.ok(artifactMarginalValue('artifact_zhou_pi_book_name',s,c).value>0);
 assert.equal(JSON.stringify(c),before);
});
test('event journal retains enhancement properties and native confirmation requirements',async()=>{
 const {stateSummary}=await import('../journal.mjs');
 const s={...state,phase:'tile_modify',required_count:2,event:{variant_type:'Fissuring'},boss_rules:{inherited:['Straightless']}};
 const log=stateSummary(s);assert.equal(log.required_count,2);assert.equal(log.event.variant_type,'Fissuring');
 assert.equal(log.inventory.gadget_free_slots,2);assert.equal(log.boss_rules.inherited[0],'Straightless');
});
