import readline from 'node:readline';
import {VERSION} from './version.mjs';
import { tools, callTool } from './tools.mjs';

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const resource = { uri: 'aotenjo://state', name: 'Current Aotenjo state', description: 'Live player-visible game state.', mimeType: 'application/json' };
function send(message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); }
function error(id, code, message) { send({ id, error: { code, message } }); }
function detail(err) { return { code: err.code || 'INTERNAL_ERROR', message: err.message, request_id: err.requestId }; }
async function handle(message) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    error(message?.id ?? null, -32600, 'Invalid request'); return;
  }
  if (!Object.hasOwn(message, 'id')) return;
  const { id, method, params = {} } = message;
  switch (method) {
    case 'initialize':
      send({ id, result: {
        protocolVersion: versions.has(params.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
        serverInfo: { name: 'aotenjo-agent', version: VERSION },
        instructions: 'Read state first. For hands start aotenjo_analyze and poll aotenjo_analysis. For menus use aotenjo_suggest_menu. Actions require the latest session and revision. After acceptance poll for observed and a ready state. Never blindly retry a timed-out action.'
      }}); return;
    case 'ping': send({ id, result: {} }); return;
    case 'tools/list': send({ id, result: { tools } }); return;
    case 'tools/call':
      try {
        const result = await callTool(params.name, params.arguments || {});
        send({ id, result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result } });
      } catch (err) {
        const result = { ok: false, error: detail(err) };
        send({ id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result } });
      }
      return;
    case 'resources/list': send({ id, result: { resources: [resource] } }); return;
    case 'resources/templates/list': send({ id, result: { resourceTemplates: [] } }); return;
    case 'resources/read':
      if (params.uri !== resource.uri) { error(id, -32602, 'Unknown resource'); return; }
      try {
        const result = await callTool('aotenjo_get_state');
        send({ id, result: { contents: [{ uri: resource.uri, mimeType: 'application/json', text: JSON.stringify(result) }] } });
      } catch (err) { error(id, -32603, JSON.stringify(detail(err))); }
      return;
    default: error(id, -32601, 'Method not found');
  }
}
input.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { error(null, -32700, 'Invalid JSON'); return; }
  void handle(message).catch(err => error(message?.id ?? null, -32603, err.message));
});

