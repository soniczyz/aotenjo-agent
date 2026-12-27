import {levelCoverage} from './state-v5.mjs';
import {wilson} from './evaluate.mjs';
import {pendingIntent} from './journal.mjs';

const histogram=()=>Object.create(null);
const inc=(h,key)=>{h[key]=(h[key]||0)+1;};
const median=xs=>{
  const a=[...xs].sort((a,b)=>a-b);
  return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null;
};

// Separate on-policy observations from alternative suggestions in replay.
export function reportV5(records) {
  const start=records.find(r=>r.type==='start')||{}, intents=new Map(), actions=histogram(),
    modes=histogram(), unknown=histogram(), missing=histogram(), byLevel=histogram();
  const times=[],errors=[],losses=[],finishes=new Set(),rounds=new Map();
  let handStates=0,complete=0,wins=0,stale=0,unmeasured=0,uncovered=0,observed=0;
  let attempt=0,attemptPending=false;
  for(const r of records) {
    if(r.type==='attempt_started'){attempt++;attemptPending=true;}
    if(r.type==='intent')intents.set(r.request_id,r);
    if(r.type==='rejected'&&r.code==='STALE_STATE')stale++;
    if(r.type==='run_finished'&&['victory','defeat'].includes(r.result)) {
      const key=[r.attempt_id??attempt,r.key||[r.level,r.score,r.result].join('/')].join('/');
      if(finishes.has(key))continue;
      finishes.add(key);attemptPending=false;
      if(r.result==='victory')wins++;
      else {
        const g=rounds.get(attempt+'/'+r.level)||{};
        losses.push({level:r.level,boss:g.boss,score:r.score,target:r.target,
          shortfall:Math.max(0,r.target-r.score),money:g.money,discards:g.discards||0,
          plays:g.plays||0,zero_win_decisions:g.zero||0});
      }
    }
    if(r.type!=='observed'||!intents.has(r.request_id))continue;
    const i=intents.get(r.request_id);intents.delete(r.request_id);
    const s=i.state,p=i.plan,after=r.state;
    if(!s||!p||!after)continue;
    observed++;inc(actions,p.action);
    if(s.phase!=='hand')continue;
    attemptPending=true;
    const k=attempt+'/'+s.level;
    const g=rounds.get(k)||{boss:s.boss,money:s.money,discards:0,plays:0,zero:0};
    rounds.set(k,g);
    if(s.can_act!==false) {
      handStates++;const coverage=levelCoverage(s);
      if(coverage.complete)complete++;
      for(const y of coverage.missing)inc(missing,y);
    }
    if(p.action==='discard')g.discards++;
    const data=p.planning;
    if(data?.mode)inc(modes,data.mode);
    if(Number.isFinite(data?.elapsed_ms))times.push(data.elapsed_ms);
    if(data?.alternatives?.length&&data.alternatives.every(a=>a.probability===0))g.zero++;
    if(p.action!=='play')continue;
    g.plays++;
    for(const a of p.prediction?.effects?.unknown||[])inc(unknown,a);
    const actual=after.score-s.score;
    if(r.recovered||after.level!==s.level||!(after.stage>s.stage)||!(actual>0)||!(p.predicted_score>0)){
      unmeasured++;continue;
    }
    const error=Math.abs(p.predicted_score/actual-1);
    errors.push(error);
    if(p.prediction&&(p.prediction.low>actual||p.prediction.high<actual))uncovered++;
    const entry=byLevel[s.level]??={plays:0,over30:0};
    entry.plays++;if(error>.3)entry.over30++;
  }
  const total=finishes.size;
  return {agent_version:start.agent_version,mod_version:start.mod_version,policy:start.policy?.decisionMode,
    observed,actions,modes,pending:pendingIntent(records).map(r=>r.request_id),stale,
    completed:total,wins,win_rate:total?wins/total:null,win_rate_95ci:wilson(wins,total),
    unfinished_attempt:attemptPending,losses,
    levels:{hand_states:handStates,complete,missing},
    predictions:{count:errors.length,unmeasured,median_abs_relative:median(errors),
      mean_abs_relative:errors.length?errors.reduce((s,n)=>s+n,0)/errors.length:null,
      over30:errors.filter(x=>x>.3).length,outside_range:uncovered,unknown,byLevel},
    planning_ms:{count:times.length,median:median(times),max:times.length?times.reduce((m,x)=>Math.max(x,m),0):null}};
}
