import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {frozenThirty,root} from './frozen-thirty.mjs';
const folder=path.resolve(root,process.argv[2]||'logs/v103-release-replay');
const report=JSON.parse(await fs.readFile(path.join(folder,'report.json'),'utf8'));
if(!report.完整重规划||report.汇总?.局数!==30||report.逐局?.length!==30)throw Error('最终完整三十局报告尚未完成');
const hash=createHash('sha256');
async function visit(name) {
  const file=path.join(root,name),info=await fs.stat(file);
  if(info.isDirectory())for(const child of (await fs.readdir(file)).sort())await visit(path.join(name,child));
  else hash.update(name.replaceAll('\\','/')).update((await fs.readFile(file,'utf8')).replaceAll('\r\n','\n'));
}
for(const name of ['mcp','mod','config','data','package.json'])await visit(name);
if(hash.digest('hex')!==report.源码哈希)throw Error('最终报告与当前源码不符');
const originals=new Map();for await(const t of frozenThirty())originals.set(t.version+'-'+t.number,t);
const totals={手牌重规划:0,菜单重规划:0,菜单改变:0,番型候选:0,番型一致:0,可比得分:0,区间外:0,超三成:0,超三成且含已建模随机效果:0};
const outliers=[];
for(const t of report.逐局) {
  const key=t.版本+'-'+t.局,source=originals.get(key);
  if(!source||source.sha256!==t.sha256)throw Error('历史日志清单不符 '+key);
  const r=JSON.parse(await fs.readFile(path.join(folder,key+'.json'),'utf8'));
  if(r.version!=='1.0.3'||r.plays!==t.手数||r.candidates!==r.patternMatches)throw Error('逐局结果不符 '+key);
  totals.手牌重规划+=r.changes.length;totals.菜单重规划+=r.menus;totals.菜单改变+=r.menuChanged;
  totals.番型候选+=r.candidates;totals.番型一致+=r.patternMatches;totals.可比得分+=r.scores.length;
  for(const s of r.scores) {
    const error=Math.abs(s.revised/s.actual-1),outside=s.actual<s.low||s.actual>s.high;
    if(outside)totals.区间外++;
    if(error>.3) {
      totals.超三成++;if(s.random)totals.超三成且含已建模随机效果++;
      outliers.push({版本:t.版本,局:t.局,步骤:s.step,关卡:s.level,实得:s.actual,预测:s.revised,
        相对误差:error,下界:s.low,上界:s.high,区间外:outside,含已建模随机效果:s.random,
        未知:s.unknown,不完整:s.incomplete,日志:source.run_id,日志哈希:source.sha256});
    }
  }
}
if(totals.可比得分!==report.汇总.手数)throw Error('样本总数不符');
report.复核汇总=totals;
report.验证边界='只沿事实状态重规划并校验合法性和估分；未将建议接入后续游戏，不计算反事实胜率。旧日志缺少的动态字段仍为未知。';
await fs.writeFile(path.join(root,'docs/reports/v103-replay.json'),JSON.stringify(report,null,2)+'\n');
await fs.writeFile(path.join(root,'docs/reports/v103-replay-errors.json'),JSON.stringify({
  说明:'误差与随机效果同现不等于已解释误差原因。',源码哈希:report.源码哈希,汇总:totals,超三成样本:outliers},null,2)+'\n');
console.log(JSON.stringify({源码哈希:report.源码哈希,...report.汇总,...totals}));
