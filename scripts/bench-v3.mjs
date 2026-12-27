import { performance } from 'node:perf_hooks';
import { planRoundV3 } from '../mcp/planner-v3.mjs';
import { makeHistoryModel } from '../mcp/ledger-v3.mjs';
const types=['Wan','Suo','Bing'], tiles=[];
for(let i=0;i<17;i++) tiles.push({id:(i+1)+':'+(i+1),category:types[i%3]+': 0',
  order:1+Math.floor(i/3)%9,base_fu:8-(i%6)});
const deck_counts=types.flatMap(s=>Array.from({length:9},(_,i)=>({category:s+': 0',order:i+1,unseen:2})));
const state={can_act:true,session:'bench',revision:1,level:5,stage:1,max_stage:4,score:500,
  target:4000,discards:12,tiles,artifacts:['artifact_bank_card_name'],boss:'',
  knowledge:{settled:[],active_yakus:[],deck_counts}};
const candidates=[{tiles:tiles.slice(0,6).map(t=>t.id),score:120,fu:30,fan:4,yakus:['Base','PingHu']}];
const analysis={status:'done',session:'bench',revision:1,candidates};
const start=performance.now();
const result=planRoundV3(state,analysis,{model:makeHistoryModel(),trials:Number(process.argv[2]||8),maxPlays:4});
console.log(JSON.stringify({milliseconds:Math.round(performance.now()-start),action:result?.action,
  trials:result?.planning?.trials}));
