// Bounded rollouts over aggregate unseen tile counts. No actual deck order is read.
// Future scoring uses standard melds and analogues from the current native search.
import { tileKey } from './solver.mjs';
import { ScoreModel } from './score-model.mjs';

const numbered = new Set(['wan','suo','bing']);
const suit = t => String(t.category || '').split(':')[0].trim().toLowerCase();
const validTile = t => t && typeof t.category === 'string' && Number.isSafeInteger(t.order);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function random(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}
function shuffled(array, rng) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)); [a[i],a[j]] = [a[j],a[i]];
  }
  return a;
}
function profile(tiles) {
  const counts = new Map(), suits = new Set(); let honors = 0, fu = 0;
  for (const t of tiles) {
    const key = tileKey(t), s = suit(t);
    counts.set(key, (counts.get(key) || 0) + 1);
    if (numbered.has(s)) suits.add(s); else honors++;
    fu += Number(t.base_fu) || 0;
  }
  const trip = [...counts.values()].filter(n => n >= 3).length;
  return { trip, suits: suits.size, honors, fu };
}
function connectivity(tiles) {
  let n = 0;
  for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) {
    if (suit(tiles[i]) !== suit(tiles[j])) continue;
    const d = Math.abs(tiles[i].order - tiles[j].order);
    n += d === 0 ? 2 : numbered.has(suit(tiles[i])) ? d === 1 ? 1 : d === 2 ? .4 : 0 : 0;
  }
  return n;
}
function analogues(state, candidates) {
  const byId = new Map(state.tiles.map(t => [t.id,t]));
  return candidates.flatMap(c => {
    const ts = (c.tiles || []).map(id => byId.get(id));
    if (ts.length < 5 || ts.some(t => !t) || !(c.score > 0)) return [];
    const p = profile(ts);
    return [{ ...p, fan: Number(c.fan) > 0 ? c.fan : c.score / Math.max(1,p.fu),
      offset: Math.max(0, (Number(c.fu) || p.fu) - p.fu), yakus: c.yakus || [] }];
  });
}
function futurePlays(tiles, examples, extraFu = 0) {
  const groups = new Map();
  for (const t of [...tiles].sort((a,b) => (b.base_fu || 0) - (a.base_fu || 0))) {
    const k = tileKey(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t);
  }
  const keys = [...groups.keys()], melds = [], pairs = [];
  for (const k of keys) {
    const g = groups.get(k), t = g[0];
    if (g.length >= 2) pairs.push([k,k]);
    if (g.length >= 3) melds.push([k,k,k]);
    if (numbered.has(suit(t)) && t.order >= 1 && t.order <= 7) {
      const prefix = String(t.category).trim() + '/';
      const b = prefix + (t.order + 1), c = prefix + (t.order + 2);
      if (groups.has(b) && groups.has(c)) melds.push([k,b,c]);
    }
  }
  const raw = [], seen = new Set();
  function add(ks) {
    const signature = [...ks].sort().join('|'); if (seen.has(signature)) return;
    const used = new Map(), picked = [];
    for (const k of ks) {
      const i = used.get(k) || 0, group = groups.get(k);
      if (!group || i >= group.length) return;
      picked.push(group[i]); used.set(k,i+1);
    }
    seen.add(signature);
    const p = profile(picked);
    // Cheap preselection keeps analogue matching bounded.
    const rank = p.fu + 8 * p.trip - 3 * p.suits + 2 * p.honors;
    raw.push({ tiles: picked, p, rank });
  }
  for (const m of melds) for (const p of pairs) add([...m,...p]);
  for (let i=0;i<melds.length;i++) for (let j=i;j<melds.length;j++) add([...melds[i],...melds[j]]);
  return raw.sort((a,b) => b.rank-a.rank).slice(0,12).map(({tiles: ts,p}) => {
    let best = null, distance = Infinity;
    for (const e of examples) {
      const d = 3*Math.abs(p.trip-e.trip) + 2*Math.abs(p.suits-e.suits) +
        Math.abs(p.honors-e.honors) + Math.abs(p.fu-e.fu)/35;
      if (d < distance) { distance = d; best = e; }
    }
    const fu = Math.max(1,p.fu + (best?.offset || 0) + extraFu), fan = Math.max(.1,best?.fan || 1);
    return { tiles: ts.map(t => t.id), score: fu*fan, fu, fan, yakus: best?.yakus || [], simulated: true };
  });
}
function discardOrder(tiles, candidates = [], model = null, state = null) {
  const scores = candidates.map(c => ({ ids:new Set(c.tiles), score:model ? model.predict(state,c).mean : c.score }));
  const best = Math.max(0,...scores.map(x=>x.score));
  return tiles.map(t => {
    const preserved = Math.max(0,...scores.filter(x=>!x.ids.has(t.id)).map(x=>x.score));
    const penalty = best > 0 ? 8 * Math.log((best+1)/(preserved+1)) : 0;
    return { tile:t, value:connectivity(tiles.filter(x => x.id !== t.id))-penalty };
  })
    .sort((a,b) => b.value-a.value || String(a.tile.id).localeCompare(String(b.tile.id)));
}
function draw(world, n) {
  for (let i=0;i<n && world.cursor < world.deck.length;i++) {
    const t = world.deck[world.cursor++];
    world.tiles.push({ ...t, id: 'sim' + world.cursor });
  }
}
function sampleScore(pred, rng) {
  const r = rng();
  if (r < .15) return pred.low;
  if (r > .85) return pred.high;
  return pred.mean;
}
function apply(world, action, model, rng) {
  if (action.action === 'discard') {
    world.tiles = world.tiles.filter(t => t.id !== action.tile_id); world.discards--;
    draw(world,1); return;
  }
  if (action.action === 'skip') { world.stage++; world.discards += action.discard_gain || 0; world.seeks = 0; return; }
  const ids = new Set(action.tiles), played = world.tiles.filter(t => ids.has(t.id));
  const prediction = model.predict(world.state, action);
  world.score += sampleScore(prediction,rng);
  world.extraFu += played.reduce((n,t) => n + (Number(t.base_fu) || 0),0);
  world.tiles = world.tiles.filter(t => !ids.has(t.id)); world.stage++; world.seeks = 0;
  draw(world,played.length);
}
function rollout(state, action, deck, examples, model, seed) {
  const rng = random(seed), world = { state, tiles: [...state.tiles], deck, cursor: 0,
    score: state.score, stage: state.stage, discards: state.discards || 0, extraFu: 0, seeks: 0 };
  apply(world, action, model, rng);
  let guard = 0;
  while (world.stage < state.max_stage && world.score < state.target && guard++ < 12) {
    const plays = futurePlays(world.tiles, examples, world.extraFu);
    if (plays.length) {
      plays.sort((a,b) => model.predict(state,b).mean - model.predict(state,a).mean);
      const remaining = state.max_stage - world.stage;
      if (world.discards > 2*(remaining-1)+1 && world.cursor < deck.length && world.seeks < 2 &&
          model.predict(state,plays[0]).mean < (state.target-world.score)/remaining*.8) {
        world.seeks++;
        apply(world,{ action:'discard',tile_id:discardOrder(world.tiles)[0].tile.id },model,rng);
      } else apply(world, { ...plays[0], action: 'play' }, model, rng);
    } else if (world.discards > 0 && world.cursor < deck.length && world.tiles.length) {
      apply(world, { action: 'discard', tile_id: discardOrder(world.tiles)[0].tile.id }, model,rng);
    } else break;
  }
  return { win: world.score >= state.target ? 1 : 0, progress: clamp(world.score/state.target,0,2) };
}
export function planRound(state, analysis, { model = new ScoreModel(), trials = 32, seed = 173, maxPlays = 8, minGain = .06 } = {}) {
  if (!state?.can_act || analysis?.status !== 'done' || analysis.session !== state.session ||
      analysis.revision !== state.revision || !Array.isArray(state.tiles) ||
      !Number.isFinite(state.target) || state.target <= 0 || !Number.isFinite(state.score) ||
      !Number.isInteger(state.stage) || !Number.isInteger(state.max_stage) ||
      state.stage >= state.max_stage || !Array.isArray(state.knowledge?.deck_counts)) return null;
  const estimator = model, cache = new Map();
  model = { predict(_state, c) {
    const key = JSON.stringify([c.score, c.estimated_base_score, c.fu, c.fan, c.yakus, c.tiles]);
    if (!cache.has(key)) {
      if (cache.size >= 4096) cache.clear();
      cache.set(key, estimator.predict(state,c));
    }
    return cache.get(key);
  }};
  const byId = new Map(state.tiles.map(t => [t.id,t]));
  const candidates = (analysis.candidates || []).filter(c => Number.isFinite(c.score) && c.score > 0 &&
    Array.isArray(c.tiles) && [5,6].includes(c.tiles.length) && new Set(c.tiles).size === c.tiles.length &&
    c.tiles.every(id => byId.has(id)));
  const deck = [];
  // Infer ordinary tile Fu from visible tiles of the same type. Unseen modifiers are unknown.
  const visibleFu = state.tiles.map(t => Number(t.base_fu)).filter(n => Number.isFinite(n) && n > 0);
  const median = a => a.length ? [...a].sort((x,y) => x-y)[Math.floor((a.length-1)/2)] : 6;
  const defaultFu = median(visibleFu), byType = new Map(), bySuit = new Map();
  for (const t of state.tiles) if (Number(t.base_fu) > 0) {
    const k=tileKey(t), sk=suit(t);
    if (!byType.has(k)) byType.set(k,[]); byType.get(k).push(Number(t.base_fu));
    if (!bySuit.has(sk)) bySuit.set(sk,[]); bySuit.get(sk).push(Number(t.base_fu));
  }
  for (const entry of state.knowledge.deck_counts) {
    if (!validTile(entry) || !Number.isInteger(entry.unseen) || entry.unseen < 0 || entry.unseen > 128) return null;
    const fu = byType.has(tileKey(entry)) ? Math.min(...byType.get(tileKey(entry))) : bySuit.has(suit(entry)) ? median(bySuit.get(suit(entry))) : defaultFu;
    for (let i=0;i<entry.unseen;i++) deck.push({ category: entry.category, order: entry.order, base_fu: fu });
  }
  if (deck.length > 300) return null;
  const pool = [...candidates].sort((a,b) => model.predict(state,b).mean-model.predict(state,a).mean);
  const selected = [];
  while (pool.length && selected.length < clamp(maxPlays,1,16)) {
    let bestIndex=0, bestValue=-Infinity;
    const top=Math.max(1,model.predict(state,pool[0]).mean);
    for (let i=0;i<pool.length;i++) {
      const c=pool[i], ids=new Set(c.tiles);
      const overlap=selected.length ? Math.max(...selected.map(x=>x.tiles.filter(id=>ids.has(id)).length/Math.max(x.tiles.length,c.tiles.length))) : 0;
      const value=Math.log(Math.max(1,model.predict(state,c).mean)/top)-.45*overlap;
      if(value>bestValue){bestValue=value;bestIndex=i;}
    }
    selected.push(pool.splice(bestIndex,1)[0]);
  }
  const actions = selected.map(c => ({ ...c, action: 'play' }));
  if (state.discards > 0 && deck.length) for (const {tile} of discardOrder(state.tiles,candidates,model,state).slice(0,3))
    actions.push({ action: 'discard', tile_id: tile.id });
  if (state.can_skip && Number.isSafeInteger(state.skip_discard_reward) && state.skip_discard_reward > 0 && state.max_stage-state.stage > 1)
    actions.push({ action:'skip', discard_gain:state.skip_discard_reward });
  if (!actions.length) return null;
  const examples = analogues(state,candidates);
  if (!examples.length && !actions.some(a => a.action === 'play')) return null;
  const n = Math.round(clamp(Number(trials) || 32,4,128)), results = actions.map(action => ({ action, wins: 0, progress: 0 }));
  for (let i=0;i<n;i++) {
    const trialSeed = (seed + Math.imul(i+1, 2654435761)) >>> 0, order = shuffled(deck,random(trialSeed));
    for (const r of results) {
      const result = rollout(state,r.action,order,examples,model,trialSeed ^ 0x9e3779b9);
      r.wins += result.win; r.progress += result.progress;
    }
  }
  // Prefer higher estimated survival. Progress only breaks ties; resource cost breaks remaining ties.
  for (const r of results) { r.probability = r.wins/n; r.progress /= n; }
  results.sort((a,b) => b.probability-a.probability || b.progress-a.progress ||
    Number(a.action.action !== 'play')-Number(b.action.action !== 'play'));
  let best = results[0];
  const bestPlay = results.find(r => r.action.action === 'play');
  // Avoid spending a discard on a small, noisy estimated gain when a play is available.
  if (best.action.action !== 'play' && bestPlay && ((bestPlay.wins > 0 &&
      best.probability - bestPlay.probability < minGain) || (best.wins === 0 &&
      best.progress - bestPlay.progress < .04))) best = bestPlay;
  const a = best.action;
  const diagnostic = { trials: n, probability: best.probability, progress: best.progress,
    alternatives: results.slice(0,5).map(r => ({ action: r.action.action, tiles: r.action.tiles,
      tile_id: r.action.tile_id, probability: r.probability, progress: r.progress })) };
  if (a.action === 'skip') return { action:'skip', planning:diagnostic, reason:'Skipping can replenish discards for the remaining round.' };
  if (a.action === 'discard') return { action: 'discard', tile_id: a.tile_id, planning: diagnostic,
    reason: 'Round rollouts favor drawing another tile.' };
  return { action: 'play', tiles: a.tiles, estimated_base_score: a.score, fu: a.fu, fan: a.fan,
    yakus: a.yakus || [], goals: a.goals || [], predicted_score: model.predict(state,a).mean, planning: diagnostic,
    reason: 'Round rollouts favor this native legal play.' };
}

