import { diagnose } from '../mcp/diagnostics.mjs';
const args = process.argv.slice(2), options = {};
try {
  for (let i = 0; i < args.length; i++) {
    if (!['--game-dir', '--bridge-dir'].includes(args[i]) || !args[i + 1]) throw new Error('Usage: node scripts/doctor.mjs [--game-dir DIR] [--bridge-dir DIR]');
    options[args[i] === '--game-dir' ? 'gameDir' : 'dir'] = args[++i];
  }
  const result = await diagnose(options);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} catch (e) { console.error(e.message); process.exitCode = 2; }
