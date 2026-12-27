import { diagnose } from './diagnostics.mjs';
import { request, readReceipt, BridgeError, ID, TILE_ID, CHOICE_ID } from './client.mjs';
import { planHand, planMenu } from './strategy.mjs';
import {V5_DEFAULTS} from './version.mjs';

const session = { type: 'string', pattern: '^[0-9a-f]{32}$', description: 'Session from the latest state.' };
const revision = { type: 'integer', minimum: 1, description: 'Revision from the latest state.' };
const tile = { type: 'string', pattern: '^\\d+:-?\\d+$', description: 'Tile ID from the latest state.' };
const job = { type: 'string', pattern: '^[0-9a-f]{32}$', description: 'Analysis ID returned by aotenjo_analyze.' };
const focus = { type: 'string', enum: ['epic', 'legendary', 'impossible', 'transformed_honors', 'altered_hand', 'aka'], description: 'Optional achievement condition to retain in the search results.' };
const choice = { type: 'string', pattern: '^(?:(?:buy|upgrade|gadget|book|tile|add|pack):[1-9]\\d*|new:[1-9]\\d*:[1-9]\\d*|left|right|leave|continue|resume|delete|new_game|endless|return_menu|boost:[1-9]\\d*)$', description: 'Choice ID from the latest state options.' };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const read = { readOnlyHint: true };
const action = { readOnlyHint: false, destructiveHint: true, idempotentHint: false };
export const tools = [
  { name: 'aotenjo_diagnostics', description: 'Check the local bridge and version without changing game state.', inputSchema: schema({}), annotations: read },
  { name: 'aotenjo_get_state', description: 'Read the current player-visible state. Check can_act, can_choose, session and revision.', inputSchema: schema({}), annotations: read },
  { name: 'aotenjo_analyze', description: 'Start a time-sliced native hand search. Poll aotenjo_analysis with its ID.', inputSchema: schema({ session, revision, focus }, ['session', 'revision']), annotations: read },
  { name: 'aotenjo_analysis', description: 'Read search progress and, when done and still current, a recommended hand action.', inputSchema: schema({ analysis_id: job }, ['analysis_id']), annotations: read },
  { name: 'aotenjo_cancel_analysis', description: 'Cancel an in-progress search.', inputSchema: schema({ analysis_id: job }, ['analysis_id']), annotations: { readOnlyHint: false, idempotentHint: true } },
  { name: 'aotenjo_suggest_menu', description: 'Suggest a choice for a supported shop, path or event without acting.', inputSchema: schema({}), annotations: read },
  { name: 'aotenjo_play', description: 'Play five or six tiles in normal mode. Poll state for completion.', inputSchema: schema({ session, revision, tiles: { type: 'array', items: tile, minItems: 5, maxItems: 6, uniqueItems: true } }, ['session', 'revision', 'tiles']), annotations: action },
  { name: 'aotenjo_skip', description: 'Skip a play using the native enabled skip button. Advances the current round.', inputSchema: schema({ session, revision }, ['session', 'revision']), annotations: action },
  { name: 'aotenjo_discard', description: 'Discard one tile. Poll state for completion.', inputSchema: schema({ session, revision, tile_id: tile }, ['session', 'revision', 'tile_id']), annotations: action },
  { name: 'aotenjo_choose', description: 'Select a visible supported shop, path, or event option. This can spend money or advance the run.', inputSchema: schema({ session, revision, choice_id: choice }, ['session', 'revision', 'choice_id']), annotations: action },
  { name: 'aotenjo_inventory', description: 'Sell or reorder an artifact, sell a gadget, or use a gadget. Indices and targets come from state.inventory.', inputSchema: schema({ session, revision, action: { type: 'string', enum: ['sell_artifact', 'move_artifact', 'sell_gadget', 'use_gadget'] }, index: { type: 'integer', minimum: 1 }, target: { type: 'string', description: 'Destination index for move_artifact or comma-separated hand or settled tile IDs for use_gadget.' } }, ['session', 'revision', 'action', 'index']), annotations: action },
  { name: 'aotenjo_receipt', description: 'Read the saved receipt for an earlier request without repeating it.', inputSchema: schema({ request_id: { type: 'string', pattern: '^[0-9a-f]{32}$' } }, ['request_id']), annotations: read },
  { name: 'aotenjo_resync', description: 'Clear a timed-out bridge action after confirming the game is idle. Does not undo or repeat an action.', inputSchema: schema({ session, revision }, ['session', 'revision']) }
];
function exact(args, keys) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !keys.includes(k)) || keys.some(k => !(k in args)))
    throw new BridgeError('BAD_REQUEST', 'Invalid tool arguments.');
}
export async function callTool(name, args = {}, options) {
  switch (name) {
    case 'aotenjo_diagnostics':
      exact(args, []); return diagnose(options);
    case 'aotenjo_get_state':
      exact(args, []); return request('state', {}, options);
    case 'aotenjo_analyze':
      exact(args, ['session', 'revision', ...(Object.hasOwn(args, 'focus') ? ['focus'] : [])]); return request('analyze', args, options);
    case 'aotenjo_analysis': {
      exact(args, ['analysis_id']);
      const result = await request('analysis', args, options);
      if (result.analysis.status === 'done') {
        const { state } = await request('state', {}, options);
        result.recommendation = planHand(state, result.analysis,V5_DEFAULTS);
        if (state.session !== result.analysis.session || state.revision !== result.analysis.revision || !state.can_act)
          result.stale = true;
      }
      return result;
    }
    case 'aotenjo_cancel_analysis':
      exact(args, ['analysis_id']); return request('cancel', args, options);
    case 'aotenjo_suggest_menu': {
      exact(args, []);
      const result = await request('state', {}, options);
      result.recommendation = planMenu(result.state,V5_DEFAULTS);
      return result;
    }
    case 'aotenjo_play':
      exact(args, ['session', 'revision', 'tiles']); return request('play', args, options);
    case 'aotenjo_skip':
      exact(args, ['session', 'revision']); return request('skip', args, options);
    case 'aotenjo_discard':
      exact(args, ['session', 'revision', 'tile_id']);
      if (typeof args.tile_id !== 'string' || !TILE_ID.test(args.tile_id)) throw new BridgeError('BAD_REQUEST', 'Invalid tile ID.');
      return request('discard', { ...args, tiles: [args.tile_id] }, options);
    case 'aotenjo_choose':
      exact(args, ['session', 'revision', 'choice_id']);
      if (typeof args.choice_id !== 'string' || !CHOICE_ID.test(args.choice_id)) throw new BridgeError('BAD_REQUEST', 'Invalid choice ID.');
      return request('choose', args, options);
    case 'aotenjo_inventory':
      exact(args, ['session', 'revision', 'action', 'index', ...(Object.hasOwn(args, 'target') ? ['target'] : [])]);
      return request('inventory', args, options);
    case 'aotenjo_receipt':
      exact(args, ['request_id']);
      if (typeof args.request_id !== 'string' || !ID.test(args.request_id)) throw new BridgeError('BAD_REQUEST', 'Invalid request ID.');
      return readReceipt(args.request_id, options?.dir);
    case 'aotenjo_resync':
      exact(args, ['session', 'revision']); return request('resync', args, options);
    default: throw new BridgeError('UNKNOWN_TOOL', 'Unknown tool.');
  }
}

