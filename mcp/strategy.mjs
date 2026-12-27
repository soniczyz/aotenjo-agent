import { createShapeEvaluator } from './solver.mjs';
import { planRound } from './round-search.mjs';
import { planBuild } from './build-policy.mjs';
import { planRoundV3 } from './planner-v3.mjs';
import { planRoundV5 } from './planner-v5.mjs';
import {planShopV5,orderV5,eventContextV5} from './shop-v5.mjs';
import { planBuildV3, planGadgetV3, planOrderV3 } from './build-v3.mjs';
import { planFlowV3 } from './flow-v3.mjs';
import { upgradePackValue } from './yaku-packs-v3.mjs';
import { planEventV4 } from './events-v4.mjs';
import { buildContextAt } from './context-v4.mjs';
const rarityValue = { COMMON: 1.2, RARE: 2.4, EPIC: 4, LEGENDARY: 6, ANCIENT: 8, 0: 1.2, 1: 2.4, 2: 4, 3: 6, 4: 8 };
const pathValue = { ArtifactShopDestination: 4, TileModifyShopDestination: 2, TileAddShopDestination: 1,
  GadgetsShopDestination: 1, TileDeleteShopDestination: 0, WastelandDestination: -2 };
export const defaultPolicy = Object.freeze({ decisionMode: 'win', rolloutTrials: 24, rolloutPlays: 6, rolloutMinGain: .06, moneyReserve: 3, artifactCostWeight: 0.30,
  artifactWeights: {}, pathWeights: {}, bookWeights: {}, gadgetWeights: {}, gadgetUses: {},
  preferredYakus: {}, scoreWeight: 1, distanceWeight: 0.18, ukeireWeight: 0.06,
  yakuWeight: 0.08, minPlayScore: 0, minUkeireToDiscard: 4, deleteTiles: true,
  seekBetter: false, seekFirst: false, seekReserve: 3, achievementFocus: '', bookPriority: false, buyTileModify: false, tileAddWeight: 0, maxTileChangesPerVisit: 1, allowNewRun: false, newRunChoice: '', endAction: 'stop' });
export function policyOf(value = {}) {
  const p = { ...defaultPolicy, ...value };
  if (!Number.isFinite(p.rolloutMinGain) || p.rolloutMinGain < 0 || p.rolloutMinGain > 1) throw new Error('Invalid rollout minimum gain.');
  if (!['win','legacy','v3','v5'].includes(p.decisionMode) || !Number.isSafeInteger(p.rolloutTrials) || p.rolloutTrials < 4 || p.rolloutTrials > 128 || !Number.isSafeInteger(p.rolloutPlays) || p.rolloutPlays < 1 || p.rolloutPlays > 16) throw new Error('Invalid decision mode or rollout budget.');
  for (const key of ['moneyReserve', 'artifactCostWeight', 'scoreWeight', 'distanceWeight', 'ukeireWeight',
    'yakuWeight', 'minPlayScore', 'minUkeireToDiscard', 'tileAddWeight'])
    if (!Number.isFinite(p[key]) || p[key] < 0) throw new Error('Invalid policy value: ' + key);
  for (const key of ['artifactWeights', 'pathWeights', 'bookWeights', 'gadgetWeights', 'gadgetUses', 'preferredYakus']) {
    const m = p[key];
    if (!m || typeof m !== 'object' || Array.isArray(m) || Object.values(m).some(v => !Number.isFinite(v)))
      throw new Error('Invalid policy map: ' + key);
  }
  if (typeof p.seekBetter !== 'boolean' || typeof p.seekFirst !== 'boolean' || typeof p.bookPriority !== 'boolean' ||
      !['', 'epic', 'legendary', 'impossible', 'transformed_honors', 'altered_hand', 'aka'].includes(p.achievementFocus) ||
      !Number.isSafeInteger(p.seekReserve) || p.seekReserve < 0)
    throw new Error('Invalid score-seeking settings.');
  if (!Number.isSafeInteger(p.maxTileChangesPerVisit) || p.maxTileChangesPerVisit < 0 || p.maxTileChangesPerVisit > 100)
    throw new Error('maxTileChangesPerVisit must be 0..100.');
  if (Object.values(p.gadgetUses).some(v => !Number.isSafeInteger(v) || v < 1))
    throw new Error('gadgetUses values must be positive target counts.');
  if (!['stop', 'menu', 'endless'].includes(p.endAction) || typeof p.allowNewRun !== 'boolean' ||
      typeof p.buyTileModify !== 'boolean' || typeof p.deleteTiles !== 'boolean' || typeof p.newRunChoice !== 'string')
    throw new Error('Invalid policy flow settings.');
  return p;
}
export function yakuKey(value) {
  return String(value || '').trim().replace(/:\s*-?\d+\s*$/, '');
}
function suit(t) { return String(t.category || '').split(':')[0].trim().toLowerCase(); }
function shape(tiles) {
  let value = 0;
  for (let i = 0; i < tiles.length; i++) {
    value += Math.max(-20, Math.min(30, Number(tiles[i].base_fu) || 0)) * 0.015;
    for (let j = i + 1; j < tiles.length; j++) if (suit(tiles[i]) === suit(tiles[j])) {
      const gap = Math.abs(tiles[i].order - tiles[j].order);
      if (gap === 0) value += 1.7;
      else if (['wan', 'suo', 'bing'].includes(suit(tiles[i]))) value += gap === 1 ? 1 : gap === 2 ? 0.45 : 0;
    }
  }
  return value;
}
function shapeValue(tiles, evaluator, p) {
  const info = evaluator?.(tiles);
  return { info, value: info ? -p.distanceWeight * info.distance + p.ukeireWeight * Math.log1p(info.ukeire) : 0.015 * shape(tiles) };
}
function bestDiscard(state, evaluator, p, protectedIds = new Set()) {
  const tiles = state.tiles || [];
  const ranked = tiles.filter(t => !protectedIds.has(t.id)).map(t => {
    const remaining = tiles.filter(x => x.id !== t.id);
    return { tile: t, ...shapeValue(remaining, evaluator, p), tie: shape(remaining) };
  }).sort((a, b) => b.value - a.value || b.tie - a.tie || a.tile.id.localeCompare(b.tile.id));
  return ranked[0] || null;
}
export function planHand(state, analysis, policy = {}, runtime = {}) {
  const p = policyOf(policy);
  if(state?.can_skip && Number.isFinite(state.score) && state.score>=state.target)
    return {action:'skip',reason:'The target is already reached. Advance the remaining hand.'};
  const legacyTuning = p.seekBetter || p.minPlayScore > 0 || Object.keys(p.preferredYakus).length > 0 ||
    ['scoreWeight','distanceWeight','ukeireWeight','yakuWeight'].some(k => p[k] !== defaultPolicy[k]);
  if(p.decisionMode==='v5'&&!p.achievementFocus&&!legacyTuning) {
    const planned=planRoundV5(state,analysis,{model:runtime.scoreModel,bossMemory:runtime.bossMemory,
      buildContext:runtime.buildContext,trials:p.rolloutTrials,maxPlays:p.rolloutPlays,considerGadgets:runtime.considerGadgets});
    if(planned)return planned;
    if(analysis?.candidates?.length)return null;
  }
  if (p.decisionMode === 'v3' && !p.achievementFocus && !legacyTuning) {
    const planned = planRoundV3(state, analysis, { model:runtime.scoreModel, bossMemory:runtime.bossMemory, trials:p.rolloutTrials, maxPlays:p.rolloutPlays });
    if (planned) return planned;
  }
  if ((p.decisionMode === 'win' || p.decisionMode === 'v3') && !p.achievementFocus && !legacyTuning) {
    const planned = planRound(state, analysis, { model: runtime.scoreModel, trials: p.rolloutTrials, maxPlays: p.rolloutPlays, minGain: p.rolloutMinGain });
    if (planned) return planned;
  }
  if (!state?.can_act || analysis?.status !== 'done' ||
      analysis.session !== state.session || analysis.revision !== state.revision) return null;
  const tiles = state.tiles, byId = new Map(tiles.map(t => [t.id, t]));
  const evaluator = createShapeEvaluator(state), active = new Set((state.knowledge?.active_yakus || []).map(yakuKey));
  const preferred = new Map(Object.entries(p.preferredYakus).map(([key, weight]) => [yakuKey(key), weight]));
  let best = null;
  for (const c of analysis.candidates || []) {
    if (!Number.isFinite(c.score) || c.score <= 0 || !Array.isArray(c.tiles) ||
        c.tiles.length < 5 || c.tiles.length > 6 || new Set(c.tiles).size !== c.tiles.length ||
        c.tiles.some(id => !byId.has(id))) continue;
    const used = new Set(c.tiles), remaining = tiles.filter(t => !used.has(t.id));
    const future = shapeValue(remaining, evaluator, p);
    const yaku = [...new Set((c.yakus || []).map(yakuKey))].reduce((n, y) => n + (preferred.get(y) ?? (active.has(y) ? 0 : 1)), 0);
    const goal = Boolean(p.achievementFocus && (c.goals || []).includes(p.achievementFocus));
    const utility = p.scoreWeight * Math.log(c.score) + future.value + p.yakuWeight * yaku + (goal ? 20 : 0);
    if (!best || utility > best.utility) best = { utility, candidate: c, future: future.info, yaku, goal };
  }
  // Keep the current legal play intact while drawing up to a better final play.
  if (best && !best.goal && p.seekBetter &&
      (state.stage === state.max_stage - 1 || (p.seekFirst && state.score === 0)) &&
      state.discards > p.seekReserve && best.candidate.score < p.minPlayScore) {
    const spare = bestDiscard(state, evaluator, p, new Set(best.candidate.tiles));
    if (spare) return { action: 'discard', tile_id: spare.tile.id, shape: spare.info, seek: true,
      reason: 'Preserve the legal final play while drawing for a higher score.' };
  }
  const discard = state.discards > 0 ? bestDiscard(state, evaluator, p) : null;
  if (best && (best.goal || !(best.candidate.score < p.minPlayScore && state.discards > 1 &&
      discard?.info?.ukeire >= p.minUkeireToDiscard))) return {
    action: 'play', tiles: best.candidate.tiles, estimated_base_score: best.candidate.score, fu: best.candidate.fu, fan: best.candidate.fan,
    yakus: (best.candidate.yakus || []).map(yakuKey), goals: best.candidate.goals || [], remaining: best.future,
    reason: 'Ranked by native score, newly active yaku and remaining-hand structure.'
  };
  if (!discard) return state.can_skip
    ? { action: 'skip', reason: 'No legal play or discard remains. Use the native skip action.' } : null;
  return { action: 'discard', tile_id: discard.tile.id, shape: discard.info,
    reason: best ? 'Below the configured score threshold with useful draws available.' :
      'No scored combination. Preserve the best standard meld and pair structure.' };
}
function chiselTargets(state, allowed, requested) {
  const count = Math.max(3, requested);
  if (count > 4) return [];
  const groups = new Map(), candidates = [];
  for (const tile of state.tiles || []) {
    const category = suit(tile);
    if (!allowed.has(tile.id) || !['wan', 'suo', 'bing'].includes(category) || tile.order <= 1) continue;
    if (!groups.has(category)) groups.set(category, new Map());
    const orders = groups.get(category);
    if (!orders.has(tile.order)) orders.set(tile.order, []);
    orders.get(tile.order).push(tile);
  }
  for (const orders of groups.values()) {
    for (const [order, tiles] of orders) {
      if (tiles.length >= count) candidates.push(tiles.slice(0, count));
      if (count === 3 && orders.has(order + 1) && orders.has(order + 2))
        candidates.push([tiles[0], orders.get(order + 1)[0], orders.get(order + 2)[0]]);
    }
  }
  const ranked = candidates.map(tiles => {
    const ids = new Set(tiles.map(t => t.id));
    const transformed = state.tiles.map(t => ids.has(t.id) ? { ...t, order: t.order - 1 } : t);
    return { tiles, value: shape(transformed) };
  }).sort((a, b) => b.value - a.value);
  return ranked[0]?.tiles || [];
}
export function planInventory(state, policy = {}) {
  const p = policyOf(policy);
  if (['v3','v5'].includes(p.decisionMode)) {
    const order=p.decisionMode==='v5'?orderV5(state):planOrderV3(state);
    if(order)return order;
    if(p.decisionMode==='v3'){const proposed=planGadgetV3(state); if(proposed) return proposed;}
  }
  if (!state?.can_act || !state.can_inventory) return null;
  const evaluator = createShapeEvaluator(state);
  for (const g of state.inventory?.gadgets || []) {
    const count = p.gadgetUses[g.key];
    if (!Number.isSafeInteger(count) || count > g.max_targets || !g.can_use || (Number.isFinite(g.uses) && g.uses <= 0) || (g.targets || []).length < count) continue;
    const allowed = new Set(g.targets);
    if (g.key === 'chisel') {
      const tiles = chiselTargets(state, allowed, count);
      if (tiles.length) return { action: 'inventory', inventory_action: 'use_gadget', index: g.index,
        target: tiles.map(t => t.id).join(','), reason: 'Chisel a valid numbered block.' };
      continue;
    }
    const choices = [...(state.tiles || []), ...(state.settled_tiles || [])].filter(t => allowed.has(t.id)).map(t => ({
      tile: t, value: t.id.startsWith('s') ? 0 : shapeValue(state.tiles.filter(x => x.id !== t.id), evaluator, p).value
    })).sort((a, b) => b.value - a.value || a.tile.id.localeCompare(b.tile.id));
    if (choices.length >= count) return { action: 'inventory', inventory_action: 'use_gadget',
      index: g.index, target: choices.slice(0, count).map(x => x.tile.id).join(','),
      reason: 'Use an explicitly configured gadget on eligible hand or settled tiles.' };
  }
  return null;
}
function choose(id, reason) { return { action: 'choose', choice_id: id, reason }; }
function shopChoice(options, weights, state, p) {
  return options.filter(o => o.affordable && Number.isFinite(o.price) && o.price >= 0 &&
    state.money - o.price >= p.moneyReserve).map(o => ({ o, value: (weights[o.key] ?? 0) - p.artifactCostWeight * o.price }))
    .filter(x => x.value > 0).sort((a, b) => b.value - a.value || a.o.price - b.o.price || a.o.id.localeCompare(b.o.id))[0]?.o;
}
export function planMenu(state, policy = {}, { tileChanges = 0, buildContext = {} } = {}) {
  const p = policyOf(policy);
  if (!state?.can_choose || !Array.isArray(state.options)) return null;
  const options = state.options, leave = () => options.some(o => o.id === 'leave') ? choose('leave', 'Leave without spending.') : null;
  if (['tile_delete', 'tile_modify', 'tile_add'].includes(state.phase) && tileChanges >= p.maxTileChangesPerVisit)
    return leave();
  if (['v3','v5'].includes(p.decisionMode)) {
    buildContext=buildContextAt(buildContext,state);
    if(p.decisionMode==='v5'&&state.phase==='shop')return planShopV5(state,p,buildContext);
    const settings=p.decisionMode==='v5'?eventContextV5(state,buildContext,p):{policy:p,context:buildContext};
    const event=planEventV4(state,settings.policy,settings.context); if(event) return event;
    const useFlow=p.decisionMode==='v3'||state.phase==='starter_boost'||
      (p.allowNewRun&&!p.newRunChoice&&['main_menu','deck_selection'].includes(state.phase));
    if(useFlow){const flow=planFlowV3(state,buildContext); if(flow) return flow;}
    if(state.phase==='shop') { const build=planBuildV3(state,{...buildContext,moneyReserve:p.moneyReserve}); if(build) return build; }
  }
  if (state.phase === 'shop') {
    if (p.decisionMode === 'win' && !p.bookPriority && options.some(o => o.kind === 'artifact' && typeof o.description === 'string')) {
      const built = planBuild(state, { ...buildContext, moneyReserve: p.moneyReserve, artifactWeights: p.artifactWeights });
      if (built && (built.choice_id !== 'leave' || !options.some(o => o.kind === 'book' && (p.bookWeights[o.key] || 0) > 0))) return built;
    }
    if (p.bookPriority) {
      const book = shopChoice(options.filter(o => o.kind === 'book'), p.bookWeights, state, p);
      if (book) return choose(book.id, 'Prioritize a configured pattern pack.');
    }
    const ranked = options.filter(o => o.kind === 'artifact' && o.affordable && o.enabled !== false && Number.isFinite(o.price) &&
      o.price >= 0 && state.money - o.price >= p.moneyReserve).map(o => {
      const override = p.artifactWeights[o.key];
      const base = Number.isFinite(override) ? override : (rarityValue[String(o.rarity).toUpperCase()] || 0);
      const risk = Number.isFinite(override) ? 0 : /碎裂|摧毁|破坏|destroy|break/i.test(o.description || '') ? 2 : 0;
      return { o, value: base - p.artifactCostWeight * o.price - risk };
    }).filter(x => x.value > 0).sort((a, b) => b.value - a.value || a.o.price - b.o.price || a.o.id.localeCompare(b.o.id));
    if (ranked.length) return choose(ranked[0].o.id, 'Best affordable artifact under the configured weights.');
    const book = shopChoice(options.filter(o => o.kind === 'book'), p.bookWeights, state, p);
    return book ? choose(book.id, 'Configured yaku pack value exceeds its cost.') : leave();
  }
  if (state.phase === 'gadget_shop') {
    const gadget = shopChoice(options.filter(o => o.kind === 'gadget'), p.gadgetWeights, state, p);
    return gadget ? choose(gadget.id, 'Configured gadget value exceeds its cost.') : leave();
  }
  if (state.phase === 'starter_boost') {
    const first = options.find(o => o.kind === 'starter_boost');
    return first ? choose(first.id, 'Select the first available starter boost.') : null;
  }
  if (state.phase === 'add_flower') {
    const ranked = options.filter(o => o.kind === 'flower').map(o => ({ o, value: shape([...(state.tiles || []), ...(o.tiles || [])]) }))
      .sort((a, b) => b.value - a.value || a.o.id.localeCompare(b.o.id));
    return ranked.length ? choose(ranked[0].o.id, 'Prefer the group with the strongest visible tile structure.') : leave();
  }
  if (state.phase === 'run_end') {
    const id = p.endAction === 'menu' ? 'return_menu' : p.endAction === 'endless' ? 'endless' : null;
    return id && options.some(o => o.id === id) ? choose(id, 'Use the explicitly configured end-of-run action.') : null;
  }
  if (state.phase === 'tile_add') {
    const item = options.filter(o => o.kind === 'tile_add' && o.affordable && state.money - o.price >= p.moneyReserve &&
      p.tileAddWeight > p.artifactCostWeight * o.price).sort((a, b) => a.price - b.price || a.id.localeCompare(b.id))[0];
    return item ? choose(item.id, 'Configured tile group value exceeds its cost.') : leave();
  }
  if (state.phase === 'tile_delete' || state.phase === 'tile_modify') {
    if (state.phase === 'tile_delete' && !p.deleteTiles || state.phase === 'tile_modify' && !p.buyTileModify) return leave();
    const tiles = options.filter(o => o.kind === 'shop_tile'), selected = tiles.filter(o => o.selected);
    const packs = state.phase === 'tile_modify' ? options.filter(o => o.kind === 'modify_pack' && o.affordable &&
      state.money - o.price >= p.moneyReserve && o.required_count > 0 && o.required_count <= tiles.length)
      .sort((a, b) => a.price / a.required_count - b.price / b.required_count) : [];
    const need = state.phase === 'tile_delete' ? state.required_count : packs[0]?.required_count;
    if (!Number.isSafeInteger(need) || need < 1) return leave();
    const ready = state.phase === 'tile_delete' ? options.find(o => o.id === 'delete' && o.enabled &&
      state.money - o.price >= p.moneyReserve) : packs.find(o => o.enabled && o.required_count === selected.length);
    if (selected.length === need) return ready ? choose(ready.id, 'Confirm the selected tile change.') : leave();
    if (selected.length > need) {
      const t = selected.find(o => o.enabled); return t ? choose(t.id, 'Adjust the selection count.') : leave();
    }
    const available = tiles.filter(o => !o.selected && o.enabled).map(o => ({
      o, value: shape(tiles.filter(t => t.id !== o.id))
    })).sort((a, b) => b.value - a.value || a.o.id.localeCompare(b.o.id));
    return available.length ? choose(available[0].o.id, 'Select a tile with low structural contribution.') : leave();
  }
  if (state.phase === 'path') {
    const ranked = options.filter(o => o.kind === 'path').map(o => ({ o, value: p.pathWeights[o.destination_type] ?? pathValue[o.destination_type] ?? 0 }))
      .sort((a, b) => b.value - a.value || a.o.id.localeCompare(b.o.id));
    return ranked.length ? choose(ranked[0].o.id, 'Preferred visible destination by configured type.') : null;
  }
  if (state.phase === 'upgrade') {
    if(['v3','v5'].includes(p.decisionMode)) {
      const context={...buildContext,knowledge:state.knowledge||buildContext.knowledge||{},level:state.level};
      const choices=options.filter(o=>o.kind==='upgrade').map(o=>({o,value:upgradePackValue(o.label,context)}))
        .filter(x=>x.value!==null).sort((a,b)=>b.value-a.value || a.o.id.localeCompare(b.o.id,undefined,{numeric:true}));
      if(choices.length) return choose(choices[0].o.id,'Upgrade the pack that improves the most useful yaku.');
    }
    const counts = { wan: 0, suo: 0, bing: 0 };
    for (const tile of state.tiles || []) if (suit(tile) in counts) counts[suit(tile)]++;
    const rank = o => Object.entries(counts).reduce((sum, [name, count]) => sum + (String(o.label).toLowerCase().includes(name) ? count : 0), 0);
    const ranked = options.filter(o => o.kind === 'upgrade').sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
    return ranked.length ? choose(ranked[0].id, 'Prefer a matching visible tile category when identifiable.') : null;
  }
  if (state.phase === 'scarlet_choice') {
    const ranked = options.filter(o => o.kind === 'scarlet').map(o => ({
      o, value: (state.tiles || []).filter(t => [o.label, o.secondary].some(x => String(x).toLowerCase().startsWith(suit(t)))).length
    })).sort((a, b) => b.value - a.value || a.o.id.localeCompare(b.o.id));
    return ranked.length ? choose(ranked[0].o.id, 'Prefer the visible categories present in hand.') : null;
  }
  if (state.phase === 'deck_selection') return p.allowNewRun && options.some(o => o.id === p.newRunChoice)
    ? choose(p.newRunChoice, 'Start the explicitly configured new run.') : null;
  const next = options.find(o => o.id === 'continue' || o.id === 'resume' || (p.allowNewRun && o.id === 'new_game'));
  return next ? choose(next.id, 'Continue the supported game flow.') : null;
}

