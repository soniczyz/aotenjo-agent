import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
export const root=path.resolve(import.meta.dirname,'..');
export async function* frozenThirty() {
  const audit=JSON.parse(await fs.readFile(path.join(root,'docs/audit/v5-evidence.json'),'utf8'));
  for(const name of ['v1.0.1-benchmark-manifest.json','v102-20games-manifest.json']) {
    const m=JSON.parse(await fs.readFile(path.join(root,'docs/reports',name),'utf8'));
    for(const trial of m.trials) {
      const file=path.join(process.env.AOTENJO_AGENT_LOG_DIR||path.join(os.homedir(),'AppData/Local/AotenjoAgent/runs'),trial.run_id+'.jsonl');
      const bytes=await fs.readFile(file);
      const hash=createHash('sha256').update(bytes).digest('hex');
      const expected=trial.journal_sha256||audit.games.find(g=>g.journal===trial.run_id)?.sha256;
      if(!expected||hash!==expected)throw Error('原始日志哈希不匹配 '+trial.run_id);
      yield {version:m.version,...trial,file,sha256:hash,rows:bytes.toString().trim().split(/\r?\n/).map(JSON.parse)};
    }
  }
}
