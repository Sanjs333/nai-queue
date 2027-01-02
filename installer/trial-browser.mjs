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
    const guided = await browser.newPage({ viewport: { width: 360, height: 780 }, colorScheme: 'dark' });
    guided.setDefaultTimeout(7000);
    const target = 'https://nai-queue.demo.workers.dev';
    const deployment = crypto.randomUUID();
    const operations = [];
    let healthChecks = 0;
    let failConfiguration = false;
    let failSubdomain = false;
    let healthUnavailable = false;
    const errors = [];
    guided.on('pageerror', e => errors.push(e.message));
    await guided.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === 'https://dash.cloudflare.com') return route.fulfill({ body: '<title>Mock consent</title>', contentType: 'text/html' });
        if (url.href === target + '/health') {
            healthChecks++;
            if (healthUnavailable) return route.abort('failed');
            return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: {
                mode: 'managed', version: '1.0', ok: true, deployment: healthChecks === 1 ? 'old' : deployment,
            } });
        }
        if (url.origin !== new URL(trial).origin) return route.abort();
        if (url.pathname === '/api/deploy') {
            const data = request.postDataJSON();
            operations.push(data);
            if (failConfiguration) return route.fulfill({status:503,json:{error:'CONFIGURATION'}});
            if (failSubdomain) return route.fulfill({status:409,json:{error:'SUBDOMAIN_TAKEN',httpStatus:400,code:10031}});
            if (data.action === 'check') return route.fulfill({ status: 409, json: { error: 'CHOOSE_ACCOUNT',
                accounts: [{ name: 'A', id: accountId }, { name: 'B', id: 'b'.repeat(32) }] } });
            return route.fulfill({ json: { status: data.action === 'create' ? 'created' : data.action === 'reset' ? 'reset' : 'updated', serviceUrl: target, deployment } });
        }
        const response = await site.fetch(new Request(url), { OAUTH_CLIENT_ID: 'guided-demo' });
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
    });
    async function signIn(action) {
        await guided.click('#authorize');
        await guided.waitForURL('https://dash.cloudflare.com/**');
        const params = new URL(guided.url()).searchParams;
        assert.equal(params.get('client_id'), 'guided-demo');
        assert.equal(params.get('redirect_uri'), trial);
        assert.equal(params.get('scope').includes('admin'), action === 'create');
        await guided.goto(trial + '?state=' + params.get('state') + '&code=fixture');
        await guided.locator('#confirm').waitFor();
        assert.equal(guided.url(), trial);
        assert.equal(await guided.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await guided.goto(trial + '#install');
    assert.equal(await guided.inputValue('#action'), 'create');
    assert.ok(await guided.locator('#clientId').isHidden());
    assert.ok(await guided.locator('#accountId').isHidden());
    await signIn('create');
    assert.equal(await guided.locator('#subdomainSetup').isVisible(),true);
    assert.match(await guided.inputValue('#newSubdomain'),/^nq-[a-f0-9]{12}$/);
    await guided.fill('#newSubdomain','fixture-prefix');
    await guided.fill('#password', 'short');
    await guided.fill('#repeat', 'short');
    await guided.click('#confirm');
    assert.match(await guided.textContent('#passwordError'), /15/);
    const fixture = 'test-password-fixture';
    await guided.fill('#password', fixture);
    await guided.click('#confirm');
    assert.match(await guided.textContent('#passwordError'), /不一致/);
    assert.equal(operations.length, 0);
    await guided.fill('#repeat', fixture);
    await guided.fill('#newSubdomain','invalid-');
    await guided.click('#confirm');
    assert.equal(operations.length,0);
    assert.equal(await guided.locator('#newSubdomain').evaluate(input=>input.validity.valid),false);
    await guided.fill('#newSubdomain','fixture-prefix');
    assert.doesNotMatch(await guided.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /test-password-fixture/);
    await guided.click('#confirm');
    await guided.locator('#service').waitFor();
    assert.equal(healthChecks, 2);
    assert.equal(await guided.inputValue('#password'), '');
    assert.equal(await guided.getAttribute('#service', 'href'), target + '/admin');
    assert.match(await guided.textContent('#status'), /已确认.*HTTPS 访问正常/);
    assert.ok(await guided.locator('#connectionHint').isHidden());
    assert.ok(await guided.locator('#retryLive').isHidden());
    assert.equal(operations[0].password, fixture);
    assert.equal(operations[0].newSubdomain,'fixture-prefix');
    assert.equal(await guided.locator('#subdomainSetup').isVisible(),false);
    assert.equal(operations[0].accountId, '');
    await signIn('check');
    await guided.click('#confirm');
    await guided.locator('#accounts').waitFor();
    await guided.selectOption('#accounts', accountId);
    assert.equal(await guided.inputValue('#accountId'), accountId);
    await guided.setViewportSize({ width: 1200, height: 760 });
    await guided.goto(trial + '#update=' + encodeURIComponent(target));
    await guided.locator('#target').waitFor();
    await signIn('update');
    assert.ok(await guided.locator('#subdomainSetup').isHidden());
    assert.ok(await guided.locator('#password').isHidden());
    await guided.click('#confirm');
    await guided.locator('#service').waitFor();
    assert.equal(operations[2].password, undefined);
    assert.equal(operations[2].newSubdomain,undefined);
    assert.equal(operations[2].expectedUrl, target);
    await guided.goto(trial + '#reset=' + encodeURIComponent(target));
    await signIn('reset');
    assert.ok(await guided.locator('#subdomainSetup').isHidden());
    await guided.fill('#password',fixture);
    await guided.fill('#repeat',fixture);
    await guided.click('#confirm');
    await guided.locator('#service').waitFor();
    assert.equal(operations[3].action,'reset');
    assert.equal(operations[3].password,fixture);
    assert.equal(operations[3].expectedUrl,target);
    assert.match(await guided.textContent('#status'),/已重设/);
    failSubdomain = true;
    await guided.goto(trial+'#install');
    await signIn('create');
    await guided.fill('#password',fixture);
    await guided.fill('#repeat',fixture);
    await guided.click('#confirm');
    await guided.locator('#authorize').waitFor();
    assert.match(await guided.textContent('#status'),/免费地址已被占用/);
    assert.equal(await guided.inputValue('#action'),'create');
    assert.equal(await guided.inputValue('#password'),'');
    assert.ok(await guided.locator('#workers').isHidden());
    failSubdomain = false;
    failConfiguration = true;
    await guided.goto(trial);
    await guided.selectOption('#action','update');
    await signIn('update');
    await guided.click('#confirm');
    await guided.locator('#authorize').waitFor();
    assert.match(await guided.textContent('#status'),/部署助手配置异常/);
    assert.doesNotMatch(await guided.textContent('#status'),/请求中断/);
    assert.ok(await guided.locator('#service').isHidden());
    failConfiguration = false;
    healthUnavailable = true;
    await guided.clock.install();
    await guided.setViewportSize({ width: 360, height: 780 });
    await guided.goto(trial + '#install');
    await signIn('create');
    await guided.fill('#password', fixture);
    await guided.fill('#repeat', fixture);
    await guided.click('#confirm');
    await guided.waitForFunction(() => document.getElementById('status').textContent.includes('正在检查 HTTPS'));
    assert.match(await guided.textContent('#connectionHint'), /自动.*HTTPS/);
    assert.doesNotMatch(await guided.textContent('#connectionHint'), /分钟/);
    assert.ok(await guided.locator('#connectionHint').isVisible());
    assert.ok(await guided.locator('#service').isHidden());
    assert.ok(await guided.locator('#retryLive').isHidden());
    assert.equal(await guided.inputValue('#password'), '');
    await guided.waitForTimeout(100);
    await guided.clock.fastForward(301000);
    await guided.locator('#retryLive').waitFor();
    assert.match(await guided.textContent('#status'), /服务已创建.*暂未确认 HTTPS/);
    assert.notEqual(await guided.getAttribute('#status', 'data-tone'), 'error');
    assert.ok(await guided.locator('#service').isVisible());
    for (const colorScheme of ['light', 'dark']) {
        await guided.emulateMedia({ colorScheme });
        for (const width of [320, 360, 768, 1280]) {
            await guided.setViewportSize({ width, height: 780 });
            const bounds = await guided.evaluate(() => {
                const box = id => document.getElementById(id).getBoundingClientRect();
                return { right: box('connectionActions').right, service: box('service').right,
                    retry: box('retryLive').right, serviceLeft: box('service').left,
                    fits: document.documentElement.scrollWidth <= innerWidth };
            });
            assert.equal(bounds.fits, true);
            assert.ok(Math.abs(bounds.right - bounds.service) < 1);
            assert.ok(Math.abs(bounds.serviceLeft - bounds.retry - 8) < 1);
        }
    }
    await guided.setViewportSize({ width: 360, height: 780 });
    const operationCount = operations.length;
    const checkCount = healthChecks;
    healthUnavailable = false;
    await guided.focus('#retryLive');
    await guided.keyboard.press('Enter');
    await guided.waitForFunction(() => document.getElementById('status').dataset.tone === 'success');
    assert.equal(operations.length, operationCount);
    assert.equal(healthChecks, checkCount + 1);
    assert.ok(await guided.locator('#connectionHint').isHidden());
    assert.ok(await guided.locator('#retryLive').isHidden());
    assert.ok(await guided.locator('#service').isVisible());
    assert.equal(await guided.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.match(await guided.textContent('#status'), /HTTPS 访问正常/);
    healthUnavailable = true;
    await guided.goto(trial + '#update=' + encodeURIComponent(target));
    await signIn('update');
    await guided.click('#confirm');
    await guided.waitForFunction(() => document.getElementById('status').textContent.includes('正在检查 HTTPS'));
    assert.ok(await guided.locator('#connectionHint').isHidden());
    const updateCount = operations.length;
    await guided.waitForTimeout(100);
    await guided.clock.fastForward(120000);
    assert.ok(await guided.locator('#service').isHidden());
    healthUnavailable = false;
    await guided.clock.runFor(4000);
    await guided.waitForFunction(() => document.getElementById('status').dataset.tone === 'success');
    assert.equal(operations.length, updateCount);
    assert.ok(await guided.locator('#service').isVisible());
    assert.ok(await guided.locator('#workers').isHidden());
    console.log('HTTPS readiness, delayed recovery, timeout and retry browser checks passed');
    await guided.goto(trial + '?state=expired&code=fixture');
    await guided.waitForURL(trial);
    assert.ok(await guided.locator('#manual').isHidden());
    assert.match(await guided.textContent('#status'), /失效/);
    await guided.click('#guide');
    assert.ok(await guided.locator('#faq .body').isVisible());
    assert.deepEqual(errors, []);
    console.log('Guided deployment and update browser checks passed');
} finally {
    await browser.close();
}
