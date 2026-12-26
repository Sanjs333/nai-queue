import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
const modules = new Map();
for (const name of ['ledger', 'team', 'admin', 'public', 'index']) {
    const source = await readFile(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
    let js = stripTypeScriptTypes(source);
    for (const [key, url] of modules) js = js.replace("from './" + key + "'", "from '" + url + "'");
    if (name === 'index') js += '\nexport { LOCK_TIMEOUT_MS, WAITER_TIMEOUT_MS, MAX_QUEUE_SIZE };';
    modules.set(name, 'data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const { default: worker, QueueDO, LOCK_TIMEOUT_MS, WAITER_TIMEOUT_MS, MAX_QUEUE_SIZE } = await import(modules.get('index'));
const hash = 'a'.repeat(64);
const body = (action, task_id, extra = {}) => ({ protocol: 2, action, task_id, key_hash: hash, ...extra });
const req = value => new Request('https://queue.example/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
function fixture() {
    const data = new Map(); let failWrites = false;
    const ctx = { storage: {
        async get(key) { return structuredClone(data.get(key)); },
        async put(key, value) { if (failWrites) throw Error('disk'); data.set(key, structuredClone(value)); },
        async delete(key) { if (failWrites) throw Error('disk'); data.delete(key); },
    }, blockConcurrencyWhile: callback => callback() };
    let object = new QueueDO(ctx);
    const env = { QUEUE: { idFromName: name => name, get: name => { assert.equal(name, hash); return { fetch: request => object.fetch(request) }; } } };
    return { data, ctx, env, restart() { object = new QueueDO(ctx); }, failWrites() { failWrites = true; },
        async call(action, task, extra) { const response = await worker.fetch(req(body(action, task, extra)), env); return { status: response.status, json: await response.json(), headers: response.headers }; } };
}
test('Worker reconstructs body before DO forwarding; FIFO acquire and release', async () => {
    const f = fixture(); const a = await f.call('join', 'a'), b = await f.call('join', 'b');
    assert.equal(a.status, 200); assert.equal(a.json.position, 0); assert.ok(a.json.lock_token); assert.equal(a.json.lease_ms, LOCK_TIMEOUT_MS);
    assert.equal(b.json.position, 1); assert.equal(b.json.lock_token, null);
    const done = await f.call('complete', 'a', { lock_token: a.json.lock_token }); assert.equal(done.json.position, -1);
    assert.equal((await f.call('my-turn', 'b')).json.position, 0);
    assert.equal(a.headers.get('Access-Control-Allow-Origin'), '*'); assert.equal(a.headers.get('Cache-Control'), 'no-store');
});
test('entry forwards sanitized JSON, not client headers or consumed request', async () => {
    let forwarded;
    const request = req(body('join', 'client')); request.headers.set('Authorization', 'never-forward'); request.headers.set('Cookie', 'never-forward');
    const response = await worker.fetch(request, { QUEUE: { idFromName: name => name, get: () => ({ async fetch(next) { forwarded = next; return new Response('{}'); } }) } });
    assert.equal(response.status, 200); assert.equal(forwarded.bodyUsed, false); assert.deepEqual(await forwarded.json(), body('join', 'client'));
    assert.equal(forwarded.headers.get('Authorization'), null); assert.equal(forwarded.headers.get('Cookie'), null);
});
test('rejects malformed, old, oversized and unwanted data before reaching a DO', async () => {
    const env = { QUEUE: { idFromName: () => assert.fail('invalid input must not route') } };
    for (const [value, status] of [[{}, 426], [null, 400], [body('invalid', 'x'), 400], [body('join', 'x', { key_hash: 'test' }), 400], [body('join', '../file'), 400], [body('join', 'x', { apiKey: 'private' }), 400], [body('renew', 'x'), 400], [body('join', 'x', { extra: 'x'.repeat(5000) }), 413]]) {
        assert.equal((await worker.fetch(req(value), env)).status, status);
    }
    assert.equal((await worker.fetch(new Request('https://q', { method: 'OPTIONS' }), env)).status, 204);
    assert.equal((await worker.fetch(new Request('https://q/unknown'), env)).status, 405);
});
test('renewal past original minute keeps holder; an expired lease cannot be resurrected', async t => {
    let clock = 100_000; t.mock.method(Date, 'now', () => clock);
    const f = fixture(), a = await f.call('join', 'a'); await f.call('join', 'b');
    for (let i = 0; i < 4; i++) {
        clock += LOCK_TIMEOUT_MS / 2;
        const renew = await f.call('renew', 'a', { lock_token: a.json.lock_token }); assert.equal(renew.status, 200);
        assert.equal(renew.json.lock_token, a.json.lock_token); assert.equal((await f.call('my-turn', 'b')).json.position, 1);
    }
    clock += LOCK_TIMEOUT_MS;
    assert.equal((await f.call('renew', 'a', { lock_token: a.json.lock_token })).status, 409);
    assert.equal((await f.call('my-turn', 'b')).json.position, 0);
});
test('wrong token or other task cannot renew, release or leave a current holder', async () => {
    const f = fixture(), a = await f.call('join', 'a'); await f.call('join', 'b');
    for (const action of ['renew', 'complete', 'leave']) assert.equal((await f.call(action, 'a', { lock_token: 'wrong' })).status, 409);
    assert.equal((await f.call('renew', 'b', { lock_token: a.json.lock_token })).status, 409);
    assert.equal((await f.call('leave', 'a')).status, 409);
    assert.equal((await f.call('my-turn', 'b')).json.position, 1);
    assert.equal((await f.call('leave', 'b')).json.position, -1);
});
test('DO restart preserves holder and waiters; empty queue removes persisted tokens', async () => {
    const f = fixture(), a = await f.call('join', 'a'); await f.call('join', 'b'); f.restart();
    assert.equal((await f.call('my-turn', 'b')).json.position, 1);
    assert.equal((await f.call('renew', 'a', { lock_token: a.json.lock_token })).json.lock_token, a.json.lock_token);
    await f.call('complete', 'a', { lock_token: a.json.lock_token });
    const b = await f.call('my-turn', 'b'); await f.call('complete', 'b', { lock_token: b.json.lock_token });
    assert.equal(f.data.size, 0);
});
test('stale waiters expire; polling waiters remain; queue limit is idempotent', async t => {
    let clock = 500_000; t.mock.method(Date, 'now', () => clock);
    const f = fixture(), a = await f.call('join', 'a');
    for (let i = 1; i < MAX_QUEUE_SIZE; i++) await f.call('join', 'w' + i);
    assert.equal((await f.call('join', 'excess')).status, 503);
    assert.equal((await f.call('join', 'w1')).json.queue_size, MAX_QUEUE_SIZE);
    for (let i = 0; i < 5; i++) { clock += WAITER_TIMEOUT_MS / 4; await f.call('renew', 'a', { lock_token: a.json.lock_token }); await f.call('my-turn', 'w1'); }
    assert.equal((await f.call('my-turn', 'w1')).json.queue_size, 2);
    assert.equal((await f.call('my-turn', 'w2')).json.position, -1);
});
test('concurrent requests serialize persisted writes and cannot both acquire', async () => {
    const f = fixture(); const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => f.call('join', 'parallel' + i)));
    assert.equal(replies.filter(r => r.json.lock_token).length, 1);
    assert.equal(new Set(replies.map(r => r.json.position)).size, 20);
});
test('storage failure never reports a newly granted lease', async () => {
    const f = fixture(); f.failWrites(); assert.equal((await f.call('join', 'a')).status, 503); assert.equal(f.data.size, 0);
});

const member = (f, action, task, extra = {}) => f.call(action, task, { protocol: 3, member_id: task[0].repeat(64),
    ...(action === 'join' && { nickname: task[0].toUpperCase(), motto: 'hello' }), ...extra });
async function finish(f, task, success = true) {
    const current = await member(f, 'my-turn', task);
    assert.equal(current.json.position, 0, task);
    const result = await member(f, 'complete', task, { lock_token: current.json.lock_token, success });
    assert.equal(result.status, 200);
    return result.json;
}
test('protocol 3 rotates FIFO turns, deduplicates waiting people and discloses no identifiers', async () => {
    const f = fixture();
    for (const task of ['a1', 'a2', 'a3', 'b1', 'b2', 'c1']) await member(f, 'join', task);
    const order = ['a1', 'b1', 'c1', 'a2', 'b2', 'a3'];
    for (const [index, task] of order.entries()) assert.equal((await member(f, 'my-turn', task)).json.position, index);
    const a = { nickname: 'A', motto: 'hello', self: false }, b = { nickname: 'B', motto: 'hello', self: true };
    const c = { nickname: 'C', motto: 'hello', self: false };
    const view = (await member(f, 'join', 'b2')).json;
    assert.equal(view.protocol, 3); assert.equal(view.queue_size, 6); assert.equal(view.lock_token, null);
    assert.deepEqual(view.roster, { current: a, previous: null, waiting: [b, c, a] });
    await finish(f, 'a1'); f.restart();
    const handoff = (await member(f, 'my-turn', 'b2')).json;
    assert.deepEqual(handoff.roster, { current: null, previous: a, waiting: [b, c, a] });
    assert.deepEqual((await member(f, 'my-turn', 'b1')).json.roster, { current: b, previous: a, waiting: [c, a, b] });
    const failed = await finish(f, 'b1', false);
    assert.deepEqual(failed.roster.previous, a);
    for (const task of order.slice(2)) await finish(f, task);
    assert.equal(f.data.size, 0);
    assert.equal((await member(f, 'join', 'd1')).json.roster.previous, null);
});
test('a closed round resists continuous arrivals, returning members and restart', async () => {
    const f = fixture();
    for (const task of ['a1', 'a2', 'b1', 'c1']) await member(f, 'join', task);
    await finish(f, 'a1');
    await member(f, 'join', 'd1'); f.restart();
    await finish(f, 'b1');
    for (const task of ['b2', 'a3', 'e1', 'f1']) await member(f, 'join', task);
    for (const task of ['c1', 'a2', 'b2', 'd1', 'e1', 'f1', 'a3']) await finish(f, task);
    assert.equal(f.data.size, 0);
});
test('the same member cannot take consecutive turns across a round when a peer is waiting', async () => {
    for (const rejoin of [false, true]) {
        const f = fixture();
        for (const task of ['a1', 'b1', 'b2']) await member(f, 'join', task);
        if (!rejoin) await member(f, 'join', 'a2');
        await finish(f, 'a1'); f.restart();
        if (rejoin) await member(f, 'join', 'a2');
        for (const task of ['b1', 'a2', 'b2']) await finish(f, task);
    }
});
test('abandoned turns expire, cancelled waiters leave room and failed releases preserve previous', async t => {
    let clock = 100_000; t.mock.method(Date, 'now', () => clock);
    const f = fixture();
    for (const task of ['a1', 'a2', 'b1', 'b2', 'c1', 'd1']) await member(f, 'join', task);
    await member(f, 'leave', 'b1');
    await finish(f, 'a1');
    assert.equal((await member(f, 'my-turn', 'c1')).json.position, 0);
    clock += LOCK_TIMEOUT_MS;
    const next = await member(f, 'my-turn', 'd1');
    assert.equal(next.json.position, 0); assert.equal(next.json.roster.previous.nickname, 'A');
    assert.equal((await member(f, 'complete', 'd1', { lock_token: 'wrong', success: true })).status, 409);
    await member(f, 'my-turn', 'a2');
    clock += LOCK_TIMEOUT_MS;
    const last = await member(f, 'my-turn', 'a2');
    assert.equal(last.json.queue_size, 1); assert.equal(last.json.position, 0);
    assert.deepEqual(last.json.roster.previous, { nickname: 'A', motto: 'hello', self: true });
    await finish(f, 'a2');
});
test('protocol 2 persisted holder and waiters share a single lease with new members', async () => {
    const f = fixture(), now = Date.now();
    f.data.set('queue-v2', { version: 2, queue: ['old', 'other'].map(task_id => ({ task_id, last_seen: now })),
        lock_token: 'legacy', lock_expires: now + LOCK_TIMEOUT_MS });
    f.restart();
    const joining = await member(f, 'join', 'a1');
    assert.equal(joining.json.position, 2);
    const anonymous = { nickname: '', motto: '', self: false };
    assert.deepEqual(joining.json.roster.current, anonymous);
    assert.deepEqual(joining.json.roster.waiting[0], anonymous);
    const renewal = (await f.call('renew', 'old', { lock_token: 'legacy' })).json;
    assert.equal(renewal.protocol, 2); assert.equal(renewal.lock_token, 'legacy'); assert.equal('roster' in renewal, false);
    await f.call('complete', 'old', { lock_token: 'legacy' });
    const other = await f.call('my-turn', 'other');
    assert.equal(other.json.position, 0); await f.call('complete', 'other', { lock_token: other.json.lock_token });
    await finish(f, 'a1');
});
test('protocol 3 binds every action to the original member and restricts public fields', async () => {
    const f = fixture();
    for (const fields of [{ member_id: undefined }, { member_id: 'A'.repeat(64) }, { member_id: 'abc' }, { nickname: null },
        { nickname: 'x'.repeat(25) }, { motto: '😀'.repeat(41) }, { nickname: 'a\nb' }, { motto: '\u202e' }, { success: true }]) {
        assert.equal((await member(f, 'join', 'a1', fields)).status, 400);
    }
    assert.equal((await f.call('join', 'old', { nickname: 'not-allowed' })).status, 400);
    assert.equal((await member(f, 'my-turn', 'a1', { motto: '' })).status, 400);
    assert.equal((await member(f, 'complete', 'a1', { success: 1, lock_token: 'value' })).status, 400);
    assert.equal(f.data.size, 0);
    const first = await member(f, 'join', 'a1', { nickname: ' A ', motto: ' hello ' });
    assert.deepEqual(first.json.roster.current, { nickname: 'A', motto: 'hello', self: true });
    for (const action of ['join', 'my-turn', 'renew', 'complete', 'leave']) {
        const wrong = await member(f, action, 'a1', { member_id: 'b'.repeat(64), lock_token: first.json.lock_token });
        assert.deepEqual(wrong.json, { protocol: 3, error: 'LEASE_LOST' }); assert.equal(wrong.status, 409);
        assert.equal((await f.call(action, 'a1', { lock_token: first.json.lock_token })).status, 409);
    }
    await finish(f, 'a1');
});
test('full roster fits the response limit and concurrent joins get one lease', async () => {
    const f = fixture();
    const replies = await Promise.all(Array.from({ length: MAX_QUEUE_SIZE }, (_, i) => member(f, 'join', 'a' + i, {
        member_id: i.toString(16).padStart(64, '0'), nickname: '名'.repeat(24), motto: '字'.repeat(80),
    })));
    assert.equal(replies.filter(r => r.json.lock_token).length, 1);
    const full = replies.find(r => r.json.queue_size === MAX_QUEUE_SIZE);
    assert.equal(full.json.roster.waiting.length, MAX_QUEUE_SIZE - 1);
    assert.ok(Buffer.byteLength(JSON.stringify(full.json)) <= 96 * 1024);
    assert.equal((await member(f, 'join', 'c1')).status, 503);
});

function managedFixture() {
    const f = fixture();
    // Managed queue state and the ledger commit together via the multi-key put overload.
    const put = f.ctx.storage.put;
    f.ctx.storage.put = async (keys, value) => {
        if (typeof keys === 'string') return put(keys, value);
        if (!Object.keys(keys).length) throw Error('empty write');
        await Promise.all(Object.entries(keys).map(([key, item]) => put(key, item)));
    };
    const env = { ADMIN_TOKEN: 'test-admin-only-no-real-credentials', QUEUE: {
        idFromName: name => name, get: name => {
            assert.equal(name, 'managed-team-v1');
            return f.env.QUEUE.get(hash);
        },
    } };
    async function post(data, expected = 200, path = '/') {
        const request = new Request('https://queue.example' + path, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        const response = await worker.fetch(request, env);
        const result = await response.json();
        if (expected) assert.equal(response.status, expected, data.action + ' ' + (result.error ?? ''));
        return result;
    }
    const admin = (action, fields = {}, expected) => post({ action, secret: env.ADMIN_TOKEN, ...fields }, expected, '/admin');
    const profile = (member_id, action = 'status', fields = {}, expected) => post({ member_id, key_hash: hash, action, ...fields }, expected);
    const redeem = (member_id, invite, expected) => profile(member_id, 'redeem', { invite, nickname: 'Rin', motto: 'Hello' }, expected);
    const queue = (member_id, action, task, fields = {}, expected) => post(body(action, task, { protocol: 3, member_id, ...fields }), expected);
    async function enroll(device) {
        return redeem(device, (await admin('invite', { note: 'admin-only' })).invite);
    }
    return { admin, profile, redeem, queue, enroll, restart: f.restart, failWrites: f.failWrites };
}

const phone = '1'.repeat(64), laptop = '2'.repeat(64), peer = '3'.repeat(64);
test('leaving unbinds only the current device and keeps the number for reissued links', async () => {
    const f = managedFixture();
    const { number: id } = await f.enroll(phone);
    await f.redeem(laptop, (await f.admin('invite', { id })).invite);
    const lease = await f.queue(phone, 'join', 'busy', { cost: 0 });
    assert.equal((await f.profile(phone, 'unbind', {}, 400)).error, 'DEVICE_BUSY');
    await f.queue(phone, 'complete', 'busy', { lock_token: lease.lock_token, success: true });
    assert.deepEqual(await f.profile(phone, 'unbind'), { unbound: true });
    f.restart();
    await f.profile(phone, 'status', {}, 403);
    assert.equal((await f.profile(laptop)).activeCount, 1);
    await f.profile(laptop, 'unbind');
    assert.equal((await f.admin('list')).members[0].devices, 0);
    assert.equal((await f.redeem(phone, (await f.admin('invite', { id })).invite)).number, id);
});

test('managed queue requires admin authentication, enrollment, a matching account and cost-aware clients', async () => {
    const f = managedFixture();
    await f.admin('invite', { secret: 'wrong' }, 403);
    assert.deepEqual((await f.admin('list')).members, []);
    await f.queue(phone, 'join', 'legacy', { protocol: 2 }, 403);
    await f.queue(phone, 'join', 'old', {}, 426);
    await f.queue(phone, 'join', 'outsider', { cost: 0 }, 403);
    await f.enroll(phone);
    await f.queue(phone, 'join', 'other-key', { cost: 0, key_hash: 'b'.repeat(64) }, 403);
    const joined = await f.queue(phone, 'join', 'mine', { cost: 0, nickname: 'Spoof' });
    assert.equal(joined.managed, true);
    assert.equal(joined.roster.current.nickname, 'Rin');
    assert.ok(!JSON.stringify(joined).includes('admin-only'));
});

test('two concurrent redemptions of an invitation yield exactly one device, including after restart', async () => {
    const f = managedFixture();
    const { invite } = await f.admin('invite');
    const results = await Promise.all([phone, laptop].map(device => f.redeem(device, invite, null)));
    assert.equal(results.filter(item => item.number).length, 1);
    assert.equal(results.filter(item => item.error === 'INVITE_INVALID').length, 1);
    f.restart();
    await f.redeem(peer, invite, 400);
    const { members } = await f.admin('list');
    assert.equal(members[0].devices, 1);
    assert.equal(members[0].pending, false);
});

test('multiple devices share a number, nickname and history; suspension and reactivation adjust headcount', async () => {
    const f = managedFixture();
    const { number: id } = await f.enroll(phone);
    const second = await f.redeem(laptop, (await f.admin('invite', { id })).invite);
    assert.equal(second.number, id);
    assert.equal(second.activeCount, 1);
    assert.equal((await f.enroll(peer)).activeCount, 2);
    const { lock_token } = await f.queue(phone, 'join', 'success', { cost: 0.25, balance: 90, rate: 14 });
    await f.queue(laptop, 'complete', 'success', { lock_token, success: true }, 409);
    await f.queue(phone, 'complete', 'success', { lock_token, success: true });
    await f.profile(laptop, 'profile', { nickname: 'New name', motto: 'Hi' });
    const updated = await f.profile(phone);
    assert.equal(updated.number, id);
    assert.equal(updated.nickname, 'New name');
    assert.deepEqual(updated.usage.day, { count: 1, cost: 0.25 });
    assert.equal((await f.profile(peer)).usage.day.count, 0);
    await f.admin('update', { id, note: 'private', active: false });
    await f.profile(phone, 'status', {}, 403);
    await f.queue(laptop, 'join', 'disabled', { cost: 0 }, 403);
    assert.equal((await f.profile(peer)).activeCount, 1);
    await f.admin('update', { id, note: 'private', active: true });
    assert.equal((await f.profile(peer)).activeCount, 2);
    assert.deepEqual((await f.profile(laptop)).usage.day, updated.usage.day);
    await f.admin('revoke', { id });
    await f.profile(laptop, 'status', {}, 403);
    await f.profile(phone, 'status', {}, 403);
});

test('empty queues preserve successful V5 usage once across restarts, excluding failures and non-V5 jobs', async () => {
    const f = managedFixture();
    await f.enroll(phone);
    for (const [task, cost, success] of [['failure', 1, false], ['other', 0, true], ['v5', 0.1, true]]) {
        const { lock_token } = await f.queue(phone, 'join', task, { cost, balance: 70, rate: 12 });
        assert.ok(lock_token);
        f.restart();
        const done = await f.queue(phone, 'complete', task, { lock_token, success });
        assert.equal(done.queue_size, 0);
        f.restart();
        await f.queue(phone, 'complete', task, { lock_token, success: true });
    }
    assert.deepEqual((await f.profile(phone)).usage.week, { count: 1, cost: 0.1 });
    assert.deepEqual((await f.admin('list')).members[0].usage.day, { count: 1, cost: 0.1 });
});

test('the reserve guard removes a blocked waiter at handoff without holding up other jobs', async () => {
    const f = managedFixture();
    await f.enroll(phone);
    await f.enroll(peer);
    const { lock_token } = await f.queue(peer, 'join', 'first', { cost: 0 });
    const waiting = await f.queue(phone, 'join', 'low', { balance: 5, rate: 15, cost: 0.05 });
    assert.equal(waiting.position, 1);
    await f.queue(peer, 'complete', 'first', { lock_token, success: true });
    const blocked = await f.queue(phone, 'my-turn', 'low', {}, 429);
    assert.equal(blocked.error, 'reserve');
    assert.ok(blocked.retryMs > 0);
    f.restart();
    assert.equal((await f.profile(phone)).usage.day.count, 0);
    const other = await f.queue(peer, 'join', 'next', { cost: 0 });
    assert.equal(other.queue_size, 1);
    assert.ok(other.lock_token);
});

test('unsaved completion preserves the lease and does not publish an uncommitted debit', async () => {
    const f = managedFixture();
    await f.enroll(phone);
    const { lock_token } = await f.queue(phone, 'join', 'in-flight', { cost: 0.2, balance: 90, rate: 14 });
    f.failWrites();
    await f.queue(phone, 'complete', 'in-flight', { lock_token, success: true }, 503);
    assert.equal((await f.profile(phone)).usage.day.count, 0);
    f.restart();
    assert.equal((await f.profile(phone)).usage.day.count, 0);
    // Storage is still offline. A second completion must attempt a commit again.
    await f.queue(phone, 'complete', 'in-flight', { lock_token, success: true }, 503);
});

test('public pages expose configuration only, without querying private storage', async () => {
    const token = 'synthetic-test-admin-key-abcdef';
    const config = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    for (const [secret, mode, protocols] of [[token, 'managed', [3]], [undefined, 'legacy', [2, 3]], ['short', 'invalid', []]]) {
        const env = { ADMIN_TOKEN: secret, QUEUE: { idFromName() { assert.fail('no queue reads'); } } };
        const get = path => worker.fetch(new Request('https://queue.example' + path), env);
        const health = await get('/health');
        assert.equal(health.status, mode === 'invalid' ? 503 : 200);
        assert.deepEqual(await health.json(), { ok: mode !== 'invalid', version: config.version, mode, protocols });
        for (const path of ['/', '/help', '/admin']) {
            const page = await get(path);
            assert.match(page.headers.get('content-type'), /text\/html/);
            const html = await page.text();
            assert.ok(!html.includes(token));
            if (path === '/') assert.equal(html.includes('href="/admin"'), mode === 'managed');
            if (path === '/admin' && mode !== 'managed') assert.match(html, /ADMIN_TOKEN/);
        }
    }
});

test('admin snapshot counts tasks, deduplicates members and filters expired leases', async t => {
    let now = 1200000;
    t.mock.method(Date, 'now', () => now);
    const f = managedFixture();
    assert.equal((await f.admin('list')).bound, false);
    const a = await f.enroll(phone), b = await f.enroll(peer);
    const first = await f.queue(phone, 'join', 'secret-task-1', { cost: 0 });
    await f.queue(peer, 'join', 'secret-task-2', { cost: 0 });
    await f.queue(peer, 'join', 'secret-task-3', { cost: 0 });
    const view = await f.admin('list');
    assert.equal(view.bound, true);
    assert.equal(view.queue.size, 3);
    assert.equal(view.queue.current.number, a.number);
    assert.deepEqual(view.queue.waiting.map(p => p.number), [b.number]);
    for (const secret of [phone, peer, hash, 'secret-task', first.lock_token, 'member_id', 'key_hash']) {
        assert.equal(JSON.stringify(view).includes(secret), false);
    }
    await f.queue(phone, 'complete', 'secret-task-1', { lock_token: first.lock_token, success: true });
    assert.equal((await f.admin('list')).queue.previous.number, a.number);
    await f.queue(peer, 'my-turn', 'secret-task-2');
    now += LOCK_TIMEOUT_MS;
    assert.equal((await f.admin('list')).queue.current, null);
    now += WAITER_TIMEOUT_MS;
    assert.equal((await f.admin('list')).queue.size, 0);
});
