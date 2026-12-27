// Compare hypothetical yaku detection with confirmed native plays.
import { readRun } from '../mcp/journal.mjs';
import { projectedYakus, normalize, tileSuit } from '../mcp/catalog-v3.mjs';
const records=await readRun(process.argv[2]);
const measured=new Set(records.filter(r=>r.type==='decision_evaluation'&&r.measured).map(r=>r.request_id));
const key=t=>String(t.category)+'/'+t.order;
const meld=b=>b.length===3 && (b.every(t=>key(t)===key(b[0])) ||
  tileSuit(b[0])!=='honor' && b.every(t=>tileSuit(t)===tileSuit(b[0])) &&
  [...b].sort((a,c)=>a.order-c.order).every((t,i,v)=>t.order===v[0].order+i));
function layouts(tiles,prior) {
  const old=[];
  for(let i=0;i+2<prior.length;i+=3) old.push(prior.slice(i,i+3));
  const pair=prior.slice(old.length*3), out=[];
  if(tiles.length===5) {
    for(let i=0;i<5;i++) for(let j=i+1;j<5;j++) {
      const m=tiles.filter((_,k)=>k!==i&&k!==j);
      if(key(tiles[i])===key(tiles[j]) && meld(m)) out.push({blocks:[...old,m],prior:old.flat()});
    }
  } else if(tiles.length===6 && pair.length===2) {
    for(let i=0;i<6;i++) for(let j=i+1;j<6;j++) for(let k=j+1;k<6;k++) {
      const a=[tiles[i],tiles[j],tiles[k]], b=tiles.filter((_,n)=>n!==i&&n!==j&&n!==k);
      if(meld(a)&&meld(b)) out.push({blocks:[...old,a,b],prior});
    }
  }
  return out;
}
const missing=new Map(), extra=new Map();
let n=0,exact=0;
for(const r of records) {
  const p=r.plan,s=r.state;
  if(r.type!=='intent'||p?.action!=='play'||!measured.has(r.request_id)||!s?.knowledge||!s.tiles) continue;
  const tiles=p.tiles.map(id=>s.tiles.find(t=>t.id===id));
  if(tiles.some(t=>!t)) continue;
  const native=new Set((p.yakus||[]).map(normalize));
  const options=layouts(tiles,s.knowledge.settled||[]);
  let best=null,loss=Infinity;
  for(const l of options) {
    const actual=projectedYakus(tiles,l.blocks,l.prior,s), pred=new Set(actual.map(normalize));
    const miss=[...native].filter(x=>!pred.has(x)), added=[...pred].filter(x=>!native.has(x));
    if(miss.length+added.length<loss) {best={miss,added};loss=miss.length+added.length;}
  }
  if(!best) continue;
  n++; if(!loss) exact++;
  for(const x of best.miss) missing.set(x,(missing.get(x)||0)+1);
  for(const x of best.added) extra.set(x,(extra.get(x)||0)+1);
}
const top=m=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,20);
console.log(JSON.stringify({samples:n,exact,missing:top(missing),extra:top(extra)},null,2));