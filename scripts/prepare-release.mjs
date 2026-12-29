import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** @param {string} address Public repository root. @returns {string} Deployment link. */
export function deployLink(address) {
    const url = new URL(address);
    const github = url.hostname === 'github.com';
    const parts = url.pathname.replace(/\/$/, '').slice(1).split('/');
    if (url.protocol !== 'https:' || (!github && url.hostname !== 'gitlab.com') || url.port || url.username || url.password
        || url.search || url.hash || parts.length < 2 || (github && parts.length !== 2)
        || parts.some(part => !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)) || /\.git$/i.test(parts.at(-1))
        || parts.join('/').toLowerCase() === 'owner/repo') throw Error('请提供公开 GitHub 或 GitLab 仓库首页地址。');
    return 'https://deploy.workers.cloudflare.com/?url=' + url.origin + '/' + parts.join('/');
}

/** @param {string} readme @param {string} address @returns {string} Updated readme. */
export function withButton(readme, address) {
    const start = '<!-- deploy:start -->', end = '<!-- deploy:end -->';
    const left = readme.indexOf(start), right = readme.indexOf(end);
    if (left < 0 || right <= left || readme.lastIndexOf(start) !== left || readme.lastIndexOf(end) !== right) throw Error('部署标记不完整。');
    return readme.slice(0, left + start.length) + '\n[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)]('
        + deployLink(address) + ')\n' + readme.slice(right);
}
/** @param {string} html @param {string} address @returns {string} Offline helper with preset repository. */
export function withRepository(html, address) {
    const source = new URL(deployLink(address)).searchParams.get('url');
    const marker = 'const repository = ';
    const lines = html.split('\n');
    const i = lines.findIndex(line => line.startsWith(marker));
    if (i < 0) throw Error('缺少部署助手配置。');
    lines[i] = marker + JSON.stringify(source) + ';';
    return lines.join('\n');
}
/** @param {string} workflow @param {string} address @returns {string} Workflow with upstream GitHub repo set. */
export function withUpstream(workflow, address) {
    const source = new URL(new URL(deployLink(address)).searchParams.get('url'));
    const repo = source.hostname === 'github.com' ? source.pathname.slice(1) : '';
    const marker = '  UPSTREAM_REPO: ';
    const lines = workflow.split('\n');
    const i = lines.findIndex(line => line.startsWith(marker));
    if (i < 0) throw Error('缺少上游同步工作流配置。');
    lines[i] = marker + JSON.stringify(repo);
    return lines.join('\n');
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const file = new URL('../README.md', import.meta.url);
    const before = await readFile(file, 'utf8');
    const after = withButton(before, process.argv[2]);
    const helper = new URL('../web/deploy.html', import.meta.url);
    const previous = await readFile(helper, 'utf8');
    const updated = withRepository(previous, process.argv[2]);
    const syncFile = new URL('../.github/workflows/sync-upstream.yml', import.meta.url);
    const prevSync = await readFile(syncFile, 'utf8');
    const nextSync = withUpstream(prevSync, process.argv[2]);
    if (updated !== previous) await writeFile(helper, updated);
    if (after !== before) await writeFile(file, after);
    if (nextSync !== prevSync) await writeFile(syncFile, nextSync);
    console.log('部署链接与上游同步配置已就绪，请检查 README.md、web/deploy.html 和 .github/workflows/sync-upstream.yml。');
}
