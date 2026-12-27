// Analyze confirmed runs and score observations without connecting to the game.
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { listRuns, readRun } from './journal.mjs';
import { ScoreModel, scoreObservation } from './score-model.mjs';
import {VERSION} from './version.mjs';

function canonical(x) {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map(k => [k,canonical(x[k])]));
  return x;
}
export function policyId(policy, strategy, version = VERSION) {
  return createHash('sha256').update(JSON.stringify(canonical({policy:policy || {},strategy,version}))).digest('hex').slice(0,12);
}
export function wilson(wins, total) {
  if (!total) return null;
  const z=1.96, p=wins/total, d=1+z*z/total, c=(p+z*z/(2*total))/d;
  const m=z*Math.sqrt(p*(1-p)/total+z*z/(4*total*total))/d;
  return [Math.max(0,c-m),Math.min(1,c+m)];
}
export function extractSamples(records) {
  const intents = new Map(), samples = [];
  for (const r of records) {
    if (r.type === 'intent') intents.set(r.request_id,r);
    if (r.type === 'observed') {
      const intent=intents.get(r.request_id);
      if (intent) {
        const sample=scoreObservation(intent.state,intent.plan,r.state);
        if (sample) samples.push({ ...sample, time:r.time || null });
        intents.delete(r.request_id);
      }
    }
  }
  return samples;
}
export function summarizeRuns(journals) {
  const groups = new Map(); let incomplete = 0, errors = 0;
  for (const records of journals) {
    const start=records[0] || {}, finishes=records.filter(r => r.type === 'run_finished');
    if (!finishes.length || records.at(-1)?.type === 'error') incomplete++;
    errors += records.filter(r => r.type === 'error').length;
    for (const f of finishes) {
      if (!['victory','defeat'].includes(f.result)) continue;
      const strategy=f.strategy || 'legacy-unversioned', id=policyId(start.policy,strategy,start.agent_version || 'legacy');
      if (!groups.has(id)) groups.set(id,{ id, strategy, policy:start.policy || {}, wins:0, total:0, levels:[] });
      const g=groups.get(id); g.total++; if (f.result === 'victory') g.wins++;
      if (Number.isFinite(f.level)) g.levels.push(f.level);
    }
  }
  return { incomplete_journals:incomplete, error_records:errors, groups:[...groups.values()].map(g => {
    const levels=g.levels.sort((a,b) => a-b), n=levels.length;
    return { id:g.id, strategy:g.strategy, policy:g.policy, completed:g.total, wins:g.wins,
      win_rate:g.wins/g.total, win_rate_95ci:wilson(g.wins,g.total),
      median_level:n ? (levels[Math.floor((n-1)/2)]+levels[Math.floor(n/2)])/2 : null };
  }).sort((a,b) => b.win_rate-a.win_rate || b.completed-a.completed) };
}
export function calibrationReport(samples) {
  const errors = samples.filter(s => s.prediction > 0 && s.delta > 0)
    .map(s => Math.abs(Math.log(s.prediction/s.delta)));
  return { observations:samples.length, predicted:errors.length,
    mean_absolute_log_error:errors.length ? errors.reduce((a,b)=>a+b,0)/errors.length : null };
}
export function backtest(samples) {
  const ordered=[...samples].filter(s=>s.base>0 && s.delta>0).sort((a,b)=>String(a.time || '').localeCompare(String(b.time || '')));
  if (ordered.length<20) return { status:'insufficient_data', observations:ordered.length };
  const split=Math.floor(ordered.length*.75), train=ordered.slice(0,split), test=ordered.slice(split);
  const model=new ScoreModel(train), ratios=train.map(s=>s.ratio).sort((a,b)=>a-b), median=ratios[Math.floor((ratios.length-1)/2)];
  const errors={ model:[], median:[], prior:[] };
  for (const s of test) {
    const state={ artifacts:s.artifacts==='?' ? undefined : String(s.artifacts || '').split('|').filter(Boolean),
      boss:s.boss==='?' ? undefined : s.boss, stage:s.stage, max_stage:s.stages, round_score:{fan:s.roundFan} };
    const prediction=model.predict(state,{score:s.base,yakus:s.yakus,fu:s.fu,fan:s.fan}).mean;
    for (const [key,value] of Object.entries({model:prediction,median:s.base*median,prior:s.base*2.5}))
      if (value>0) errors[key].push(Math.abs(Math.log(value/s.delta)));
  }
  const mean=a=>a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
  return { status:'ok', train:train.length, holdout:test.length,
    missing_artifact_context:ordered.filter(s=>s.artifacts==='?').length,
    mean_absolute_log_error:Object.fromEntries(Object.entries(errors).map(([k,v])=>[k,mean(v)])) };
}
export async function makeGrid(dir) {
  await fs.mkdir(dir,{ recursive:true });
  const files=[];
  for (const trials of [16,32,64]) for (const plays of [4,8]) for (const gain of [.03,.10]) {
    const name=path.join(dir,'win-'+trials+'-'+plays+'-'+Math.round(gain*100)+'.json');
    await fs.writeFile(name,JSON.stringify({ decisionMode:'win', rolloutTrials:trials, rolloutPlays:plays,
      rolloutMinGain:gain },null,2)+'\n',{ flag:'wx' });
    files.push(name);
  }
  return files;
}
async function main(args) {
  const [cmd='report',...rest]=args;
  if (cmd === 'grid' && rest.length === 1) return { files:await makeGrid(path.resolve(rest[0])) };
  if (!['report','calibrate','recommend','backtest'].includes(cmd)) throw new Error('Usage: evaluate.mjs report [IDs...] | recommend [IDs...] | backtest [IDs...] | calibrate FILE [IDs...] | grid DIR');
  const output=cmd === 'calibrate' ? rest.shift() : null;
  if (cmd === 'calibrate' && !output) throw new Error('calibrate requires an output file.');
  const ids=rest.length ? rest : (await listRuns()).map(r=>r.id);
  const journals=await Promise.all(ids.map(id=>readRun(id)));
  const samples=journals.flatMap(extractSamples).slice(-2000);
  if (output) {
    await fs.writeFile(path.resolve(output),JSON.stringify({version:1,samples},null,2)+'\n',{flag:'wx'});
    return { output:path.resolve(output), ...calibrationReport(samples) };
  }
  if (cmd === 'backtest') return backtest(samples);
  const report=summarizeRuns(journals);
  if (cmd === 'recommend') {
    const eligible=report.groups.filter(g=>g.completed>=20 && g.wins>0)
      .sort((a,b)=>b.win_rate_95ci[0]-a.win_rate_95ci[0]);
    return { minimum_completed:20, recommendation:eligible[0] || null, eligible,
      note:'Ranked by the lower 95% Wilson bound. Check seed, deck and difficulty comparability.' };
  }
  return { ...report, calibration:calibrationReport(samples) };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { console.log(JSON.stringify(await main(process.argv.slice(2)),null,2)); }
  catch(e) { console.error(e.message); process.exitCode=1; }
}

