import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { Miniflare } from 'miniflare';
import { withQueue, hashKey } from '../sdk/index.js';
const modules = await Promise.all(['index', 'public', 'admin', 'team', 'ledger'].map(async name => ({
    type: 'ESModule', path: resolve(name),
    contents: stripTypeScriptTypes(await readFile(new URL('../src/' + name + '.ts', import.meta.url), 'utf8')),
})));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(predicate, timeout = 5000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (predicate()) return; await sleep(30); }
    throw Error('Local queue condition timed out');
}
test('workerd: actual HTTP client, >60s lease renewal, FIFO, cancellation and persisted restart', { timeout: 130_000 }, async t => {
    const parent = resolve(tmpdir()), root = await mkdtemp(join(parent, 'nai-image-gen-queue-runtime-'));
    t.diagnostic('Isolated queue runtime: ' + root);
    const settings = { host: '127.0.0.1', port: 0, modules, compatibilityDate: '2025-01-01', durableObjects: { QUEUE: { className: 'QueueDO', useSQLite: true } }, durableObjectsPersist: root, cf: false };
    let mf, release;
    t.after(async () => {
        release?.(); await mf?.dispose();
        const target = resolve(root); assert.ok(target.startsWith(parent + sep) && target.split(sep).at(-1).startsWith('nai-image-gen-queue-runtime-'));
        await rm(target, { recursive: true, force: true });
    });
    mf = new Miniflare(settings);
    let url = String(await mf.ready);
    assert.equal((await (await fetch(url + 'health')).json()).mode, 'legacy');
    const calls = [];
    const fetchImpl = (address, init) => { calls.push(JSON.parse(init.body)); return fetch(address, init); };
    let running = 0, peak = 0, firstStarted = false, secondStarted = false, secondWaiting = false;
    const gate = new Promise(r => { release = r; });
    const common = { queueUrl: url, apiKey: 'offline-shared-key', fetchImpl, pollMs: 200, requestTimeoutMs: 3000 };
    const first = withQueue({ ...common, run: async signal => { firstStarted = true; peak = Math.max(peak, ++running); await gate; assert.equal(signal.aborted, false); running--; return 'first'; } });
    void first.catch(() => {}); await until(() => firstStarted);
    const second = withQueue({ ...common, onWait: state => { secondWaiting = state.position === 1; }, run: async () => { secondStarted = true; peak = Math.max(peak, ++running); running--; return 'second'; } });
    void second.catch(() => {}); await until(() => secondWaiting);
    assert.equal(secondStarted, false);
    assert.equal(await withQueue({ ...common, apiKey: 'offline-other-key', run: () => 'independent' }), 'independent');
    const cancel = new AbortController();
    await assert.rejects(withQueue({ ...common, signal: cancel.signal, onWait: state => { assert.equal(state.position, 2); cancel.abort(); }, run: () => assert.fail('cancelled waiter ran') }), { name: 'AbortError' });
    assert.equal(calls.filter(c => c.action === 'leave').length, 1);
    // Real elapsed time, real 60s lease and production heartbeat; not simulated time.
    await sleep(65_000);
    assert.equal(secondStarted, false, 'second client cannot run after the original minute while first renews');
    assert.ok(calls.filter(c => c.action === 'renew').length >= 4);
    release(); assert.deepEqual(await Promise.all([first, second]), ['first', 'second']); assert.equal(peak, 1);
    assert.ok(!JSON.stringify(calls).includes('offline-shared-key'));
    const key_hash = await hashKey('restart-test-key');
    const call = async (action, task_id, extra = {}) => {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ protocol: 2, key_hash, task_id, action, ...extra }) });
        assert.equal(response.status, 200); return response.json();
    };
    const a = await call('join', 'restart-a'); await call('join', 'restart-b');
    await mf.dispose(); mf = new Miniflare(settings); url = String(await mf.ready);
    assert.equal((await call('my-turn', 'restart-b')).position, 1);
    assert.equal((await call('renew', 'restart-a', { lock_token: a.lock_token })).lock_token, a.lock_token);
    await call('complete', 'restart-a', { lock_token: a.lock_token });
    const b = await call('my-turn', 'restart-b'); assert.equal(b.position, 0);
    await call('complete', 'restart-b', { lock_token: b.lock_token });
    await mf.dispose();
    const secret = 'offline-admin-key-for-local-runtime';
    const managed = { ...settings, bindings: { ADMIN_TOKEN: secret } };
    mf = new Miniflare(managed); url = String(await mf.ready);
    assert.match(await (await fetch(url + 'admin')).text(), /<form id="invite"/);
    const post = async (path, body) => {
        const response = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        assert.equal(response.status, 200);
        return response.json();
    };
    const { invite } = await post('admin', { action: 'invite', secret });
    const identity = { key_hash, member_id: 'b'.repeat(64) };
    await post('', { action: 'redeem', ...identity, invite, nickname: 'A', motto: '' });
    const job = { protocol: 3, ...identity, task_id: 'managed' };
    const { lock_token } = await post('', { ...job, action: 'join', cost: 0.059, balance: 80, rate: 14 });
    await post('', { ...job, action: 'complete', lock_token, success: true });
    await mf.dispose();
    mf = new Miniflare(managed); url = String(await mf.ready);
    assert.deepEqual((await post('', { ...identity, action: 'status' })).usage.day, { count: 1, cost: 0.059 });
});
