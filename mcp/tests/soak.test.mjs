import test from 'node:test';
import assert from 'node:assert/strict';
import { soakProfile, soakPolicy, soakChoice, recordScoreRatio } from '../soak-policy.mjs';

test('soak rotates unlocked sets and stops at no unsupported choice', () => {
  const state = { phase: 'deck_selection', can_choose: true, options: [
    { id: 'new:1:1', kind: 'new_run', label: 'green' }, { id: 'new:2:1', kind: 'new_run', label: 'blue' }
  ] };
  assert.equal(soakChoice(state, { runNumber: 0 }).choice_id, 'new:2:1');
  assert.equal(soakChoice(state, { runNumber: 1 }).choice_id, 'new:1:1');
  assert.equal(soakChoice({ ...state, options: [] }, { runNumber: 1 }), null);
  assert.equal(soakProfile(7), 'win');
});
test('soak profiles limit gadgets and adapt the score threshold', () => {
  const state = { can_act: true, stage: 3, max_stage: 4, target: 1000, score: 400, discards: 10,
    inventory: { gadgets: [{ key: 'chisel', can_use: true, uses: 1, max_targets: 4 }] } };
  const ctx = { runNumber: 1, ratios: [2, 4], skipGadgets: new Set() };
  const p = soakPolicy(state, {}, ctx);
  assert.equal(p.gadgetUses.chisel, 3);
  assert.equal(p.minPlayScore, 324);
  assert.equal(p.seekBetter, true);
  assert.equal(soakPolicy(state, {}, { ...ctx, seekAttempts: 4 }).seekBetter, false);
  ctx.skipGadgets.add('chisel');
  assert.equal(soakPolicy(state, {}, ctx).gadgetUses.chisel, undefined);
  recordScoreRatio(ctx, { level: 1, target: 1000, score: 10 },
    { action: 'play', estimated_base_score: 100 }, { level: 1, target: 1000, score: 310 });
  assert.equal(ctx.ratios.at(-1), 3);
});

test('achievement profiles target locked goals and prefer the relevant destinations', () => {
  const state = { can_act: true, stage: 0, max_stage: 4, target: 900, score: 0, discards: 12 };
  const patterns = soakPolicy(state, {}, { runNumber: 3, unlocked: new Set(['ACH_43']) });
  assert.equal(patterns.achievementFocus, 'legendary');
  assert.equal(patterns.bookPriority, true);
  const punch = soakPolicy(state, {}, { runNumber: 4, ratios: [3] });
  assert.equal(punch.seekFirst, true);
  assert.equal(punch.minPlayScore, 315);
  assert.equal(soakPolicy(state, {}, { runNumber: 1 }).pathWeights.GadgetsShopDestination, 12);
});
