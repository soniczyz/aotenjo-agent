// Offline analysis of observed outcomes. No game actions.
import fs from 'node:fs/promises';
import path from 'node:path';
import * as zh from './choice-zh.mjs';
import {batch,runs,output} from './common.mjs';
const result={'版本':batch.version,'逐局':[],'失利首领':{},'失利关卡':{},
  '预测分组':{},'未知效果':{},'超差样例':[],'购物':{'遗物购买':0,'书籍购买':0,'小道具购买':0,
    '计划出售替换':0,'同店选择买入':0,'同店确认买入':0,'未确认买入':0},
  '失利统计':{'达到目标九成':0,'达到目标一半':0,'目标高于基础一点五倍':0,
    '首领关失利':0,'普通关失利':0,'最终关弃牌次数':0,'观察到弃牌目标上涨':0}};
const groups=new Map(), samples=[];
const inc=(o,k,n=1)=>{o[k]=(o[k]||0)+n;};
function addGroup(k,error,pred,actual) {
  const g=groups.get(k)||{errors:[],over:0,under:0,above:0};
  g.errors.push(error);if(error>.3)g.over++;if(pred<actual)g.under++;else if(pred>actual)g.above++;
  groups.set(k,g);
}
for(const t of batch.trials) {
  const rows=(await fs.readFile(path.join(runs,t.run_id+'.jsonl'),'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  const intents=new Map(rows.filter(r=>r.type==='intent').map(r=>[r.request_id,r]));
  const rounds=new Map();let replacement=null;
  for(const r of rows) {
    if(r.type!=='observed')continue;
    const i=intents.get(r.request_id);if(!i)continue;
    const s=i.state,p=i.plan,a=r.state;
    const count=(state,key)=>(state?.artifacts||[]).filter(k=>k===key).length;
    if(replacement?.chosen&&Math.max(count(s,replacement.key),count(a,replacement.key))>replacement.before) {
      inc(result['购物'],'同店确认买入');replacement=null;
    }
    if(replacement&&s.level!==replacement.level){inc(result['购物'],'未确认买入');replacement=null;}
    if(s.phase==='shop'&&p.action==='choose') {
      const option=s.options?.find(o=>o.id===p.choice_id);
      if(option?.kind==='artifact')inc(result['购物'],'遗物购买');
      if(option?.kind==='book')inc(result['购物'],'书籍购买');
      if(replacement&&!replacement.chosen&&option?.key===replacement.key) {
        inc(result['购物'],'同店选择买入');replacement.chosen=true;replacement.before=count(s,replacement.key);
        if(count(a,replacement.key)>replacement.before){
          inc(result['购物'],'同店确认买入');replacement=null;
        }
      }
    }
    if(s.phase==='gadget_shop'&&p.action==='choose'&&
       s.options?.find(o=>o.id===p.choice_id)?.kind==='gadget')inc(result['购物'],'小道具购买');
    if(p.inventory_action==='sell_artifact'&&p.build?.replacement) {
      if(replacement)inc(result['购物'],'未确认买入');
      inc(result['购物'],'计划出售替换');replacement={level:s.level,key:p.build.replacement};
    }
    if(s.phase!=='hand')continue;
    const g=rounds.get(s.level)||{level:s.level,boss:s.boss||'',rules:s.boss_rules?.inherited||[],
      base:s.base_target,initial:s.target,discards:0,discard_growth:0,plays:0,money:s.money};
    g.money=s.money;rounds.set(s.level,g);
    if(p.action==='discard') {
      g.discards++;
      if(a?.level===s.level&&a.target>s.target*1.0001)g.discard_growth++;
    }
    if(p.action!=='play')continue;
    g.plays++;
    if(r.recovered||a?.level!==s.level||!(a.stage>s.stage))continue;
    const actual=a.score-s.score,pred=p.predicted_score;
    if(!(actual>0)||!(pred>0))continue;
    const error=Math.abs(pred/actual-1),unknown=p.prediction?.effects?.unknown||[],
      incomplete=p.prediction?.effects?.incomplete||[];
    const tiles=s.tiles?.filter(v=>p.tiles.includes(v.id))||[];
    const suppressed=[...tiles,...(s.knowledge?.settled||[])].some(v=>v.properties?.mask?.key==='suppressed_mask');
    const corrupt=[...tiles,...(s.knowledge?.settled||[])].some(v=>v.properties?.mask?.key==='corrupted_mask');
    addGroup('存在未建模效果 '+(unknown.length?'是':'否'),error,pred,actual);
    addGroup('存在压制牌 '+(suppressed?'是':'否'),error,pred,actual);
    addGroup('存在腐化牌 '+(corrupt?'是':'否'),error,pred,actual);
    addGroup('存在不完整效果 '+(incomplete.length?'是':'否'),error,pred,actual);
    for(const k of unknown)inc(result['未知效果'],zh.label(k));
    if(error>.3)samples.push({'局':t.number,'步骤':i.step,'关卡':s.level,
      '首领':s.boss?zh.label(s.boss):'无','预测':pred,'实得':actual,'相对误差':error,
      '未建模':unknown.map(zh.label),'存在压制':suppressed,'存在腐化':corrupt,'请求编号':i.request_id});
  }
  if(replacement)inc(result['购物'],'未确认买入');
  const f=t.finish,g=rounds.get(f.level),fraction=f.score/f.target;
  const row={'局':t.number,'结果':t.result==='victory'?'胜利':'失败','关卡':f.level,
    '得分':f.score,'目标':f.target,'达成比例':fraction,'首领':g?.boss?zh.label(g.boss):'无',
    '继承规则':g?.rules?.map(zh.label),'基础目标':g?.base,'开局目标':g?.initial,
    '目标与基础之比':g?.base?f.target/g.base:null,'弃牌次数':g?.discards||0,
    '弃牌目标上涨次数':g?.discard_growth||0,'出牌次数':g?.plays||0,'末关资金':g?.money,
    '人工恢复次数':t.manual_recoveries};
  result['逐局'].push(row);
  if(t.result==='defeat') {
    inc(result['失利关卡'],String(f.level));
    inc(result['失利首领'],row['首领']);
    const z=result['失利统计'];
    if(fraction>=.9)inc(z,'达到目标九成');
    if(fraction>=.5)inc(z,'达到目标一半');
    if(g?.base>0&&f.target/g.base>=1.5)inc(z,'目标高于基础一点五倍');
    inc(z,f.level%4===0?'首领关失利':'普通关失利');
    inc(z,'最终关弃牌次数',g?.discards||0);inc(z,'观察到弃牌目标上涨',g?.discard_growth||0);
  }
}
result['预测分组']=Object.fromEntries([...groups].map(([k,g])=>{
  g.errors.sort((a,b)=>a-b);const n=g.errors.length;
  return [k,{'手数':n,'超过三成误差':g.over,'低估':g.under,'高估':g.above,
    '平均绝对相对误差':g.errors.reduce((a,b)=>a+b,0)/n,
    '中位绝对相对误差':(g.errors[Math.floor((n-1)/2)]+g.errors[Math.floor(n/2)])/2}];
}));
result['超差样例']=samples.sort((a,b)=>b['相对误差']-a['相对误差']).slice(0,12);
await fs.writeFile(path.join(output,'实机失败诊断.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({'预测分组':result['预测分组'],'失利首领':result['失利首领'],
  '失利关卡':result['失利关卡'],'失利统计':result['失利统计'],'购物':result['购物']}));
