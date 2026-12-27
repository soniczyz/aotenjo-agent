import * as zh from './log-zh-labels.mjs';
export function chineseAction({before,plan,after,requestId,step}) {
  const option=before.options?.find(o=>o.id===plan.choice_id);
  const ids=(plan.target||'').split('|')[0].split(',');
  const item=plan.inventory_action?.includes('artifact')?before.inventory?.artifacts?.find(a=>a.index===plan.index):
    before.inventory?.gadgets?.find(a=>a.index===plan.index);
  const out={步骤:step,请求编号:requestId,阶段:zh.label(before.phase),操作:zh.label(plan.inventory_action||plan.action),
    选择:option?zh.option(option):plan.choice_id?zh.choice(plan.choice_id):item?zh.label(item.key):undefined,
    选中牌:(plan.tiles||[plan.tile_id,...ids]).filter(Boolean).map(id=>
      zh.label([...before.tiles||[],...before.settled_tiles||[]].find(t=>t.id===id)?.name)),
    理由:zh.reason(plan.reason),之前:zh.state(before),之后:zh.state(after),确认:'已观察到操作结果'};
  if(plan.target?.includes('|'))out.目标花色=({Wan:'万子',Bing:'筒子',Suo:'索子'})[plan.target.split('|')[1]];
  if(before.boss_preview)out.章底首领={关卡:before.boss_preview.level,名称:zh.label(before.boss_preview.name),
    继承规则:before.boss_preview.inherited?.map(zh.label)};
  if(plan.prediction)out.得分估计={平均:plan.prediction.mean,下界:plan.prediction.low,上界:plan.prediction.high,
    可保底下界:plan.prediction.safe_low,未建模:plan.prediction.effects?.unknown?.map(zh.label),
    不完整效果数:plan.prediction.effects?.incomplete?.length,
    实得:before.level===after.level?after.score-before.score:undefined};
  if(plan.build)out.构筑比较={资金预留:plan.build.reserve,章底目标:plan.build.chapter?.stress,
    准备首领:plan.build.prepare,购买备选:plan.build.alternatives?.map(a=>({项目:zh.label(a.key),净收益:a.net})),
    组合备选数:plan.build.joint?.length||0};
  if(plan.gadget_evaluation)out.道具比较={模拟次数:plan.gadget_evaluation.trials,
    使用前通过次数:plan.gadget_evaluation.before.wins,使用后通过次数:plan.gadget_evaluation.after.wins,
    随机分支数:plan.gadget_evaluation.random_branches,保留价值:plan.gadget_evaluation.reservation_cost};
  return out;
}
