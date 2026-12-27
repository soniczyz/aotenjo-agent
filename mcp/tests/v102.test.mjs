import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {rankRoundV5,planRoundV5,gadgetScenarios} from '../planner-v5.mjs';
test('one rice use can create a finishing meld, no inventory action if disallowed or already secure',()=>{
  const tiles=[1,2,4,7,7].map((order,i)=>({category:'Wan',order,base_fu:6,id:String(i)}));
  const g={key:'rice',max_targets:1,index:1,can_use:true,uses:1,targets:['2']};
  const s={phase:'hand',tiles,session:'s',revision:2,can_inventory:true,can_act:true,target:5,score:0,
    stage:0,max_stage:1,artifacts:[],discards:1,level:1,inventory:{gadgets:[g]},
    knowledge:{settled:[],deck_counts:[{category:'Suo',order:8,unseen:2}]}};
  const a={status:'done',session:'s',revision:2,candidates:[]};
  const use=planRoundV5(s,a,{trials:4,considerGadgets:true});
  assert.equal(use.inventory_action,'use_gadget');assert.equal(use.target,'2');
  assert.ok(use.gadget_evaluation.after.wins>use.gadget_evaluation.before.wins);
  assert.equal(tiles[2].order,4);
  assert.deepEqual(gadgetScenarios({...s,can_inventory:false}),[]);
  s.tiles[2].order=3;
  a.candidates=[{tiles:tiles.map(t=>t.id),fan:5,fu:30,score:150,yakus:['Base']}];
  assert.equal(planRoundV5(s,a,{considerGadgets:true}).action,'play');
});
import {nextBlock,unstableSuppresses,attr} from '../tiles-v5.mjs';
import {bossTactics} from '../boss-tactics-v5.mjs';
import {recoverLateObserved} from '../auto.mjs';
test('late receipt requires the same accepted ID, same session and ready observed state without resubmission',async()=>{
  const s={session:'s',revision:10,phase:'money'},id='req';
  const ready={...s,revision:12,phase:'shop',can_choose:true,last_action:{id,status:'observed'}};
  const busy={...ready,phase:'busy',can_choose:false};
  const read=async()=>({ok:true,request_id:id,accepted:true});
  const check=async (states,reader=read)=>{
    const calls=[];
    const result=await recoverLateObserved(s,id,{read:reader,pause:async()=>{},
      transport:async op=>{calls.push(op);return {state:states.length>1?states.shift():states[0]};}});
    assert.ok(calls.every(op=>op==='state'));return result;
  };
  assert.equal(await check([{...busy,last_action:{id,status:'accepted'}},busy,ready]),ready);
  for(const delta of [{session:'other'},{last_action:{id:'other',status:'observed'}},{revision:9},
    {phase:'unconfirmed',last_action:{id,status:'unconfirmed'}},{phase:'busy',can_choose:false}])
    assert.equal(await check([{...ready,...delta}]),null);
  assert.equal(await check([ready],async()=>({ok:true,request_id:'other',accepted:true})),null);
});
test('Unstable game 3 steps 318 and 319 suppress alternating ranks only after play',()=>{
  const s={stage:0,max_stage:4,boss:'Unstable'},block=[6,7,8].map(order=>({order,category:'Suo'}));
  const mask=(s,b)=>nextBlock(s,[],b,[]).map(t=>attr(t,'mask')==='suppressed_mask');
  assert.deepEqual(mask(s,block),[true,false,true]);
  assert.equal(unstableSuppresses(s,{category:'Feng'}),true);
  assert.equal(unstableSuppresses(s,{category:'Jian'}),false);
  assert.deepEqual(mask({...s,stage:1},[5,6,7].map(order=>({order,category:'Bing'}))),[true,false,true]);
  assert.deepEqual(mask({...s,stage:1},block),[false,true,false]);
  assert.equal(attr(block[0],'mask'),'');
  const tactics=bossTactics({...s,boss:'Lossless',boss_rules:{inherited:['Undisturbed','Colorless']}});
  assert.ok(tactics.retention({red:true,property_keys:{mask:'suppressed_mask'}})<tactics.retention({red:true}));
});
import {bossRiskFor,bossPlayTarget,targetBudget,discardFactor} from '../boss-risk-v3.mjs';
import {economy} from '../shop-v5.mjs';
test('two shops before the boss, scale the schedule and prepare even with current clearance',()=>{
  const s={level:14,base_target:67500,money:12,phase:'shop'};
  const ctx={attemptExamples:[{total:90000,state:{level:13,stage:3,max_stage:4},actual:30000}]};
  const b=economy(s,ctx);
  assert.equal(b.pressure,0);assert.equal(b.chapter.floor,202500);
  assert.equal(b.chapter.bossLevel,16);assert.equal(b.prepare,true);
  assert.equal(b.invest,true);assert.ok(b.chapter.requiredFactor>2);
  assert.equal(economy({...s,level:12,boss:'Greedless',money:42},ctx).reserve,20);
});
import {projectedYakus,predictScore} from '../catalog-v3.mjs';
test('ordered artifact and font effects use live levels, active tiles and real dagger families',()=>{
  const score=(names,props={},yakus=['Base'])=>{
    const artifacts=names.map(n=>'artifact_'+n+'_name');
    const tiles=[1,2,3,7,7].map((order,id)=>({category:'Wan',base_fu:6,order,id,property_keys:id?{}:props}));
    return predictScore({artifacts,level:5,v5:true,knowledge:{learned_yakus:['Base','PingHu','WuZi']},
      inventory:{artifacts:artifacts.map(key=>({key,level:1}))}},{score:150,fu:30,fan:5,yakus},tiles).structural;
  };
  assert.equal(score(['tuning_bianzhong','demon_statue']),780);
  assert.equal(score(['demon_statue','tuning_bianzhong']),540);
  assert.equal(score(['opal_dagger'],{material:'ore_material'}),300);
  assert.equal(score(['void_teapot']),375);
  assert.equal(score(['void_teapot'],{},['Base','PingHu','WuZi']),150);
  assert.equal(score(['paint_bucket']),300);
  assert.equal(score([],{font:'red_font'}),240);
  assert.equal(score([],{font:'blue_font'}),225);
  assert.equal(score([],{font:'blue_font',mask:'suppressed_mask'}),120);
  assert.equal(score(['amethyst_amulet'],{mask:'corrupted_mask'}),210);
  assert.equal(score(['copper_dagger','mobius_ring','bronze_pocket_watch','wind_vane']),132*5);
  assert.equal(score(['golden_dagger','mobius_ring']),42*15);
});
test('projection respects deck exclusion, shifted runs, green and matching triplets',()=>{
  const suit=(category,...ns)=>ns.map(order=>({category,order}));
  const group=(...ns)=>suit('Suo',...ns);
  const project=(blocks,pair,s={})=>projectedYakus([...blocks.flat(),...pair],blocks,[],s);
  const plain=project([group(1,2,3)],group(9,9));
  assert.ok(plain.includes('QuanDaiYao')&&!plain.includes('ChunQuanDaiYao'));
  assert.ok(project([group(1,2,3)],group(9,9),{knowledge:{available_yakus:['ChunQuanDaiYao']}}).includes('ChunQuanDaiYao'));
  assert.ok(project([group(2,3,4)],suit('Jian',6,6)).includes('LyuYiSe'));
  for(const n of [1,2])assert.ok(project([1,1+n,1+2*n].map(i=>group(i,i+1,i+2)),group(6,6)).includes('YiSeSanBuGao'));
  assert.ok(project([group(3,3,3),suit('Wan',3,3,3)],group(2,2)).includes('ShuangSeShuangTongKe'));
});

const oldPath=new URL('../../docs/audit/v5-evidence.json',import.meta.url);
const hasHistoricalEvidence=existsSync(oldPath);
const old=hasHistoricalEvidence?JSON.parse(readFileSync(oldPath)):{discard_evidence:[]};
test('game 4 step 401 budgets 607500 before entering Undefeatable, never triples twice',()=>{
  const shop={phase:'shop',boss:'Undefeatable',level:16,money:89,base_target:202500,target:101250};
  assert.equal(economy(shop).target,607500);
  assert.equal(targetBudget({...shop,phase:'hand',target:607500},202500).target,607500);
  assert.equal(economy({...shop,boss_rules:{harder:true}}).forecast.source,'unsupported_harder');
});
test('game 1 step 442 and games 7/8 account for suppression, stacking and cleansing',()=>{
  const s={level:16,boss:'Lossless',boss_rules:{inherited:['Unobstinate','Colorless','Undisturbed']}};
  const tiles=[5,5,7,8,9].map((order,i)=>({category:i<2?'Wan':'Suo',order,red:order!==8,
    properties:{mask:{key:order===9?'suppressed_mask':'none_mask'}}}));
  const change=bossPlayTarget(bossRiskFor(s),tiles);
  assert.ok(Math.abs(225000*change.ratio-289845.65376)<1e-6);
  const upcoming={...s,boss_rules:{inherited:['Colorless','Unyielding']}};
  const forecast=targetBudget(upcoming,225000,[{state:{level:15},tiles}]);
  assert.ok(Math.abs(forecast.target-225000*1.06**3*1.03**8)<1e-6);
  const risk=bossRiskFor(upcoming);
  assert.equal(discardFactor(risk,false),1);
  assert.ok(Math.abs(45000*discardFactor(risk)**30-109226.8112)<.01);
});
test('1.0.2 rejects all 36 dominated paid draws from frozen games 7 and 8',{skip: !hasHistoricalEvidence && 'Historical game logs are not distributed'},()=>{
  assert.equal(old.discard_evidence.length,36);
  for(const x of old.discard_evidence) {
    const w={risk:{unyielding:true},stage:x.stage,max_stage:4,discards:1};
    const draw={a:{action:'discard',tile:{},value:99},progress:x.discard[0],tail:x.discard[1],probability:0};
    const play={a:{action:'play',growth:0,loss:{}},progress:x.play[0],tail:x.play[1],probability:0};
    assert.equal(rankRoundV5([draw,play],w,x.mode),play);
    assert.ok(draw.dominated);
    draw.probability=1/64;
    assert.equal(rankRoundV5([draw,play],w,x.mode),draw);
    assert.equal(rankRoundV5([draw],w,x.mode),draw);
    draw.a.tile={properties:{mask:{key:'corrupted_mask'}}};
    draw.probability=0;
    rankRoundV5([draw,play],w,x.mode);
    assert.ok(!draw.dominated);
  }
});
