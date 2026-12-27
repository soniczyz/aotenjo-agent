const profiles = ['win', 'gadgets', 'tiles', 'patterns', 'one_punch', 'special', 'conserve'];
const numbered = new Set(['Wan', 'Suo', 'Bing']);

export function soakProfile(runNumber = 0) { return profiles[runNumber % profiles.length]; }
export function soakProfileIndex(name) { return profiles.indexOf(name); }
function focusFor(context, targets) {
  const offset = Math.floor(context.runNumber / profiles.length) % targets.length;
  for (let i = 0; i < targets.length; i++) {
    const [goal, id] = targets[(offset + i) % targets.length];
    if (!context.unlocked?.has(id)) return goal;
  }
  return '';
}
export function soakPolicy(state, base, context) {
  const profile = soakProfile(context.runNumber);
  const p = { ...base, decisionMode: profile === 'win' ? 'win' : 'legacy', allowNewRun: true, endAction: 'menu', deleteTiles: false, buyTileModify: false,
    tileAddWeight: 0, maxTileChangesPerVisit: 1, gadgetUses: {}, gadgetWeights: {}, bookWeights: {},
    preferredYakus: {}, minPlayScore: 0, seekBetter: false, seekFirst: false, achievementFocus: '', bookPriority: false,
    pathWeights: { ...(base.pathWeights || {}) } };
  if (profile === 'gadgets') {
    p.pathWeights.GadgetsShopDestination = 12; p.pathWeights.GadgetRewardDestination = 10;
    for (const o of state.options || []) if (o.kind === 'gadget' && o.key)
      p.gadgetWeights[o.key] = 4 + 0.3 * (o.price || 0);
    for (const g of state.inventory?.gadgets || []) {
      if (!g.can_use || g.uses <= 0 || context.skipGadgets?.has(g.key)) continue;
      if (g.key === 'chisel') p.gadgetUses[g.key] = 3;
      else if (g.max_targets === 1 && g.targets?.length) p.gadgetUses[g.key] = 1;
    }
  }
  if (profile === 'tiles') {
    p.deleteTiles = true; p.buyTileModify = true; p.tileAddWeight = 12;
    p.pathWeights.TileModifyShopDestination = 12; p.pathWeights.TileAddShopDestination = 10;
  }
  if (profile === 'patterns') {
    p.bookPriority = true;
    p.achievementFocus = focusFor(context, [['epic', 'ACH_43'], ['legendary', 'ACH_44'], ['impossible', 'ACH_35']]);
    for (const o of state.options || []) if (o.kind === 'book' && o.key) p.bookWeights[o.key] = 6 + 0.3 * (o.price || 0);
    const names = ['QingYiSe', 'HunYiSe', 'DuanYao', 'SanKe', 'PingHu', 'QiDui'];
    p.preferredYakus = { [names[Math.floor(context.runNumber / profiles.length + 2) % names.length]]: 12 };
    p.yakuWeight = 0.7;
  }
  if (profile === 'special')
    p.achievementFocus = focusFor(context, [['transformed_honors', 'ACH_15'], ['altered_hand', 'ACH_27'], ['aka', 'ACH_34']]);
  if (state.can_act && state.stage === state.max_stage - 1 && profile !== 'conserve') {
    p.seekBetter = (context.seekAttempts || 0) < 4;
    p.scoreWeight = 2.5; p.distanceWeight = 0.06; p.yakuWeight = 0.04;
  }
  // Estimate the base score needed per remaining play using observed settlement multipliers.
  const remaining = Math.max(1, (state.max_stage || 1) - (state.stage || 0));
  const ratios = [...(context.ratios || [])].filter(x => Number.isFinite(x) && x > 0).sort((a,b) => a-b);
  const ratio = ratios.length ? Math.max(1, Math.min(20, ratios[Math.floor((ratios.length-1)/2)])) : 3;
  const spare = (state.discards || 0) > 2 * (remaining - 1) + 2;
  if (state.can_act && spare && profile !== 'conserve')
    p.minPlayScore = Math.max(0, ((state.target || 0) - (state.score || 0)) / remaining / ratio *
      (remaining === 1 ? 1.08 : 0.9));
  if (state.can_act && profile === 'one_punch' && state.score === 0 && !context.unlocked?.has('ACH_11')) {
    p.seekBetter = (context.seekAttempts || 0) < 4; p.seekFirst = true;
    p.scoreWeight = 3; p.distanceWeight = 0.06; p.yakuWeight = 0.04;
    p.minPlayScore = Math.max(0, (state.target || 0) / ratio * 1.05);
  }
  if (profile === 'win') {
    p.seekBetter = false; p.seekFirst = false; p.minPlayScore = 0;
    p.scoreWeight = 1; p.distanceWeight = .18; p.ukeireWeight = .06; p.yakuWeight = .08;
  }
  return p;
}
export function soakChoice(state, context) {
  if (!state.can_choose) return null;
  const options = state.options || [], profile = soakProfile(context.runNumber);
  const choice = (id, reason) => ({ action: 'choose', choice_id: id, reason });
  // Older mods cannot observe a free tile purchase reliably.
  if (state.phase === 'tile_add' && state.mod_version !== '0.4.20' && state.mod_version !== '0.4.19' && state.mod_version !== '0.4.18' && state.mod_version !== '0.4.17' && options.some(o => o.id === 'leave'))
    return choice('leave', 'Leave the tile shop on an older bridge.');
  if (state.phase === 'run_end' && options.some(o => o.id === 'return_menu'))
    return choice('return_menu', 'Finish this run and rotate the test profile.');
  if (state.phase === 'deck_selection') {
    const decks = options.filter(o => o.kind === 'new_run').sort((a,b) => a.label.localeCompare(b.label));
    if (!decks.length) return null;
    const pick = decks[context.runNumber % decks.length];
    return choice(pick.id, 'Rotate unlocked starting sets.');
  }
  if (state.phase === 'starter_boost') {
    const boosts = options.filter(o => o.kind === 'starter_boost');
    if (!boosts.length) return null;
    if (profile === 'gadgets') {
      const gadget = boosts.find(o => /小道具|gadget|tool/i.test(o.label + ' ' + o.description));
      if (gadget) return choice(gadget.id, 'Prefer a gadget starter boost.');
    }
    return choice(boosts[context.runNumber % boosts.length].id, 'Rotate starter boosts.');
  }
  return null;
}
export function recordScoreRatio(context, before, plan, after) {
  if (plan.action !== 'play' || !Number.isFinite(plan.estimated_base_score) || plan.estimated_base_score <= 0 ||
      before.level !== after.level || before.target !== after.target || after.score <= before.score) return;
  const ratio = (after.score - before.score) / plan.estimated_base_score;
  if (ratio > 0 && ratio < 1000) { context.ratios.push(ratio); if (context.ratios.length > 20) context.ratios.shift(); }
}

