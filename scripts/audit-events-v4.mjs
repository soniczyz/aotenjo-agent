import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {planMenu} from '../mcp/strategy.mjs';
import {bossRiskFor,bossPlayTarget,observeBossRisk} from '../mcp/boss-risk-v3.mjs';
import {observeArtifacts} from '../mcp/artifact-memory.mjs';
import {resetAttempt,addAttemptSample,observeConfirmedDecision} from '../mcp/gains-v4.mjs';
const file=process.argv[2];if(!file)throw Error('Usage: node scripts/audit-events-v4.mjs JOURNAL_PATH [REPORT_PATH]');
const records=readFileSync(file,'utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x));
const intents=new Map(), bosses=new Map();let context={memory:{},acquired:{},attemptSamples:[],attemptExamples:[]};
const report={journal:path.resolve(file),mode:'offline-observed-states',routes:{reviewed:0,changed:0,examples:[]},
  shops:{},targets:{},limitations:['Alternative actions have no observed outcome. This audit cannot estimate their win rate.','Old enhancement records lack blueprints and are not sufficient for evaluating purchases.']};
for(const r of records){
  if(r.type==='attempt_started'){resetAttempt(context);bosses.clear();}
  if(r.type==='score_observation'){addAttemptSample(context,r.sample);continue;}
  if(r.type==='intent'){
    intents.set(r.request_id,r);const s=r.state,p=r.plan;if(!s)continue;
    observeArtifacts(context,s);
    if(s.phase==='hand'&&s.boss&&s.boss!=='Lossless')bosses.set(Math.ceil(s.level/4),s.boss);
    if(['path','tile_modify','tile_add','gadget_shop'].includes(s.phase)&&s.options){
      const choice=planMenu({...s,can_choose:true},{decisionMode:'v3',moneyReserve:3},{buildContext:context});
      if(s.phase==='path'){
        report.routes.reviewed++;if(choice?.choice_id!==p.choice_id){report.routes.changed++;
          if(report.routes.examples.length<8)report.routes.examples.push({level:s.level,previous:p.choice_id,proposed:choice?.choice_id,options:s.options});}
      }else{
        const x=report.shops[s.phase]??={reviewed:0,proposed_purchase_or_selection:0,missing_blueprint:0};x.reviewed++;
        if(choice?.choice_id&&choice.choice_id!=='leave')x.proposed_purchase_or_selection++;
        if(s.phase==='tile_modify'&&!s.options.some(o=>o.blueprint))x.missing_blueprint++;
      }
    }
  }
  if(r.type==='observed'){
    const i=intents.get(r.request_id);if(!i)continue;const s=i.state,p=i.plan,a=r.state;
    if(s?.phase==='hand'&&p?.action==='play'&&s.level===a?.level&&a.stage>s.stage){
      const disclosed=s.boss==='Lossless'&&[1,2,3].every(n=>bosses.has(n))?
        {...s,boss_rules:{inherited:[1,2,3].map(n=>bosses.get(n)),harder:false}}:s;
      const risk=bossRiskFor(disclosed,context.bossRisk);
      if(['Straightless','Desireless','Colorless','Unobstinate','Directionless','Unwashed','Greedless','Lossless'].includes(s.boss)){
        const tiles=(p.tiles||[]).map(id=>s.tiles?.find(t=>t.id===id)).filter(Boolean);
        const pred=bossPlayTarget(risk,tiles,s.knowledge?.settled||[],p.yakus||[]).ratio,actual=a.target/s.target;
        const x=report.targets[s.boss]??={plays:0,matched:0};x.plays++;if(Math.abs(pred/actual-1)<1e-6)x.matched++;
      }
    }
    observeBossRisk(context,s,p,a);observeConfirmedDecision(context,s,p,a,r.request_id);
  }
}
const output=JSON.stringify(report,null,2);if(process.argv[3])writeFileSync(process.argv[3],output+'\n');
console.log(JSON.stringify({routes:report.routes.reviewed,changed:report.routes.changed,shops:report.shops,targets:report.targets}));
