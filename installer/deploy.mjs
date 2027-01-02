import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const directory = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const packagePath = require.resolve('wrangler/package.json');
const wrangler = JSON.parse(await readFile(packagePath, 'utf8'));
if (Number(wrangler.version.split('.')[0]) < 4) throw Error('The installer requires its local Wrangler 4.');
const config = await readFile(join(directory, 'wrangler.toml'), 'utf8');
if (!/^name = "nai-queue-deploy"$/m.test(config) || !config.includes('name = "PREVIEW_LIMIT"')) throw Error('Check installer target and rate limit binding.');
const result = spawnSync(process.execPath, [join(dirname(packagePath), 'bin/wrangler.js'), 'deploy', '--config', 'wrangler.toml'], {
    cwd: directory, stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
const origin = 'https://nai-queue-deploy.sanjkkx.workers.dev';
const response = await fetch(origin + '/api/deploy', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{}', signal: AbortSignal.timeout(20000),
});
const body = await response.json();
if (response.status !== 400 || body.error !== 'CONSENT_REQUIRED') throw Error('Installer published but API configuration check failed.');
console.log('Installer API configuration verified.');
