// P9/P14: record every confirmed play, including target changes.
import { readFileSync } from 'node:fs';
import { scoreFeatures, ScoreModel } from './score-model.mjs';

export function evaluatePlay(before, plan, after, { recovered = false } = {}) {
  if (plan?.action !== 'play') return null;
  const sameLevel = Number.isFinite(before?.level) && before.level === after?.level;
  const progressed = sameLevel && Number.isFinite(before.score) && Number.isFinite(after?.score) &&
    Number.isFinite(before.stage) && after.stage > before.stage && after.score >= before.score;
  const predicted = Number.isFinite(plan.predicted_score) ? plan.predicted_score : null;
  const actual = progressed ? after.score - before.score : null;
  const targetRatio = sameLevel && before.target > 0 && after?.target > 0 ? after.target/before.target : null;
  const error = predicted !== null && actual > 0 ? (predicted-actual)/actual : null;
  return { predicted, actual, relative_error:error, target_before:before?.target ?? null,
    target_after:after?.target ?? null, target_ratio:targetRatio,
    target_changed:targetRatio !== null && Math.abs(targetRatio-1)>1e-8,
    target_predicted:plan.target_prediction?.after??null,
    target_prediction_error:Number.isFinite(plan.target_prediction?.after)&&after?.target>0?(plan.target_prediction.after-after.target)/after.target:null,
    // Native discard rewards are queued after the score is observed.
    discard_gain:progressed && Number.isFinite(before.discards) && Number.isFinite(after.discards) &&
      after.discards>before.discards ? after.discards-before.discards : null,
    recovered, measured:progressed, level:before?.level, stage:before?.stage };
}
export function historySample(before, plan, after, recovered=false) {
  const e = evaluatePlay(before,plan,after,{recovered});
  const base = Number(plan?.estimated_base_score);
  if (!e?.measured || recovered || !(base>0) || !(e.actual>0)) return null;
  const ratio=e.actual/base;
  if (!Number.isFinite(ratio) || ratio>1000) return null;
  const structural=Number(plan.prediction?.structural);
  const residual=structural>0 ? e.actual/structural : null;
  return { ...scoreFeatures(before,plan), delta:e.actual, ratio, prediction:e.predicted,
    ...(Number.isFinite(residual) && residual>0 ? {effect_version:plan.prediction?.model_version??1,residual} : {}),
    discard_gain:e.discard_gain===null ? null : Math.max(0,e.discard_gain-(plan.tiles?.length===6?2:0)),
    ...(e.discard_gain!==null?{discard_gain_version:2}:{}), target_ratio:e.target_ratio, target_changed:e.target_changed };
}
export function loadHistory() {
  try {
    const d=JSON.parse(readFileSync(new URL('../data/decision-calibration-v3.json',import.meta.url),'utf8'));
    return Array.isArray(d.samples) ? d.samples : [];
  } catch { return []; }
}
export function makeHistoryModel() { return new ScoreModel(loadHistory()); }
export function transitionEstimate(state, samples) {
  const artifacts=(state.artifacts || []).join('|'), boss=String(state.boss ?? '?');
  let weight=0, gain=0, gainWeight=0, growth=0;
  for (const s of samples || []) {
    if (s.boss!==boss || s.artifacts!==artifacts) continue;
    const w=1/(1+Math.abs((s.stage || 0)-(state.stage || 0)));
    weight+=w;
    // Earlier observations captured the score before the queued reward.
    if(s.discard_gain_version===2 && Number.isFinite(s.discard_gain) && s.discard_gain>0) {
      gainWeight+=w; gain+=w*s.discard_gain;
    }
    growth+=w*(Number.isFinite(s.target_ratio) && s.target_ratio>0 ? s.target_ratio : 1);
  }
  // Player.Play queues properties.DiscardRefill. The normal value is five.
  return { discardGain:gainWeight>=1 ? Math.round(gain/gainWeight) : 5,
    targetRatio:weight>=2 ? growth/weight : 1, evidence:weight };
}
