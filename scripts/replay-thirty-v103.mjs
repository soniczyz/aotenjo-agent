import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {frozenThirty,root} from './frozen-thirty.mjs';
const exec=promisify(execFile),full=process.argv.includes('--full');
const destination=process.argv.find(a=>a.startsWith('--out='))?.slice(6);
const folder=destination?path.resolve(root,destination):path.join(root,'logs',full?'v103-full-replay':'v103-score-replay');
await fs.mkdir(folder,{recursive:true});
const todo=[];for await(const t of frozenThirty())todo.push(t);
async function sourceHash() {
  const hash=createHash('sha256');
  async function visit(name) {
    const file=path.join(root,name),info=await fs.stat(file);
    if(info.isDirectory())for(const child of (await fs.readdir(file)).sort())await visit(path.join(name,child));
    else hash.update(name.replaceAll('\\','/')).update((await fs.readFile(file,'utf8')).replaceAll('\r\n','\n'));
  }
  for(const name of ['mcp','mod','config','data','package.json'])await visit(name);
  return hash.digest('hex');
}
const frozenHash=await sourceHash();
const report={说明:'沿用事实动作和后续状态，不计算反事实胜率。',完整重规划:full,源码哈希:frozenHash,逐局:[]};
async function worker() {
  while(todo.length) {
    const t=todo.shift(),key=t.version+'-'+t.number;
    if(await sourceHash()!==frozenHash)throw Error('回放期间源码改变，停止本批结果');
    const args=['scripts/replay-v5.mjs',t.file,...(full?['--all-hands','--menus']:[])];
    const {stdout}=await exec(process.execPath,args,{cwd:root,maxBuffer:60*1024*1024,windowsHide:true});
    const r=JSON.parse(stdout);await fs.writeFile(path.join(folder,key+'.json'),stdout);
    report.逐局.push({版本:t.version,局:t.number,日志:t.run_id,sha256:t.sha256,手数:r.plays,
      原误差:r.original,新误差:r.replay,番型候选:r.candidates,番型一致:r.patternMatches,
      重规划:r.changes?.length||0,菜单:r.menus,未知:r.unknown});
    await fs.writeFile(path.join(folder,'progress.json'),JSON.stringify(report,null,2));
    console.log('已回放 '+key+'，'+r.plays+' 手，误差 '+(r.replay.mean*100).toFixed(3)+'%');
  }
}
await Promise.all([worker(),worker()]);
if(await sourceHash()!==frozenHash)throw Error('回放结束源码哈希改变');
report.逐局.sort((a,b)=>a.版本.localeCompare(b.版本)||a.局-b.局);
const n=report.逐局.reduce((n,x)=>n+x.手数,0);
report.汇总={局数:report.逐局.length,手数:n,
  原平均误差:report.逐局.reduce((n,x)=>n+x.原误差.mean*x.手数,0)/n,
  新平均误差:report.逐局.reduce((n,x)=>n+x.新误差.mean*x.手数,0)/n,
  新超三成:report.逐局.reduce((n,x)=>n+x.新误差.over30,0)};
await fs.writeFile(path.join(folder,'report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report.汇总));
