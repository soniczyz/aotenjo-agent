// Offline evidence from the frozen benchmark. No bridge or game actions.
import fs from 'node:fs/promises';
import path from 'node:path';
import * as zh from './choice-zh.mjs';
import {batch,runs,output,load} from './common.mjs';
const {prepareV5}=await load('state-v5.mjs');
const {splitSettled,selectedLayouts}=await load('hand-layout-v3.mjs');
const {normalize,projectedYakus,createFanEstimator}=await load('catalog-v3.mjs');
if(batch.status!=='completed'||batch.trials.length!==20)throw Error('须在二十局结束后验证');
const result={'版本':batch.version,'提交':batch.commit,'逐局':[],'汇总':{
  '确认操作':0,'未确认操作':0,'手牌决策':0,'弃牌受支配备选':0,'选择受支配弃牌':0,
  '首领目标可比':0,'首领目标误差超过万分之一':0,'原生番型候选':0,'番型不一致':0,'差异改变估计番数':0,'无法比较番型':0,
  '商店章底预算':0,'章底准备启用':0,'遗物替换':0,'首领战术决策':0,'小道具使用':0,
  '小道具模拟改善':0,'自动恢复记录':0,'恢复回执':0,'模型未知效果出现次数':0},
  '证据样例':{'目标':[],'替换':[],'道具':[],'首领':[],'番型差异':[]},
  '番型差异统计':{}};
const add=(o,k,n=1)=>{o[k]+=n;};
const total=result['汇总'], examples=result['证据样例'];
for(const t of batch.trials) {
  const rows=(await fs.readFile(path.join(runs,t.run_id+'.jsonl'),'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  const intent=new Map(rows.filter(r=>r.type==='intent').map(r=>[r.request_id,r]));
  const observed=new Set(rows.filter(r=>r.type==='observed').map(r=>r.request_id));
  const pending=new Set(intent.keys());
  for(const r of rows)if(['observed','rejected'].includes(r.type))pending.delete(r.request_id);
  const local={'局':t.number,'结果':t.result==='victory'?'胜利':'失败','关卡':t.finish.level,
    '得分':t.finish.score,'目标':t.finish.target,'确认操作':observed.size,'未确认操作':pending.size};
  result['逐局'].push(local);add(total,'确认操作',observed.size);add(total,'未确认操作',pending.size);
  for(const r of rows) {
    if(r.type==='recovered_action')add(total,'自动恢复记录');
    if(r.type==='receipt_recovered')add(total,'恢复回执');
    if(r.type!=='observed')continue;
    const i=intent.get(r.request_id);if(!i)continue;
    const s=i.state,p=i.plan,a=r.state,ref={'局':t.number,'步骤':i.step,'关卡':s.level,'请求编号':i.request_id};
    if(s.phase==='shop'&&p.build?.chapter) {
      add(total,'商店章底预算');
      if(p.build.prepare)add(total,'章底准备启用');
    }
    if(p.inventory_action==='sell_artifact'&&p.build?.replacement) {
      add(total,'遗物替换');
      if(examples['替换'].length<5)examples['替换'].push({...ref,'出售':zh.label(p.build.sold),
        '拟购买':zh.label(p.build.replacement),'预计增益':p.build.estimatedGain});
    }
    if(p.inventory_action==='use_gadget') {
      add(total,'小道具使用');const e=p.gadget_evaluation;
      if(e) {
        const improved=e.after?.wins>e.before?.wins||
          (e.after?.wins===e.before?.wins&&e.after?.progress>e.before?.progress);
        if(improved)add(total,'小道具模拟改善');
        if(examples['道具'].length<5)examples['道具'].push({...ref,'道具':zh.label(e.key),
          '模拟次数':e.trials,'使用前':{'通过次数':e.before?.wins,'进度':e.before?.progress},
          '使用后':{'通过次数':e.after?.wins,'进度':e.after?.progress}});
      }
    }
    if(s.phase!=='hand')continue;
    add(total,'手牌决策');
    const plan=p.planning;
    if(plan?.boss_tactics?.length) {
      add(total,'首领战术决策');
      if(examples['首领'].length<5&&s.level%4===0)examples['首领'].push({...ref,
        '首领':zh.label(s.boss),'操作':zh.label(p.action),'规则数':plan.boss_tactics.length});
    }
    const alts=plan?.alternatives||[];
    add(total,'弃牌受支配备选',alts.filter(x=>x.action==='discard'&&x.dominated).length);
    if(p.action==='discard'&&alts.some(x=>x.action==='discard'&&x.tile_id===p.tile_id&&x.dominated))
      add(total,'选择受支配弃牌');
    if(p.action==='play') {
      add(total,'模型未知效果出现次数',(p.prediction?.effects?.unknown||[]).length);
      if(s.level%4===0&&p.target_prediction?.after>0&&a?.level===s.level&&a.stage>s.stage&&a.target>0) {
        add(total,'首领目标可比');
        const error=Math.abs(p.target_prediction.after/a.target-1);
        if(error>1e-4)add(total,'首领目标误差超过万分之一');
        if(s.level%4===0&&examples['目标'].length<8)examples['目标'].push({...ref,
          '预测':p.target_prediction.after,'实测':a.target,'相对误差':error});
      }
    }
    if(!plan?.native_candidates?.length||!s.knowledge)continue;
    const prepared=prepareV5(s),prior=splitSettled(prepared.knowledge.settled);
    const fan=createFanEstimator(prepared,plan.native_candidates);
    for(const c of plan.native_candidates) {
      const tiles=c.tiles.map(id=>prepared.tiles.find(v=>v.id===id)), layout=selectedLayouts(tiles)[0];
      if(!layout||!prior.valid){add(total,'无法比较番型');continue;}
      const projected=projectedYakus(tiles,[...prior.blocks,...layout.blocks],prior.blocks.flat(),prepared);
      const predicted=new Set(projected.map(normalize));
      const native=new Set(c.yakus.map(normalize));
      add(total,'原生番型候选');
      const mismatch=[...native].some(y=>!predicted.has(y))||[...predicted].some(y=>!native.has(y));
      if(mismatch) {
        add(total,'番型不一致');
        const n=prior.blocks.length+layout.blocks.length;
        if(Math.abs(fan(c.yakus,n)-fan(projected,n))>1e-6)add(total,'差异改变估计番数');
        const missing=[...native].filter(v=>!predicted.has(v)).map(zh.yaku).sort().join('、')||'无';
        const extra=[...predicted].filter(v=>!native.has(v)).map(zh.yaku).sort().join('、')||'无';
        const key='漏算 '+missing+'，多算 '+extra;
        result['番型差异统计'][key]=(result['番型差异统计'][key]||0)+1;
        if(examples['番型差异'].length<5)examples['番型差异'].push({...ref,'游戏番型':[...native].map(zh.yaku),
          '预测番型':[...predicted].map(zh.yaku)});
      }
    }
  }
}
await fs.writeFile(path.join(output,'实机改动验证.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result['汇总']));
