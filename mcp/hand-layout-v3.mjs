// Normal play selects one meld or kong and a new pair. Settled blocks persist.
export const category=t=>String(t?.category||'').split(':')[0].trim();
const same=(a,b)=>category(a)===category(b)&&a.order===b.order;
const numbered=t=>['Wan','Suo','Bing'].includes(category(t));
function block(a) {
  if(a.length===4) return a.every(t=>same(t,a[0])) ||
    a.every(t=>category(t)==='Feng') && new Set(a.map(t=>t.order)).size===4;
  if(a.length!==3) return false;
  return a.every(t=>same(t,a[0])) || a.every(t=>numbered(t)&&category(t)===category(a[0])) &&
    [...a].sort((x,y)=>x.order-y.order).every((t,i,v)=>t.order===v[0].order+i);
}
export function splitSettled(tiles=[]) {
  if(!tiles.length) return {blocks:[],pair:[],valid:true};
  if(tiles.length<2) return {blocks:[],pair:[],valid:false};
  const pair=tiles.slice(-2), body=tiles.slice(0,-2);
  function parse(i) {
    if(i===body.length) return [];
    for(const n of [4,3]) {
      const b=body.slice(i,i+n);
      if(b.length!==n || !block(b)) continue;
      const rest=parse(i+n);
      if(rest) return [b,...rest];
    }
    return null;
  }
  const blocks=parse(0);
  return {blocks:blocks||[],pair,valid:Boolean(blocks)&&same(pair[0],pair[1])};
}
export function selectedLayouts(tiles=[]) {
  if(![5,6].includes(tiles.length)) return [];
  const out=[];
  for(let i=0;i<tiles.length;i++) for(let j=i+1;j<tiles.length;j++) {
    if(!same(tiles[i],tiles[j])) continue;
    const b=tiles.filter((_,k)=>k!==i&&k!==j);
    if(block(b)) out.push({blocks:[b],pair:[tiles[i],tiles[j]]});
  }
  return out;
}
