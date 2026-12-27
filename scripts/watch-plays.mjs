import { readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { findYaku } from '../mcp/catalog-v3.mjs';
import {chineseAction} from '../mcp/log-zh-v103.mjs';
import * as zh from '../mcp/log-zh-labels.mjs';

const file = process.argv[2];
const snapshot = process.argv.includes('--snapshot');
if (!file) {
  console.error('用法：node scripts/watch-plays.mjs <日志路径> [--snapshot]');
  process.exit(1);
}
const decoder = new StringDecoder('utf8');
let offset = 0, carry = '', initializing = true, lastPlay = null, lastScore = null;
let pendingPlay = null, timer, ended = false, terminal = null, missingWriterSince = 0;
const pendingActions=new Map();let lastAction=null;
const lockFile = file.replace(/\.jsonl$/i, '.lock');
function writerActive() {
  try { const owner = JSON.parse(readFileSync(lockFile, 'utf8')); if (!Number.isSafeInteger(owner.pid) || owner.pid < 1) return false; process.kill(owner.pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
}
function closeSoon() { clearInterval(timer); setTimeout(() => process.exit(0), 2500); }
const reasons = {
  'Native legal play selected by score and public-draw search.': '比较合法出牌的预测得分和公开进张模拟结果后选出。',
  'Multi-step draw search.': '比较多步进张模拟结果后选择弃牌。',
  'Preserve resources for later plays.': '保留资源供后续出牌使用。'
};
const number = n => Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '未知';
const percent = n => Number.isFinite(n) ? (100 * n).toFixed(1) + '%' : '未知';
const tileName = t => {
  const name = t?.name || '未知牌';
  const m = /^(\d)([mps])$/i.exec(name);
  return m ? m[1] + ({m:'万',p:'筒',s:'索'})[m[2].toLowerCase()] : zh.label(name);
};
function names(ids, state) {
  return (ids || []).map(id => tileName(state?.tiles?.find(t => t.id === id))).join(' ');
}
function displayPlay(r) {
  const p = r.plan, s = r.state || {}, q = p.prediction || {}, search = p.planning || {};
  const yakus = (p.yakus || []).map(n => findYaku(n)?.name || n).join('、');
  const target = p.target_prediction?.after ?? s.target;
  const left = Math.max(0, (target || 0) - (s.score || 0));
  const when = new Date(r.time).toLocaleTimeString('zh-CN', {hour12:false});
  console.log('\n[' + when + '] 第 ' + s.level + ' 关 · 第 ' + (Number(s.stage) + 1) + '/' + s.max_stage + ' 次结算 · 步骤 ' + r.step);
  console.log('出牌  ' + names(p.tiles, s));
  console.log('番型  ' + (yakus || '暂无'));
  console.log('基础  ' + number(p.fu) + ' 符 × ' + (Number.isFinite(p.fan) ? Number(p.fan.toFixed(2)) : '?') + ' 番，基础 ' + number(p.estimated_base_score));
  console.log('预测  ' + number(q.mean) + ' 分，范围 ' + number(q.low) + '–' + number(q.high) + '，置信度 ' + ({low:'低',medium:'中',high:'高'}[q.confidence] || q.confidence || '未知'));
  console.log('目标  ' + number(target) + '，当前 ' + number(s.score) + '，尚差 ' + number(left));
  console.log('依据  ' + (reasons[p.reason] || zh.reason(p.reason) || '无记录') + ' 模拟 ' + (search.trials || 0) + ' 次，模拟通过比例 ' + percent(search.probability) + '，进度 ' + percent(search.progress) + '。');
  const alternatives = (search.alternatives || []).slice(1, 3);
  for (const a of alternatives) {
    const choice = a.action === 'play' ? names(a.tiles, s) : (a.action === 'discard' ? '弃牌 ' + names([a.tile_id], s) : '跳过');
    console.log('备选  ' + choice + '，过关估计 ' + percent(a.probability) + '，进度 ' + percent(a.progress));
  }
  if (q.effects?.unknown?.length) console.log('提示  部分道具效果尚未建模，得分预测可能偏离实际。');
}
function displayScore(r, play) {
  const s = r.sample || {}, p = play?.plan?.prediction;
  const diff = Number.isFinite(p?.mean) && Number.isFinite(s.delta) ? s.delta - p.mean : null;
  console.log('实得  ' + number(s.delta) + ' 分' + (diff === null ? '' : '，较预测' + (diff >= 0 ? '高 ' : '低 ') + number(Math.abs(diff)) + ' 分') + '。');
}
function record(r) {
  if(r.type==='intent')pendingActions.set(r.request_id,r);
  if(r.type==='observed'&&pendingActions.has(r.request_id)) {
    const intent=pendingActions.get(r.request_id);pendingActions.delete(r.request_id);
    lastAction=chineseAction({before:intent.state,plan:intent.plan,after:r.state,requestId:r.request_id,step:intent.step});
    if(!initializing&&intent.plan.action!=='play')console.log(JSON.stringify(lastAction,null,2));
  }
  if (['goal_reached', 'stop', 'error'].includes(r.type)) terminal = r;
  else terminal = null;
  if (r.type === 'intent') {
    if (r.plan?.action === 'play') {
      pendingPlay = r;
      if (initializing) { lastPlay = r; lastScore = null; }
      else displayPlay(r);
    } else pendingPlay = null;
  } else if (r.type === 'score_observation' && pendingPlay) {
    if (initializing) lastScore = r;
    else displayScore(r, pendingPlay);
    pendingPlay = null;
  } else if (!initializing && (r.type === 'goal_reached' || r.type === 'stop' || r.type === 'error')) {
    console.log('\n测试记录结束，'+(r.type==='goal_reached'?'已确认完整胜利':r.type==='error'?'出现错误，请查看原始回执':'已停止本次运行'));
    ended = true;
  }
}
function feed(buf) {
  const lines = (carry + decoder.write(buf)).split('\n');
  carry = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try { record(JSON.parse(line)); } catch (e) {
      console.error('无法解析一条日志：' + e.message);
    }
  }
}
try {
  const initial = readFileSync(file);
  offset = initial.length;
  feed(initial);
  initializing = false;
  console.log('青天井出牌观察窗口 · 只读日志');
  if (lastPlay) {
    displayPlay(lastPlay);
    if (lastScore) displayScore(lastScore, lastPlay);
  } else if(lastAction)console.log(JSON.stringify(lastAction,null,2));
  else console.log('等待下一次操作。');
  if (snapshot) process.exit(0);
  if (terminal) { console.log('测试记录已结束，观察窗口即将关闭。'); closeSoon(); }
  else timer = setInterval(() => {
    try {
      const size = statSync(file).size;
      if (size < offset) throw new Error('日志文件已缩短，请重新打开观察窗口。');
      if (size > offset) {
        const fd = openSync(file, 'r');
        try {
          while (offset < size) {
            const buf = Buffer.alloc(Math.min(65536, size - offset));
            const n = readSync(fd, buf, 0, buf.length, offset);
            if (!n) break;
            offset += n;
            feed(buf.subarray(0, n));
          }
        } finally { closeSync(fd); }
      }
      if (ended) { closeSoon(); return; }
      if (!writerActive()) {
        missingWriterSince ||= Date.now();
        if (Date.now() - missingWriterSince > 2500) { console.log('测试进程已结束，观察窗口即将关闭。'); closeSoon(); }
      } else missingWriterSince = 0;
    } catch (e) {
      clearInterval(timer);
      console.error(e.message);
    }
  }, 500);
} catch (e) {
  console.error('无法读取日志：' + e.message);
  process.exitCode = 1;
}

