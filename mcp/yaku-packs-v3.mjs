import { readFileSync } from 'node:fs';
import { findYaku, normalize } from './catalog-v3.mjs';

const packs=JSON.parse(readFileSync(new URL('../data/yaku-packs.json',import.meta.url),'utf8')).packs;
const byName=new Map(packs.map(p=>[normalize(p.name),p]));
const tiers=['common','rare','epic','legendary','ancient'];
const frequent=new Set(['base','queyimen','wuzi','pinghu','duanyao']);
function findPack(key) {
  return byName.get(normalize(String(key||'').replace(/^yakupack_/i,'').replace(/_name$/i,'')));
}
export function packValue(key,{knowledge={},samples=[],level=1,routeWeights={}}={}) {
  const pack=findPack(key);
  if(!pack) return null;
  const recent=samples.filter(s=>Array.isArray(s.yakus)&&s.yakus.length).slice(-32);
  const learned=new Set((knowledge.learned_yakus||[]).map(normalize));
  const active=new Set((knowledge.active_yakus||[]).map(normalize));
  const frequency=new Map();
  for(const sample of recent) for(const name of new Set(sample.yakus.map(normalize)))
    frequency.set(name,(frequency.get(name)||0)+1);
  const weights=[...pack.weights];
  if(level<=0) weights[0]*=2;
  else if(level===1) {weights[0]*=2;weights[1]*=3;}
  else if(level===2) {weights[1]*=3;weights[2]*=2;}
  else if(level===3) {weights[2]*=4;weights[3]*=4;}
  else {weights[0]=Math.floor(weights[0]/5);weights[3]*=2;}
  let total=0, value=0;
  for(let i=0;i<tiers.length;i++) {
    const pool=pack[tiers[i]].map(name=>({name:normalize(name),row:findYaku(name)})).filter(x=>x.row);
    if(!pool.length || weights[i]<=0) continue;
    const mean=pool.reduce((sum,{name,row})=>{
      const prior=Math.max(frequent.has(name)?.55:.06,routeWeights[name]||0);
      const chance=((frequency.get(name)||0)+8*prior)/(recent.length+8);
      const gain=learned.has(name) ? Math.max(.25,row.levelingFactor||1)
        : Math.max(1,row.fullFan-Math.floor(row.fullFan/2));
      return sum+chance*Math.log1p(gain/Math.max(3,Number(recent.at(-1)?.fan)||5))+(active.has(name)?.015:0);
    },0)/pool.length;
    total+=weights[i]; value+=weights[i]*mean;
  }
  return total ? value/total : 0;
}
export function upgradePackValue(label,context={}) {
  const [fromKey,toKey]=String(label||'').split(/\s*->\s*/);
  const target=findPack(toKey);
  if(!target) return null;
  const {knowledge={},samples=[],level=1}=context;
  const recent=samples.filter(s=>Array.isArray(s.yakus)&&s.yakus.length).slice(-32);
  const learned=new Set((knowledge.learned_yakus||[]).map(normalize));
  const frequency=new Map();
  for(const sample of recent) for(const name of new Set(sample.yakus.map(normalize)))
    frequency.set(name,(frequency.get(name)||0)+1);
  const fan=Math.max(3,Number(recent.at(-1)?.fan)||5);
  const seen=new Set();
  let gain=0;
  const rarityPrior=[.07,.025,.008,.003,.001];
  for(let tier=0;tier<tiers.length;tier++) for(const name of target[tiers[tier]]) {
    const row=findYaku(name);
    if(!row || seen.has(row.fixed)) continue;
    seen.add(row.fixed);
    const key=normalize(name);
    const prior=frequent.has(key) ? .55 : rarityPrior[tier];
    const chance=((frequency.get(key)||0)+8*prior)/(recent.length+8);
    const extra=learned.has(key) ? Math.max(.25,row.levelingFactor||1)
      : Math.max(1,row.fullFan-Math.floor(row.fullFan/2));
    gain+=chance*Math.log1p(extra/fan);
  }
  const future=(packValue(toKey,{knowledge,samples,level})||0)-(packValue(fromKey,{knowledge,samples,level})||0);
  return gain+.15*future;
}
