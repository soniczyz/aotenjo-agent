import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
const exec=promisify(execFile),project=path.resolve(import.meta.dirname,'../..');
const home=path.resolve(process.argv[2]||path.join(project,'logs/v103-comparison'));
const sha=b=>createHash('sha256').update(b).digest('hex');
async function snapshot(dir,prefix='') {
  const out={};
  for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
    const name=prefix+entry.name;
    if(entry.isDirectory())Object.assign(out,await snapshot(path.join(dir,entry.name),name+'/'));
    else out[name]=sha(await fs.readFile(path.join(dir,entry.name)));
  }
  return out;
}
async function replaySourceHash(source) {
  const hash=createHash('sha256');
  async function visit(name) {
    const file=path.join(source,name),info=await fs.stat(file);
    if(info.isDirectory())for(const child of (await fs.readdir(file)).sort())await visit(path.join(name,child));
    else hash.update(name.replaceAll('\\','/')).update((await fs.readFile(file,'utf8')).replaceAll('\r\n','\n'));
  }
  for(const name of ['mcp','mod','config','data','package.json'])await visit(name);
  return hash.digest('hex');
}
await fs.mkdir(home,{recursive:true});
try {await fs.access(path.join(home,'freeze.json'));throw Error('冻结清单已存在，不覆盖。');}
catch(e){if(e.code!=='ENOENT')throw e;}
const result={created_at:new Date().toISOString(),versions:{},game_sha256:{},controller_sha256:{}};
for(const directory of ['mcp','mod','scripts','config','data'])
  Object.assign(result.controller_sha256,await snapshot(path.join(project,directory),directory+'/'));
result.controller_sha256['package.json']=sha(await fs.readFile(path.join(project,'package.json')));
for(const version of ['1.0.3','1.0.2']) {
  const tag='v'+version;
  const {stdout:commit}=await exec('git',['rev-parse',tag+'^{commit}'],{cwd:project,windowsHide:true});
  const zip=path.join(project,'releases','Aotenjo-Agent-'+version+'.zip');
  if(version==='1.0.3')await exec('git',['archive',tag,'--format=zip','--output='+zip],{cwd:project,windowsHide:true});
  const bytes=await fs.readFile(zip),zipHash=sha(bytes);
  if(version==='1.0.2'&&zipHash!=='b606b2acf84c343f690af7c9206c3329c929be2987e1c53bb7dbda5628cc7da0')throw Error('1.0.2 对照包哈希不匹配');
  const destination=path.join(home,'sources',version);
  try {await fs.access(destination);throw Error('源码目录已存在，不覆盖 '+version);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  await fs.mkdir(destination,{recursive:true});
  await exec('python',['-c','import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',zip,destination],{windowsHide:true});
  let source=destination;
  try {await fs.access(path.join(source,'package.json'));}catch {
    const dirs=(await fs.readdir(destination,{withFileTypes:true})).filter(d=>d.isDirectory());
    if(dirs.length!==1)throw Error('无法识别发布包目录');source=path.join(destination,dirs[0].name);
  }
  const pkg=JSON.parse(await fs.readFile(path.join(source,'package.json'),'utf8'));
  if(pkg.version!==version)throw Error('包内版本不匹配');
  if(version==='1.0.3') {
    const replay=JSON.parse(await fs.readFile(path.join(source,'docs/reports/v103-replay.json'),'utf8'));
    if(!replay.完整重规划||replay.汇总?.局数!==30||await replaySourceHash(source)!==replay.源码哈希)
      throw Error('发布包与最终三十局完整回放不一致');
    result.replay={source_sha256:replay.源码哈希,summary:replay.汇总,checks:replay.复核汇总};
  }
  result.versions[version]={tag,commit:commit.trim(),zip,zip_sha256:zipHash,source,
    mod_version:pkg.bridgeModVersion,source_sha256:await snapshot(source),
    mod_sha256:await snapshot(path.join(source,'mod/aotenjo_agent'))};
}
for(const file of ['D:/SteamLibrary/steamapps/common/Aotenjo/Aotenjo.exe',
  'D:/SteamLibrary/steamapps/common/Aotenjo/Aotenjo_Data/Managed/Assembly-CSharp.dll'])result.game_sha256[file]=sha(await fs.readFile(file));
await fs.writeFile(path.join(home,'freeze.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({冻结:Object.keys(result.versions),源码目录:home}));
