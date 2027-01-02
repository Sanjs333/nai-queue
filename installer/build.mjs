import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const read = path => readFile(path, 'utf8');
const release = JSON.parse(await read('release.json'));
const config = await read('../wrangler.toml');
const version = (await read('../src/public.ts')).match(/export const VERSION = '([\d.]+)'/)?.[1];
if (![release.version, release.version.replace(/\.0$/, '')].includes(version)
    || release.version !== JSON.parse(await read('../package.json')).version
    || !/^\d{4}-\d\d-\d\d$/.test(release.publishedAt) || !release.notes?.length) throw Error('Check release.json');
const date = config.match(/^compatibility_date = "([\d-]+)"/m)?.[1];
if (!date || !config.includes('new_sqlite_classes = ["QueueDO"]') ||
    !config.includes('name = "QUEUE"') || !config.includes('tag = "v1"') ||
    config.split('[[migrations]]').length !== 2) throw Error('Check preview bindings and migrations');

const bundle = async (file, options = {}) => (await build({
    entryPoints: [file], bundle: true, platform: 'browser', target: 'es2022', minify: true,
    write: false, format: 'esm', loader: { '.png': 'binary' }, ...options,
})).outputFiles[0].text;
const source = await bundle('queue.js');
let page = await read('public/index.html');
const inline = page.match(/<script>([\s\S]+?)<\/script>/);
if (!inline) throw Error('Missing deployment navigation');
page = page.replace(inline[0], '<script src="/navigation.js" defer></script>');
const assets = { '/': page, '/navigation.js': inline[1] };
const sharedStyle = page.match(/<style>[\s\S]*?<\/style>/)?.[0];
const trial = await read('public/trial.html');
if (!sharedStyle || !trial.includes('<!-- shared-style -->')) throw Error('Missing trial styles');
assets['/trial'] = trial.replace('<!-- shared-style -->', () => sharedStyle);
assets['/logo.png'] = (await readFile('../src/logo.png')).toString('base64');
assets['/trial.js'] = await bundle('public/trial.js');
await mkdir('.build', { recursive: true });
await writeFile('.build/worker.mjs', await bundle('worker.mjs', { minify: false, define: {
    QUEUE_SOURCE: JSON.stringify(source), SITE_FILES: JSON.stringify(assets),
    COMPATIBILITY_DATE: JSON.stringify(date), RELEASE: JSON.stringify(release),
} }));
