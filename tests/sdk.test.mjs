import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, hashKey, invitationService, estimateV5Cost } from '../sdk/index.js';

const invitationLink = 'https://queue.example/#invite=' + 'd'.repeat(32);
const options = { queueUrl: invitationService(invitationLink), apiKey: 'sample-local-key', deviceId: crypto.randomUUID() };
const totals = { count: 0, cost: 0 };
const status = { mode: 'observe', activeCount: 1, nickname: 'A', number: '001', usage: { hour: totals, day: totals, week: totals } };
const grant = { managed: true, protocol: 3, queue_size: 1, position: 0, lock_token: 'local', lease_ms: 60000, poll_after_ms: 1500,
    roster: { current: null, previous: null, waiting: [] } };
const complete = { ...grant, queue_size: 0, position: -1, lock_token: null, lease_ms: 0 };
function fixture(reply) {
    const calls = [];
    const client = createQueue({ ...options, fetchImpl: async (url, init) => {
        assert.equal(url, 'https://queue.example/');
        assert.equal(init.redirect, 'error');
        assert.equal(init.credentials, 'omit');
        for (const value of [options.apiKey, options.deviceId, 'secret-prompt']) assert.ok(!init.body.includes(value));
        const body = JSON.parse(init.body);
        calls.push(body);
        return reply(body);
    } });
    return { client, calls };
}

test('SDK refuses invalid URLs, mismatched links, missing cost and malformed samples before sending', async () => {
    const { client, calls } = fixture(() => assert.fail());
    for (const url of ['http://queue.example/', 'https://u:p@queue.example/', invitationLink]) {
        assert.throws(() => createQueue({ ...options, queueUrl: url }));
    }
    assert.throws(() => invitationService(invitationLink.replace('/#', '/admin#')));
    await assert.rejects(client.redeem({ invitationLink: invitationLink.replace('queue', 'other'), nickname: 'A' }));
    await assert.rejects(client.profile({ nickname: options.apiKey }));
    for (const values of [{}, { cost: -1 }, { cost: 0.059, balance: 80 }, { cost: 0.1, rate: 999 }]) {
        await assert.rejects(client.run({ ...values, generate: assert.fail }), TypeError);
    }
    assert.equal(calls.length, 0);
});

test('SDK recovers a lost invitation response and reuses the device through profile, generation and unbind', async () => {
    const { client, calls } = fixture(({ action }) => {
        if (action === 'redeem') throw new Error('offline');
        return Response.json({ status, profile: status, join: grant, complete, unbind: { unbound: true } }[action]);
    });
    assert.equal((await client.redeem({ invitationLink, nickname: 'A' })).number, '001');
    await client.profile({ nickname: 'A', motto: 'Hello' });
    const cost = estimateV5Cost({ width: 832, height: 1216, steps: 23 });
    assert.equal(cost, 0.059);
    assert.equal(await client.run({ cost, balance: 70, rate: 10, prompt: 'secret-prompt', generate(signal) {
        assert.equal(signal.aborted, false); return 'ok';
    } }), 'ok');
    assert.ok((await client.unbind()).unbound);
    assert.deepEqual(calls.map(c => c.action), ['redeem', 'status', 'profile', 'join', 'complete', 'unbind']);
    const key = await hashKey(options.apiKey);
    const member = await hashKey(JSON.stringify([options.queueUrl, key, options.deviceId]));
    assert.ok(calls.every(c => c.member_id === member && c.key_hash === key));
    assert.ok(calls.slice(1).every(c => !('invite' in c)));
    assert.equal(calls[3].cost, cost);
    assert.equal(calls[3].balance, 70);
    assert.equal(calls[3].rate, 10);
    assert.equal(calls[4].success, true);
});

test('uncertain outcome leaves lease to expire, explicit rejection releases without success', async () => {
    for (const queueReleaseSafe of [true, false]) {
        const { client, calls } = fixture(({ action }) => Response.json(action === 'join' ? grant : complete));
        await assert.rejects(client.run({ cost: 0, generate() { throw Object.assign(new Error('failed'), { queueReleaseSafe }); } }));
        assert.deepEqual(calls.map(c => c.action), queueReleaseSafe ? ['join', 'complete'] : ['join']);
        assert.ok(!calls[1]?.success);
    }
});

test('protection blocks generation, failed cleanup preserves a completed image', async () => {
    let started = false;
    const { client } = fixture(({ action }) => action === 'join' ? Response.json({}, { status: 429,
        headers: { 'Retry-After': '60', 'X-Team-Reason': 'reserve' } }) : Response.json(complete));
    await assert.rejects(client.run({ cost: 1, generate() { started = true; } }), { code: 'QUEUE_PROTECTION', retryAfter: 60 });
    assert.equal(started, false);
    const offline = fixture(({ action }) => {
        if (action === 'complete') throw new Error('offline');
        return Response.json(grant);
    });
    let failure;
    assert.equal(await offline.client.run({ cost: 1, generate: () => 'image', onCleanupError(error) { failure = error; } }), 'image');
    assert.equal(failure.code, 'QUEUE_NETWORK_ERROR');
});
