import test from 'node:test';
import assert from 'node:assert/strict';
import { ScoreModel, scoreObservation } from '../score-model.mjs';
import { planRound } from '../round-search.mjs';
import { artifactValue, planBuild, rememberArtifacts } from '../build-policy.mjs';
import { summarizeRuns, extractSamples, wilson, policyId, calibrationReport, makeGrid } from '../evaluate.mjs';
import { planHand, planMenu, policyOf } from '../strategy.mjs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const before={level:2,stage:0,max_stage:4,score:0,target:1000,artifacts:['a','b'],boss:''};
const play={action:'play',estimated_base_score:100,fu:10,fan:10,yakus:['PingHu']};
const after={...before,stage:1,score:300};
test('calibration uses confirmed same-level plays and preserves artifact order',() => {
  const s=scoreObservation(before,play,after);
  assert.equal(s.ratio,3);
  assert.equal(s.artifacts,'a|b');
  assert.equal(scoreObservation(before,play,{...after,level:3}),null);
  assert.equal(scoreObservation(before,play,{...after,stage:0}),null);
  assert.equal(scoreObservation(before,{...play,action:'discard'},after),null);
  const model=new ScoreModel(Array(20).fill(s));
  const p=model.predict(before,{score:100,yakus:['PingHu']});
  assert.ok(p.low<=p.mean && p.mean<=p.high);
  assert.ok(p.mean>250 && p.mean<350);
  assert.equal(model.observe(before,play,after).ratio,3);
  assert.equal(new ScoreModel().predict(before,{score:0}).confidence,'none');
});

const tiles=[1,1,2,3,4,5,6].map((order,i)=>({id:(i+1)+':'+(i+1),category:'Wan: 0',order,base_fu:6}));
const state={...before,session:'a',revision:1,can_act:true,stage:0,max_stage:1,discards:3,tiles,
  knowledge:{deck_counts:[{category:'Wan: 0',order:1,unseen:2}]}};
const analysis={session:'a',revision:1,status:'done',candidates:[
  {tiles:tiles.slice(1,6).map(t=>t.id),score:10,fu:30,fan:1/3,yakus:['PingHu']}]};
test('round search compares a legal play with drawing and returns only valid actions',() => {
  const model={predict:(_,c)=>{const n=(c.tiles || []).some(id=>id.startsWith('sim')) ? 100 : 10;
    return {mean:n,low:n,high:n};}};
  const a=planRound({...state,target:80},analysis,{model,trials:8,minGain:0});
  assert.equal(a.action,'discard');
  assert.ok(tiles.some(t=>t.id===a.tile_id));
  assert.equal(a.planning.trials,8);
  assert.deepEqual(a,planRound({...state,target:80},analysis,{model,trials:8,minGain:0}));
  assert.equal(planRound(state,{...analysis,revision:2}),null);
  assert.equal(planRound({...state,knowledge:null},analysis),null);
  assert.equal(planHand(state,analysis,{decisionMode:'legacy'}).action,'play');
});
test('search respects native candidates, target and skip availability',() => {
  const p=planRound({...state,discards:0,target:1},analysis,{trials:4});
  assert.equal(p.action,'play');
  assert.ok(p.tiles.every(id=>tiles.some(t=>t.id===id)));
  assert.equal(planRound({...state,can_act:false},analysis),null);
  assert.throws(()=>policyOf({rolloutTrials:0}));
  assert.throws(()=>policyOf({rolloutMinGain:2}));
});
const shop={phase:'shop',can_choose:true,can_inventory:true,money:20,level:4,tiles,
  inventory:{artifacts:[{key:'old',index:1,price:3,can_sell:true}]},
  options:[{id:'buy:1',kind:'artifact',key:'new',description:'Fan x2 when triplet',rarity:'RARE',
    affordable:true,price:8,enabled:false,has_space:false,can_obtain:true},{id:'leave',kind:'continue'}]};
test('build policy uses synergy and only sells a known replaceable artifact once',() => {
  const memory={old:{description:'Gain 1 money',rarity:'COMMON'}};
  rememberArtifacts(shop,memory);
  assert.ok(artifactValue(shop.options[0],shop,memory).tags.includes('multiply'));
  const opts={memory,artifactWeights:{old:1,new:8},moneyReserve:3};
  assert.equal(planBuild(shop,opts).inventory_action,'sell_artifact');
  assert.equal(planBuild(shop,{...opts,sales:1}).choice_id,'leave');
  assert.equal(planBuild(shop,{...opts,memory:{}}).choice_id,'leave');
  assert.equal(planBuild({...shop,options:[{...shop.options[0],can_obtain:false},shop.options[1]]},opts).choice_id,'leave');
  const open={...shop,options:[{...shop.options[0],enabled:true,has_space:true},shop.options[1]]};
  assert.equal(planMenu(open,{artifactWeights:{new:8}},{buildContext:{memory}}).choice_id,'buy:1');
});
test('offline evaluation counts finished runs, ignores incomplete and extracts samples',async() => {
  const journal=[{type:'start',policy:{decisionMode:'win'}},{type:'intent',request_id:'x',state:before,plan:play},
    {type:'observed',request_id:'x',state:after},{type:'run_finished',result:'defeat',level:2,strategy:'win'},
    {type:'run_finished',result:'victory',level:8,strategy:'win'}];
  assert.equal(extractSamples(journal).length,1);
  const r=summarizeRuns([journal,[{type:'start'}]]);
  assert.equal(r.incomplete_journals,1);
  assert.equal(r.groups[0].win_rate,.5);
  assert.ok(wilson(1,2)[0]<.5 && wilson(1,2)[1]>.5);
  assert.equal(policyId({b:2,a:1},'win'),policyId({a:1,b:2},'win'));
  assert.equal(calibrationReport(extractSamples(journal)).observations,1);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aotenjo-grid-'));
  try { assert.equal((await makeGrid(dir)).length,12); await assert.rejects(()=>makeGrid(dir)); }
  finally { await fs.rm(dir,{recursive:true,force:true}); }
});


test('native skip is evaluated only when available and legacy tuning remains respected',() => {
  const p=planRound({...state,max_stage:2,can_skip:true,skip_discard_reward:10},analysis,{trials:4});
  assert.ok(p.planning.alternatives.some(a=>a.action==='skip'));
  const old=planHand(state,analysis,{preferredYakus:{PingHu:20}});
  assert.equal(old.action,'play');
  assert.equal(old.planning,undefined);
});

test('only a confirmed spent discard may be resynced after a native exception', async () => {
  const { recoverAppliedDiscard } = await import('../auto.mjs');
  const before = { session:'s', level:4, target:1800, stage:0, score:0, discards:10,tiles:[{id:'1:88'},{id:'2:-89'}] };
  const plan={action:'discard',tile_id:'1:88'};
  const read=async()=>({request_id:'req',ok:false,error:{code:'ACTION_UNCERTAIN'}}),pause=async()=>{};
  const pending = { ...before, revision:589, phase:'unconfirmed', discards:9,play_selection_mode:true,
    tiles:[{id:'1:-89'},{id:'2:45'}],
    last_action:{id:'req',status:'unconfirmed'} };
  const after = { ...pending, phase:'hand', can_act:true, last_action:{id:'sync',status:'resynced'} };
  const calls=[];
  const transport=async (op,args) => { calls.push([op,args]);
    if(op==='resync')return {accepted:true};
    return {state:calls.some(x=>x[0]==='resync') ? after : pending}; };
  assert.deepEqual(await recoverAppliedDiscard(before,plan,'req',{transport,read,pause}),after);
  assert.deepEqual(calls.map(x=>x[0]),['state','state','resync','state']);
  assert.deepEqual(calls[2][1],{session:'s',revision:589});
  let resyncs=0;
  const changed=async op=>{if(op==='resync')resyncs++;return {state:{...pending,discards:10}};};
  assert.equal(await recoverAppliedDiscard(before,plan,'req',{transport:changed,read,pause}),null);
  for(const delta of [{tiles:before.tiles},{tiles:[{id:'1:12'},{id:'2:13'}]},
      {play_selection_mode:false},{session:'new'},{score:10},{last_action:{id:'wrong'}}]) {
    const check=async op=>{if(op==='resync')resyncs++;return {state:{...pending,...delta}};};
    assert.equal(await recoverAppliedDiscard(before,plan,'req',{transport:check,read,pause}),null);
  }
  let revision=589;
  const moving=async op=>{if(op==='resync')resyncs++;return {state:{...pending,revision:++revision}};};
  assert.equal(await recoverAppliedDiscard(before,plan,'req',{transport:moving,read,pause}),null);
  for(const receipt of [null,{ok:true,accepted:true,request_id:'wrong'},{request_id:'req',ok:false,error:{code:'NO_DISCARDS'}}])
    assert.equal(await recoverAppliedDiscard(before,plan,'req',{transport,read:async()=>receipt,pause}),null);
  assert.equal(resyncs,0);
  assert.equal(await recoverAppliedDiscard(before,{action:'play'},'req',{transport:changed}),null);
  assert.equal(await recoverAppliedDiscard(before,{action:'discard'},'req',{transport:changed,stopped:()=>true}),null);
});
