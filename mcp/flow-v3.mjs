function starterValue(option) {
  const text=String(option.description||'').replace(/<[^>]+>/g,'').replace(/\s+/g,'');
  let value=0;
  if(/遗物格/.test(text)) value+=1.05;
  if(/小道具栏位/.test(text)) value+=.42;
  if(/遗物(?!格)|获得.*遗物/.test(text)) value+=.85;
  if(/可重复使用小道具/.test(text)) value+=.50;
  if(/随机.*数牌.*霓虹色|数牌.*染为/.test(text)) value+=.72;
  if(/随机强化过的数牌|随机强化.*数牌/.test(text)) value+=.30;
  if(/橡皮擦/.test(text)) value+=.22;
  const money=text.match(/获得(\d+)/);
  const loss=text.match(/失去(\d+)/);
  if(money) value+=Math.min(.75,Number(money[1])*.04);
  if(loss) value-=Number(loss[1])*.04;
  if(/目标得分\+\d+%/.test(text)) value-=1.5;
  if(/获得.*腐化牌/.test(text)) value-=.9;
  return value;
}

// Reconstruct completed deck trials using confirmed menu actions.
export function restoreDeckHistory(records=[]) {
  const choices=new Map(), results=[];
  let activeDeck=null;
  for(const r of records) {
    if(r.type==='intent' && r.state?.phase==='deck_selection' && /^new:\d+:\d+$/.test(r.plan?.choice_id||''))
      choices.set(r.request_id,r.plan.choice_id);
    if(r.type==='observed' && choices.has(r.request_id)) activeDeck=choices.get(r.request_id);
    if(r.type==='run_finished' && activeDeck) {
      results.push({deck:activeDeck,result:r.result,level:r.level,score:r.score,target:r.target});
      activeDeck=null;
    }
  }
  return {activeDeck,results};
}
function deckValue(id,results) {
  const trials=results.filter(r=>r.deck===id);
  if(!trials.length) return Infinity;
  const progress=trials.reduce((sum,r)=>{
    const ratio=r.target>0 ? Math.max(0,Math.min(1,r.score/r.target)) : 0;
    const completion=r.result==='victory' ? 1 : Math.max(0,Math.min(1,((r.level||1)-1+ratio)/16));
    return sum+completion*completion;
  },0)/trials.length;
  return progress+.30*Math.sqrt(Math.log(results.length+2)/(trials.length+1));
}

// Explicit flow for the until-victory runner.
export function planFlowV3(state,context={}) {
  if(!state?.can_choose) return null;
  const opts=state.options||[];
  const pick=(o,reason)=>o ? {action:'choose',choice_id:o.id,reason} : null;
  if(state.phase==='main_menu')
    return pick(opts.find(o=>o.id==='resume') || opts.find(o=>o.id==='new_game'),'Resume saved progress when available.');
  if(state.phase==='deck_selection') {
    const results=context.deckResults||[];
    const decks=opts.filter(o=>o.kind==='new_run' && (o.ascension==null || o.ascension===0))
      .sort((a,b)=>deckValue(b.id,results)-deckValue(a.id,results) ||
        a.id.localeCompare(b.id,undefined,{numeric:true}));
    return pick(decks[0],'Choose an unlocked starting deck using recorded results and exploration.');
  }
  if(state.phase==='starter_boost') {
    const boosts=opts.filter(o=>o.kind==='starter_boost')
      .sort((a,b)=>starterValue(b)-starterValue(a) || a.id.localeCompare(b.id,undefined,{numeric:true}));
    return pick(boosts[0],'Choose the starting boost with the strongest estimated benefit.');
  }
  if(state.phase==='run_end' && state.result==='defeat')
    return pick(opts.find(o=>o.id==='return_menu'),'Return to the menu after a defeat.');
  return null;
}
