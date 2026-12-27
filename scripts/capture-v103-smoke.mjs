import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const ids=['1ef310f10bcc861d7685ea577493cb16','30a542633fcfd51773a66255e99967af','6fe22f301f58919595dd4752e9d5f0a7'];
const result={说明:'部署验证局，排除正式胜率。三段续跑对应不同部署检查点，最后一段读档回到第十二关起点，不能视为三场独立对局。',记录:[]};
for(const id of ids) {
  const file=path.join(os.homedir(),'AppData/Local/AotenjoAgent/runs',id+'.jsonl');
  const bytes=await fs.readFile(file),rows=bytes.toString().trim().split(/\r?\n/).map(JSON.parse);
  const observed=new Set(rows.filter(r=>r.type==='observed').map(r=>r.request_id));
  const intents=rows.filter(r=>r.type==='intent'),examples=[];
  for(const i of intents) {
    if(!observed.has(i.request_id))continue;
    const s=i.state;
    if(s.boss_preview?.visible&&!examples.some(e=>e.关卡===s.level))examples.push({步骤:i.step,请求编号:i.request_id,
      关卡:s.level,预览:s.boss_preview,实际首领:s.boss,实际规则:s.boss_rules,
      非初始番种数量:s.knowledge?.non_native_yaku_count,遗物容量:s.inventory?.artifact_capacity,
      遗物空位:s.inventory?.artifact_free_slots,遗物例:s.inventory?.artifacts?.[0]});
  }
  result.记录.push({运行编号:id,日志哈希:createHash('sha256').update(bytes).digest('hex'),确认操作:observed.size,
    未确认操作:intents.filter(i=>!observed.has(i.request_id)&&!rows.some(r=>r.request_id===i.request_id&&r.type==='rejected')).length,
    结果:rows.find(r=>r.type==='run_finished'),样例:examples});
}
await fs.writeFile(path.join(root,'docs/reports/v103-native-smoke.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result.记录.map(r=>({运行编号:r.运行编号,确认:r.确认操作,未确认:r.未确认操作,结果:r.结果?.result,样例:r.样例.length}))));
