// Synthetic CPU benchmark. It never connects to or operates the game.
import { planRound } from '../mcp/round-search.mjs';
const types=['Wan: 0','Suo: 1','Bing: 2'];
const v=[[0,1],[0,2],[0,3],[0,3],[0,4],[0,5],[1,1],[1,2],[1,3],[1,3],[1,4],[1,5],[2,2],[2,3],[2,4],[2,4],[2,5]];
const tiles=v.map(([s,order],i)=>({id:(i+1)+':'+(i+1),category:types[s],order,base_fu:6}));
function meld(a) {
  if(a.length!==3)return false;
  const b=[...a].sort((x,y)=>x.order-y.order);
  return b.every(x=>x.category===b[0].category) &&
    (b.every(x=>x.order===b[0].order)||(b[1].order===b[0].order+1&&b[2].order===b[0].order+2));
}
function good(a) {
  if(a.length===5) {
    for(let i=0;i<5;i++) for(let j=i+1;j<5;j++)
      if(a[i].category===a[j].category&&a[i].order===a[j].order&&meld(a.filter((_,k)=>k!==i&&k!==j)))return true;
  } else {
    for(let mask=0;mask<64;mask++) {
      const x=a.filter((_,k)=>mask>>k&1);
      if(x.length===3&&meld(x)&&meld(a.filter((_,k)=>!(mask>>k&1))))return true;
    }
  }
  return false;
}
const candidates=[];
function combos(a,start,n) {
  if(!n) {
    if(good(a)) candidates.push({tiles:a.map(t=>t.id),score:180+(candidates.length%10)*12,fu:30,fan:6,yakus:['PingHu']});
    return;
  }
  for(let i=start;i<=tiles.length-n;i++)combos([...a,tiles[i]],i+1,n-1);
}
combos([],0,5);combos([],0,6);
const deck_counts=types.flatMap(category=>Array.from({length:9},(_,i)=>({category,order:i+1,unseen:2})));
const state={can_act:true,session:'a',revision:1,stage:0,max_stage:4,score:0,target:5000,discards:12,tiles,artifacts:[],knowledge:{deck_counts}};
const analysis={session:'a',revision:1,status:'done',candidates:candidates.slice(0,64)};
for(const trials of [4,24,64]) {
  const t=performance.now(),p=planRound(state,analysis,{trials,maxPlays:6});
  console.log(JSON.stringify({candidates:candidates.length,trials,ms:Math.round(performance.now()-t),action:p?.action,alternatives:p?.planning?.alternatives.length}));
}

