import { promises as fs } from 'node:fs';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { request, readReceipt, BridgeError, ID, TILE_ID } from './client.mjs';
import { planHand, planMenu, planInventory, policyOf } from './strategy.mjs';
import { observeArtifacts, observeArtifactPlay, attachArtifactDetails } from './artifact-memory.mjs';
import { restoreDeckHistory } from './flow-v3.mjs';
import { observeBossRisk } from './boss-risk-v3.mjs';
import { updateV5 } from './state-v5.mjs';
import { VERSION,V5_DEFAULTS } from './version.mjs';
import { newId, openRun, readRun, pendingIntent, stateSummary } from './journal.mjs';
import { soakPolicy, soakChoice, soakProfile, soakProfileIndex, recordScoreRatio } from './soak-policy.mjs';
import { readSteamAchievements } from './steam-achievements.mjs';
import { ScoreModel, scoreObservation } from './score-model.mjs';
import { evaluatePlay, historySample, loadHistory } from './ledger-v3.mjs';
import { rememberArtifacts } from './build-policy.mjs';
import { resetAttempt, observeConfirmedDecision, addAttemptSample } from './gains-v4.mjs';
import { openPlayObserver } from './observer.mjs';
import {adviseMenu} from './advisor-v103.mjs';

const tilePhases = new Set(['tile_delete', 'tile_modify', 'tile_add']);
export async function waitTransientReady(before,{transport=request,pause=sleep,attempts=24}={}) {
  if(!['unsupported_event','between_rounds','busy'].includes(before.phase))return null;
  for(let i=0;i<attempts;i++) {
    await pause(500);
    const {state:s}=await transport('state');
    if(s.session!==before.session||s.phase==='unconfirmed'||s.last_action?.status==='unconfirmed')return null;
    if(s.can_act||s.can_choose||s.can_skip)return s;
    if(!['unsupported_event','between_rounds','busy'].includes(s.phase))return null;
  }
  return null;
}
export function tileVisitAfter(visit, before, plan, after) {
  const phase = after?.phase;
  if (!tilePhases.has(phase) || before?.phase !== phase) return { phase, count: 0 };
  const id = plan?.choice_id || '';
  const committed = plan?.action === 'choose' && (phase === 'tile_delete' ? id === 'delete'
    : phase === 'tile_modify' ? /^pack:\d+$/.test(id) : /^add:\d+$/.test(id));
  return { phase, count: (visit?.phase === phase ? visit.count : 0) + (committed ? 1 : 0) };
}
export function restoreTileVisit(records, state) {
  const intents = new Map(); let visit = { phase: null, count: 0 };
  for (const record of records) {
    if (record.type === 'intent') intents.set(record.request_id, record);
    if (record.type === 'observed') {
      const intent = intents.get(record.request_id);
      visit = tileVisitAfter(visit, intent?.state, intent?.plan, record.state);
    }
  }
  return visit.phase === state.phase ? visit : { phase: state.phase, count: 0 };
}
export async function makeDecision(state, { policy = {}, tileVisit = null, scoreModel, buildContext = {}, transport = request, pause = sleep, stopped = () => false, searchTimeoutMs = 180000,advisor=null,advisorBudget=null } = {}) {
  if (state.can_skip && Number.isFinite(state.score) && state.score >= state.target)
    return {action:'skip',reason:'The target is already reached. Advance the remaining hand.'};
  if(state.can_choose&&state.phase==='money') {
    // ExitOverlayPanel refuses input while the panel is still entering.
    await pause(1800);
    const {state:latest}=await transport('state');
    if(latest.session!==state.session||latest.revision!==state.revision||!latest.can_choose)
      throw new BridgeError('STALE_STATE','Money panel changed while waiting for its entrance animation.');
  }
  if (state.can_choose) return adviseMenu(state,planMenu(state, policy, { tileChanges: tileVisit?.phase === state.phase ? tileVisit.count : 0, buildContext }),
    {adapter:advisor,budget:advisorBudget});
  const inventory = planInventory(state, policy);
  if (inventory) return inventory;
  if (!state.can_act) return state.can_skip
    ? { action: 'skip', reason: 'The native skip button is available.' } : null;
  const started = await transport('analyze', { session: state.session, revision: state.revision, focus: policy.achievementFocus || '' });
  const id = started.analysis.id, deadline = Date.now() + searchTimeoutMs;
  let analysis = started.analysis;
  try {
    while (analysis.status === 'running') {
      if (stopped() || Date.now() >= deadline) throw new BridgeError('SEARCH_STOPPED', 'Search stopped before any game action.');
      await pause(300);
      analysis = (await transport('analysis', { analysis_id: id })).analysis;
    }
  } catch (error) {
    await transport('cancel', { analysis_id: id }).catch(() => {}); throw error;
  }
  if (analysis.status === 'stale') throw new BridgeError('STALE_STATE', 'Hand changed during search.');
  if (analysis.status !== 'done') throw new BridgeError('SEARCH_FAILED', analysis.error || analysis.status);
  const latest = (await transport('state')).state;
  if(latest.revision!==state.revision||latest.session!==state.session||
    latest.revision!==analysis.revision||latest.session!==analysis.session||!latest.can_act)
    throw new BridgeError('STALE_STATE','Hand changed during search.');
  const plan = planHand(attachArtifactDetails(buildContext,latest), analysis, policy, { scoreModel, bossMemory:buildContext.bossRisk,buildContext,considerGadgets:true });
  return plan;
}
export async function executeDecision(state, plan, { transport = request } = {}) {
  const context = { session: state.session, revision: state.revision };
  if (plan.action === 'play') return transport('play', { ...context, tiles: plan.tiles });
  if (plan.action === 'skip') return transport('skip', context);
  if (plan.action === 'discard') return transport('discard', { ...context, tiles: [plan.tile_id] });
  if (plan.action === 'inventory') return transport('inventory', { ...context, action: plan.inventory_action, index: plan.index, target: plan.target });
  if (plan.action === 'choose') return transport('choose', { ...context, choice_id: plan.choice_id });
  throw new BridgeError('BAD_REQUEST', 'Unknown planned action.');
}
// A timed-out submission may still be queued. Only inspect its receipt and never resend it.
export async function awaitSubmissionReceipt(id, {
  read = readReceipt, pause = sleep, stopped = () => false, timeoutMs = 120000
} = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!stopped() && Date.now() < deadline) {
    try {
      const receipt = await read(id);
      if (!receipt.ok) throw new BridgeError(receipt.error?.code || 'BRIDGE_ERROR',
        receipt.error?.message || 'Bridge failed.', id);
      return receipt;
    } catch (error) {
      if (error.code !== 'RECEIPT_NOT_FOUND') throw error;
    }
    await pause(500);
  }
  throw new BridgeError('UNCERTAIN', 'No definitive receipt. The action was not resubmitted.', id);
}
const transitional = new Set(['busy', 'menu', 'between_rounds', 'reward','starter_boost']);
function waitingForGame(state) {
  return !state.can_act && !state.can_choose && transitional.has(state.phase);
}
export async function waitForAction(id, { transport = request, pause = sleep, stopped = () => false, timeoutMs = 55000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let observedState = null;
  while (Date.now() < deadline && !stopped()) {
    let state;
    try { ({state}=await transport('state')); }
    catch (e) {
      // State reads can time out during animations. Never resend the action.
      if(!['UNCERTAIN','TIMEOUT','RECEIPT_NOT_FOUND'].includes(e.code)) throw e;
      await pause(500); continue;
    }
    if (state.last_action?.id === id && state.last_action.status === 'unconfirmed')
      throw new BridgeError('ACTION_UNCERTAIN', 'The game did not confirm the action. Inspect state and receipt.', id);
    if (state.last_action?.id === id && state.last_action.status === 'observed') {
      observedState = state;
      if (!waitingForGame(state)) return state;
    }
    await pause(500);
  }
  if(observedState)return observedState; // Main loop still gates on waitingForGame.
  throw new BridgeError('ACTION_UNCERTAIN', 'Stopped waiting. Inspect state and receipt before retrying.', id);
}
// A late bridge observation is authoritative only for this exact accepted ID
// in this session. This path can read but cannot submit or resync.
export async function recoverLateObserved(before,id,{transport=request,read=readReceipt,pause=sleep,stopped=()=>false}={}) {
  if(stopped())return null;
  const receipt=await read(id);
  if(receipt?.request_id!==id||receipt.ok!==true||receipt.accepted!==true)return null;
  for(let i=0;i<30&&!stopped();i++) {
    let s;
    try {({state:s}=await transport('state'));}
    catch(e) {
      if(!['UNCERTAIN','TIMEOUT','RECEIPT_NOT_FOUND'].includes(e.code))throw e;
      await pause(500);continue;
    }
    if(s.session!==before.session||s.last_action?.id!==id||!Number.isSafeInteger(s.revision)||
      !['accepted','observed','unconfirmed'].includes(s.last_action.status))return null;
    if(s.last_action.status==='observed'&&s.revision>=before.revision&&
       !waitingForGame(s)&&s.phase!=='unconfirmed'&&(s.can_choose||s.can_act||s.can_skip||s.phase==='run_end'))return s;
    if(i>=2&&s.last_action.status==='unconfirmed'&&s.phase==='unconfirmed')return null;
    await pause(500);
  }
  return null;
}
// Sorting changes the first component of a tile ID. The second identifies
// the physical copy. Reject collisions and require all other copies to remain.
export function discardApplied(before,plan,current) {
  if(plan?.action!=='discard'||!before?.tiles?.some(t=>t.id===plan.tile_id)||
     !Number.isSafeInteger(before.discards)||before.discards<1||
     current?.tiles?.length!==before.tiles.length||current.discards!==before.discards-1||
     !['session','level','score','target','stage'].every(k=>before[k]!=null&&current[k]===before[k]))return false;
  const keys=tiles=>tiles.map(t=>TILE_ID.test(t.id)?t.id.split(':')[1]:null);
  const old=keys(before.tiles),next=new Set(keys(current.tiles));
  const removed=plan.tile_id.split(':')[1];
  return !old.includes(null)&&!next.has(null)&&new Set(old).size===old.length&&next.size===old.length&&
    old.every(k=>next.has(k)===(k!==removed));
}
export async function recoverAppliedDiscard(before, plan, id, {
  transport=request, stopped=()=>false, pause=sleep, read=readReceipt
}={}) {
  if(stopped()||plan?.action!=='discard'||!TILE_ID.test(plan.tile_id))return null;
  const receipt=await read(id);
  if(receipt?.request_id!==id||!(receipt.ok===false&&receipt.error?.code==='ACTION_UNCERTAIN'||
      receipt.ok===true&&receipt.accepted===true))return null;
  let stable;
  for (let attempt = 0; attempt < 8 && !stopped(); attempt++) {
    const { state: current } = await transport('state');
    if(stopped()||current.session!==before.session||current.last_action?.id!==id||
      current.last_action.status!=='unconfirmed'||current.phase!=='unconfirmed'||
      !Number.isSafeInteger(current.revision))return null;
    if(!current.play_selection_mode||!discardApplied(before,plan,current)) {
      stable=null;await pause(400);continue;
    }
    const fingerprint=JSON.stringify([current.revision,current.tiles.map(t=>t.id)]);
    if(stable!==fingerprint){stable=fingerprint;await pause(1200);continue;}
    try {
      // The bridge independently checks that the game is idle before allowing resync.
      await transport('resync', { session: current.session, revision: current.revision });
    } catch (e) {
      if (['STALE_STATE','NOT_INTERACTABLE'].includes(e.code) && attempt < 7 && !stopped()) {
        stable=null;await pause(350);continue;
      }
      throw e;
    }
    const { state: after } = await transport('state');
    if (!discardApplied(before,plan,after)||after.phase !== 'hand' || !after.can_act ||
        after.last_action?.status !== 'resynced'||after.tiles.some((t,i)=>t.id!==current.tiles[i].id))
      throw new BridgeError('ACTION_UNCERTAIN', 'Discard resynced but the hand is not ready. Inspect the game state.', id);
    return after;
  }
  return null;
}
// A scored play can complete while the bridge's animation acknowledgement is lost.
// The exact pending ID, same level, next stage and increased score prove settlement.
export async function recoverAppliedPlay(before, plan, id, { transport=request, stopped=()=>false, pause=sleep }={}) {
  if(plan?.action!=='play' || !Number.isFinite(before?.score) || !Number.isInteger(before?.stage)) return null;
  for(let attempt=0;attempt<8 && !stopped();attempt++) {
    const {state:current}=await transport('state');
    if(current.session!==before.session || current.level!==before.level || current.stage!==before.stage+1 ||
      !(current.score>before.score) || current.phase!=='unconfirmed' ||
      current.last_action?.id!==id || current.last_action?.status!=='unconfirmed') return null;
    try {
      await transport('resync',{session:current.session,revision:current.revision});
    } catch(e) {
      if(['STALE_STATE','NOT_INTERACTABLE'].includes(e.code) && attempt<7 && !stopped()) {
        await pause(350); continue;
      }
      throw e;
    }
    const {state:after}=await transport('state');
    if(after.session!==before.session || after.level!==before.level || after.stage!==current.stage ||
      after.score!==current.score || after.last_action?.status!=='resynced' || ['busy','unconfirmed'].includes(after.phase))
      throw new BridgeError('ACTION_UNCERTAIN','Play resynced but its result changed. Inspect state.',id);
    return after;
  }
  return null;
}
const rejected = new Set(['STALE_STATE', 'SESSION_CHANGED', 'NOT_INTERACTABLE', 'INVALID_TARGET',
  'INVALID_COMBINATION', 'NO_MONEY', 'ACTION_REJECTED', 'AUDIT_UNAVAILABLE', 'REQUEST_EXPIRED',
  'BAD_REQUEST', 'BAD_PROTOCOL', 'INVALID_CHOICE', 'NO_DISCARDS', 'SELECTION_REJECTED', 'UNSUPPORTED_MODE']);
export async function recoverUnchangedMoney(before,plan,id,{transport=request,read=readReceipt,pause=sleep}={}) {
  if(before?.phase!=='money'||plan?.action!=='choose'||plan.choice_id!=='continue')return null;
  const receipt=await read(id);
  if(receipt?.request_id!==id||receipt.ok!==true||receipt.accepted!==true)return null;
  const fields=['session','level','score','target','stage','discards','money','artifacts','inventory'];
  const same=s=>fields.every(k=>JSON.stringify(s[k])===JSON.stringify(before[k]));
  const valid=s=>s.phase==='unconfirmed'&&s.last_action?.id===id&&s.last_action.status==='unconfirmed'&&
    same(s)&&JSON.stringify(s.options)===JSON.stringify(before.options);
  const {state:a}=await transport('state');if(!valid(a))return null;
  await pause(1500);
  const {state:b}=await transport('state');if(!valid(b)||b.revision!==a.revision)return null;
  await transport('resync',{session:b.session,revision:b.revision});
  const {state:after}=await transport('state');
  if(!same(after)||after.phase!=='money'||!after.can_choose||after.last_action?.status!=='resynced')
    throw new BridgeError('ACTION_UNCERTAIN','Money panel changed during resync. Inspect state.',id);
  return after;
}
export async function recoverIntents(records, state, { read = readReceipt, append = async () => {} } = {}) {
  if (records[0].session !== state.session) throw new BridgeError('SESSION_CHANGED', 'The game session changed. Start a new run.');
  for (const intent of pendingIntent(records)) {
    if(intent.state?.phase==='money'&&state.last_action?.id===intent.request_id&&state.last_action.status==='unconfirmed') {
      const after=await recoverUnchangedMoney(intent.state,intent.plan,intent.request_id,{read});
      if(after) {
        state=after;
        await append('rejected',{request_id:intent.request_id,code:'VERIFIED_UNCHANGED_MONEY',recovered:true,state:stateSummary(after)});
        continue;
      }
    }
    if (state.last_action?.id === intent.request_id && state.last_action.status === 'observed') {
      await append('observed', { request_id: intent.request_id, recovered: true, state: stateSummary(state) }); continue;
    }
    if(state.last_action?.id===intent.request_id && state.last_action.status==='unconfirmed' && intent.plan?.action==='play') {
      const after=await recoverAppliedPlay(intent.state,intent.plan,intent.request_id);
      if(after) {
        state=after;
        await append('recovered_action',{request_id:intent.request_id,reason:'score_and_stage_advanced'});
        await append('observed',{request_id:intent.request_id,recovered:true,state:stateSummary(state)});
        continue;
      }
    }
    let receipt;
    try { receipt = await read(intent.request_id); } catch { /* Missing receipt remains uncertain. */ }
    if (receipt?.ok === false && rejected.has(receipt.error?.code)) {
      await append('rejected', { request_id: intent.request_id, code: receipt.error.code, recovered: true }); continue;
    }
    throw new BridgeError('ACTION_UNCERTAIN', 'An earlier action is unresolved. Inspect its receipt and game state.', intent.request_id);
  }
  return state;
}
function parseArgs(argv) {
  let steps = null, execute = false, policy = null, resume = null, maxMinutes = null, pauseAfter = null, soak = false, stopFile = null, stopAtMenu = false, profileIndex = 0, calibration = null, freezeCalibration = false, untilVictory = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--execute') execute = true;
    else if (argv[i] === '--soak') soak = true;
    else if (argv[i] === '--until-victory') untilVictory = true;
    else if (argv[i] === '--stop-at-menu') stopAtMenu = true;
    else if (argv[i] === '--start-profile') {
      profileIndex = soakProfileIndex(argv[++i]);
      if (profileIndex < 0) throw new Error('Unknown soak profile.');
    }
    else if (argv[i] === '--freeze-calibration') freezeCalibration = true;
    else if (argv[i] === '--calibration') {
      if (!argv[i + 1]) throw new Error('--calibration requires a JSON file.');
      calibration = path.resolve(argv[++i]);
    }
    else if (argv[i] === '--stop-file') {
      if (!argv[i + 1]) throw new Error('--stop-file requires a path.');
      stopFile = path.resolve(argv[++i]);
    }
    else if (argv[i] === '--steps') {
      steps = Number(argv[++i]);
      if (!Number.isSafeInteger(steps) || steps < 1 || steps > 1000) throw new Error('--steps must be 1..1000.');
    } else if (argv[i] === '--max-minutes') {
      maxMinutes = Number(argv[++i]);
      if (!Number.isFinite(maxMinutes) || maxMinutes <= 0 || maxMinutes > 1440) throw new Error('--max-minutes must be >0 and <=1440.');
    } else if (argv[i] === '--pause-after') {
      pauseAfter = Number(argv[++i]);
      if (!Number.isSafeInteger(pauseAfter) || pauseAfter < 1 || pauseAfter > 1000)
        throw new Error('--pause-after must be 1..1000.');
    } else if (argv[i] === '--policy') {
      if (!argv[i + 1]) throw new Error('--policy requires a JSON file.');
      policy = argv[++i];
    } else if (argv[i] === '--resume') {
      resume = argv[++i]; if (!ID.test(resume || '')) throw new Error('--resume requires a run ID.');
    } else throw new Error('Usage: node mcp/auto.mjs [--steps N] [--max-minutes N] [--policy FILE] [--execute] [--pause-after N] [--resume ID]');
  }
  if (resume && (!execute || steps !== null || policy !== null)) throw new Error('--resume requires --execute and uses the original steps and policy.');
  if (pauseAfter !== null && !execute) throw new Error('--pause-after requires --execute.');
  if (soak && (!execute || steps !== null || resume || pauseAfter !== null))
    throw new Error('--soak requires --execute and cannot be combined with --steps, --resume or --pause-after.');
  if (profileIndex !== 0 && !soak) throw new Error('--start-profile requires --soak.');
  if (stopAtMenu && !soak) throw new Error('--stop-at-menu requires --soak.');
  if (untilVictory && (!execute || soak || steps !== null || pauseAfter !== null)) throw new Error('--until-victory requires --execute and cannot be combined with soak, steps or pause-after.');
  if (stopFile && !soak && !untilVictory) throw new Error('--stop-file requires --soak or --until-victory.');
  return { steps: (soak || untilVictory) ? Number.MAX_SAFE_INTEGER : (steps ?? 10), execute, policy, resume,
    maxMinutes: maxMinutes ?? ((soak || untilVictory) ? Infinity : 30), pauseAfter, soak, untilVictory,
    stopAtMenu, profileIndex, calibration, freezeCalibration, stopFile: untilVictory ? (stopFile || path.resolve('STOP-AOTENJO-V3')) : soak ? (stopFile || path.resolve('STOP-AOTENJO-SOAK')) : null };
}
async function main() {
  let unchangedMoney=null;
  const args = parseArgs(process.argv.slice(2));
  let policy = args.policy ? JSON.parse(await fs.readFile(args.policy, 'utf8')) :
    args.soak?{}:{...V5_DEFAULTS};
  policyOf(policy);
  let calibrationData = [];
  if (args.calibration) {
    try {
      const data = JSON.parse(await fs.readFile(args.calibration, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.samples)) throw new Error('Invalid calibration file.');
      calibrationData = data.samples;
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const scoreModel = new ScoreModel(policy.decisionMode==='v3' && !args.calibration ? loadHistory() : calibrationData);
  const buildContext = { memory: {}, sales: 0, acquired: {}, samples:[], attemptSamples:[], attemptExamples:[], deckResults:[], activeDeck:null };
  let atMenu = false, goalReached = false;
  let interrupted = false, journal = null, step = 1, steps = args.steps, stale = 0, busySince = 0, completed = 0, paused = false;
  process.once('SIGINT', () => { interrupted = true; });
  const deadline = Date.now() + args.maxMinutes * 60000;
  const stopped = () => interrupted || Date.now() >= deadline || Boolean(args.stopFile && existsSync(args.stopFile));
  const soak = { runNumber: args.profileIndex, ratios: [], skipGadgets: new Set(), stageKey: null, seekAttempts: 0 };
  let lastCheck = 0, knownAchievements = null, achievementError = false, blockedKey = null;
  let readyKey = null, lastFinishedKey = null, attemptId = null;
  async function finishIfNeeded(s) {
    if (!journal || s.phase !== 'run_end' || !['victory','defeat'].includes(s.result)) return;
    const key = [s.session,s.level,s.score,s.result].join(':');
    if (key === lastFinishedKey) return;
    await journal.append('run_finished',{ key, attempt_id:attemptId, deck_id:buildContext.activeDeck, result:s.result, level:s.level, score:s.score,
      target:s.target, strategy:args.soak ? soakProfile(soak.runNumber) : (policy.decisionMode || 'win') });
    if(buildContext.activeDeck) {
      buildContext.deckResults.push({deck:buildContext.activeDeck,result:s.result,level:s.level,score:s.score,target:s.target});
      buildContext.activeDeck=null;
    }
    lastFinishedKey = key;
  }
  async function checkAchievements(force = false) {
    if (!args.soak || (!force && Date.now() - lastCheck < 45000)) return;
    lastCheck = Date.now();
    try {
      const result = await readSteamAchievements();
      const unlocked = new Set(result.achievements.filter(a => a.unlocked).map(a => a.id));
      const added = knownAchievements ? result.achievements.filter(a => a.unlocked && !knownAchievements.has(a.id)).map(a => a.name) : [];
      if (!knownAchievements || added.length) {
        console.log(JSON.stringify({ steam: { unlocked: result.unlocked, total: result.total, newly_unlocked: added } }));
        if (journal) await journal.append('achievement', { unlocked: result.unlocked, total: result.total, newly_unlocked: added });
      }
      knownAchievements = unlocked; soak.unlocked = unlocked; achievementError = false;
    } catch (e) {
      if (!achievementError) console.log(JSON.stringify({ steam_cache_unavailable: e.message }));
      achievementError = true;
    }
  }
  async function waitBlocked(state, reason) {
    const key = state.session + ':' + state.revision + ':' + reason;
    if (key !== blockedKey) {
      blockedKey = key;
      console.log(JSON.stringify({ blocked: reason, phase: state.phase, revision: state.revision }));
      if (journal) await journal.append('blocked', { reason, state: stateSummary(state) });
    }
    await sleep(2000);
    try { return (await request('state')).state; }
    catch { await sleep(3000); return state; }
  }
  try {
    let { state } = await request('state');
    const runSession = state.session;
    let tileVisit = { phase: state.phase, count: 0 };
    if (state.bridge_version !== 3 || state.protocol_version !== 2)
      throw new BridgeError('VERSION_MISMATCH', 'Restart Aotenjo with the matching bridge installed.');
    if (args.resume) {
      journal = await openRun({ id: args.resume });
      const records = await readRun(args.resume);
      state=await recoverIntents(records, state, { append: journal.append });
      const start = records[0];
      if (start.mode === 'soak') throw new Error('Start a new --soak run after reviewing the previous journal.');
      policy = start.policy; policyOf(policy); steps = start.steps;
      if(args.untilVictory && policy.decisionMode==='v3') scoreModel.samples=[...loadHistory(),...scoreModel.samples].slice(-2000);
      attemptId=records.filter(r=>r.type==='attempt_started').at(-1)?.attempt_id||null;
      const deckHistory=restoreDeckHistory(records);
      buildContext.deckResults=deckHistory.results; buildContext.activeDeck=deckHistory.activeDeck;
      const replayIntents=new Map();
      for (const r of records) {
        if(r.type==='attempt_started') resetAttempt(buildContext);
        if(r.type==='intent') { observeArtifacts(buildContext,r.state); replayIntents.set(r.request_id,r); }
        if(r.type==='observed') {
          const i=replayIntents.get(r.request_id);
          if(i) { updateV5(buildContext,i.state,i.plan,r.state); observeArtifactPlay(buildContext,i.state,i.plan); observeBossRisk(buildContext,i.state,i.plan,r.state); observeConfirmedDecision(buildContext,i.state,i.plan,r.state,r.request_id); }
        }
        if(r.type==='score_observation' && r.sample) addAttemptSample(buildContext,r.sample);
        if (!args.calibration && !args.freezeCalibration && r.type === 'score_observation' && r.sample) scoreModel.samples.push(r.sample);
        if (r.type === 'artifact_catalog') Object.assign(buildContext.memory, r.entries || {});
      }
      const lastFinish = records.filter(r => r.type === 'run_finished').at(-1);
      if (state.phase === 'run_end' && lastFinish?.key) lastFinishedKey = lastFinish.key;
      scoreModel.samples = scoreModel.samples.slice(-2000);
      if (state.phase === 'shop') {
        const intents = new Map(records.filter(r => r.type === 'intent').map(r => [r.request_id,r]));
        for (const r of [...records].reverse()) {
          if (r.type !== 'observed') continue;
          if (r.state?.phase !== 'shop') break;
          const i = intents.get(r.request_id);
          if (i?.state?.phase !== 'shop') break;
          if (i.plan?.inventory_action === 'sell_artifact') buildContext.sales++;
        }
      }
      tileVisit = restoreTileVisit(await readRun(args.resume), state);
      step = (await readRun(args.resume)).filter(r => r.type === 'observed').length + 1;
    } else if (args.execute) {
      journal = await openRun({ start: { session: state.session, steps, policy,
        mode: args.soak ? 'soak' : args.untilVictory ? 'until-victory' : 'auto', mod_version:state.mod_version, agent_version: VERSION, max_minutes: Number.isFinite(args.maxMinutes) ? args.maxMinutes : null } });
    }
    if(args.untilVictory && journal && !attemptId && !['main_menu','deck_selection'].includes(state.phase)) {
      attemptId=newId(); await journal.append('attempt_started',{attempt_id:attemptId,phase:state.phase,resumed:true});
    }
    if (journal) {
      if (args.resume) await journal.append('resumed', { session: state.session });
      console.log(JSON.stringify({ run_id: journal.id, step }));
      openPlayObserver(journal.id);
    }
    if (args.soak) console.log(JSON.stringify({ soak: true, stop_file: args.stopFile }));
    await checkAchievements();
    while (step <= steps && !stopped()) {
      if (args.stopAtMenu && state.phase === 'main_menu' && state.can_choose) { atMenu = true; break; }
      if (state.session !== runSession)
        throw new BridgeError('SESSION_CHANGED', 'The game session changed. Start a new run.');
      await checkAchievements();
      await finishIfNeeded(state);
      if(args.untilVictory && state.phase==='run_end' && state.result==='victory') {
        goalReached=true; await journal.append('goal_reached',{state:stateSummary(state)}); break;
      }
      if (args.soak) {
        const key = [state.level, state.stage].join(':');
        if (soak.stageKey !== key) { soak.skipGadgets.clear(); soak.seekAttempts = 0; soak.stageKey = key; }
      }
      if (waitingForGame(state)) {
        busySince ||= Date.now();
        if (Date.now() - busySince > 60000) {
          if (args.soak || args.untilVictory) { state = await waitBlocked(state, 'game_busy'); continue; }
          throw new BridgeError('ACTION_UNCERTAIN', 'Game remained busy. Inspect state.');
        }
        await sleep(500); state = (await request('state')).state; continue;
      }
      busySince = 0;
      if (!state.can_act && !state.can_choose && !state.can_skip) {
        if(policy.decisionMode==='v5') {
          const ready=await waitTransientReady(state);
          if(ready) {
            if(journal)await journal.append('transient_ready',{before:stateSummary(state),state:stateSummary(ready)});
            state=ready;continue;
          }
        }
        if (args.soak || args.untilVictory) { state = await waitBlocked(state, state.phase); continue; }
        if (journal) await journal.append('stop', { reason: state.phase, state: stateSummary(state) });
        console.log(JSON.stringify({ stopped: state.phase, step: step - 1 })); return;
      }
      if (args.soak || args.untilVictory) {
        const key = state.session + ':' + state.revision + ':' + state.phase;
        if (readyKey !== key) {
          readyKey = key; await sleep(600);
          try { state = (await request('state')).state; }
          catch { await sleep(2000); }
          continue;
        }
      }
      let plan;
      observeArtifacts(buildContext,state);
      if (state.phase !== 'shop') buildContext.sales = 0;
      if (state.phase === 'shop') {
        buildContext.samples=buildContext.attemptSamples;
        const previous = JSON.stringify(buildContext.memory);
        rememberArtifacts(state, buildContext.memory);
        if (journal && previous !== JSON.stringify(buildContext.memory)) await journal.append('artifact_catalog', { entries: buildContext.memory });
      }
      const currentPolicy = args.soak ? soakPolicy(state, policy, soak) : policy;
      try {
        plan = args.soak ? soakChoice(state, soak) : null;
        if (!plan) plan = await makeDecision(state, { policy: currentPolicy, tileVisit, stopped, scoreModel, buildContext });
      } catch (e) {
        if (stopped()) break;
        // A decision has not been submitted. Retry transient read-only requests.
        if(args.untilVictory && ['UNCERTAIN','TIMEOUT','RECEIPT_NOT_FOUND'].includes(e.code)) {
          await sleep(1000);
          try { state=(await request('state')).state; } catch { await sleep(1500); }
          continue;
        }
        if (['STALE_STATE', 'SESSION_CHANGED'].includes(e.code) && stale++ < 2) { state = (await request('state')).state; continue; }
        throw e;
      }
      if (!plan) {
        if (args.soak || args.untilVictory) { state = await waitBlocked(state, 'no_supported_decision'); continue; }
        if (journal) await journal.append('stop', { reason: 'no_supported_decision', state: stateSummary(state) });
        console.log(JSON.stringify({ stopped: 'no_supported_decision', phase: state.phase })); return;
      }
      console.log(JSON.stringify(args.soak
        ? { step, profile: soakProfile(soak.runNumber), phase: state.phase, level: state.level, action: plan.action, choice: plan.choice_id }
        : { step, phase: state.phase, plan, execute: args.execute }));
      if (!args.execute || stopped()) return;
      const id = newId();
      await journal.append('intent', { request_id: id, attempt_id:attemptId, step, state: stateSummary(state), plan });
      if (stopped()) { await journal.append('rejected', { request_id: id, code: 'STOPPED_BEFORE_SEND' }); break; }
      let recoveredState = null;
      try {
        try {
          await executeDecision(state, plan, { transport: (op, data) => request(op, data, { requestId: id }) });
        } catch (error) {
          if (!(args.soak || args.untilVictory || policy.decisionMode==='v5') || error.code !== 'UNCERTAIN') throw error;
          await awaitSubmissionReceipt(id, { stopped });
          await journal.append('receipt_recovered', { request_id: id });
        }
        await journal.append('submitted', { request_id: id });
      } catch (e) {
        if ((args.soak || args.untilVictory || policy.decisionMode==='v5') && e.code==='ACTION_UNCERTAIN' && plan.action==='play' && !stopped()) {
          recoveredState=await recoverAppliedPlay(state,plan,id,{stopped});
          if(recoveredState) await journal.append('recovered_action',{request_id:id,reason:'score_and_stage_advanced'});
        }
        if ((args.soak || args.untilVictory || policy.decisionMode==='v5') && e.code === 'ACTION_UNCERTAIN' && plan.action === 'discard' && !stopped()) {
          recoveredState = await recoverAppliedDiscard(state, plan, id, { stopped });
          if (recoveredState) await journal.append('recovered_action', { request_id: id, reason: 'receipt_and_stable_discard_replacement' });
        }
        if (!recoveredState && rejected.has(e.code)) {
          await journal.append('rejected', { request_id: id, code: e.code });
          if (args.soak && plan.action === 'inventory' && ['INVALID_TARGET', 'ACTION_REJECTED'].includes(e.code)) {
            const gadget = state.inventory?.gadgets?.find(g => g.index === plan.index);
            if (gadget) { soak.skipGadgets.add(gadget.key); state = (await request('state')).state; continue; }
          }
          if ((args.soak || args.untilVictory) && e.code === 'REQUEST_EXPIRED' && !stopped()) {
            // The bridge explicitly confirmed this action expired before execution.
            state = (await request('state')).state; continue;
          }
          if (['STALE_STATE', 'SESSION_CHANGED', 'NOT_INTERACTABLE'].includes(e.code) && stale++ < 2) {
            state = (await request('state')).state; continue;
          }
        }
        if (!recoveredState) throw e;
      }
      const before = state;
      if(recoveredState) state=recoveredState;
      else try {
        state=await waitForAction(id,{stopped:(args.soak || args.untilVictory)?()=>false:stopped,timeoutMs:args.untilVictory?180000:55000});
      } catch(error) {
        if(error.code!=='ACTION_UNCERTAIN'||stopped())throw error;
        const late=policy.decisionMode==='v5'&&await recoverLateObserved(before,id,{stopped});
        if(late) {
          state=late;
          await journal.append('receipt_recovered',{request_id:id,reason:'late_observed_same_session'});
        } else {
          if(before.phase==='money'&&policy.decisionMode==='v5'&&unchangedMoney!==before.level&&!stopped()) {
            const verified=await recoverUnchangedMoney(before,plan,id);
            if(verified) {
              unchangedMoney=before.level;
              await journal.append('rejected',{request_id:id,code:'VERIFIED_UNCHANGED_MONEY',state:stateSummary(verified)});
              state=verified;
              continue;
            }
          }
          if(plan.action==='discard'&&(args.soak||args.untilVictory||policy.decisionMode==='v5'))
            recoveredState=await recoverAppliedDiscard(before,plan,id,{stopped});
          else if(plan.action==='play'&&(args.soak||args.untilVictory||policy.decisionMode==='v5'))
            recoveredState=await recoverAppliedPlay(before,plan,id,{stopped});
          if(!recoveredState) throw error;
          await journal.append('recovered_action',{request_id:id,reason:plan.action==='discard'?
            'receipt_and_stable_discard_replacement':'score_and_stage_advanced'});
          state=recoveredState;
        }
      }
      await journal.append('observed', { request_id: id, attempt_id:attemptId, step, recovered: Boolean(recoveredState), state: stateSummary(state) });
      await journal.appendChinese({before,plan,after:state,requestId:id,step});
      if(state.phase!=='money')unchangedMoney=null;
      updateV5(buildContext,before,plan,state);
      observeArtifactPlay(buildContext,before,plan);
      observeBossRisk(buildContext,before,plan,state);
      const eventObservation=observeConfirmedDecision(buildContext,before,plan,state,id);
      if(eventObservation) await journal.append('event_observation',{attempt_id:attemptId,...eventObservation});
      if((args.untilVictory||policy.decisionMode==='v5') && (/^new:[0-9]+:[0-9]+$/.test(plan.choice_id||'') || (args.untilVictory&&plan.choice_id==='resume'))) {
        if(plan.choice_id!=='resume') buildContext.activeDeck=plan.choice_id;
        resetAttempt(buildContext);
        attemptId=newId(); await journal.append('attempt_started',{attempt_id:attemptId,choice:plan.choice_id});
      }
      const evaluation=['v3','v5'].includes(policy.decisionMode) ? evaluatePlay(before,plan,state,{recovered:Boolean(recoveredState)}) : null;
      if(evaluation) await journal.append('decision_evaluation',{request_id:id,step,...evaluation});
      let sample;
      if(['v3','v5'].includes(policy.decisionMode)) {
        sample=historySample(before,plan,state,Boolean(recoveredState));
        if(sample && !args.freezeCalibration) {scoreModel.samples.push(sample);scoreModel.samples=scoreModel.samples.slice(-2000);}
      } else sample = args.freezeCalibration ? scoreObservation(before, plan, state) : scoreModel.observe(before, plan, state);
      if (sample) {
        addAttemptSample(buildContext,sample);
        await journal.append('score_observation', { sample });
        if (args.calibration && !args.freezeCalibration) {
          const temporary = args.calibration + '.' + newId() + '.tmp';
          try {
            await fs.writeFile(temporary, JSON.stringify({ version: 1, samples: scoreModel.samples }), { flag: 'wx' });
            await fs.rename(temporary, args.calibration);
          } catch (e) { await fs.unlink(temporary).catch(() => {}); console.error(JSON.stringify({ calibration_write_error: e.message })); }
        }
      }
      if (before.phase === 'shop' && plan.action === 'inventory' && plan.inventory_action === 'sell_artifact') buildContext.sales++;
      await finishIfNeeded(state);
      if (state.phase !== 'run_end') lastFinishedKey = null;
      tileVisit = tileVisitAfter(tileVisit, before, plan, state);
      if (args.soak) {
        blockedKey = null;
        if (plan.seek) soak.seekAttempts++;
        recordScoreRatio(soak, before, plan, state);
        if (before.phase === 'run_end' && plan.choice_id === 'return_menu') {
          soak.runNumber++; soak.ratios = []; soak.skipGadgets.clear();
          await journal.append('profile_rotated', { next_profile: soakProfile(soak.runNumber) });
          await checkAchievements(true);
        }
      }
      stale = 0; step++; completed++;
      if (args.pauseAfter !== null && completed >= args.pauseAfter && step <= steps) { paused = true; break; }
    }
    if (args.soak) await checkAchievements(true);
    const reason = goalReached ? 'victory' : atMenu ? 'at_menu' : paused ? 'paused' : stopped() ? 'interrupted_or_time_limit' : 'step_limit';
    if (journal) await journal.append('stop', { reason, state: stateSummary(state) });
    console.log(JSON.stringify({ stopped: reason }));
  } catch (e) {
    if (journal) await journal.append('error', { code: e.code || 'ERROR', message: e.message, request_id: e.requestId }).catch(() => {});
    throw e;
  } finally { if (journal) await journal.close(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { await main(); }
  catch (error) {
    console.error(JSON.stringify({ error: error.code || 'ERROR', message: error.message, request_id: error.requestId }));
    process.exitCode = 1;
  }
}

