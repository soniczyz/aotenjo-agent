import fs from 'node:fs/promises';
import path from 'node:path';
import {collection,predictScore} from '../mcp/catalog-v3.mjs';
const root=path.resolve(import.meta.dirname,'..');
const cases=collection.artifacts.map(a=>{
  const key='artifact_'+a.key+'_name';
  const tiles=[1,2,3,7,7].map((order,id)=>({category:'Wan',order,base_fu:6,id:String(id)}));
  const state={v5:true,level:5,max_stage:4,stage:0,artifacts:[key],
    knowledge:{settled:[],learned_yakus:['Base','PingHu'],non_native_yaku_count:7},
    inventory:{artifacts:[{key,index:1,level:3,counter:1,target_suit:'Suo',non_native_yaku_count:7}]}};
  const p=predictScore(state,{fu:30,fan:5,score:150,yakus:['Base']},tiles);
  return {名称:a.name,内部编号:a.key,静态说明:!!a.description,动态描述:!!a.description?.includes('{'),
    探针中模型识别:!p.effects.unknown.includes(key),仍不完整:p.effects.incomplete,
    独立原生测试:'尚未逐件完成',本批实机验证:'尚未开始'};
});
const report={说明:'探针只表示模型在给定输入中报告识别，不等于效果全部实现。独立测试和实机一致分别核验。',
  遗物:cases,小道具:collection.gadgets.map(g=>({名称:g.name,内部编号:g.key,静态说明:!!g.description,
    自动评估支持:['rice','red_marker','whisk','ink_brush','whistle','mini_brush','magic_brush_wan','magic_brush_suo','magic_brush_bing'].includes(g.key),
    本批实机验证:'尚未开始'}))};
await fs.writeFile(path.join(root,'docs/reports/v103-effect-coverage.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({遗物:cases.length,有说明:cases.filter(c=>c.静态说明).length,探针识别:cases.filter(c=>c.探针中模型识别).length,
  道具:report.小道具.length,自动评估支持:report.小道具.filter(g=>g.自动评估支持).length}));
