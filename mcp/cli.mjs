import { callTool } from './tools.mjs';
import { defaultBridgeDir } from './client.mjs';
const argv = process.argv.slice(2);
let dir = defaultBridgeDir();
const dirIndex = argv.indexOf('--bridge-dir');
if (dirIndex !== -1) { dir = argv[dirIndex + 1]; argv.splice(dirIndex, 2); }
const [command, first, second, ...rest] = argv;
let name, args;
const context = { session: first, revision: Number(second) };
switch (command) {
  case 'doctor': name = 'aotenjo_diagnostics'; args = {}; break;
  case 'state': name = 'aotenjo_get_state'; args = {}; break;
  case 'analyze': name = 'aotenjo_analyze'; args = { ...context, ...(rest[0] ? { focus: rest[0] } : {}) }; break;
  case 'analysis': name = 'aotenjo_analysis'; args = { analysis_id: first }; break;
  case 'cancel': name = 'aotenjo_cancel_analysis'; args = { analysis_id: first }; break;
  case 'suggest': name = 'aotenjo_suggest_menu'; args = {}; break;
  case 'choose': name = 'aotenjo_choose'; args = { ...context, choice_id: rest[0] }; break;
  case 'inventory': name = 'aotenjo_inventory'; args = { ...context, action: rest[0], index: Number(rest[1]), ...(rest[2] ? { target: rest[2] } : {}) }; break;
  case 'play': name = 'aotenjo_play'; args = { ...context, tiles: rest }; break;
  case 'skip': name = 'aotenjo_skip'; args = context; break;
  case 'discard': name = 'aotenjo_discard'; args = { ...context, tile_id: rest[0] }; break;
  case 'receipt': name = 'aotenjo_receipt'; args = { request_id: first }; break;
  case 'resync': name = 'aotenjo_resync'; args = context; break;
  default:
    console.error('Usage: node mcp/cli.mjs doctor | state | analyze SESSION REV | analysis ID | cancel ID | suggest | choose SESSION REV ID | inventory SESSION REV ACTION INDEX [TARGET] | play SESSION REV ID... | discard SESSION REV ID | receipt ID | resync SESSION REV [--bridge-dir DIR]');
    process.exitCode = 2;
}
if (name) {
  try { console.log(JSON.stringify(await callTool(name, args, { dir }), null, 2)); }
  catch (err) {
    console.error(JSON.stringify({ ok: false, error: { code: err.code || 'INTERNAL_ERROR', message: err.message, request_id: err.requestId } }, null, 2));
    process.exitCode = 1;
  }
}

