import test from 'node:test';
import assert from 'node:assert/strict';
import { planHand, planMenu, planInventory } from '../strategy.mjs';
import { makeDecision, executeDecision, waitForAction, tileVisitAfter, restoreTileVisit } from '../auto.mjs';
import { encodeRequest } from '../client.mjs';

const session = 'a'.repeat(32), job = 'b'.repeat(32);
const tiles = Array.from({ length: 7 }, (_, i) => ({
  id: (i + 1) + ':' + (i + 1), category: i < 4 ? 'Wan: 0' : 'Feng: 3',
  order: i < 4 ? i + 1 : i - 3, base_fu: 6
}));
const state = { session, revision: 3, can_act: true, discards: 2, tiles };
const analysis = { session, revision: 3, status: 'done', candidates: [
  { tiles: tiles.slice(0, 5).map(t => t.id), score: 100 },
  { tiles: tiles.slice(2, 7).map(t => t.id), score: 1000 }
] };
test('hand plan selects a scored combination and rejects stale analysis', () => {
  assert.equal(planHand(state, analysis).estimated_base_score, 1000);
  assert.equal(planHand({ ...state, revision: 4 }, analysis), null);
  assert.equal(planHand({ ...state, session: job }, analysis), null);
});
test('discard preserves neighboring tiles and respects the discard limit', () => {
  const plan = planHand(state, { ...analysis, candidates: [] });
  assert.equal(plan.action, 'discard');
  assert.equal(plan.tile_id, '5:5');
  assert.equal(planHand({ ...state, discards: 0 }, { ...analysis, candidates: [] }), null);
});
test('shop respects reserve, cost, and explicit artifact preferences', () => {
  const shop = { phase: 'shop', can_choose: true, money: 8, options: [
    { id: 'buy:1', kind: 'artifact', key: 'a', rarity: 'RARE', price: 4, affordable: true },
    { id: 'buy:2', kind: 'artifact', key: 'b', rarity: 'EPIC', price: 6, affordable: true },
    { id: 'leave', kind: 'continue' }
  ] };
  assert.equal(planMenu(shop).choice_id, 'buy:1');
  assert.equal(planMenu(shop, { artifactWeights: { a: -10 } }).choice_id, 'leave');
  assert.equal(planMenu(shop, { moneyReserve: 8 }).choice_id, 'leave');
  assert.equal(planMenu({ ...shop, options: shop.options.map(o => ({ ...o, enabled: false })) }).choice_id, 'leave');
  assert.throws(() => planMenu(shop, { moneyReserve: -1 }));
});
test('path and event decisions use only visible choices', () => {
  const path = { can_choose: true, phase: 'path', options: [
    { id: 'left', kind: 'path', destination_type: 'WastelandDestination' },
    { id: 'right', kind: 'path', destination_type: 'ArtifactShopDestination' }
  ] };
  assert.equal(planMenu(path).choice_id, 'right');
  assert.equal(planMenu(path, { pathWeights: { WastelandDestination: 10 } }).choice_id, 'left');
  assert.equal(planMenu({ ...path, can_choose: false }), null);
  assert.equal(planMenu({ can_choose: true, phase: 'money', options: [{ id: 'continue' }] }).choice_id, 'continue');
});
test('protocol validates new operations', () => {
  assert.match(encodeRequest('choose', { session, revision: 3, choice_id: 'buy:1' }), /choose/);
  assert.throws(() => encodeRequest('choose', { session, revision: 3, choice_id: '../x' }));
  assert.match(encodeRequest('analysis', { analysis_id: job }), new RegExp(job));
  assert.throws(() => encodeRequest('analysis', { analysis_id: 'x' }));
});
test('decision polls a search and does not execute a game action', async () => {
  const calls = [];
  const transport = async op => {
    calls.push(op);
    if (op === 'analyze') return { analysis: { id: job, status: 'running' } };
    if (op === 'analysis') return { analysis };
    if (op === 'state') return { state };
    throw new Error('Unexpected operation');
  };
  const plan = await makeDecision(state, { transport, pause: async () => {} });
  assert.equal(plan.action, 'play');
  assert.deepEqual(calls, ['analyze', 'analysis', 'state']);
  const receipt = await executeDecision(state, plan, { transport: async op => ({ op }) });
  assert.equal(receipt.op, 'play');
});
test('uncertain action is never retried', async () => {
  let reads = 0;
  await assert.rejects(() => waitForAction(job, {
    transport: async () => { reads++; return { state: { last_action: { id: job, status: 'unconfirmed' } } }; },
    pause: async () => {}
  }), e => e.code === 'ACTION_UNCERTAIN');
  assert.equal(reads, 1);
});
test('search is canceled on interruption', async () => {
  const calls = [];
  await assert.rejects(() => makeDecision(state, {
    stopped: () => true,
    transport: async op => {
      calls.push(op);
      return { analysis: { id: job, status: 'running' } };
    }
  }), e => e.code === 'SEARCH_STOPPED');
  assert.deepEqual(calls, ['analyze', 'cancel']);
});


test('yaku preferences work across game restarts and custom identifiers', () => {
  const candidates = [
    { tiles: tiles.slice(0, 5).map(t => t.id), score: 100, yakus: ['DuanYao: -123'] },
    { tiles: tiles.slice(2, 7).map(t => t.id), score: 101, yakus: ['PingHu: 456'] }
  ];
  const plan = planHand({ ...state, discards: 0 }, { ...analysis, candidates }, {
    preferredYakus: { DuanYao: 20 }, yakuWeight: 1
  });
  assert.equal(plan.estimated_base_score, 100);
  assert.deepEqual(plan.yakus, ['DuanYao']);
});

test('tile shop limits survive resume and reset after leaving', async () => {
  const shop = { phase: 'tile_delete', can_choose: true, required_count: 2, money: 20, options: [
    { id: 'tile:1', kind: 'shop_tile', enabled: true },
    { id: 'tile:2', kind: 'shop_tile', enabled: true },
    { id: 'delete', kind: 'delete', enabled: false },
    { id: 'leave', kind: 'continue' }
  ] };
  const initial = { phase: 'tile_delete', count: 0 };
  const plan = { action: 'choose', choice_id: 'delete' };
  const visit = tileVisitAfter(initial, shop, plan, shop);
  assert.deepEqual(visit, { phase: 'tile_delete', count: 1 });
  const records = [
    { type: 'intent', request_id: job, state: shop, plan },
    { type: 'observed', request_id: job, state: shop }
  ];
  assert.deepEqual(restoreTileVisit(records, shop), visit);
  assert.equal((await makeDecision(shop, { tileVisit: visit })).choice_id, 'leave');
  assert.equal((await makeDecision(shop, { tileVisit: visit, policy: { maxTileChangesPerVisit: 2 } })).choice_id, 'tile:1');
  assert.deepEqual(tileVisitAfter(visit, shop, { action: 'choose', choice_id: 'leave' }, { phase: 'hand' }),
    { phase: 'hand', count: 0 });
  assert.throws(() => planMenu(shop, { maxTileChangesPerVisit: -1 }));
});

test('chisel selects a valid numbered block without including ones', () => {
  const tiles = [1, 2, 3, 4, 7].map((order, i) => ({ id: (i+1)+':'+(i+1), category: 'Bing: 2', order, base_fu: 6 }));
  const state = { can_act: true, can_inventory: true, tiles,
    inventory: { gadgets: [{ key: 'chisel', index: 1, can_use: true, max_targets: 4, targets: tiles.map(t => t.id) }] } };
  const plan = planInventory(state, { gadgetUses: { chisel: 1 } });
  assert.equal(planInventory({ ...state, inventory: { gadgets: [{ ...state.inventory.gadgets[0], uses: 0 }] } }, { gadgetUses: { chisel: 1 } }), null);
  assert.equal(plan.target.split(',').length, 3);
  assert.ok(!plan.target.includes(tiles[0].id + ','));
  assert.equal(planInventory({ ...state, tiles: [tiles[0], tiles[1], tiles[4]] }, { gadgetUses: { chisel: 1 } }), null);
});

test('final-play search preserves the legal combination and respects the discard reserve', () => {
  const end = { ...state, stage: 3, max_stage: 4, discards: 8 };
  const only = { ...analysis, candidates: [analysis.candidates[1]] };
  const policy = { seekBetter: true, minPlayScore: 1200, seekReserve: 3 };
  const seek = planHand(end, only, policy);
  assert.equal(seek.action, 'discard');
  assert.equal(seek.seek, true);
  assert.ok(!only.candidates[0].tiles.includes(seek.tile_id));
  assert.equal(planHand({ ...end, discards: 3 }, only, policy).action, 'play');
  assert.equal(planHand(end, only, { ...policy, seekBetter: false }).action, 'play');
});

test('skip only when the native button is enabled and no play or discard remains', async () => {
  const end = { ...state, discards: 0, can_skip: true };
  const none = { ...analysis, candidates: [] };
  const plan = planHand(end, none);
  assert.equal(plan.action, 'skip');
  assert.equal(planHand({ ...end, can_skip: false }, none), null);
  const sent = await executeDecision(end, plan, { transport: async op => op });
  assert.equal(sent, 'skip');
  assert.equal(planHand(end, analysis).action, 'play');
});

test('achievement focus selects a native goal candidate even below the normal score threshold', () => {
  const candidates = [
    { tiles: tiles.slice(0, 5).map(t => t.id), score: 50, goals: ['epic'] },
    { tiles: tiles.slice(2, 7).map(t => t.id), score: 1000 }
  ];
  const plan = planHand({ ...state, discards: 10, stage: 3, max_stage: 4 }, { ...analysis, candidates },
    { achievementFocus: 'epic', seekBetter: true, minPlayScore: 2000 });
  assert.equal(plan.action, 'play');
  assert.deepEqual(plan.goals, ['epic']);
});

test('an observed action remains confirmed during a long transition', async () => {
  const busy = { phase: 'busy', last_action: { id: job, status: 'observed' } };
  const result = await waitForAction(job, { timeoutMs: 15, transport: async () => ({ state: busy }),
    pause: async () => new Promise(resolve => setTimeout(resolve, 5)) });
  assert.equal(result.phase, 'busy');
});
