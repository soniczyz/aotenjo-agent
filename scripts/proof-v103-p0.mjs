import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {predictScore} from '../mcp/catalog-v3.mjs';
import {prepareV5} from '../mcp/state-v5.mjs';
const root=path.resolve(import.meta.dirname,'..');
const frozen=path.join(root,'logs/frozen-v102-20games/frozen/Aotenjo-Agent-1.0.2');
const old=await import(pathToFileURL(path.join(frozen,'mcp/catalog-v3.mjs')));
const previous=await import(pathToFileURL(path.join(frozen,'mcp/state-v5.mjs')));
const report={说明:'同一原始状态与事实动作的估分对照。未改变后续状态，不计算反事实胜率。',反例:[]};
for(const [n,step] of [[4,101],[15,317],[3,82]]) {
  const f=JSON.parse(await fs.readFile(path.join(root,`mcp/tests/fixtures/v103/game${n}-step${step}.json`),'utf8'));
  const s=prepareV5(f.state),o=previous.prepareV5(f.state),ts=f.candidate.tiles.map(id=>s.tiles.find(t=>t.id===id));
  const a=old.predictScore(o,f.candidate,ts),b=predictScore(s,f.candidate,ts);
  report.反例.push({来源:f.source,实得:f.actual,旧版重算:a.mean,新版重算:b.mean,
    旧版下界:a.low,新版可保底下界:b.safe_low,新版未知:b.effects.unknown,
    新版逐遗物事件:b.effects.events});
}
await fs.writeFile(path.join(root,'docs/reports/v103-proof-p0.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report.反例.map(x=>({局:x.来源.game,步骤:x.来源.step,实得:x.实得,旧版重算:x.旧版重算,新版重算:x.新版重算,新版可保底下界:x.新版可保底下界}))));
