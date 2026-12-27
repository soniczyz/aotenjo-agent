import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { readRun } from '../journal.mjs';

const script = fileURLToPath(new URL('../auto.mjs', import.meta.url));
function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', x => stdout += x);
    child.stderr.on('data', x => stderr += x);
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
test('automatic run records an action and resumes without repeating it', { timeout: 20000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aotenjo-auto-test-'));
  const bridge = path.join(root, 'bridge'), logs = path.join(root, 'runs');
  await fs.mkdir(bridge);
  const env = { ...process.env, AOTENJO_AGENT_BRIDGE_DIR: bridge, AOTENJO_AGENT_LOG_DIR: logs };
  const session = 'a'.repeat(32);
  let stop = false, actions = 0;
  let state = { bridge_version: 3, protocol_version: 2, mod_version: '0.4.0', session, revision: 1,
    phase: 'main_menu', can_act: false, can_choose: true, options: [{ id: 'resume' }], tiles: [] };
  const game = (async () => {
    while (!stop) {
      for (const name of await fs.readdir(bridge)) {
        if (!name.endsWith('.req')) continue;
        const id = name.slice(0, -4), file = path.join(bridge, name);
        const lines = (await fs.readFile(file, 'utf8')).split('\n');
        let response;
        if (lines[1] === 'state') response = { request_id: id, ok: true, state };
        else {
          assert.equal(lines[0], 'AOTENJO/2');
          assert.equal(lines[1], 'choose');
          assert.equal(lines[2], session);
          assert.equal(lines[4], actions === 0 ? 'resume' : 'continue');
          actions++;
          state = { ...state, revision: actions + 1,
            phase: actions === 1 ? 'round_end' : 'run_end',
            options: [{ id: actions === 1 ? 'continue' : 'return_menu' }],
            last_action: { id, status: 'observed' } };
          response = { request_id: id, ok: true, accepted: true, state };
        }
        const tmp = path.join(bridge, id + '.tmp');
        await fs.writeFile(tmp, JSON.stringify(response));
        await fs.rename(tmp, path.join(bridge, id + '.res'));
        await fs.unlink(file);
      }
      await sleep(10);
    }
  })();
  try {
    const first = await run(['--execute', '--steps', '2', '--pause-after', '1'], env);
    assert.equal(first.code, 0, first.stderr);
    const id = JSON.parse(first.stdout.split('\n')[0]).run_id;
    const records = await readRun(id, logs);
    assert.deepEqual(records.map(r => r.type), ['start', 'intent', 'submitted', 'observed', 'stop']);
    assert.equal(JSON.parse(first.stdout.trim().split('\n').at(-1)).stopped, 'paused');
    const resumed = await run(['--execute', '--resume', id], env);
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.equal(actions, 2);
    const all = await readRun(id, logs);
    assert.deepEqual(all.filter(r => r.type === 'observed').map(r => r.step), [1, 2]);
    assert.deepEqual(all.filter(r => r.type === 'intent').map(r => r.plan.choice_id), ['resume', 'continue']);
  } finally {
    stop = true; await game;
    for (const dir of [bridge, logs]) {
      let files;
      try { files = await fs.readdir(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      for (const file of files) await fs.unlink(path.join(dir, file));
      await fs.rmdir(dir);
    }
    await fs.rmdir(root);
  }
});

test('state read timeout does not repeat an accepted action',async()=>{
  const {waitForAction,makeDecision}=await import('../auto.mjs');
  let n=0;
  const transport=async op=>{
    assert.equal(op,'state');
    if(n++===0) throw Object.assign(new Error('timeout'),{code:'UNCERTAIN'});
    return {state:{phase:'hand',last_action:{id:'r',status:'observed'}}};
  };
  const s=await waitForAction('r',{transport,pause:async()=>{}});
  assert.equal(s.last_action.status,'observed');assert.equal(n,2);
  const plan=await makeDecision({can_skip:true,score:100,target:50},{transport});
  assert.equal(plan.action,'skip');assert.equal(n,2);
});

test('timed out submissions wait for a definitive receipt without resending', async () => {
  const { awaitSubmissionReceipt } = await import('../auto.mjs');
  let reads = 0;
  const receipt = await awaitSubmissionReceipt('r', {
    read: async id => {
      assert.equal(id, 'r');
      if (++reads < 3) throw Object.assign(new Error('missing'), { code: 'RECEIPT_NOT_FOUND' });
      return { request_id: id, ok: true };
    },
    pause: async () => {}
  });
  assert.equal(receipt.ok, true);
  assert.equal(reads, 3);
  await assert.rejects(awaitSubmissionReceipt('r', {
    read: async () => ({ request_id: 'r', ok: false, error: { code: 'REQUEST_EXPIRED', message: 'Expired' } })
  }), { code: 'REQUEST_EXPIRED' });
  await assert.rejects(awaitSubmissionReceipt('r', { stopped: () => true }), { code: 'UNCERTAIN' });
});

test('unconfirmed play resync requires a matching advanced score and stage', async () => {
  const { recoverAppliedPlay }=await import('../auto.mjs');
  const before={session:'s',level:3,stage:2,score:100};
  const current={...before,stage:3,score:450,revision:7,phase:'unconfirmed',last_action:{id:'r',status:'unconfirmed'}};
  let resyncs=0;
  const transport=async op=>{
    if(op==='resync') {resyncs++;return {ok:true};}
    return {state:resyncs?{...current,phase:'hand',last_action:{id:'q',status:'resynced'}}:current};
  };
  const result=await recoverAppliedPlay(before,{action:'play'},'r',{transport});
  assert.equal(result.score,450);assert.equal(resyncs,1);
  resyncs=0;
  assert.equal(await recoverAppliedPlay(before,{action:'play'},'other',{transport}),null);
  assert.equal(resyncs,0);
  assert.equal(await recoverAppliedPlay({...before,score:450},{action:'play'},'r',{transport}),null);
});
