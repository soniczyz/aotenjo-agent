import test from 'node:test';
import assert from 'node:assert/strict';
import { createShapeEvaluator } from '../solver.mjs';
import { planHand, planMenu, planInventory, policyOf } from '../strategy.mjs';

const tile = n => ({ id: n + ':' + n, category: 'Wan: 0', order: n, base_fu: 6 });
const deck = [1, 2, 3, 4].map(n => ({ ...tile(n), unseen: 2 }));
test('standard structure and visible effective draws', () => {
  const evaluate = createShapeEvaluator({ tiles: [], knowledge: { deck_counts: deck } });
  assert.equal(evaluate([1, 2, 3, 4, 4].map(tile)).distance, 0);
  const info = evaluate([1, 2, 4, 4].map(tile));
  assert.equal(info.distance, 1);
  assert.equal(info.ukeire, 2);
  assert.deepEqual(info.improving, ['Wan: 0/3']);
  assert.equal(evaluate([1, 1, 1, 4, 4, 4].map(tile)).distance, 0);
  const exhausted = createShapeEvaluator({ tiles: [], knowledge: { deck_counts: deck.map(x => ({ ...x, unseen: 0 })) } });
  assert.equal(exhausted([1, 2, 4, 4].map(tile)).distance, 99);
  assert.equal(createShapeEvaluator({ tiles: [] }), null);
});
test('policy selects only configured purchases, gadgets and run endings', () => {
  const shop = { phase: 'gadget_shop', can_choose: true, money: 10, options: [
    { id: 'gadget:1', kind: 'gadget', key: 'brush', price: 2, affordable: true }, { id: 'leave' }] };
  assert.equal(planMenu(shop).choice_id, 'leave');
  assert.equal(planMenu(shop, { gadgetWeights: { brush: 4 } }).choice_id, 'gadget:1');
  const end = { phase: 'run_end', can_choose: true, options: [{ id: 'return_menu' }, { id: 'endless' }] };
  assert.equal(planMenu(end), null);
  assert.equal(planMenu(end, { endAction: 'endless' }).choice_id, 'endless');
  const menu = { phase: 'main_menu', can_choose: true, options: [{ id: 'new_game' }] };
  assert.equal(planMenu(menu), null);
  assert.equal(planMenu(menu, { allowNewRun: true }).choice_id, 'new_game');
  assert.throws(() => policyOf({ endAction: 'invalid' }));
});
test('gadget targets are restricted to visible eligible tiles', () => {
  const tiles = [1, 2, 3, 4].map(tile);
  const state = { can_act: true, can_inventory: true, tiles, knowledge: { deck_counts: deck },
    inventory: { gadgets: [{ index: 2, key: 'brush', can_use: true, max_targets: 2, targets: ['1:1', '4:4'] }] } };
  assert.equal(planInventory(state), null);
  const plan = planInventory(state, { gadgetUses: { brush: 2 } });
  assert.equal(plan.inventory_action, 'use_gadget');
  assert.deepEqual(plan.target.split(',').sort(), ['1:1', '4:4']);
  assert.equal(planInventory(state, { gadgetUses: { brush: 3 } }), null);
});
test('a scored candidate can include six tiles and is ranked with yaku', () => {
  const tiles = [1, 2, 3, 4, 4, 4].map((n, i) => ({ ...tile(n), id: (i + 1) + ':' + n }));
  const state = { session: 's', revision: 1, can_act: true, discards: 0, tiles, knowledge: { deck_counts: deck } };
  const analysis = { session: 's', revision: 1, status: 'done', candidates: [
    { tiles: tiles.slice(0, 5).map(x => x.id), score: 100 },
    { tiles: tiles.map(x => x.id), score: 1000, yakus: ['test'] }] };
  assert.equal(planHand(state, analysis).tiles.length, 6);
});

test('configured gadgets can target visible settled tiles', () => {
  const state = { can_act: true, can_inventory: true, tiles: [tile(1)],
    settled_tiles: [{ ...tile(2), id: 's1:2' }],
    inventory: { gadgets: [{ index: 1, key: 'snake', can_use: true, max_targets: 1, targets: ['s1:2'] }] } };
  assert.equal(planInventory(state, { gadgetUses: { snake: 1 } }).target, 's1:2');
});
