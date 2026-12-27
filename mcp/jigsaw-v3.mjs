import { selectedLayouts } from './hand-layout-v3.mjs';
const category=t=>String(t?.category||'').split(':')[0].trim();
const numbered=t=>['Wan','Suo','Bing'].includes(category(t));
export function jigsawCounts(tiles) {
  const layouts=selectedLayouts(tiles);
  const count=({blocks,pair},kind)=>blocks.filter(b=>{
    if(!b.every(numbered)||!pair.every(numbered)) return false;
    const sum=[...b,...pair].reduce((n,t)=>n+t.order,0);
    return kind==='19' ? sum>=20 : kind==='12' ? sum<=12 :
      b.some(t=>t.order===2)&&pair.every(t=>t.order===2);
  }).length;
  return Object.fromEntries(['19','12','3'].map(k=>[k,layouts.length?Math.min(...layouts.map(l=>count(l,k))):0]));
}
