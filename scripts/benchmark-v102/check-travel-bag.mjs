// Offline counterfactual only. The frozen scorer and game are unchanged.
import fs from 'node:fs/promises';
import path from 'node:path';
import * as zh from './choice-zh.mjs';
import {batch,runs,output,load} from './common.mjs';
const {prepareV5}=await load('state-v5.mjs');
const {predictScore}=await load('catalog-v3.mjs');
const cases=[];
for(const t of batch.trials) {
  const rows=(await fs.readFile(path.join(runs,t.run_id+'.jsonl'),'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  const intents=new Map(rows.filter(r=>r.type==='intent').map(r=>[r.request_id,r]));
  for(const r of rows.filter(x=>x.type==='observed'&&!x.recovered)) {
    const i=intents.get(r.request_id),s=i?.state,p=i?.plan,a=r.state;
    if(s?.phase!=='hand'||p?.action!=='play'||a?.level!==s.level||!(a.stage>s.stage)||
      !s.artifacts?.some(k=>['artifact_travel_bag_name','artifact_climbing_kit_name'].includes(k)))continue;
    const actual=a.score-s.score;if(!(actual>0))continue;
    const prepared=prepareV5(s), tiles=p.tiles.map(id=>prepared.tiles.find(v=>v.id===id));
    const candidate={...p,score:p.estimated_base_score};
    const blocked=new Set(s.artifacts.slice(0,3).filter(k=>!['artifact_travel_bag_name','artifact_climbing_kit_name'].includes(k)));
    const filtered={...prepared,artifacts:prepared.artifacts.filter(k=>!blocked.has(k))};
    const before=predictScore(prepared,candidate,tiles).mean,after=predictScore(filtered,candidate,tiles).mean;
    cases.push({'局':t.number,'步骤':i.step,'关卡':s.level,'请求编号':i.request_id,
      '前三位置遗物':s.artifacts.slice(0,3).map(zh.label),'实得':actual,
      '原估计':before,'排除前三位置后估计':after,
      '原误差':Math.abs(before/actual-1),'排除后误差':Math.abs(after/actual-1)});
  }
}
const mean=k=>cases.length?cases.reduce((n,x)=>n+x[k],0)/cases.length:null;
const summary={'说明':'简化反事实，仅移除前三位置遗物的计分输入，可能同时改变其他遗物的联动计数。不能代替原生事件级模拟。',
  '手数':cases.length,'原估计平均绝对相对误差':mean('原误差'),
  '排除后平均绝对相对误差':mean('排除后误差'),
  '误差改善手数':cases.filter(x=>x['排除后误差']<x['原误差']).length,'逐手':cases};
await fs.writeFile(path.join(output,'旅行包反事实.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({...summary,'逐手':undefined}));
