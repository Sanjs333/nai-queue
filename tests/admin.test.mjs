import test from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { adminPage } from '../src/admin.ts';

test('administrator page embeds one private same-origin client with fresh nonces', async () => {
    const first = adminPage();
    const policy = first.headers.get('Content-Security-Policy');
    assert.equal(first.headers.get('Cache-Control'), 'no-store');
    assert.equal(first.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(policy, /connect-src 'self'/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.notEqual(adminPage().headers.get('Content-Security-Policy'), policy);
    const html = await first.text();
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)[1];
    assert.ok(html.includes('<style nonce="' + nonce + '">'));
    const scripts = [...html.matchAll(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0][1], nonce);
    assert.doesNotMatch(html, /localStorage|sessionStorage|innerHTML|<script src=/);
    new Script(scripts[0][2]);
});

test('administrator page starts locked, submits to the local service, then clears the session', async () => {
    const html = await adminPage().text();
    const script = new Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]);
    const elements = new Map();
    for (const [tag, id] of html.matchAll(/<[^>]+ id="([^"]+)"[^>]*>/g)) {
        assert.ok(!elements.has(id));
        elements.set(id, {
            hidden: tag.includes(' hidden'), value:'', checked:false, textContent:'',
            toggleAttribute() {}, replaceChildren() { this.textContent = ''; }, reset() {}, close() {},
        });
    }
    const get = id => elements.get(id);
    let sent, resolveReply;
    const delayed = new Promise(resolve => { resolveReply = resolve; });
    const requests = [];
    script.runInNewContext({
        navigator: { language:'zh-CN' },
        document: { getElementById:get, body:{ setAttribute() {}, removeAttribute() {} } },
        window: { addEventListener() {} }, setTimeout() {}, clearTimeout() {}, clearInterval() {}, AbortSignal,
        fetch(url, init) { sent = { url, init }; requests.push(sent); return delayed; },
    });
    assert.ok(get('team').hidden && get('tools').hidden);
    assert.ok(!get('autoRefresh').checked);
    get('secret').value = 'local-test-only';
    get('login').onsubmit({ preventDefault() {} });
    assert.equal(get('secret').value, '');
    assert.equal(sent.url, '/admin');
    assert.equal(sent.init.redirect, 'error');
    assert.equal(sent.init.credentials, 'omit');
    assert.deepEqual(JSON.parse(sent.init.body), { action:'list', secret:'local-test-only' });
    get('current').textContent = 'member';
    get('link').value = 'invitation';
    get('logout').onclick();
    resolveReply(Response.json({ members:[] }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(get('current').textContent, '');
    assert.equal(get('link').value, '');
    assert.ok(get('team').hidden && get('tools').hidden);
    assert.equal(get('status').textContent, '');
    assert.equal(requests.length, 1);
});
