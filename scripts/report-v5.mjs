import fs from 'node:fs';
import {readRun} from '../mcp/journal.mjs';
import {reportV5} from '../mcp/report-v5.mjs';
const arg=process.argv[2];
if(!arg)throw Error('Usage: node scripts/report-v5.mjs JOURNAL.jsonl | RUN_ID');
const rows=/^[a-f0-9]{32}$/.test(arg)?await readRun(arg):
  fs.readFileSync(arg,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
console.log(JSON.stringify(reportV5(rows),null,2));
