import {selectedLayouts} from './hand-layout-v3.mjs';
import {tileKey} from './solver.mjs';
import {attachArtifactDetails} from './artifact-memory.mjs';
import {nextBlock} from './tiles-v5.mjs';

const roundKey=s=>[s.session,s.level].join('/');
const pipaKey='artifact_pipa_name';
// Enrich old public snapshots from previously confirmed blocks only. Never
// attribute the replaced pair to the next meld or carry it into another round.
export function prepareV5(state,context={}) {
  const prior=state.knowledge?.settled||[];
  const known=context.roundKey===roundKey(state)?[...(context.roundBlocks||[])]:[];
  const settled=prior.map((t,i)=>{
    if(i>=prior.length-2||t.properties)return t;
    const j=known.findIndex(old=>tileKey(old)===tileKey(t));
    return j<0?t:{...known.splice(j,1)[0],...t};
  });
  const result=attachArtifactDetails(context,state);
  return {...result,v5:true,artifact_details:{...state.artifact_details,...result.artifact_details},
    knowledge:{...state.knowledge,settled}};
}
export function updateV5(context,before,plan,after) {
  if(before?.session!==after?.session)return;
  if(before.artifacts?.includes(pipaKey)&&!after?.artifacts?.includes(pipaKey)&&after?.phase==='shop')context.pipa=null;
  if(!before.artifacts?.includes(pipaKey)&&after?.artifacts?.includes(pipaKey)&&before.phase==='shop')
    context.pipa={counter:4,active:false,level:before.level};
  if(plan?.action!=='play'||before.level!==after.level||after.stage<=before.stage)return;
  const key=roundKey(before);
  if(context.roundKey!==key||before.stage===0){context.roundBlocks=[];context.roundKey=key;}
  const ts=before.tiles.filter(t=>plan.tiles.includes(t.id)),layout=selectedLayouts(ts)[0];
  if(layout)context.roundBlocks.push(...nextBlock(before,context.roundBlocks,layout.blocks.flat(),layout.pair));
  if(!before.artifacts?.includes(pipaKey))return;
  const live=before.inventory?.artifacts?.find(a=>a.key===pipaKey);
  const old=live?.counter??context.pipa?.counter;
  const active=live?.active??(context.pipa?.level===before.level&&context.pipa?.active);
  const ratio=(after.score-before.score)/plan.prediction?.structural;
  // A resumed legacy journal can start mid-cycle. Only infer the first
  // activation after observing a large, otherwise unexplained multiplier.
  const triggered=old===0||(!Number.isInteger(old)&&!active&&ratio>2.8&&ratio<6.2);
  context.pipa={level:before.level,active:active||triggered,
    counter:triggered?4:Number.isInteger(old)?Math.max(0,old-1):undefined};
}
export function levelCoverage(state) {
  const k=state.knowledge||{},seen=new Set((k.yaku_levels||[]).filter(y=>Number.isFinite(y.level)).map(y=>y.name));
  const missing=(k.learned_yakus||[]).filter(n=>!seen.has(n));
  return {read:seen.size,expected:k.learned_yakus?.length??0,missing,
    complete:!!k.learned_yakus?.length&&!missing.length&&k.level_status?.complete!==false};
}
