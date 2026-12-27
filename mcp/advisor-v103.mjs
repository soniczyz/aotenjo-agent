// Optional read-only strategy advisor. No provider, network request or credential
// handling is enabled by this module. The caller supplies an explicit adapter.
const budgets=new WeakMap();
export async function adviseMenu(state,baseline,{adapter,budget=null,maxCalls=4,timeoutMs=1200,tolerance=.01}={}) {
  if(typeof adapter!=='function')return baseline;
  if(!budget) {
    budget=budgets.get(adapter)||{calls:0};budgets.set(adapter,budget);
  }
  if(typeof adapter!=='function'||!state.can_choose||baseline?.action!=='choose'||
    !['shop','path','gadget_shop'].includes(state.phase)||budget.calls>=maxCalls)return baseline;
  const scored=baseline.build?.alternatives||baseline.event_evaluation?.alternatives||[];
  const score=x=>x.net??x.value;
  const current=scored.find(x=>x.id===baseline.choice_id);
  if(!current||!Number.isFinite(score(current)))return baseline;
  budget.calls++;
  const abort=new AbortController();let timer;
  try {
    const payload={level:state.level,phase:state.phase,money:state.money,boss:state.boss_preview,
      options:(state.options||[]).map(o=>({id:o.id,name:o.label,description:o.description,price:o.price,
        enabled:o.enabled!==false,affordable:o.affordable!==false})),
      local_choices:scored.map(x=>({id:x.id,score:score(x)})),baseline:baseline.choice_id};
    const response=await Promise.race([adapter(payload,{signal:abort.signal}),new Promise((_,reject)=>{
      timer=setTimeout(()=>{abort.abort();reject(Error('timeout'));},timeoutMs);
    })]);
    const id=response?.choice_id,option=state.options?.find(o=>o.id===id),candidate=scored.find(x=>x.id===id);
    const valid=option&&option.enabled!==false&&option.affordable!==false&&option.has_space!==false&&
      option.can_obtain!==false&&candidate&&Number.isFinite(score(candidate))&&score(candidate)>=score(current)-tolerance;
    if(!valid)return {...baseline,advisor_evaluation:{status:'rejected',calls:budget.calls}};
    return {...baseline,choice_id:id,reason:'策略顾问建议已通过可选项及本地数值校验。',
      advisor_evaluation:{status:'accepted',calls:budget.calls,baseline:baseline.choice_id,choice:id}};
  } catch {
    return {...baseline,advisor_evaluation:{status:'fallback',calls:budget.calls}};
  } finally {clearTimeout(timer);}
}
