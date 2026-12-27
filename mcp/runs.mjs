import { listRuns, readRun, unlockRun, pendingIntent } from './journal.mjs';

const [command, id] = process.argv.slice(2);
try {
  let result;
  if (command === 'list' && !id) result = await listRuns();
  else if (command === 'show' && id) result = await readRun(id);
  else if (command === 'unlock' && id) result = { id, unlocked: await unlockRun(id) };
  else if (command === 'stats' && id) {
    const records = await readRun(id), observed = records.filter(r => r.type === 'observed');
    const actions = {};
    for (const r of records.filter(r => r.type === 'intent')) {
      const key = r.plan?.action || 'unknown'; actions[key] = (actions[key] || 0) + 1;
    }
    const states = observed.map(r => r.state).filter(Boolean);
    result = { id, session: records[0].session, observed: observed.length, actions,
      max_level: Math.max(0, ...states.map(s => Number(s.level) || 0)),
      max_score: Math.max(0, ...states.map(s => Number(s.score) || 0)),
      pending: pendingIntent(records).map(r => r.request_id), last: records.at(-1)?.type };
  } else throw new Error('Usage: node mcp/runs.mjs list | show ID | stats ID | unlock ID');
  console.log(JSON.stringify(result, null, 2));
} catch (e) { console.error(JSON.stringify({ error: e.code || 'ERROR', message: e.message })); process.exitCode = 1; }
