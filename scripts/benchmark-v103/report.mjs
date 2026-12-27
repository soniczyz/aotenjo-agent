import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {label} from '../../mcp/log-zh-labels.mjs';
const project=path.resolve(import.meta.dirname,'../..'),home=path.resolve(process.argv[2]||path.join(project,'logs/v103-comparison'));
const batch=JSON.parse(await fs.readFile(path.join(home,'batch.json'),'utf8'));
const freeze=JSON.parse(await fs.readFile(path.join(home,'freeze.json'),'utf8'));
const runs=path.join(os.homedir(),'AppData/Local/AotenjoAgent/runs');
const report={说明:'按预先固定的四十局顺序统计，保留全部启动局及技术中断。未锁定随机种子，首领和商店分布可能不同。',
  状态:batch.status,分组:{},逐局:[],冻结:freeze,功能证据:{},首领通过:{},失败首领:{},失败末店:[]};
const count=(o,k,n=1)=>{o[k]=(o[k]||0)+n;};
for(const trial of batch.trials) {
  const bytes=trial.run_id?await fs.readFile(path.join(runs,trial.run_id+'.jsonl')):null;
  const rows=bytes?bytes.toString().trim().split(/\r?\n/).filter(Boolean).map(JSON.parse):[];
  const intents=new Map(rows.filter(r=>r.type==='intent').map(r=>[r.request_id,r]));
  const group=report.分组[trial.version]??={启动:0,胜利:0,失败:0,未完成:0,启动器恢复:0,代理恢复:0,
    过十二关:0,到十六关:0,确认操作:0,未确认操作:0,得分样本:0,误差总和:0,超三成:0,区间外:0};
  group.启动++;group.启动器恢复+=trial.launcher_recoveries||0;group.代理恢复+=trial.automatic_recoveries||0;
  group[trial.result==='victory'?'胜利':trial.result==='defeat'?'失败':'未完成']++;
  const resolved=new Set(rows.filter(r=>['observed','rejected'].includes(r.type)).map(r=>r.request_id));
  group.未确认操作+=[...intents.keys()].filter(k=>!resolved.has(k)).length;
  let finalBoss=null,lastShop=null;const encounters=new Map();
  for(const row of rows) {
    if(row.type!=='observed')continue;group.确认操作++;
    const intent=intents.get(row.request_id);if(!intent)continue;
    const s=intent.state,p=intent.plan,a=row.state;
    const newer=trial.version==='1.0.3',proof=report.功能证据;
    if(s.phase==='shop'&&p.choice_id==='leave')lastShop={局:trial.number,关卡:s.level,资金:s.money,
      缺口:p.build?.chapter?.gap,购买备选:p.build?.alternatives,替换备选:p.build?.swaps};
    if(s.phase==='hand')finalBoss=s.boss;
    if(s.phase==='hand'&&s.boss&&s.level%4===0) {
      const e=encounters.get(s.level)||{boss:s.boss,passed:false};
      e.passed||=a?.level>s.level;
      encounters.set(s.level,e);
    }
    if(newer) {
      if(s.boss_preview?.visible)count(proof,'可见首领预览记录');
      if(s.boss_preview?.visible&&[1,5,9,13].includes(s.level))count(proof,'开章预览记录');
      if(p.build?.prepare)count(proof,'采购准备记录');
      if(p.build?.joint?.length)count(proof,'可见组合比较记录');
      if(p.planning?.search_allocation)count(proof,'搜索分配记录');
      if(p.planning?.search_allocation?.branch_stages===2)count(proof,'两阶段分支配置记录');
      if(p.inventory_action==='use_gadget')count(proof,'使用道具 '+s.inventory?.gadgets?.find(g=>g.index===p.index)?.key);
      if(s.inventory?.artifacts?.some(i=>i.key==='artifact_dart_name'&&i.target_suit))count(proof,'飞镖当前花色可读');
      if(s.knowledge?.non_native_yaku_count!==undefined)count(proof,'原生非初始番种数量可读');
      if(s.inventory?.artifact_capacity!==undefined)count(proof,'原生遗物容量可读');
      if(p.advisor_evaluation)count(proof,'顾问调用记录');
      if(p.planning?.mode==='secure'&&a?.level===s.level&&a.stage>s.stage) {
        count(proof,'可比保底出牌');if(a.score<a.target)count(proof,'保底未过线');
      }
    }
    if(p.action==='play'&&!row.recovered&&a?.level===s.level&&a.stage>s.stage&&a.score>s.score&&p.predicted_score>0) {
      const actual=a.score-s.score,error=Math.abs(p.predicted_score/actual-1);
      group.得分样本++;group.误差总和+=error;if(error>.3)group.超三成++;
      if(actual<p.prediction?.low||actual>p.prediction?.high)group.区间外++;
    }
  }
  if(trial.finish?.level>12)group.过十二关++;
  if(trial.finish?.level===16)group.到十六关++;
  for(const [level,e] of encounters) {
    const bosses=report.首领通过[trial.version]??={};
    const result=bosses[e.boss]??={到达:0,通过:0,失败:0,未完成:0};result.到达++;
    if(e.passed||trial.finish?.level>level||trial.result==='victory'&&trial.finish?.level===level)result.通过++;
    else if(trial.result==='defeat'&&trial.finish?.level===level)result.失败++;
    else result.未完成++;
  }
  if(trial.result==='defeat') {
    const bosses=report.失败首领[trial.version]??={};count(bosses,finalBoss||'普通关');
    if(lastShop)report.失败末店.push({版本:trial.version,...lastShop});
  }
  report.逐局.push({顺序:trial.number,版本:trial.version,组内局号:trial.version_trial,
    结果:trial.result==='victory'?'胜利':trial.result==='defeat'?'失败':'未完成',关卡:trial.finish?.level,
    首领:finalBoss,得分:trial.finish?.score,目标:trial.finish?.target,运行编号:trial.run_id,
    中断原因:trial.error?.message||batch.current_trial===trial.number&&batch.blocker?.message||undefined,
    原始日志哈希:bytes?createHash('sha256').update(bytes).digest('hex'):null});
}
for(const group of Object.values(report.分组)) {
  const n=group.启动,p=group.胜利/n,z=1.96,d=1+z*z/n,center=(p+z*z/(2*n))/d,
    half=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;
  group.通关率=n?p:null;group.威尔逊九五区间=n?[center-half,center+half]:null;
  group.平均绝对相对误差=group.得分样本?group.误差总和/group.得分样本:null;
}
await fs.writeFile(path.join(home,'report.json'),JSON.stringify(report,null,2)+'\n');
const percent=n=>Number.isFinite(n)?(100*n).toFixed(1)+'%':'尚无数据';
const text=['四十局冻结对照测试记录','',`批次状态：${report.状态}。按全部启动局统计，未完成局保留在分母。`,
  '','| 版本 | 已启动 | 通关 | 失败 | 未完成 | 通关率 | 95% 区间 |',
  '|---|---:|---:|---:|---:|---:|---|'];
for(const v of ['1.0.3','1.0.2']) {
  const g=report.分组[v];text.push(g?`| ${v} | ${g.启动} | ${g.胜利} | ${g.失败} | ${g.未完成} | ${percent(g.通关率)} | ${g.威尔逊九五区间.map(percent).join('–')} |`:
    `| ${v} | 0 | 0 | 0 | 0 | 尚无数据 | 尚无数据 |`);
}
text.push('','自然随机开局，未锁定相同种子；两组首领和商店分布可能不同。功能记录证明字段或动作出现，不证明该项提高了通关率。两阶段分支配置不代表每次实际展开两阶段。',
  '','| 顺序 | 版本 | 组内局号 | 结果 | 结束关卡 | 首领 | 得分 / 目标 |',
  '|---:|---|---:|---|---:|---|---|');
for(const t of report.逐局)text.push(`| ${t.顺序} | ${t.版本} | ${t.组内局号} | ${t.结果} | ${t.关卡??'未知'} | ${t.首领?label(t.首领):'普通关或未进入手牌'} | ${t.得分??'未知'} / ${t.目标??'未知'} |`);
text.push('','| 版本 | 首领 | 到达 | 通过 | 失败 | 未完成 |','|---|---|---:|---:|---:|---:|');
for(const [v,bosses] of Object.entries(report.首领通过))for(const [boss,c] of Object.entries(bosses))
  text.push(`| ${v} | ${label(boss)} | ${c.到达} | ${c.通过} | ${c.失败} | ${c.未完成} |`);
text.push('','完整请求、日志哈希、功能计数、预测误差和冻结文件清单见同目录 report.json。');
await fs.writeFile(path.join(home,'report.md'),text.join('\n')+'\n');
console.log(JSON.stringify({状态:report.状态,分组:report.分组}));
