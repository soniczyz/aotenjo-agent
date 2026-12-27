import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
const child = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout });
const waiting = new Map();
lines.on('line', line => {
  const message = JSON.parse(line);
  const item = waiting.get(message.id);
  if (!item) return;
  waiting.delete(message.id);
  clearTimeout(item.timer);
  message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result);
});
child.on('exit', code => {
  for (const item of waiting.values()) {
    clearTimeout(item.timer);
    item.reject(new Error('MCP server exited: ' + code));
  }
  waiting.clear();
});
let sequence = 0;
function rpc(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('MCP timeout: ' + method));
    }, 20000);
    waiting.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
try {
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const list = await rpc('tools/list');
  const result = await rpc('tools/call', { name: 'aotenjo_get_state', arguments: {} });
  if (result.isError) throw new Error(JSON.stringify(result.structuredContent));
  const state = result.structuredContent.state;
  if (!state || !Array.isArray(state.tiles)) throw new Error('Invalid game state');
  const checks = {agent_version:init.serverInfo.version,mod_version:state.mod_version};
  async function call(name, args = {}) {
    const response = await rpc('tools/call', { name, arguments: args });
    if (response.isError) throw new Error(JSON.stringify(response.structuredContent));
    return response.structuredContent;
  }
  if (process.argv.includes('--deep')) {
    if (state.can_choose) {
      const menu = await call('aotenjo_suggest_menu');
      checks.menu = { phase: menu.state.phase, choice: menu.recommendation?.choice_id || null };
    }
    if (state.can_act) {
      checks.levels=state.knowledge?.level_status||{complete:false};
      let { analysis } = await call('aotenjo_analyze', { session: state.session, revision: state.revision });
      const deadline = Date.now() + 180000;
      let result;
      while (analysis.status === 'running' && Date.now() < deadline) {
        await sleep(300);
        result = await call('aotenjo_analysis', { analysis_id: analysis.id });
        analysis = result.analysis;
      }
      if (analysis.status !== 'done' || result?.stale) throw new Error('Analysis failed or became stale: ' + analysis.status);
      checks.analysis = { checked: analysis.checked, total: analysis.total, recommendation: result?.recommendation?.action || null };
    }
  }
  console.log(JSON.stringify({ protocol: init.protocolVersion, tools: list.tools.map(t => t.name),
    phase: state.phase, revision: state.revision, tile_count: state.tiles.length, checks }, null, 2));
} finally {
  child.stdin.end();
  child.kill();
  lines.close();
}

