// Read-only diagnosis of the two frozen batches. This script never connects to the game.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {batch,runs,project,source,output} from './common.mjs';
const read=async f=>JSON.parse(await fs.readFile(f,'utf8'));
const old=await read(path.join(project,'docs/reports/v1.0.1-benchmark-manifest.json'));
const audit=await read(path.join(project,'docs/audit/v5-evidence.json'));
const names=await read(path.join(source,'data/collection-zh-hans.json'));
const gadgetNames=new Map(names.gadgets.map(x=>[x.key,x.name]));
const supported=new Set(['rice','red_marker','whisk']);
const mean=a=>a.length?a.reduce((n,x)=>n+x,0)/a.length:null;
const quant=(a,q)=>a.length?[...a].sort((a,b)=>a-b)[Math.floor((a.length-1)*q)]:null;
const sha=x=>createHash('sha256').update(x).digest('hex');
const result={'说明':'核对事实动作后的描述性统计。首轮模拟比例与后续实际结果不构成同一策略的校准实验。库存存在可用道具不证明使用即可通关。',
  '批次':[],'来源':[]};
result['图鉴覆盖']={遗物数:names.artifacts.length,有静态描述遗物数:names.artifacts.filter(x=>x.description).length,
  小道具数:names.gadgets.length,有静态描述小道具数:names.gadgets.filter(x=>x.description).length,
  自动估值与手牌联合模拟支持小道具:[...supported].map(k=>gadgetNames.get(k)||k),
  说明:'图鉴描述、事件实现、独立用例通过和实机一致是四种不同的覆盖指标。'};
result['代码定位']=[];
for(const [file,markers] of [
  ['mcp/planner-v5.mjs',['const bank=all.filter','if(!bank&&deck.length&&w.discards>0)','if(considerGadgets&&!bank','const n=8;','let branched=false;']],
  ['mcp/shop-v5.mjs',['const stress=lead?floor*1.5','const projected=capacity===null?null:capacity*1.12**lead','const prepare=level>=6&&chapter.lead<=2']],
  ['mcp/build-v3.mjs',['.slice(-12);']],
  ['mcp/events-v4.mjs',["const supportedGadgets=new Set",'function routeValue']],
  ['mod/aotenjo_agent/script/aotenjo_agent/inventory.lua',['counter = number','description = displayed']],
  ['mod/aotenjo_agent/script/aotenjo_agent/bridge.lua',['pcall(observations.boss']]
]) {
  const bytes=await fs.readFile(path.join(source,file));const lines=bytes.toString('utf8').split(/\r?\n/);
  result['代码定位'].push({文件:file,sha256:sha(bytes),定位:markers.map(marker=>{
    const index=lines.findIndex(x=>x.includes(marker));if(index<0)throw Error('代码定位失败 '+marker);
    return {行:index+1,内容:lines[index].trim()};
  })});
}
for(const m of [old,batch]) {
  const b={'版本':m.version,'局数':m.trials.length,'胜局':0,'预测区间':{手数:0,区间外:0,低于下界:0,高于上界:0},
    '保底实得验证':{可比出牌:0,未过线:[]},'未支持道具商店可购项目':[],
    '首轮模拟分组':{},'搜索':{},'失利末店':[],'失利首轮':[],'未支持道具':{},'末次出牌仍可用未支持道具':[],
    '开章高缺口未准备':[]};
  const trials=[],times=[],rounds=[];
  for(const t of m.trials) {
    const bytes=await fs.readFile(path.join(runs,t.run_id+'.jsonl'));
    const hash=sha(bytes),expected=m===batch?t.journal_sha256:audit.games.find(g=>g.journal===t.run_id)?.sha256;
    if(!expected||hash!==expected)throw Error('原始日志校验失败 '+m.version+' '+t.number);
    result['来源'].push({版本:m.version,局:t.number,日志:t.run_id,sha256:hash});
    const rows=bytes.toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
    const intents=new Map(rows.filter(r=>r.type==='intent').map(r=>[r.request_id,r]));
    const first=new Map(),shops=new Map(),gadgetHeld=new Set();let lastPlay;
    for(let line=0;line<rows.length;line++) {
      const r=rows[line];if(r.type!=='observed')continue;
      const i=intents.get(r.request_id);if(!i)continue;
      const s=i.state,p=i.plan,a=r.state;
      const ref={局:t.number,步骤:i.step,原始行:rows.indexOf(i)+1,请求编号:i.request_id,关卡:s.level};
      if(s.phase==='shop'&&p.choice_id==='leave') {
        shops.set(s.level,{...ref,资金:s.money,章底缺口:p.build?.chapter?.gap,
          章底预计能力:p.build?.chapter?.projected,章底压力目标:p.build?.chapter?.stress,
          可购买选项:(s.options||[]).filter(o=>['artifact','book'].includes(o.kind)&&o.affordable&&o.enabled!==false&&o.has_space!==false&&o.can_obtain!==false).map(o=>({名称:o.label,价格:o.price})),
          入选购买备选:p.build?.alternatives||[],入选替换备选:p.build?.swaps||[]});
      }
      if(s.phase==='gadget_shop'&&p.choice_id==='leave')for(const o of s.options||[]) {
        if(o.kind!=='gadget'||supported.has(o.key)||!o.affordable||o.enabled===false||o.can_obtain===false)continue;
        if(!b['未支持道具商店可购项目'].some(x=>x.局===t.number&&x.关卡===s.level&&x.键===o.key))
          b['未支持道具商店可购项目'].push({...ref,键:o.key,名称:gadgetNames.get(o.key)||o.label,价格:o.price});
      }
      if(s.phase==='shop'&&[1,5,9,13].includes(s.level)&&p.build?.chapter?.gap>.22&&!p.build.prepare) {
        const key=s.level;
        if(!b['开章高缺口未准备'].some(x=>x.局===t.number&&x.关卡===key))
          b['开章高缺口未准备'].push({...ref,缺口:p.build.chapter.gap});
      }
      if(s.phase!=='hand')continue;
      for(const g of s.inventory?.gadgets||[])if(!supported.has(g.key)&&g.can_use&&g.uses>0) {
        const key=g.key;gadgetHeld.add(key);
        b['未支持道具'][key]??={名称:gadgetNames.get(key)||key,可用手牌状态数:0,出现局数:0};
        b['未支持道具'][key].可用手牌状态数++;
      }
      if(p.planning) {
        const z=p.planning;
        if(z.trials>0) {trials.push(z.trials);times.push(z.elapsed_ms);}
        if(!first.has(s.level)&&Number.isFinite(z.probability))first.set(s.level,
          {...ref,模拟通过比例:z.probability,抽样次数:z.trials,目标:s.target,模式:z.mode,
            后续实际通过:s.level<t.finish.level||t.result==='victory'});
      }
      if(p.action!=='play')continue;
      lastPlay={...ref,可用道具:(s.inventory?.gadgets||[]).filter(g=>!supported.has(g.key)&&g.can_use&&g.uses>0)
        .map(g=>({名称:gadgetNames.get(g.key)||g.key,剩余次数:g.uses,可选目标数:g.targets?.length||0}))};
      if(r.recovered||a?.level!==s.level||!(a.stage>s.stage)||!(a.score-s.score>0)||!p.prediction)continue;
      if(p.planning?.mode==='secure') {
        b['保底实得验证'].可比出牌++;
        if(a.score<a.target)b['保底实得验证'].未过线.push({...ref,预测:p.predicted_score,预测下界:p.prediction.low,
          置信度:p.prediction.confidence,未建模:p.prediction.effects?.unknown,不完整:p.prediction.effects?.incomplete,
          剩余弃牌:s.discards,可用道具:(s.inventory?.gadgets||[]).filter(g=>g.can_use&&g.uses>0).map(g=>gadgetNames.get(g.key)||g.key),
          实得:a.score-s.score,累计:a.score,目标:a.target});
      }
      const score=a.score-s.score,z=b['预测区间'];z.手数++;
      if(score<p.prediction.low){z.区间外++;z.低于下界++;}
      if(score>p.prediction.high){z.区间外++;z.高于上界++;}
    }
    for(const k of gadgetHeld)b['未支持道具'][k].出现局数++;
    rounds.push(...first.values());
    if(t.result==='victory')b.胜局++;
    else {
      if(shops.has(t.finish.level))b['失利末店'].push(shops.get(t.finish.level));
      if(first.has(t.finish.level))b['失利首轮'].push(first.get(t.finish.level));
      if(lastPlay?.可用道具.length)b['末次出牌仍可用未支持道具'].push(lastPlay);
    }
  }
  for(const r of rounds) {
    const p=r.模拟通过比例,k=p===0?'零':p<.5?'大于零且小于五成':p<.8?'五成至不足八成':p<1?'八成至不足十成':'十成';
    const g=b['首轮模拟分组'][k]??={关数:0,实际通过关数:0,模拟比例之和:0,抽样关数:0};
    g.关数++;g.实际通过关数+=Number(r.后续实际通过);g.模拟比例之和+=p;g.抽样关数+=Number(r.抽样次数>0);
  }
  b['搜索']={抽样决策数:trials.length,少于六十四轮:trials.filter(n=>n<64).length,
    抽样次数中位数:quant(trials,.5),抽样次数十分位:quant(trials,.1),
    耗时中位毫秒:quant(times,.5),耗时九十分位毫秒:quant(times,.9)};
  const money=b['失利末店'].map(x=>x.资金);
  b['失利末店资金']={局数:money.length,最低:Math.min(...money),最高:Math.max(...money),平均:mean(money)};
  b['失利首轮汇总']={共:b['失利首轮'].length,零通过样本:b['失利首轮'].filter(x=>x.模拟通过比例===0).length,
    模拟比例至少五成:b['失利首轮'].filter(x=>x.模拟通过比例>=.5).length};
  b['首轮模拟明细']=rounds;
  result['批次'].push(b);
}
await fs.writeFile(path.join(output,'1.0.3规划补充证据.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result['批次'].map(b=>({版本:b.版本,局数:b.局数,胜局:b.胜局,
  预测区间:b['预测区间'],保底可比出牌:b['保底实得验证'].可比出牌,保底未过线:b['保底实得验证'].未过线.length,
  未支持道具商店可购项目:b['未支持道具商店可购项目'].length,开章高缺口未准备:b['开章高缺口未准备'].length,
  失利末店资金:b['失利末店资金'],失利首轮:b['失利首轮汇总'],搜索:b['搜索']})),null,2));
