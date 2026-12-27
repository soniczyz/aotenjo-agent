import test from 'node:test';
import assert from 'node:assert/strict';
import {bossRiskFor,bossPlayRatio,bossPlayTarget,observeBossRisk} from '../boss-risk-v3.mjs';
const tile=(category,order,id=category+order)=>({category,order,id});
const tiles=[tile('suo',2),tile('wan',2),tile('bing',3),tile('jian',1)];
const before={session:'a',level:16,boss:'Lossless',phase:'hand',stage:0,target:100,discards:4,tiles};
test('straightless counts new ranks across suits and ignores honors',()=>{
 const p=bossPlayRatio(tiles,[2]);assert.equal(p.ratio,1.1);assert.deepEqual(p.seen,[2,3]);
 assert.ok(Math.abs(bossPlayRatio(tiles).ratio-1.21)<1e-10);
});
test('recognize inherited straightless from confirmed target change',()=>{
 const c={};observeBossRisk(c,before,{action:'play',tiles:tiles.map(t=>t.id)},{...before,stage:1,target:121});
 assert.equal(bossRiskFor({...before,stage:1},c.bossRisk).straightless,true);
 assert.deepEqual(c.bossRisk.seen,[2,3]);
 assert.equal(bossRiskFor({...before,level:17},c.bossRisk).straightless,false);
});
test('recognize inherited unyielding only after confirmed discard',()=>{
 const c={};observeBossRisk(c,before,{action:'discard',tile_id:tiles[0].id},{...before,discards:3,target:103});
 assert.equal(bossRiskFor(before,c.bossRisk).unyielding,true);
 const d={};observeBossRisk(d,before,{action:'discard'},{...before,discards:4,target:103});assert.equal(d.bossRisk,undefined);
});
test('direct boss rules work before observation',()=>{
 assert.equal(bossRiskFor({...before,boss:'Straightless'}).straightless,true);
 assert.equal(bossRiskFor({...before,boss:'Unyielding'}).unyielding,true);
});

test('native target rules count selected tiles and newly learned patterns',()=>{
 const base={...before,knowledge:{learned_yakus:['Base','PingHu'],settled:[]}};
 const ts=[tile('Wan: 0',2),tile('Suo: 1',5),tile('Jian: 4',7),tile('Feng: 3',1)];
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9);const calc=b=>bossPlayTarget(bossRiskFor({...base,boss:b}),ts,[],['Base','PingHu']);
 near(calc('Desireless').ratio,1.05**2);near(calc('Colorless').ratio,1.06**3);
 near(calc('Directionless').ratio,1.08**2);
 const d=calc('Directionless');near(bossPlayTarget(d.risk,ts,[],['Base']).ratio,1);
});
test('unobstinate counts compatible selected and settled tiles',()=>{
 const ts=[tile('Wan: 0',2,'a'),tile('Wan: 0',2,'b'),tile('Suo: 1',5,'c')];
 const risk=bossRiskFor({...before,boss:'Unobstinate'});
 assert.ok(Math.abs(bossPlayTarget(risk,ts,[tile('Suo: 1',5),tile('Suo: 1',6),tile('Suo: 1',7),tile('Wan: 0',9),tile('Wan: 0',9)]).ratio-1.04**3)<1e-9);
});
test('identify an inherited tile rule from the actual target',()=>{
 const c={},ts=[tile('Wan: 0',2,'a'),tile('Suo: 1',6,'b')];
 observeBossRisk(c,{...before,tiles:ts},{action:'play',tiles:['a','b'],yakus:[]},{...before,stage:1,target:100*1.05*1.06});
 assert.equal(bossRiskFor(before,c.bossRisk).desireless,true);
 assert.equal(bossRiskFor(before,c.bossRisk).colorless,true);
});
