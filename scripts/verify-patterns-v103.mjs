import fs from 'node:fs/promises';
import path from 'node:path';
import {frozenThirty,root} from './frozen-thirty.mjs';
import {prepareV5} from '../mcp/state-v5.mjs';
import {splitSettled,selectedLayouts} from '../mcp/hand-layout-v3.mjs';
import {projectedYakus,normalize,createFanEstimator} from '../mcp/catalog-v3.mjs';
const result={候选:0,不一致:0,番数不同:0,差异:{},样例:[],逐局:[]};
for await(const t of frozenThirty()) {
  const local={版本:t.version,局:t.number,日志:t.run_id,sha256:t.sha256,候选:0,不一致:0};
  const observed=new Set(t.rows.filter(r=>r.type==='observed').map(r=>r.request_id));
  for(const i of t.rows) {
    if(i.type!=='intent'||!observed.has(i.request_id)||!i.plan.planning?.native_candidates)continue;
    const s=prepareV5(i.state),prior=splitSettled(s.knowledge.settled),fan=createFanEstimator(s,i.plan.planning.native_candidates);
    for(const c of i.plan.planning.native_candidates) {
      const tiles=c.tiles.map(id=>s.tiles.find(t=>t.id===id)),layout=selectedLayouts(tiles)[0];
      if(!layout||!prior.valid)throw Error('候选缺少合法布局');
      const blocks=[...prior.blocks,...layout.blocks],ys=projectedYakus(tiles,blocks,prior.blocks.flat(),s);
      const actual=new Set(c.yakus.map(normalize)),predicted=new Set(ys.map(normalize));
      result.候选++;local.候选++;
      const missing=[...actual].filter(x=>!predicted.has(x)),extra=[...predicted].filter(x=>!actual.has(x));
      if(!missing.length&&!extra.length)continue;
      result.不一致++;local.不一致++;
      if(Math.abs(fan(c.yakus,blocks.length)-fan(ys,blocks.length))>1e-6)result.番数不同++;
      const key='漏算 '+missing.join(',')+' 多算 '+extra.join(',');
      result.差异[key]=(result.差异[key]||0)+1;
      if(!result.样例.some(x=>x.差异===key))result.样例.push({差异:key,版本:t.version,局:t.number,步骤:i.step,
        关卡:s.level,阶段:s.stage,番型:c.yakus,预测:ys,牌:tiles.map(t=>t.name),
        learned:s.knowledge.learned_yakus,块:blocks.map(b=>b.map(t=>t.name))});
    }
  }
  result.逐局.push(local);
}
await fs.mkdir(path.join(root,'logs/v103-replay'),{recursive:true});
await fs.writeFile(path.join(root,'logs/v103-replay/patterns.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({...result,逐局:undefined},null,2));
