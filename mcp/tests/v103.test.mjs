import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {predictScore,projectedYakus} from '../catalog-v3.mjs';
import {prepareV5} from '../state-v5.mjs';
import {planRoundV5,gadgetScenarios} from '../planner-v5.mjs';
import {validGadgetTarget} from '../client.mjs';
import {waitTransientReady} from '../auto.mjs';
import {chineseAction} from '../log-zh-v103.mjs';
import {retainedLoss} from '../tiles-v5.mjs';
import {adviseMenu} from '../advisor-v103.mjs';
import {observeConfirmedDecision,resetAttempt} from '../gains-v4.mjs';
import {economy} from '../shop-v5.mjs';
import {chapterThreat} from '../chapter-v103.mjs';
import {buildMarginalV103} from '../build-v3.mjs';
const hasHistoricalFixtures = [[4,101],[15,317],[3,82]].every(([n,s])=>existsSync(new URL('./fixtures/v103/game'+n+'-step'+s+'.json',import.meta.url)));
const fixture=(n,step)=>JSON.parse(readFileSync(new URL(`./fixtures/v103/game${n}-step${step}.json`,import.meta.url)));
test('historical false secure game 4 step 101 counts real crutch blocks, not pair plus sequence copies',{skip: !hasHistoricalFixtures && 'Historical game logs are not distributed'},()=>{
  const f=fixture(4,101),s=prepareV5(f.state),tiles=f.candidate.tiles.map(id=>s.tiles.find(t=>t.id===id));
  const p=predictScore(s,f.candidate,tiles);
  assert.ok(Math.abs(p.mean-f.actual)<1,JSON.stringify({expected:f.actual,actual:p.mean}));
  assert.equal(p.effects.detail.find(x=>x.key==='artifact_wooden_crutch_name').count,0);
  assert.ok(s.score+(p.safe_low??0)<s.target);
  const plan=planRoundV5(s,{status:'done',session:s.session,revision:s.revision,candidates:f.candidates},{trials:4});
  assert.notEqual(plan.planning.mode,'secure');
  assert.ok(plan.planning.alternatives.some(x=>x.action==='discard'));
});
test('historical final hand game 15 step 317 cannot bank unknown dart and agate while 12 discards remain',{skip: !hasHistoricalFixtures && 'Historical game logs are not distributed'},()=>{
  const f=fixture(15,317),s=prepareV5(f.state),tiles=f.candidate.tiles.map(id=>s.tiles.find(t=>t.id===id));
  const p=predictScore(s,f.candidate,tiles);
  assert.equal(p.safe_low,null);
  assert.ok(p.effects.unknown.includes('artifact_dart_name'));
  const plan=planRoundV5(s,{status:'done',session:s.session,revision:s.revision,candidates:f.candidates},{trials:4});
  assert.notEqual(plan.planning.mode,'secure');
  assert.ok(plan.planning.alternatives.some(x=>x.action==='discard'));
});
test('travel bag filters score effects per source position and keeps artifact identity for synergies',{skip: !hasHistoricalFixtures && 'Historical game logs are not distributed'},()=>{
  const f=fixture(3,82),s=prepareV5(f.state),tiles=f.candidate.tiles.map(id=>s.tiles.find(t=>t.id===id));
  const p=predictScore(s,f.candidate,tiles);
  assert.ok(Math.abs(p.mean-f.actual)<1,JSON.stringify({expected:f.actual,actual:p.mean}));
  assert.ok(p.effects.events.slice(0,3).every(e=>e.suppressed));
  assert.equal(s.artifacts.length,f.state.artifacts.length);
});
test('native suppression changes only direct score and distinguishes duplicate item positions',()=>{
  const artifacts=['artifact_orizulu_name','artifact_orizulu_name'];
  const tiles=[1,2,3,7,7].map((order,id)=>({category:'Wan',order,base_fu:6,id:String(id)}));
  const s={artifacts,level:1,v5:true,knowledge:{settled:[]},inventory:{artifacts:[
    {key:artifacts[0],index:1,suppressed:true},{key:artifacts[1],index:2,suppressed:false}]}};
  const p=predictScore(s,{score:150,fu:30,fan:5,yakus:['Base']},tiles);
  assert.equal(p.structural,240);
  assert.equal(p.effects.events[0].suppressed,true);
  assert.equal(p.effects.events[1].suppressed,false);
});
test('independent kong, mirrored runs, repeated triplets, four shifted runs and full-hand no-yaku cases',()=>{
  const b=(category,...orders)=>orders.map(order=>({category,order}));
  const ys=(blocks,pair)=>projectedYakus([...blocks.flat(),...pair],blocks,[],{max_stage:blocks.length});
  assert.ok(ys([b('Wan',1,1,1,1),b('Suo',9,9,9,9)],b('Jian',5,5)).includes('ShuangGang'));
  assert.ok(ys([b('Wan',1,2,3),b('Suo',1,2,3),b('Wan',4,5,6),b('Suo',4,5,6)],b('Jian',6,6)).includes('JingTongShun'));
  assert.ok(ys([b('Bing',1,2,3),b('Bing',3,4,5),b('Bing',5,6,7),b('Bing',7,8,9)],b('Feng',2,2)).includes('YiSeSiBuGao'));
  const copies=ys([b('Suo',5,5,5),b('Suo',5,5,5)],b('Jian',5,5));
  assert.ok(copies.includes('DuoGuiYi')&&copies.includes('YiSeShuangTongKe'));
  assert.ok(!copies.includes('ShuangKe')&&!copies.includes('WuGuiYi'));
});
test('chapter start uses the disclosed triple target and prepares three rounds ahead',()=>{
  const s={level:13,base_target:56250,money:30,phase:'shop',boss_preview:{name:'Undefeatable',inherited:['Undefeatable'],
    visible:true,level:16,source:'generated_current_chapter'}};
  const ctx={attemptExamples:[{total:90000,state:{level:12,stage:3,max_stage:4},actual:30000}]};
  const e=economy(s,ctx);
  assert.equal(e.chapter.stress,675000);assert.equal(e.chapter.announced,true);
  assert.equal(e.prepare,true);assert.equal(e.chapter.lead,3);
  assert.equal(chapterThreat({...s,boss_preview:{...s.boss_preview,level:12}}),null);
  assert.equal(chapterThreat({...s,boss_preview:{...s.boss_preview,harder:true}}),null);
});
test('agate count includes all copies but only active copies emit fan, encyclopedia needs native count',()=>{
  const ts=[1,2,3,7,7].map((order,id)=>({category:'Wan',order,base_fu:6,id:String(id),
    property_keys:id<2?{material:'agate_material'}:{}}));
  const c={score:150,fu:30,fan:5,yakus:['Base']},s={v5:true,level:1,artifacts:[],knowledge:{settled:[]}};
  assert.equal(predictScore(s,c,ts).structural,30*(5+12));
  ts[0].property_keys.mask='suppressed_mask';
  assert.equal(predictScore(s,c,ts).structural,24*(5+6));
  const key='artifact_big_encyclopedia_name';
  const withBook={...s,artifacts:[key],inventory:{artifacts:[{key,index:1,non_native_yaku_count:7}]}};
  assert.equal(predictScore(withBook,c,ts.map(t=>({...t,property_keys:{}}))).structural,360);
});
test('dart changes subsequent bicolor effects without rewriting native raw fan',()=>{
  const ts=[1,2,3,7,7].map((order,id)=>({category:id<3?'Wan':'Suo',order,base_fu:6,id:String(id)}));
  const key='artifact_dart_name',s={v5:true,level:1,artifacts:[key,'artifact_bicolor_orizulu_name'],
    knowledge:{settled:[]},inventory:{artifacts:[{key,index:1,target_suit:'Suo'}]}};
  const p=predictScore(s,{score:150,fu:30,fan:5,yakus:['Base']},ts);
  assert.equal(p.structural,150);assert.equal(p.pre_scoring.dart,'Suo');
  assert.ok(!p.effects.unknown.includes(key));assert.equal(ts[0].category,'Wan');
});
test('build comparison reoptimizes legal shapes and prices a visible two-artifact combination',()=>{
  const ts=[...['Wan','Bing'].flatMap(category=>[1,2,3,7,7].map(order=>({category,order,base_fu:6})))].map((t,i)=>({...t,id:String(i)}));
  const state={phase:'shop',level:9,artifacts:[],inventory:{artifacts:[]},knowledge:{settled:[],learned_yakus:['Base','PingHu','QingYiSe']}};
  const e={state:{...state,phase:'hand',tiles:ts},tiles:ts.slice(0,5),candidate:{fu:30,fan:5,score:150,yakus:['Base']}};
  const x=buildMarginalV103(['artifact_gold_ingot_name','artifact_copper_ingot_name'],state,{attemptExamples:[e],acquired:{},memory:{}});
  assert.ok(x?.reoptimized);assert.equal(x.examples,1);assert.ok(x.value>0);
  assert.ok(x.rows[0].after>x.rows[0].before);
});
test('new gadget scenarios preserve physical fu, enumerate ink randomness, legal melds and pair exchanges',()=>{
  const tiles=[1,2,3,7,7].map((order,id)=>({category:'Wan',order,base_fu:42,id:String(id)}));
  const s={can_act:true,can_inventory:true,tiles,settled:[{category:'Suo',order:9,base_fu:9},{category:'Suo',order:9,base_fu:9}],
    inventory:{gadgets:[]}};
  const choices=(key,max_targets)=>gadgetScenarios({...s,inventory:{gadgets:[{key,index:1,can_use:true,uses:1,max_targets,targets:tiles.map(t=>t.id)}]}});
  const ink=choices('ink_brush',1);assert.equal(ink[0].children.length,3);
  assert.deepEqual(ink[0].children.map(c=>c.tiles[0].order),[5,6,7]);
  assert.ok(ink[0].children.every(c=>c.tiles[0].base_fu===42));
  assert.equal(choices('mini_brush',1).length,10);
  const brush=choices('magic_brush_suo',4);assert.ok(brush.length>0);
  assert.equal(brush[0].id.split(',').length,3);assert.equal(brush[0].child.tiles[0].category,'Suo');
  const swap=choices('whistle',2);assert.equal(swap.length,1);
  assert.equal(swap[0].child.settled.at(-1).order,7);
  assert.equal(swap[0].child.tiles.filter(t=>t.category==='Suo').length,2);
  assert.ok(validGadgetTarget('1:-42|Wan'));assert.ok(validGadgetTarget('1:-42,s2:17'));
  assert.equal(validGadgetTarget('1:-42,s2:17|Wan'),false);
  assert.equal(validGadgetTarget('1:-42|Dragon'),false);
});
test('transient unsupported views recover with state reads only, unconfirmed actions and new sessions stop',async()=>{
  const before={session:'s',phase:'unsupported_event'},calls=[];
  const ready={...before,phase:'hand',can_act:true};let n=0;
  assert.equal(await waitTransientReady(before,{pause:async()=>{},transport:async op=>{
    calls.push(op);return {state:++n<3?before:ready};}}),ready);
  assert.ok(calls.every(op=>op==='state'));
  for(const s of [{...ready,session:'other'},{...ready,phase:'unconfirmed'}])
    assert.equal(await waitTransientReady(before,{pause:async()=>{},transport:async()=>({state:s})}),null);
});
test('Chinese audit includes between-round purchases, native preview and observed deltas',()=>{
  const s={phase:'shop',level:13,money:20,tiles:[],options:[{id:'buy:1',kind:'artifact',key:'artifact_gold_ingot_name',label:'金锭',price:6}],
    boss_preview:{name:'Undefeatable',level:16,inherited:['Undefeatable']}};
  const out=chineseAction({before:s,after:{...s,money:14},plan:{action:'choose',choice_id:'buy:1',reason:'Choose a native legal play by simulated round clearance.'},requestId:'request',step:1});
  assert.equal(out.阶段,'遗物商店');assert.equal(out.章底首领.名称,'无敌');
  assert.equal(out.之后.资金,14);assert.ok(!/[A-Za-z]/.test(out.理由));
});
test('new suit suppression is visible before choosing a first meld and critical search retains full allocation',{skip: !hasHistoricalFixtures && 'Historical game logs are not distributed'},()=>{
  const block=[4,5,6].map(order=>({category:'Suo',order,base_fu:7}));
  const s={level:16,stage:0,max_stage:4,boss:'Lossless',boss_rules:{inherited:['Uncomplete']},knowledge:{settled:[]}};
  const loss=retainedLoss(s,block,[]);assert.equal(loss.fu,21);assert.equal(loss.first_suit_suppression,true);
  const f=fixture(15,317),state=prepareV5(f.state);
  const p=planRoundV5(state,{status:'done',session:state.session,revision:state.revision,candidates:f.candidates},{trials:8});
  assert.equal(p.planning.search_allocation.critical,true);
  assert.equal(p.planning.search_allocation.allocated,8);
  assert.equal(p.planning.search_allocation.branch_stages,2);
});
test('duplicate artifact sale retains the verified replacement plan for the one sold instance',()=>{
  const ctx={};resetAttempt(ctx);
  const before={session:'s',phase:'shop',level:5,artifacts:['same','same']},after={...before,artifacts:['same']};
  observeConfirmedDecision(ctx,before,{action:'inventory',inventory_action:'sell_artifact',build:{sold:'same',replacement:'new'}},after,'id');
  assert.equal(ctx.replacement.key,'new');
});
test('optional advisor accepts only locally scored legal choices, caps calls and falls back on timeout',async()=>{
  const state={can_choose:true,phase:'shop',options:[{id:'a'},{id:'b'},{id:'c',affordable:false}]};
  const plan={action:'choose',choice_id:'a',build:{alternatives:[{id:'a',net:.5},{id:'b',net:.499},{id:'c',net:9}]}};
  const budget={calls:0};
  assert.equal(await adviseMenu(state,plan),plan);
  const b=await adviseMenu(state,plan,{budget,adapter:async()=>({choice_id:'b'})});assert.equal(b.choice_id,'b');
  const c=await adviseMenu(state,plan,{budget,adapter:async()=>({choice_id:'c'})});assert.equal(c.choice_id,'a');
  const timeout=await adviseMenu(state,plan,{budget,adapter:async()=>new Promise(()=>{}),timeoutMs:1});
  assert.equal(timeout.choice_id,'a');assert.equal(timeout.advisor_evaluation.status,'fallback');
  budget.calls=4;assert.equal(await adviseMenu(state,plan,{budget,adapter:async()=>{throw Error('不应调用');}}),plan);
});
