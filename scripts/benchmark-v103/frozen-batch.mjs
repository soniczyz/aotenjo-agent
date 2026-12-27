import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {request,readReceipt} from '../../mcp/client.mjs';
import {waitForAction} from '../../mcp/auto.mjs';
import {openPlayObserver} from '../../mcp/observer.mjs';
import {chineseAction} from '../../mcp/log-zh-v103.mjs';
const exec=promisify(execFile),project=path.resolve(import.meta.dirname,'../..');
const options=process.argv.slice(2),approved=options.includes('--approved'),checkOnly=options.includes('--check');
if(!approved&&!checkOnly)throw Error('正式四十局需用户再次确认，确认后显式使用 --approved。');
const home=path.resolve(options.find(a=>!a.startsWith('--'))||path.join(project,'logs/v103-comparison'));
const manifestFile=path.join(home,'batch.json'),freezeFile=path.join(home,'freeze.json');
const runs=path.join(os.homedir(),'AppData/Local/AotenjoAgent/runs');
const installed='D:/SteamLibrary/steamapps/common/Aotenjo/Aotenjo_Data/StreamingAssets/mods/aotenjo_agent';
const sha=b=>createHash('sha256').update(b).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const exists=f=>fs.access(path.join(home,f)).then(()=>true,()=>false);
async function snapshot(dir,prefix='') {
  const out={};
  for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
    const name=prefix+entry.name;
    if(entry.isDirectory())Object.assign(out,await snapshot(path.join(dir,entry.name),name+'/'));
    else out[name]=sha(await fs.readFile(path.join(dir,entry.name)));
  }
  return out;
}
await fs.mkdir(home,{recursive:true});
const freeze=JSON.parse(await fs.readFile(freezeFile,'utf8'));
if(freeze.versions?.['1.0.3']?.mod_version!=='1.0.3'||freeze.versions?.['1.0.2']?.mod_version!=='1.0.0')throw Error('冻结清单不完整');
const policyFile=path.join(home,'policy.json');
const policy={decisionMode:'v5',rolloutTrials:64,rolloutPlays:10,moneyReserve:3,deleteTiles:true,
  allowNewRun:true,newRunChoice:'new:1:1',endAction:'stop'};
if(!await exists('policy.json'))await fs.writeFile(policyFile,JSON.stringify(policy,null,2));
if(JSON.stringify(JSON.parse(await fs.readFile(policyFile,'utf8')))!==JSON.stringify(policy))throw Error('公共测试策略与预定配置不符');
const policyHash=sha(await fs.readFile(policyFile));
let batch;
try{batch=JSON.parse(await fs.readFile(manifestFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;
  batch={started_at:new Date().toISOString(),status:'initialized',policy,policy_sha256:policyHash,
    order:Array.from({length:40},(_,i)=>i%2?'1.0.2':'1.0.3'),trials:[],boundaries:[]};}
if(batch.order.length!==40||batch.order.some((v,i)=>v!==(i%2?'1.0.2':'1.0.3'))||
  JSON.stringify(batch.policy)!==JSON.stringify(policy))throw Error('批次顺序或公共策略改变');
let saving=Promise.resolve();
function save() {
  saving=saving.catch(()=>{}).then(async()=>{
    await fs.writeFile(manifestFile+'.tmp',JSON.stringify(batch,null,2));
    await fs.rename(manifestFile+'.tmp',manifestFile);
  });
  return saving;
}
async function verify(version,checkMod=true) {
  if(sha(await fs.readFile(policyFile))!==batch.policy_sha256)throw Error('测试策略改变');
  if(!Object.keys(freeze.controller_sha256||{}).length)throw Error('缺少外部测试工具指纹');
  for(const [file,hash] of Object.entries(freeze.controller_sha256))
    if(sha(await fs.readFile(path.join(project,file)))!==hash)throw Error('外部测试工具改变 '+file);
  const f=freeze.versions[version];
  if(JSON.stringify(await snapshot(f.source))!==JSON.stringify(f.source_sha256))throw Error('冻结源码改变 '+version);
  if(checkMod&&JSON.stringify(await snapshot(installed))!==JSON.stringify(f.mod_sha256))throw Error('安装模组不符 '+version);
  for(const [file,hash] of Object.entries(freeze.game_sha256||{}))
    if(sha(await fs.readFile(file))!==hash)throw Error('游戏程序版本改变');
}
async function readReady(expected,previousSession=null) {
  const deadline=Date.now()+120000;
  while(Date.now()<deadline) {
    try {
      const {state:s}=await request('state');
      if(s.mod_version===expected&&s.session!==previousSession&&s.can_choose&&s.phase==='main_menu')return s;
      if(s.phase==='unconfirmed')throw Error('启动后存在未确认动作');
    }catch(e){if(e.message==='启动后存在未确认动作')throw e;}
    await sleep(1000);
  }
  throw Error('启动后未就绪');
}
async function finishBoundary() {
  let {state:s}=await request('state');
  if(s.phase==='unconfirmed'||s.last_action?.status==='unconfirmed')throw Error('切换前动作未确认');
  if(batch.boundary?.pending) {
    const b=batch.boundary;
    if(s.session!==b.session)throw Error('场间恢复会话改变');
    s=await waitForAction(b.request_id,{timeoutMs:120000});b.pending=false;b.after=s.phase;
    await save();
  }
  if(s.phase==='run_end'&&s.can_choose) {
    if(!s.options.some(o=>o.id==='return_menu'))throw Error('结算没有返回菜单选项');
    const before=s,receipt=await request('choose',{session:s.session,revision:s.revision,choice_id:'return_menu'});
    batch.boundary={session:s.session,request_id:receipt.request_id,pending:true,at:new Date().toISOString()};
    batch.boundaries.push(batch.boundary);await save();
    s=await waitForAction(receipt.request_id,{timeoutMs:120000});
    batch.boundary.pending=false;batch.boundary.after=s.phase;
    await fs.appendFile(path.join(home,'场间操作.jsonl'),JSON.stringify(chineseAction({before,after:s,
      plan:{action:'choose',choice_id:'return_menu',reason:'结束本局并按固定顺序切换测试版本。'},requestId:receipt.request_id,step:batch.trials.length}))+'\n');
    await save();
  }
  if(s.phase!=='main_menu'||!s.can_choose)throw Error('异常场间状态 '+s.phase);
  return s;
}
async function launchVersion(version) {
  await verify(version,false);
  const {stdout:presence}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(import.meta.dirname,'lifecycle.ps1'),
    '-Source',freeze.versions[version].source,'-ProbeOnly'],{windowsHide:true});
  const previous=JSON.parse(presence.trim()).running?await finishBoundary():null;
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(import.meta.dirname,'lifecycle.ps1'),
    '-Source',freeze.versions[version].source],{windowsHide:true,maxBuffer:1024*1024});
  await fs.appendFile(path.join(home,'部署记录.log'),new Date().toISOString()+' '+version+'\n'+stdout+'\n');
  let s=await readReady(freeze.versions[version].mod_version,previous?.session);
  if(s.options.every(o=>o.id!=='new_game')) {
    if(batch.trials.length)throw Error('场间仍存在旧存档，禁止带入下一局');
    batch.status='awaiting_initial_new_game';await save();
    console.log('已有开发验证存档，请在原生主菜单打开新局选择，尚未开始正式计数。');
    const deadline=Date.now()+300000;
    while(Date.now()<deadline) {
      await sleep(1000);s=(await request('state')).state;
      if(s.phase==='deck_selection'&&s.can_choose)break;
    }
    if(s.phase!=='deck_selection'||!s.can_choose)throw Error('等待新局选择超时，正式测试未启动');
  }
  await verify(version);return s;
}
async function journal(trial) {
  if(!trial.run_id)return null;
  const bytes=await fs.readFile(path.join(runs,trial.run_id+'.jsonl'));
  const rows=bytes.toString().trim().split(/\r?\n/).map(JSON.parse);
  const resolved=new Set(rows.filter(r=>['observed','rejected'].includes(r.type)).map(r=>r.request_id));
  trial.pending=rows.filter(r=>r.type==='intent'&&!resolved.has(r.request_id)).map(r=>({request_id:r.request_id,state:r.state,plan:r.plan}));
  const finished=rows.filter(r=>r.type==='run_finished');if(finished.length>1)throw Error('一条测试记录包含多局');
  if(finished.length&&trial.pending.length)throw Error('结算后仍有未确认动作');
  if(finished.length) {trial.result=finished[0].result;trial.finish=finished[0];trial.finished_at=new Date().toISOString();}
  trial.journal_sha256=sha(bytes);trial.automatic_recoveries=rows.filter(r=>r.type==='recovered_action').length;
  const last=rows.filter(r=>r.state).at(-1)?.state;
  trial.last_state=last&&{phase:last.phase,level:last.level,score:last.score,target:last.target,session:last.session};
  trial.error=rows.filter(r=>r.type==='error').at(-1);
  return rows;
}
async function runChild(trial,resume=false) {
  const remainingMinutes=120-(Date.now()-Date.parse(trial.started_at))/60000;
  if(!(remainingMinutes>0))throw Error('本局已达到两小时上限，保留为未完成');
  const stem=`trial-${String(trial.number).padStart(2,'0')}-${trial.attempts.length+1}`;
  const stdout=path.join(home,stem+'.stdout.log'),stderr=path.join(home,stem+'.stderr.log');
  const out=await fs.open(stdout,'w'),err=await fs.open(stderr,'w');
  const env={...process.env};
  for(const key of Object.keys(env))if(key.toLowerCase()==='path')
    env[key]=env[key].split(path.delimiter).filter(p=>!/powershell/i.test(p)).join(path.delimiter);
  const args=['mcp/auto.mjs','--execute','--max-minutes',String(remainingMinutes),...(resume?['--resume',trial.run_id]:['--steps','900','--policy',policyFile])];
  const child=spawn(process.execPath,args,{cwd:freeze.versions[trial.version].source,env,windowsHide:true,stdio:['ignore',out.fd,err.fd]});
  const attempt={started_at:new Date().toISOString(),pid:child.pid,resume,remaining_minutes:remainingMinutes,stdout,stderr};trial.attempts.push(attempt);
  batch.status='running';batch.current_trial=trial.number;await save();
  let observerOpened=false;
  const discover=async()=>{
    try{
      const lines=(await fs.readFile(stdout,'utf8')).split(/\r?\n/);
      const record=lines.flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}).find(r=>r.run_id);
      if(record?.run_id&&!observerOpened){trial.run_id??=record.run_id;observerOpened=true;openPlayObserver(trial.run_id);await save();}
    }catch{}
  };
  const timer=setInterval(discover,1000);
  try {const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});attempt.exit_code=code;}
  finally{clearInterval(timer);await discover();await out.close();await err.close();attempt.finished_at=new Date().toISOString();}
  if(!trial.run_id)throw Error('没有生成对局日志');
  await journal(trial);await verify(trial.version);await save();
}
async function canResume(trial) {
  const {state:a}=await request('state');
  if(a.session!==trial.last_state?.session||!(a.can_act||a.can_choose||a.can_skip)||a.phase==='unconfirmed')return false;
  for(const pending of trial.pending||[]) {
    const receipt=await readReceipt(pending.request_id);
    if(receipt?.ok!==true||receipt.request_id!==pending.request_id||!receipt.accepted||
      a.last_action?.id!==pending.request_id||a.last_action.status!=='observed')return false;
  }
  await sleep(1000);const {state:b}=await request('state');
  return b.session===a.session&&b.revision===a.revision&&b.phase===a.phase&&
    JSON.stringify(b.last_action)===JSON.stringify(a.last_action);
}
try {
  if(checkOnly) {
    for(const version of ['1.0.3','1.0.2'])await verify(version,false);
    console.log('冻结源码、两版模组清单和游戏程序预检通过，未启动游戏或测试。');process.exit(0);
  }
  const interrupted=batch.trials.at(-1);
  if(interrupted&&!interrupted.result) {
    const active=interrupted.attempts.at(-1);
    if(active?.pid) {
      let alive=false;try{process.kill(active.pid,0);alive=true;}catch{}
      if(alive)throw Error('原测试控制器仍在运行，禁止重复启动 '+active.pid);
    }
    await journal(interrupted);
  }
  await save();
  while(batch.trials.length<40||!batch.trials.at(-1)?.result) {
    while(await exists('PAUSE')){batch.status='paused_between_trials';await save();await sleep(10000);}
    if(await exists('STOP'))throw Error('用户停止测试');
    let trial=batch.trials.at(-1);
    if(!trial||trial.result) {
      if(batch.trials.length>=40)break;
      const number=batch.trials.length+1,version=batch.order[number-1];
      const s=await launchVersion(version);
      trial={number,version,version_trial:batch.trials.filter(t=>t.version===version).length+1,
        started_at:new Date().toISOString(),session:s.session,attempts:[],launcher_recoveries:0};
      batch.trials.push(trial);await save();await runChild(trial);
    }
    while(!trial.result) {
      batch.status='checking_recovery';await save();await sleep(2000);
      if(trial.launcher_recoveries>=3||!await canResume(trial))throw Error('需要检查测试中断，保留原局 '+trial.number);
      trial.launcher_recoveries++;await runChild(trial,true);
    }
    console.log(JSON.stringify({局:trial.number,版本:trial.version,结果:trial.result,关卡:trial.finish.level,
      得分:trial.finish.score,目标:trial.finish.target}));
  }
  batch.status='completed';batch.finished_at=new Date().toISOString();await save();
  console.log(JSON.stringify({完成:40,分组:Object.fromEntries(['1.0.3','1.0.2'].map(v=>[v,{局数:batch.trials.filter(t=>t.version===v).length,
    胜局:batch.trials.filter(t=>t.version===v&&t.result==='victory').length}]))}));
}catch(error){batch.status='blocked';batch.blocker={message:error.message,stack:error.stack,at:new Date().toISOString()};await save();console.error(JSON.stringify(batch.blocker));process.exitCode=1;}
