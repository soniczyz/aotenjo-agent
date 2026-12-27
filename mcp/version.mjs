import {readFileSync} from 'node:fs';
const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
export const VERSION=pkg.version;
export const MOD_VERSION=pkg.bridgeModVersion;
export const V5_DEFAULTS=Object.freeze(JSON.parse(readFileSync(new URL('../config/v5.json',import.meta.url),'utf8')));
