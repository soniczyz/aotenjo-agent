import {readFileSync} from 'node:fs';

const data=JSON.parse(readFileSync(new URL('../data/collection-zh-hans.json',import.meta.url),'utf8'));
const names=new Map();
const yakuNames=new Map();
for(const a of [...data.artifacts,...data.gadgets]) {
  for(const k of [a.key,'artifact_'+a.key+'_name','artifact_'+a.key]) names.set(k,a.name);
}
for(const y of data.yakus) {
  names.set(y.asset,y.name);names.set(y.asset.replace(/^yaku_/,'yakupack_')+'_name',y.name+'之书');
  for(const key of [y.asset,y.asset.replace(/^yaku_/,'')])yakuNames.set(key.toLowerCase().replace(/[^a-z0-9]/g,''),y.name);
}
export function yaku(v) {return yakuNames.get(String(v||'').toLowerCase().replace(/[^a-z0-9]/g,''))||'未知番种';}
const words={
  main_menu:'主菜单',deck_selection:'牌组选择',starter_boost:'开局增益',hand:'手牌',
  round_end:'关卡结算',money:'结算收入',shop:'遗物商店',pack_result:'书籍结算',
  path:'路线选择',gadget_shop:'小道具商店',tile_modify:'牌面强化',tile_delete:'删除牌',
  tile_add:'添加牌',boss_info:'首领规则',upgrade:'番种升级',run_end:'整局结算',
  busy:'处理中',menu:'菜单',between_rounds:'关卡之间',reward:'奖励',
  unsupported_event:'未支持事件',inventory:'库存操作',play:'出牌',discard:'弃牌',
  skip:'跳过',choose:'选择',use_gadget:'使用小道具',sell_artifact:'出售遗物',
  move_artifact:'移动遗物',sell_gadget:'出售小道具',start:'开始',new_run:'新开一局',
  starter_boost:'开局增益',continue:'继续',artifact:'遗物',book:'书籍',path:'路线',
  gadget:'小道具',shop_tile:'牌',modify_pack:'强化包',delete:'删除',upgrade:'升级',
  tile_add:'添加牌',green_deck:'绿色牌组',blue_deck:'蓝色牌组',bamboo_deck:'竹牌组',
  rainbow_deck:'彩虹牌组',scarlet:'猩红牌组',basic:'普通',ore:'矿石',desserts:'甜点',
  mech_parts:'机械零件',left:'左侧',right:'右侧',new_game:'打开新局选择',
  return_menu:'返回主菜单',resume:'继续游戏',endless:'无尽模式',leave:'离开',
  gadgets_shop:'小道具商店',tile_add_shop:'添加牌商店',tile_modify_shop:'强化牌商店',
  tile_delete_shop:'删除牌商店',wasteland:'荒地',purifying:'净化',
  unguarded:'无防护',fissure:'裂纹',fissuring:'裂纹',thunder:'雷霆',
  thundering:'雷霆',overgrown:'蔓生',toolshop:'工具店',wild:'随机',
  corrupted:'腐化',psionic:'灵能',heavenly:'天赐',cleaving:'劈裂',
  exorcising:'驱邪',none:'无',TileAddShopDestination:'添加牌商店',
  TileModifyShopDestination:'强化牌商店',TileDeleteShopDestination:'删除牌商店',
  GadgetsShopDestination:'小道具商店',ArtifactShopDestination:'遗物商店',
  WastelandDestination:'荒地',Purifying:'净化',Unguarded:'无防护',
  Fissuring:'裂纹',Thundering:'雷霆',Overgrown:'蔓生',Toolshop:'工具店',Wild:'随机',
  'Open new game selection':'打开新局选择','End round':'结束关卡',
  'Continue':'继续','Leave shop':'离开商店','Apply yaku pack':'应用番种书',
  'Continue without selecting items':'不选择物品并继续','Delete selected tiles':'删除所选牌',
  'Unknown tile':'未知牌','符: 小':'小符','符: 大':'大符'
};
Object.assign(words,{
  Unyielding:'不屈',Desireless:'无欲',Straightless:'无顺',Lossless:'无损',
  Uneven:'不均',Directionless:'无向',Unwashed:'未洗',Colorless:'无色',
  Unobstinate:'不固执',Greedless:'无贪',Knowledgeless:'无知',
  Undetermined:'未定',Powerless:'无力',Undisturbed:'未扰',
  Unstable:'不稳定',Undefeatable:'不可战胜',Unfuriten:'未振听',
  Uncomplete:'未完成',Heartless:'无心',
  route:'路线',modify:'强化',add:'添加',gadget:'小道具',
  delete:'删除',artifact_shop:'遗物商店',unknown:'未知',
  yakupack_fire_name:'火之书',yakupack_forest_name:'林之书',
  yakupack_mountain_name:'山之书',yakupack_wind_name:'风之书',
  yakupack_jushu_name:'聚数之书',yakupack_lianshun_name:'连顺之书',
  yakupack_lianke_name:'连刻之书',yakupack_jupai_name:'聚牌之书',
  yakupack_sifeng_name:'四风之书',yakupack_sanyuan_name:'三元之书',
  yakupack_yaojiu_name:'幺九之书',yakupack_bugao_name:'步高之书',
  yakupack_tongshun_name:'同顺之书'
});
// Names from the installed game's simplified-Chinese BossInfo table.
Object.assign(words,{
  Knowledgeless:'无知',Colorless:'无赤',Heartless:'无情',Greedless:'无欲',
  Desireless:'无求',Unrest:'不息',Undisturbed:'不扰',Unobstinate:'不执',
  Unwashed:'不染',Unyielding:'不移',Straightless:'不贯',Uneven:'不均',
  Unstable:'无恒',Undetermined:'不定',Unaided:'不借',Flawless:'无瑕',
  Undefeatable:'无敌',Directionless:'无道',Timeless:'不朽',Powerless:'不接',
  Unfuriten:'不振',Uncomplete:'不周',Lossless:'不失',Incorrect:'不对',Sightless:'无视',
  monsters:'怪物'
});
const reasons={
  'Continue the supported game flow.':'继续当前游戏流程。',
  'Start the explicitly configured new run.':'按已配置的牌组开始新局。',
  'Choose the starting boost with the strongest estimated benefit.':'选择预计收益最高的开局增益。',
  'Choose a native legal play by simulated round clearance.':'根据模拟过关结果选择游戏允许的出牌。',
  'Clear the adjusted target while preserving growth.':'达到调整后的目标，同时保留后续成长。',
  'Improve expected scoring against the next target within the current budget.':'在当前预算内提高应对下一目标的预计得分。',
  'No supported purchase exceeds its cost and reserve.':'可评估的商品收益不足以抵消价格和资金预留。',
  'Choose the visible route using build needs, event effects and available funds.':'综合当前构筑、事件效果和资金选择可见路线。',
  'Acquire a supported gadget with positive expected use value.':'购买预计使用收益为正的小道具。',
  'No usable gadget justifies its price or inventory space.':'可用小道具的收益不足以抵消价格或库存占用。',
  'Choose draws using visible variants, scoring routes and remaining stages.':'结合可见牌面、得分路线和剩余次数选择弃牌。',
  'The target is already reached. Advance the remaining hand.':'已经达到目标，推进剩余手牌。',
  'The native skip button is available.':'游戏当前允许跳过。',
  'Select a tile that benefits from this enhancement.':'选择适合接受强化的牌。',
  'Apply the evaluated enhancement to the selected tiles.':'将评估过的强化施加到所选牌。',
  'Leave without spending.':'不花费资金并离开。',
  'Deletion would remove useful tiles or cost more than its expected benefit.':'删牌可能移除有用的牌，或费用超过预计收益。',
  'Upgrade the pack that improves the most useful yaku.':'选择能提升最有用番种的书籍。',
  'Replace a sellable artifact after comparing the full set of legal substitutions.':'比较可行替换后出售较弱遗物。',
  'Complete the verified replacement after a confirmed sale.':'确认出售后购买已评估的替代遗物。',
  'No identified enhancement has sufficient benefit after its cost and drawbacks.':'已识别强化的收益不足以抵消费用和副作用。',
  'Select a weak tile for this removal event.':'选择对当前构筑帮助较小的牌删除。',
  'Confirm the removal at the actual native price.':'按游戏显示的实际价格确认删牌。',
  'Visible additions do not improve the build enough to justify dilution or cost.':'可添加的牌带来的收益不足以抵消牌组稀释和费用。',
  'Seek a winning draw, including splits of a losing combination.':'寻找能得分过关的进张，必要时拆开当前组合。',
  'Improve simulated round outcomes, then reanalyze the observed hand.':'先使用能改善模拟结果的道具，再根据实际手牌重新分析。',
  'Adjust enhancement targets to the evaluated set.':'将强化目标调整为评估选中的组合。',
  'Add a visible group aligned with current scoring and deck composition.':'添加符合当前得分路线和牌组构成的牌。',
  'Tile deletion is disabled by the configured policy.':'当前设置不允许删牌。',
  'Adjust the removal to the evaluated set.':'将删牌目标调整为评估选中的组合。',
  'The actual removal price exceeds the available budget.':'实际删牌价格超过可用预算。',
  'Resolve a known additive fan effect before an adjacent multiplier in the same scoring phase.':'在同一计分阶段将已知加番遗物放到相邻倍率遗物之前。',
  'Preserve resources for later plays.':'保留资源供后续出牌使用。',
  'Recover discards for the remaining scoring stages.':'为剩余计分次数恢复弃牌次数。',
  'Round rollouts favor drawing another tile.':'模拟结果倾向继续进张。',
  'Round rollouts favor this native legal play.':'模拟结果倾向当前合法出牌。',
  'score_and_stage_advanced':'得分与结算阶段均已推进。',
  'receipt_and_stable_discard_replacement':'回执和稳定的弃牌替换结果均已核实。',
  'late_observed_same_session':'同一会话中已确认迟到的操作。',
  'unsupported_event':'遇到未支持的事件。','no_supported_decision':'没有可执行的受支持选择。'
};
const tileSuit={m:'万',p:'筒',s:'索'};
const honors=['','东','南','西','北','白','发','中'];
export function tile(v) {
  const m=/^([1-9])([mpsz])$/i.exec(String(v||''));
  if(!m)return v?'未知牌':'';
  return m[2].toLowerCase()==='z'?(honors[+m[1]]||'未知字牌'):m[1]+tileSuit[m[2].toLowerCase()];
}
export function label(v) {
  if(v==null||v==='')return '';
  const s=String(v);
  if(s==='Unknown tile')return '未知牌';
  if(/^[A-Za-z]+-\d+[\u3400-\u9fff]/.test(s))
    return s.replace(/^[A-Za-z]+-(\d+)/,'第$1型');
  if(s.includes('Unknown tile'))return s.replace(/(?:[1-9][mpsz]\s*)+/gi,m=>
    m.trim().split(/\s+/).map(tile).join(' ')+' ').replace(/Unknown tile/g,'未知牌');
  if(s.includes('3D眼镜'))return s.replace('3D眼镜','三维眼镜');
  if(names.has(s))return names.get(s);
  if(words[s])return words[s];
  if(/^([1-9][mpsz])(?:\s+[1-9][mpsz])*$/i.test(s))return s.split(/\s+/).map(tile).join(' ');
  if(/^x\d+$/i.test(s))return '数量 '+s.slice(1);
  if(s.includes(' -> '))return s.split(' -> ').map(label).join(' 升级为 ');
  if(s.includes(' / '))return s.split(' / ').map(label).join(' · ');
  if(s.includes(' '))return s.split(/\s+/).map(label).join(' ');
  if(!/[a-z_]/i.test(s))return s;
  return '未识别选项';
}
export function reason(v) {return v?(reasons[v]||(!/[A-Za-z]/.test(v)?v:'根据当前状态比较可用操作')):'';}
export function state(s) {
  if(!s)return undefined;
  const out={};
  for(const [a,b] of Object.entries({session:'会话',revision:'版本序号',phase:'阶段',
    level:'关卡',stage:'结算序号',score:'得分',target:'目标',money:'资金',
    discards:'剩余弃牌次数',boss:'首领',result:'结果'})) {
    if(s[a]!==undefined&&s[a]!=='')out[b]=a==='phase'||a==='boss'?label(s[a]):a==='result'?
      ({victory:'胜利',defeat:'失败'}[s[a]]||'未知'):s[a];
  }
  if(s.last_action)out['上次操作']={编号:s.last_action.id,状态:
    ({observed:'已确认',accepted:'已接受',unconfirmed:'未确认'}[s.last_action.status]||'未知')};
  return out;
}
export function option(o) {
  if(!o)return undefined;
  const out={'选择':choice(o.id),'名称':label(o.label||o.key||o.destination_type||o.kind),'类型':label(o.kind)};
  if(o.price!==undefined)out['价格']=o.price;
  if(o.affordable!==undefined)out['资金充足']=o.affordable;
  if(o.enabled!==undefined)out['可选择']=o.enabled;
  if(o.selected!==undefined)out['已选中']=o.selected;
  if(o.on_sale!==undefined)out['免费或打折']=o.on_sale;
  if(o.variant_type)out['变体']=label(o.variant_type);
  if(o.event_name&&o.event_name!=='none')out['事件']=label(o.event_name);
  if(o.destinations)out['后续路线']=o.destinations.map(d=>({
    '地点':label(d.destination_type),'变体':label(d.variant_type||d.event_name||'none')
  }));
  if(o.tiles)out['牌组']=o.tiles.map(t=>t.unavailable?'未知牌':label(t.label));
  return out;
}
export function choice(id) {
  if(!id)return '';
  if(words[id])return words[id];
  const m=/^(buy|upgrade|gadget|book|tile|add|pack|boost):(\d+)$/.exec(id);
  if(m)return ({buy:'购买',upgrade:'升级',gadget:'小道具',book:'书籍',tile:'选择牌',
    add:'添加牌',pack:'强化包',boost:'开局增益'}[m[1]])+'第'+m[2]+'项';
  if(/^new:\d+:\d+$/.test(id))return '新开一局';
  return '其他选项';
}
