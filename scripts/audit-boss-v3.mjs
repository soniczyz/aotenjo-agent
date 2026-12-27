import {readRun} from '../mcp/journal.mjs';
import {bossRiskFor,bossPlayTarget,observeBossRisk} from '../mcp/boss-risk-v3.mjs';
const id=process.argv[2];if(!id)throw Error('Usage: node scripts/audit-boss-v3.mjs RUN_ID');
const records=await readRun(id), intents=new Map(), results={};let context={};
for(const r of records){
  if(r.type==='attempt_started')context={};
  if(r.type==='intent')intents.set(r.request_id,r);
  if(r.type!=='observed')continue;
  const i=intents.get(r.request_id),s=i?.state,p=i?.plan,a=r.state;
  if(!s||s.phase!=='hand'||s.level!==a.level)continue;
  if(p?.action==='play'&&a.stage>s.stage){
    const risk=bossRiskFor(s,context.bossRisk),ts=(p.tiles||[]).map(id=>s.tiles.find(t=>t.id===id)).filter(Boolean);
    const pred=bossPlayTarget(risk,ts,s.knowledge?.settled||[],p.yakus||[]).ratio, actual=a.target/s.target;
    if(['Desireless','Colorless','Unobstinate','Directionless','Straightless','Lossless'].includes(s.boss)){
      const x=results[s.boss]??={plays:0,matched:0};x.plays++;if(Math.abs(pred/actual-1)<1e-6)x.matched++;
    }
  }
  observeBossRisk(context,s,p,a);
}
console.log(JSON.stringify(results,null,2));
