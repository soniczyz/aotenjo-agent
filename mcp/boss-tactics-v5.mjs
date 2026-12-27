import {hasBoss,numbered,attr,unstableSuppresses} from './tiles-v5.mjs';
import {category} from './hand-layout-v3.mjs';
import {findYaku} from './catalog-v3.mjs';

// Retention costs guide draw candidates. Native scores and rollout target
// transitions still decide which legal action is selected.
export function bossTactics(state) {
  const active=name=>!state.boss_rules?.harder&&hasBoss(state,name);
  const seen=new Set(state.risk?.seen||[]);
  const rules=[];
  if(active('Straightless'))rules.push('reuse_numbers');
  if(active('Desireless'))rules.push('high_numbers');
  if(active('Colorless'))rules.push('avoid_red');
  if(active('Unwashed'))rules.push('alternate_suits');
  if(active('Unyielding'))rules.push('conserve_discards');
  if(active('Directionless'))rules.push('reuse_yakus');
  if(active('Knowledgeless'))rules.push('consume_rare_levels_once');
  if(active('Greedless'))rules.push('reserve_boss_money');
  if(active('Undetermined'))rules.push('resample_unused_suits');
  if(active('Powerless'))rules.push('resample_unused_suppression');
  if(active('Undisturbed'))rules.push('prefer_unsuppressed_copies');
  if(active('Unstable'))rules.push('alternate_parity_and_honors');
  if(active('Undefeatable'))rules.push('seek_multiplier_combinations');
  if(active('Unobstinate'))rules.push('avoid_repeated_faces');
  if(active('Unfuriten'))rules.push('protect_matching_tiles');
  if(active('Uncomplete'))rules.push('reuse_meld_suit');
  if(active('Heartless'))rules.push('protect_terminal_pairs');
  const fixed=(state.settled||state.knowledge?.settled||[]).slice(0,-2);
  function retention(t) {
    let value=0;
    if(active('Straightless'))value+=numbered(t)?seen.has(t.order)?.65:-.2:.45;
    if(active('Desireless')&&(numbered(t)&&t.order<5||category(t)==='Jian'))value-=.45;
    const suppressed=attr(t,'mask')==='suppressed_mask';
    if(active('Colorless')&&t.red===true&&!suppressed)value-=.4;
    // Undisturbed has already suppressed a subset at round start. Trust
    // public physical variants instead of applying the random effect twice.
    if(active('Undisturbed')&&suppressed)value-=.85;
    if(active('Unstable')&&state.stage<state.max_stage-1&&unstableSuppresses(state,t))value-=.4;
    if(active('Unobstinate')&&fixed.some(u=>category(u)===category(t)&&u.order===t.order))value-=.35;
    if(active('Unwashed')||active('Uncomplete')) {
      const repeated=fixed.some(u=>category(u)===category(t));
      if(active('Unwashed')&&repeated)value-=.45;
      if(active('Uncomplete')&&repeated)value+=.35;
    }
    if(active('Undetermined')&&!numbered(t))value+=.35;
    return value;
  }
  return {rules,retention};
}
export function knowledgeAfterBossPlay(state,yakus) {
  if(state.boss_rules?.harder||!hasBoss(state,'Knowledgeless'))return state.knowledge;
  const stolen=new Set((yakus||[]).filter(n=>{
    const r=findYaku(n);return r?.rarity>0&&![70,71].includes(r.fixed);
  }));
  if(!stolen.size)return state.knowledge;
  const removed=n=>[...stolen].some(y=>findYaku(y)?.fixed===findYaku(n)?.fixed);
  return {...state.knowledge,learned_yakus:(state.knowledge?.learned_yakus||[]).filter(n=>!removed(n)),
    yaku_levels:(state.knowledge?.yaku_levels||[]).map(y=>removed(y.name)?{name:y.name,level:0}:y),
    fan_hints:(state.knowledge?.fan_hints||[]).filter(y=>!removed(y.name))};
}
