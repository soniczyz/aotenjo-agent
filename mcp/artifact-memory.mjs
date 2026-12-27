import { selectedLayouts, category } from './hand-layout-v3.mjs';
import { jigsawCounts } from './jigsaw-v3.mjs';
import {artifactText} from './artifact-text.mjs';
// Track acquisition levels for artifacts whose displayed bonuses decay each round.
export function observeArtifacts(context,state) {
  if(state?.knowledge) context.knowledge={
    ...state.knowledge, learned_yakus:state.knowledge.learned_yakus||[], active_yakus:state.knowledge.active_yakus||[], yaku_levels:state.knowledge.yaku_levels||[]};
  if(!['hand','shop'].includes(state?.phase) || !Array.isArray(state.artifacts) ||
    !Number.isFinite(state.level)) return;
  const present=new Set(state.artifacts);
  if(![...present].some(k=>String(k).includes('erhu'))) context.erhuBlocks=0;
  if(![...present].some(k=>String(k).includes('origami_bear'))) context.origamiWanMelds=0;
  for(const key of Object.keys(context.acquired)) if(!present.has(key)) delete context.acquired[key];
  for(const key of present) if(context.acquired[key]==null) {
    if(key==='artifact_dart_name'&&(state.phase==='shop'||state.level===1&&state.stage===0))context.dartTarget='Suo';
    if(String(key).includes('tricolor_flower')) context.tricolor={level:0,bounty:'Suo'};
    if(/jigsaw_(19|12|3)_name/.test(String(key))) {
      context.jigsawLevels??={}; context.jigsawLevels[key]=3;
    }
    context.acquired[key]=state.level;
    if(String(key).includes('fire_axe')) {
      const displayed=context.memory?.[key]?.description?.match(/当前\+(\d+)番/);
      context.fireAxeLevel=displayed ? Number(displayed[1]) : 5;
    }
  }
  if(![...present].some(k=>String(k).includes('fire_axe'))) context.fireAxeLevel=0;
}
export function attachArtifactDetails(context,state) {
  const details={};
  for(const key of state.artifacts||[]) {
    const live=state.inventory?.artifacts?.find(a=>a.key===key);
    const displayed=artifactText(live?.description);
    let description=artifactText(displayed,state.artifact_details?.[key]?.description,context.memory?.[key]?.description);
    const origami=String(key).includes('origami_bear'), erhu=String(key).includes('erhu');
    const xiao=String(key).includes('xiaolongbao'), fire=String(key).includes('fire_axe');
    const tricolor=String(key).includes('tricolor_flower');
    const jigsaw=/jigsaw_(19|12|3)_name/.test(String(key));
    const pipa=key==='artifact_pipa_name', candy=key==='artifact_tanghulu_name';
    const dart=key==='artifact_dart_name';
    if(!description && !origami && !xiao && !fire && !erhu && !tricolor && !jigsaw && !pipa && !candy && !dart) continue;
    const decay=description?.match(/^\+(\d+)番[\s\S]*小局结束时[\s\S]*番数-(\d+)/);
    if(!displayed && decay && Number.isFinite(context.acquired?.[key]) && Number.isFinite(state.level)) {
      const elapsed=Math.max(0,state.level-context.acquired[key]);
      description='+'+Math.max(0,Number(decay[1])-elapsed*Number(decay[2]))+'番';
    }
    const elapsed=Math.max(0,(state.level||0)-(context.acquired?.[key]??state.level??0));
    details[key]={description,...(origami?{origami_upgraded:(context.origamiWanMelds||0)>=4}:{}),
      ...(dart?{target_suit:live?.target_suit??context.dartTarget}:{}),
      ...(erhu?{erhu_blocks:(context.erhuBlocks||0)%2}:{}),
      ...(xiao?{xiaolongbao_fu:live?.level??Math.max(0,25-2*elapsed)}:{}),
      ...(candy?{tanghulu_level:live?.level??Math.max(0,8-elapsed)}:{}),
      ...(pipa?{active:live?.active??(context.pipa?.level===state.level&&context.pipa?.active===true),
        counter:live?.counter??context.pipa?.counter}:{}),
      ...(tricolor?{tricolor_level:context.tricolor?.level||0,tricolor_bounty:context.tricolor?.bounty||'Suo'}:{}),
      ...(jigsaw?{jigsaw_level:live?.level??context.jigsawLevels?.[key]??3}:{}),
      ...(fire?{fire_axe_fan:context.fireAxeLevel||0}:{})};
  }
  return {...state,artifact_details:details};
}
 // Count only confirmed plays. Native GetCurrentSelectedBlocks excludes the pair.
 export function observeArtifactPlay(context,before,plan) {
   if(plan?.action!=='play') return;
   const byId=new Map((before.tiles||[]).map(t=>[t.id,t]));
   const selected=(plan.tiles||[]).map(id=>byId.get(id));
   if(![5,6].includes(selected.length) || selected.some(t=>!t)) return;
   if(before.artifacts?.includes('artifact_dart_name')&&selectedLayouts(selected).some(l=>l.blocks.some(b=>
     b.every(t=>['Wan','Suo','Bing'].includes(category(t)))))) {
     const current=before.inventory?.artifacts?.find(a=>a.key==='artifact_dart_name')?.target_suit??context.dartTarget;
     context.dartTarget=({Suo:'Wan',Wan:'Bing',Bing:'Suo'})[current];
   }
   const jigsaws=(before.artifacts||[]).filter(k=>/jigsaw_(19|12|3)_name/.test(String(k)));
   if(jigsaws.length) {
     context.jigsawLevels??={};
     const counts=jigsawCounts(selected,before.knowledge?.settled||[]);
     for(const key of jigsaws) {
       const kind=String(key).match(/jigsaw_(19|12|3)_name/)[1];
       context.jigsawLevels[key]=Math.max(0,(context.jigsawLevels[key]??3)-(counts[kind]||0));
     }
   }
   // Native Tricolor Flower advances once when a selected meld contains its current suit.
   if(before?.artifacts?.some(k=>String(k).includes('tricolor_flower'))) {
     const info=context.tricolor||{level:0,bounty:'Suo'};
     const layouts=selectedLayouts(selected).map(l=>l.blocks.flat());
     if(layouts.length && layouts.every(bs=>bs.some(t=>category(t)===info.bounty))) {
       info.level+=3;
       info.bounty=({Suo:'Wan',Wan:'Bing',Bing:'Suo'})[info.bounty]||'Suo';
     }
     context.tricolor=info;
   }
   if(before?.artifacts?.some(k=>String(k).includes('erhu')))
     context.erhuBlocks=((context.erhuBlocks||0)+1)%2;
   if(before?.artifacts?.some(k=>String(k).includes('fire_axe'))) {
     const prior=before.knowledge?.settled||[];
     const all=[...(prior.length>=2?prior.slice(0,-2):prior),...selected];
     if(all.every(t=>!/^Feng|^Jian|^Dragon|^Wind/i.test(String(t.category)) && t.order!==1 && t.order!==9 &&
       ['Wan','Suo','Bing'].includes(String(t.category).split(':')[0].trim())))
       context.fireAxeLevel=(context.fireAxeLevel||0)+1;
   }
   if(!before?.artifacts?.some(k=>String(k).includes('origami_bear'))) return;
   const wan=selected.filter(t=>String(t.category).split(':')[0].trim()==='Wan').length;
   const count=selectedLayouts(selected).every(l=>l.blocks[0].every(t=>category(t)==='Wan')) && selectedLayouts(selected).length ? 1 : 0;
   context.origamiWanMelds=Math.min(4,(context.origamiWanMelds||0)+count);
 }
