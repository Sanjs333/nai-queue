import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deployLink, withButton, withRepository } from '../scripts/prepare-release.mjs';

test('release button accepts repository roots only and is idempotent', async () => {
    const original = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    for (const address of ['https://github.com/test-account/queue', 'https://gitlab.com/test-account/team/queue']) {
        const result = withButton(original, address);
        assert.ok(result.includes('https://deploy.workers.cloudflare.com/?url=' + address));
        assert.equal(result, withButton(result, address + '/'));
    }
    for (const url of ['http://github.com/a/b', 'https://github.com/a/b?token=x', 'https://github.com/a/b/tree/main',
        'https://github.com/OWNER/REPO', 'https://example.org/a/b', 'https://token@github.com/a/b']) assert.throws(() => deployLink(url));
    assert.throws(() => withButton('missing', 'https://github.com/a/b'));
});

test('offline helper uses the same repository check and can ship preconfigured', async () => {
    const html = await readFile(new URL('../web/deploy.html', import.meta.url), 'utf8');
    assert.ok(html.includes(deployLink.toString()));
    const repo = 'https://github.com/example/queue';
    const updated = withRepository(html, repo);
    assert.ok(updated.includes('const repository = ' + JSON.stringify(repo) + ';'));
    assert.equal(withRepository(updated, repo), updated);
    assert.throws(() => withRepository(html, repo + '?data=bad'));
});
