import {currentSamples} from './context-v4.mjs';
const eventPhases=new Set(['path','tile_modify','tile_add','tile_delete','gadget_shop']);
const snapshot=s=>({money:s?.money,deck_tiles:(s?.knowledge?.deck_counts||[]).reduce((n,t)=>n+(Number(t.total)||0),0),
  debuffs:s?.knowledge?.deck_debuffs,gadgets:(s?.inventory?.gadgets||[]).map(g=>({key:g.key,uses:g.uses})),
  tiles:(s?.knowledge?.tile_templates||[]).map(t=>[t.category,t.order,t.base_fu,t.total,t.property_keys,t.debuffed]),
  artifacts:s?.artifacts||[]});
export function resetAttempt(context) {
  context.attemptSamples=[];context.attemptExamples=[];context.eventRoute=null;
  context.acquired={};context.origamiWanMelds=0;context.erhuBlocks=0;context.knowledge={};context.bossRisk=null;
  context.jigsawLevels={};context.tricolor=null;context.fireAxeLevel=0;
  context.pipa=null;context.roundBlocks=[];context.roundKey=null;context.replacement=null;
  context.dartTarget=null;
}
export function observeConfirmedDecision(context,before,plan,after,requestId) {
  if(before?.session!==after?.session)return null;
  if(plan?.inventory_action==='sell_artifact'&&before.phase==='shop'&&after.phase==='shop'&&
     plan.build?.replacement&&(before.artifacts||[]).filter(k=>k===plan.build.sold).length>
       (after.artifacts||[]).filter(k=>k===plan.build.sold).length)
    context.replacement={key:plan.build.replacement,level:before.level,session:before.session};
  else if(before.phase==='shop'||after.phase!=='shop')context.replacement=null;
  if(plan?.action==='play'&&after.level===before.level&&after.stage>before.stage) {
    context.attemptExamples??=[];
    const ids=new Set(plan.tiles||[]);
    context.attemptExamples.push({state:before,actual:after.score-before.score,total:after.score,tiles:(before.tiles||[]).filter(t=>ids.has(t.id)),
      candidate:{score:plan.estimated_base_score,fu:plan.fu,fan:plan.fan,yakus:plan.yakus||[]}});
    context.attemptExamples=context.attemptExamples.slice(-16);
  }
  if(before.phase==='path'&&plan.action==='choose') {
    const route=(before.options||[]).find(o=>o.id===plan.choice_id);
    context.eventRoute={request_id:requestId,level:before.level,choice:plan.choice_id,route};
  }
  if(!eventPhases.has(before.phase)&&!(plan.action==='inventory'&&plan.inventory_action==='use_gadget'))return null;
  const prev=snapshot(before),next=snapshot(after);
  return {request_id:requestId,route:context.eventRoute,phase:before.phase,choice:plan.choice_id,
    inventory_action:plan.inventory_action,prediction:plan.event_evaluation||null,
    actual:{money_delta:Number.isFinite(next.money)&&Number.isFinite(prev.money)?next.money-prev.money:null,
      deck_count_delta:before.knowledge&&after.knowledge?next.deck_tiles-prev.deck_tiles:null,
      debuff_delta:Number.isFinite(next.debuffs)&&Number.isFinite(prev.debuffs)?next.debuffs-prev.debuffs:null,
      gadget_inventory_changed:JSON.stringify(prev.gadgets)!==JSON.stringify(next.gadgets),
      tile_summary_changed:before.knowledge?.tile_templates&&after.knowledge?.tile_templates?
        JSON.stringify(prev.tiles)!==JSON.stringify(next.tiles):null},before:prev,after:next};
}
export function addAttemptSample(context,sample) {
  if(!sample)return;context.attemptSamples??=[];context.attemptSamples.push(sample);
  context.attemptSamples=context.attemptSamples.slice(-64);context.samples=currentSamples(context);
}
