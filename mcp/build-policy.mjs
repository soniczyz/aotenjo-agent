import {artifactText} from './artifact-text.mjs';
// Artifact values are heuristics in utility units, not promises of score gain.
// Unknown effects retain a modest rarity prior and are never sold automatically.
const rarity = { COMMON: 1, RARE: 1.6, EPIC: 2.2, LEGENDARY: 2.8, ANCIENT: 3.2,
  0: 1, 1: 1.6, 2: 2.2, 3: 2.8, 4: 3.2 };
const suits = ['wan','suo','bing'];
const rules = [
  ['triplet', /triplet|pung|刻子|碰|暗刻|对子以外/iu],
  ['sequence', /sequence|chow|顺子|順子/iu],
  ['honor', /honou?r|wind|dragon|字牌|风牌|風牌|三元/iu],
  ['number', /numbered|number tile|数牌|數牌/iu],
  ['red', /red tile|red font|赤牌|红牌|紅牌/iu],
  ['growth', /permanent|each round|every round|gain.*level|每回合|每轮|每輪|永久|升级|升級/iu],
  ['multiply', /(?:fan|番|翻)\s*(?:[x×*]|乘)|(?:[x×*])\s*\d+(?:\.\d+)?\s*(?:fan|番|翻)/iu],
  ['fan', /\bfan\b|番数|番數|加番/iu],
  ['fu', /\bfu\b|符数|符數|加符/iu],
  ['economy', /coin|money|gold|interest|金币|金幣|金钱|利息/iu],
  ['neighbor', /adjacent|left of|right of|左侧|右侧|左側|右側/iu],
  ['consumable', /destroy|consume|break|摧毁|摧毀|消耗|破坏|破壞|碎裂/iu]
];
function tags(text) {
  const s = String(text || '').toLowerCase(), out = rules.filter(([,re]) => re.test(s)).map(([k]) => k);
  for (const suit of suits) if (s.includes(suit)) out.push('suit:' + suit);
  return [...new Set(out)];
}
export function rememberArtifacts(state, memory = {}) {
  for (const o of state?.options || []) if (o.kind === 'artifact' && o.key)
    memory[o.key] = { key: o.key, description: artifactText(o.description,memory[o.key]?.description), rarity: o.rarity, label: o.label };
  return memory;
}
function handSupport(state, tag) {
  const tiles = state.tiles || [];
  if (!tiles.length) return .5;
  const counts = new Map(), suitCounts = {};
  let honors = 0, red = 0;
  for (const t of tiles) {
    const s = String(t.category || '').split(':')[0].trim().toLowerCase(), k = s + '/' + t.order;
    counts.set(k,(counts.get(k)||0)+1); suitCounts[s] = (suitCounts[s]||0)+1;
    if (!suits.includes(s)) honors++;
    if (/red|赤|红|紅/iu.test(String(t.name || ''))) red++;
  }
  if (tag.startsWith('suit:')) return Math.min(1, (suitCounts[tag.slice(5)] || 0) / tiles.length * 2);
  if (tag === 'triplet') return Math.min(1, [...counts.values()].filter(n => n >= 3).length / 2);
  if (tag === 'sequence' || tag === 'number') return Math.min(1, (tiles.length-honors)/tiles.length);
  if (tag === 'honor') return Math.min(1, honors/tiles.length*2);
  if (tag === 'red') return Math.min(1, red/tiles.length*3);
  return .65;
}
function descriptor(o, memory) { return { ...(memory[o.key] || {}), ...o }; }
export function artifactValue(option, state, memory = {}) {
  const o = descriptor(option,memory), ts = tags((o.key || '') + ' ' + (o.label || '') + ' ' + (o.description || ''));
  const owned = (state.inventory?.artifacts || []).filter(a => a.key !== o.key);
  const known = owned.map(a => tags((a.key || '') + ' ' + (memory[a.key]?.description || '') + ' ' + (memory[a.key]?.label || '')));
  const base = rarity[String(o.rarity).toUpperCase()] || rarity[o.rarity] || 1;
  let value = base, synergy = 0;
  const trigger = ts.filter(t => t.startsWith('suit:') || ['triplet','sequence','honor','number','red'].includes(t));
  if (trigger.length) value *= .45 + .85 * Math.max(...trigger.map(t => handSupport(state,t)));
  if (ts.includes('multiply')) value += 1.2;
  if (ts.includes('growth')) value += Math.min(1.5, Math.max(0, 9-(state.level || 1))*.15);
  if (ts.includes('economy')) value += (state.money || 0) < 12 ? .8 : .2;
  if (ts.includes('consumable')) value -= 1.5;
  for (const other of known) {
    const shared = trigger.filter(t => other.includes(t)).length;
    synergy += Math.min(.7, shared * .35);
    if (ts.includes('multiply') && other.includes('fan')) synergy += .25;
    if (ts.includes('fan') && other.includes('multiply')) synergy += .25;
  }
  return { value: value + Math.min(2,synergy), tags: ts, known: ts.length > 0 };
}
export function planBuild(state, { memory = {}, sales = 0, moneyReserve = 3, artifactWeights = {} } = {}) {
  if (!state?.can_choose || state.phase !== 'shop') return null;
  const opts = (state.options || []).filter(o => o.kind === 'artifact' && o.affordable &&
    Number.isFinite(o.price) && o.price >= 0);
  const cost = o => .12 * o.price / Math.max(1,(state.money || 0)/12);
  const value = o => { const v=artifactValue(o,state,memory); return { ...v, value: Number.isFinite(artifactWeights[o.key]) ? artifactWeights[o.key] : v.value }; };
  const ranked = opts.map(o => ({ o, v: value(o) }))
    .map(x => ({ ...x, utility: x.v.value - cost(x.o) }))
    .sort((a,b) => b.utility-a.utility || a.o.price-b.o.price || a.o.id.localeCompare(b.o.id));
  const buy = ranked.find(x => x.o.enabled !== false && state.money-x.o.price >= moneyReserve && x.utility > 0);
  if (buy) return { action:'choose', choice_id:buy.o.id, reason:'Artifact value and build synergy justify the purchase.',
    build: { value:buy.v.value, tags:buy.v.tags, utility:buy.utility } };
  // Only sell a known, sellable artifact for a known better item blocked by capacity.
  // Limit sales per visit; after a sale the native shop is evaluated again.
  if (state.can_inventory && sales < 1) {
    const replacement = ranked.find(x => x.o.has_space === false && x.o.can_obtain === true && x.v.known && Boolean(x.o.description));
    if (replacement) {
      const owned = (state.inventory?.artifacts || []).filter(a => a.can_sell && Number.isSafeInteger(a.index) && Boolean(memory[a.key]?.description))
        .map(a => ({ a, v: value(a) })).filter(x => x.v.known)
        .sort((a,b) => a.v.value-b.v.value);
      const weakest = owned[0];
      if (weakest && replacement.v.value > weakest.v.value + 1 &&
          state.money + (weakest.a.price || 0) - replacement.o.price >= moneyReserve)
        return { action:'inventory', inventory_action:'sell_artifact', index:weakest.a.index,
          reason:'Replace a lower-value artifact with a stronger visible offer.',
          build: { replacement:replacement.o.key, sold:weakest.a.key } };
    }
  }
  return (state.options || []).some(o => o.id === 'leave')
    ? { action:'choose', choice_id:'leave', reason:'Preserve resources for a better artifact.' } : null;
}

