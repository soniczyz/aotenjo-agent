import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const files=readdirSync(new URL('../mcp/tests/',import.meta.url)).filter(f=>f.endsWith('.test.mjs')).sort();
if(!files.length)throw Error('Missing MCP test suite');
const result=spawnSync(process.execPath,['--test',...files.map(f=>'mcp/tests/'+f)],{cwd:root,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
