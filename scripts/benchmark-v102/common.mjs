import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
export const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const source=path.resolve(process.env.AOTENJO_FROZEN_SOURCE||project);
export const runs=path.resolve(process.env.AOTENJO_AGENT_LOG_DIR||
  path.join(os.homedir(),'AppData','Local','AotenjoAgent','runs'));
export const output=path.resolve(process.env.AOTENJO_LIVE_OUTPUT||path.join(project,'logs','v102-reproduced'));
const manifest=process.env.AOTENJO_LIVE_MANIFEST||path.join(project,'docs','reports','v102-20games-manifest.json');
export const batch=JSON.parse(await fs.readFile(manifest,'utf8'));
if(batch.version!=='1.0.2'||batch.commit!=='c1cfc3d1d501e83adbe54a0df30a95bddf6b922d'||
  batch.status!=='completed'||batch.trials.length!==20)throw Error('测试清单版本或局数不匹配');
for(const [name,expected] of Object.entries(batch.source_normalized_sha256)) {
  const text=(await fs.readFile(path.join(source,name),'utf8')).replace(/\r\n/g,'\n');
  if(createHash('sha256').update(text).digest('hex')!==expected)throw Error('冻结源码校验失败 '+name);
}
for(const trial of batch.trials) {
  const bytes=await fs.readFile(path.join(runs,trial.run_id+'.jsonl'));
  if(createHash('sha256').update(bytes).digest('hex')!==trial.journal_sha256)
    throw Error('原始日志校验失败，第 '+trial.number+' 局');
}
await fs.mkdir(output,{recursive:true});
export const load=async file=>import(pathToFileURL(path.join(source,'mcp',file)));
