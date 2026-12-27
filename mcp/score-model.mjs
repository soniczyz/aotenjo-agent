// Calibrate native Fu × Fan against confirmed changes in the level score.
// Estimates are observational and may include artifact, boss and timing effects.
const finite = n => Number.isFinite(n) && n > 0;
const sorted = a => [...new Set((a || []).map(x => String(x).replace(/:\s*-?\d+\s*$/, '').trim()).filter(Boolean))].sort();
export function scoreFeatures(state, candidate = {}) {
  return {
    artifacts: Array.isArray(state.artifacts) ? state.artifacts.map(String).join('|') : '?',
    boss: typeof state.boss === 'string' ? state.boss : '?',
    roundFan: Number(state.round_score?.fan) || 0,
    yakus: sorted(candidate.yakus),
    stage: Number.isFinite(state.stage) ? state.stage : 0,
    stages: Number.isFinite(state.max_stage) ? state.max_stage : 0,
    base: candidate.estimated_base_score ?? candidate.score,
    fu: candidate.fu, fan: candidate.fan
  };
}
export function scoreObservation(before, plan, after) {
  if (plan?.action !== 'play' || !finite(plan.estimated_base_score) ||
      before?.level !== after?.level || before?.target !== after?.target ||
      !Number.isFinite(before?.score) || !Number.isFinite(after?.score) ||
      !(after.stage > before.stage) || after.score < before.score) return null;
  const delta = after.score - before.score;
  const ratio = delta / plan.estimated_base_score;
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1000) return null;
  return { ...scoreFeatures(before, plan), delta, ratio, prediction: Number.isFinite(plan.predicted_score) ? plan.predicted_score : null };
}
function quantile(values, q) {
  if (!values.length) return null;
  const a = [...values].sort((x,y) => x-y);
  return a[Math.round((a.length - 1) * q)];
}
export class ScoreModel {
  constructor(samples = []) { this.samples = samples.filter(s => Number.isFinite(s.ratio) && s.ratio >= 0 && s.ratio <= 1000).slice(-2000); }
  observe(before, plan, after) {
    const sample = scoreObservation(before, plan, after);
    if (sample) { this.samples.push(sample); if (this.samples.length > 2000) this.samples.shift(); }
    return sample;
  }
  predict(state, candidate) {
    const f = scoreFeatures(state, candidate), base = finite(f.base) ? f.base : 0;
    if (!base) return { mean: 0, low: 0, high: 0, confidence: 'none', samples: 0 };
    const pool = this.samples.map(s => {
      const y = new Set(s.yakus || []), overlap = f.yakus.filter(k => y.has(k)).length;
      const union = new Set([...f.yakus, ...y]).size;
      const distance = (s.artifacts === f.artifacts ? 0 : 2) +
        (s.boss === f.boss ? 0 : 1.5) + Math.min(1, Math.abs((s.roundFan || 0) - f.roundFan) / Math.max(1,f.roundFan)) + (union ? 1 - overlap / union : 0) +
        Math.abs((s.stage || 0) - f.stage) / Math.max(1, f.stages) +
        (finite(s.base) ? Math.min(1, Math.abs(Math.log(s.base / base)) / 3) : 1);
      return { ratio: s.ratio, distance, reliability: s.artifacts === '?' || s.boss === '?' ? 0 : 1 };
    }).sort((a,b) => a.distance - b.distance).slice(0, 40);
    // Shrink sparse observations toward a neutral, deliberately broad prior.
    const ratios = pool.map(s => s.ratio), effective = pool.reduce((n,s) => n + s.reliability / (1 + s.distance * s.distance), 0);
    const weighted = pool.reduce((v,s) => {
      const w = s.reliability / (1 + s.distance * s.distance);
      return [v[0] + w * Math.min(100, s.ratio), v[1] + w];
    }, [0,0]);
    const prior = 2.5, strength = 8, meanRatio = (weighted[0] + strength * prior) / (weighted[1] + strength);
    const lowRatio = Math.min(meanRatio, effective >= 4 ? quantile(ratios, .15) : 1);
    const highRatio = Math.max(meanRatio, effective >= 4 ? quantile(ratios, .85) : 8);
    return { mean: base * meanRatio, low: base * lowRatio, high: base * highRatio,
      confidence: effective >= 12 ? 'high' : effective >= 4 ? 'medium' : 'low', samples: pool.length };
  }
}

