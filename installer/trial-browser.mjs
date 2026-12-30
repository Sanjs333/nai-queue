import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import site from './.build/worker.mjs';

const trial = 'https://installer.example/trial';
const serviceUrl = 'https://nai-queue-oauth-trial.fixture.workers.dev';
const accountId = 'a'.repeat(32);
const clientId = '11111111-2222-4333-8444-555555555555';
const requests = [];
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
    const page = await browser.newPage({ viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    await page.context().route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin + url.pathname === 'https://dash.cloudflare.com/oauth2/auth') {
            return route.fulfill({ contentType: 'text/html', body: '<title>Mock consent</title>' });
        }
        if (url.origin !== new URL(trial).origin) return route.abort();
        if (url.pathname === '/trial' || url.pathname === '/trial.js') {
            const reply = await site.fetch(new Request(url), {});
            return route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers), body: await reply.text() });
        }
        if (url.pathname !== '/api/trial' || req.method() !== 'POST') return route.abort();
        const data = req.postDataJSON();
        requests.push(data);
        const status = { check: 'ready', create: 'created', update: 'updated' }[data.action];
        return route.fulfill({ json: { status, serviceUrl, revokeFailed: data.action === 'update' } });
    });

    async function authorize(action, mismatch = false, error = null) {
        await page.goto(trial);
        await page.fill('#accountId', accountId);
        await page.fill('#clientId', clientId);
        await page.selectOption('#action', action);
        const notice = await page.textContent('#permission');
        assert.ok(notice.includes(action === 'create' ? '删除' : '请勿勾选 Admin'));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),360);
        await page.click('#authorize');
        await page.waitForURL(url => url.origin + url.pathname === 'https://dash.cloudflare.com/oauth2/auth');
        const params = new URL(page.url()).searchParams;
        assert.equal(params.get('client_id'), clientId);
        assert.equal(params.get('redirect_uri'), trial);
        assert.equal(params.get('scope'), action === 'create' ? 'workers-scripts.edit workers-scripts.admin' : 'workers-scripts.edit');
        assert.equal(params.get('response_type'), 'code');
        assert.equal(params.get('code_challenge_method'), 'S256');
        assert.ok(params.get('state'));
        const callback = new URL(trial);
        callback.searchParams.set('state', mismatch ? 'invalid' : params.get('state'));
        if (error) {
            callback.searchParams.set('error', error);
            callback.searchParams.set('error_description', 'private-fixture');
        } else {
            callback.searchParams.set('code', 'fixture');
        }
        await page.goto(callback.href);
        await page.waitForURL(trial);
        if (!mismatch && !error) await page.locator('#confirm').waitFor();
        return params.get('code_challenge');
    }

    for (const error of ['invalid_scope', 'access_denied', 'private-fixture', 'constructor']) {
        await authorize('check', false, error);
        const status = await page.textContent('#status');
        assert.ok(status.includes(['invalid_scope', 'access_denied'].includes(error) ? error : '未知'));
        assert.ok(!status.includes('private-fixture'));
        assert.ok(await page.locator('#confirm').isHidden());
        assert.equal(await page.inputValue('#action'), 'check');
        assert.equal(requests.length, 0);
    }
    await authorize('create', false, 'invalid_scope');
    assert.match(await page.textContent('#status'), /invalid_scope.*Admin/);
    assert.match(await page.textContent('#permission'), /请勿勾选 Admin/);
    await authorize('check', true);
    assert.ok(await page.locator('#confirm').isHidden());
    assert.ok((await page.textContent('#status')).trim());
    await authorize('create');
    await page.click('#cancel');
    assert.ok(await page.locator('#confirm').isHidden());
    for (const [index, action] of ['check', 'create', 'update'].entries()) {
        const challenge = await authorize(action);
        assert.equal(requests.length, index);
        await page.click('#confirm');
        await page.locator('#service').waitFor();
        assert.equal(requests.length, index + 1);
        const { verifier, ...payload } = requests[index];
        assert.deepEqual(payload, { accepted: true, action, clientId, accountId, code: 'fixture' });
        assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge);
        assert.equal(new URL(await page.getAttribute('#service', 'href')).origin, serviceUrl);
        assert.equal(await page.locator('#revoke').isVisible(), action === 'update');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    }
    await page.route('**/api/trial', route => route.fulfill({status:403,json:{error:'UPLOAD_DENIED',httpStatus:403,code:10000}}));
    await authorize('create');
    await page.click('#confirm');
    await page.locator('#authorize').waitFor();
    assert.match(await page.textContent('#status'), /拒绝上传.*HTTP 403 \/ 10000/);
    assert.ok(await page.locator('#service').isHidden());
    console.log('OAuth trial browser checks passed');
} finally {
    await browser.close();
}
