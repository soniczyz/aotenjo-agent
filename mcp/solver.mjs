// Standard meld/pair structure only. Native search remains authoritative for legality and score.
const numbered = new Set(['wan', 'suo', 'bing']);
export const tileKey = tile => String(tile.category || '').trim() + '/' + String(tile.order);
const suit = category => String(category).split(':')[0].trim().toLowerCase();
function combine(keys) {
  const counts = new Map();
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  return [...counts];
}
export function createShapeEvaluator(state) {
  const deck = state?.knowledge?.deck_counts;
  if (!Array.isArray(deck) || !deck.length) return null;
  const universe = new Map();
  for (const e of deck) {
    if (!e || !Number.isSafeInteger(e.order) || !Number.isFinite(e.unseen) || e.unseen < 0) continue;
    universe.set(tileKey(e), { category: e.category, order: e.order, unseen: e.unseen });
  }
  for (const t of state.tiles || []) if (!universe.has(tileKey(t)))
    universe.set(tileKey(t), { category: t.category, order: t.order, unseen: 0 });
  if (!universe.size) return null;
  const keys = [...universe.keys()], unseen = new Map(keys.map(k => [k, universe.get(k).unseen]));
  const melds = keys.map(k => [k, k, k]);
  for (const [k, e] of universe) {
    if (!numbered.has(suit(e.category)) || e.order > 7 || e.order < 1) continue;
    const prefix = String(e.category).trim() + '/';
    const b = prefix + (e.order + 1), c = prefix + (e.order + 2);
    if (universe.has(b) && universe.has(c)) melds.push([k, b, c]);
  }
  const templates = [];
  for (const meld of melds) for (const pair of keys) templates.push(combine([...meld, pair, pair]));
  for (const key of keys) for (const pair of keys)
    templates.push(combine([key,key,key,key,pair,pair]));
  return tiles => {
    const held = new Map();
    for (const t of tiles) held.set(tileKey(t), (held.get(tileKey(t)) || 0) + 1);
    let distance = Infinity, improvements = new Set();
    for (const template of templates) {
      let missing = 0, possible = true;
      for (const [key, count] of template) {
        const have = held.get(key) || 0;
        if (count > have + (unseen.get(key) || 0)) { possible = false; break; }
        missing += Math.max(0, count - have);
        if (missing > distance) break;
      }
      if (!possible || missing > distance) continue;
      if (missing < distance) { distance = missing; improvements = new Set(); }
      if (missing === distance && missing > 0) {
        for (const [key, count] of template) if (count > (held.get(key) || 0)) improvements.add(key);
      }
    }
    const improving = [...improvements].filter(k => (unseen.get(k) || 0) > 0).sort();
    return { distance: Number.isFinite(distance) ? distance : 99,
      ukeire: improving.reduce((sum, k) => sum + unseen.get(k), 0), improving };
  };
}

