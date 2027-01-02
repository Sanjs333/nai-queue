import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import site from './.build/worker.mjs';

const env = {PREVIEW_LIMIT:{limit:async()=>({success:true})},OAUTH_CLIENT_ID:'demo',OAUTH_PUBLIC:'true'};
const server = createServer(async (req,res)=>{
    const chunks=[];
    for await(const c of req) chunks.push(c);
    const reply = await site.fetch(new Request('http://'+req.headers.host+req.url,
        {method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),env);
    console.log(req.method,req.url,reply.status,req.headers.origin||'');
    res.writeHead(reply.status,Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
    browser=await chromium.launch({...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:"chrome"}),headless:true});
    const page=await browser.newPage({viewport:{width:360,height:780},colorScheme:'dark'});
    const origin='http://127.0.0.1:'+server.address().port;
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>console.error(e.message));
    page.on('console',m=>{ if(m.type()==='error')console.log(m.text().slice(0,180)); });
    await page.goto(origin);
    await page.waitForSelector('#badge.ready');
    assert.equal(await page.locator('.oauth-entry').isVisible(),true);
    assert.equal(await page.locator('.oauth-entry a').getAttribute('href'),'/trial#install');
    assert.equal(await page.locator('#github-option').evaluate(el=>el.open),false);
    assert.equal(await page.locator('#claim-option').count(),0);
    assert.equal(await page.locator('script[src="/claim.js"]').count(),0);
    await page.locator('#github-option summary').press('Enter');
    assert.equal(await page.locator('#deployGit').isVisible(),true);
    env.OAUTH_PUBLIC='false';
    await page.reload();
    await page.waitForSelector('#badge.ready');
    assert.equal(await page.locator('.oauth-entry').isVisible(),false);
    assert.equal(await page.locator('#deployGit').isVisible(),true);
    env.OAUTH_PUBLIC='true';
    await page.reload();
    await page.waitForSelector('#badge.ready');
    assert.equal(await page.locator('#deployGit').getAttribute('href'),'https://github.com/Sanjs333/nai-queue/fork');
    assert.equal(await page.locator('#connectGit').getAttribute('href'),'https://dash.cloudflare.com/?to=/:account/workers-and-pages');
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('api.github.com'))),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360);
    await page.locator('nav [href="#updates"]').click();
    await page.locator('#notes li').first().waitFor();
    for (const width of [320,360,768,1280]) {
        await page.setViewportSize({width,height:780});
        const layout=await page.locator('#oauthUpdate').evaluate(button=>{
            const bounds=button.getBoundingClientRect();
            const parent=button.parentElement.getBoundingClientRect();
            return {right:bounds.right,parentRight:parent.right,width:bounds.width,parentWidth:parent.width};
        });
        assert.ok(Math.abs(layout.right-layout.parentRight)<1,'Cloudflare update button should align right');
        assert.ok(layout.width<layout.parentWidth,'Cloudflare update button should remain compact');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.setViewportSize({width:360,height:780});
    assert.equal(await page.locator('#oauthUpdate').getAttribute('href'),'/trial#update');
    console.log('Browser integration passed');
    await checkQueueBranding(browser);
    await checkAdminSessionRestore(browser);
    await checkAdminUpdates(browser);
} finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
}

async function checkAdminUpdates(browser) {
    const { build } = await import('esbuild');
    const bundle = await build({entryPoints:['../src/admin.ts'], bundle:true, format:'esm', write:false});
    const { adminPage } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const page = await browser.newPage({locale:'zh-CN', viewport:{width:360,height:780}});
    const errors = [];
    let enabled = false, confirm = false, attempts = 0, checks = 0, reject = true, oauth = false;
    let version = '1.0', mode = 'managed', release = '1.0.0';
    page.on('pageerror', err => errors.push(err.message));
    page.on('dialog', dialog => confirm ? dialog.accept() : dialog.dismiss());
    page.setDefaultTimeout(5000);
    await page.clock.install();
    await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === 'https://nai-queue-deploy.sanjkkx.workers.dev' && url.pathname === '/api/version') {
            assert.equal(request.headers().referer, undefined);
            assert.equal(request.postData(), null);
            return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{version:release,notes:['demo']}});
        }
        if (url.origin !== 'https://queue.example') return route.abort();
        if (url.pathname === '/health') {
            checks++;
            return route.fulfill({json:{ok:true,mode,version}});
        }
        if (url.pathname !== '/admin') return route.abort();
        if (request.method() === 'GET') {
            const html = adminPage();
            return route.fulfill({headers:Object.fromEntries(html.headers),body:await html.text()});
        }
        const {action,secret,session} = request.postDataJSON();
        if (action === 'login') {
            assert.equal(secret,'fixture-admin-password');
            return route.fulfill({json:{session:'fixture-session-only'}});
        }
        assert.equal(session,'fixture-session-only');
        assert.equal(secret,undefined);
        if (action === 'list') return route.fulfill({json:{members:[],queue:{size:0,waiting:[]},version,mode:'protect',daily:2,reserve:1}});
        if (action === 'update_info') return route.fulfill({json:oauth?{oauth:true}:{enabled,repo:enabled?'demo/nai-queue':''}});
        assert.equal(action,'update_start');
        attempts++;
        return reject ? route.fulfill({status:409,json:{error:'CHECK_GITHUB'}}) : route.fulfill({status:202,json:{accepted:true}});
    });
    await page.goto('https://queue.example/admin');
    const login = async () => {
        await page.fill('#secret','fixture-admin-password');
        await page.press('#secret','Enter');
        await page.waitForSelector('#team');
    };
    const check = page.locator('#checkUpdate');
    const start = page.locator('.update-actions button');
    const result = page.locator('#updateResult');
    const wait = text => result.getByText(text,{exact:false}).first().waitFor();
    await login();
    assert.equal(await page.inputValue('#secret'),'');
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/fixture-admin-password/);
    await page.reload();
    await page.locator('#team').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('nai-queue.admin-session')),null);
    await check.click();
    await page.waitForFunction(()=>document.querySelector('#updateResult').textContent.includes('已是最新'));
    assert.equal(await start.count(),0);
    oauth = true;
    await check.click();
    await wait('通过 Cloudflare 更新');
    assert.match(await page.locator('.update-actions a').getAttribute('href'),/trial#update=/);
    assert.equal(await start.count(),0);
    oauth = false;
    release = '1.1.0';
    await check.click();
    await wait('核对上线结果');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await start.click();
    await page.waitForTimeout(100);
    assert.equal(checks,1);
    assert.equal(attempts,0);
    await page.clock.fastForward(301000);
    await wait('5 分钟内未确认');
    enabled = true;
    await check.click();
    await wait('立即更新');
    await start.click();
    assert.equal(attempts,0);
    confirm = true;
    await start.click();
    await wait('令牌权限');
    reject = false;
    mode = 'legacy';
    version = '1.1';
    await start.click();
    await wait('GitHub 已接收');
    await page.waitForTimeout(100);
    assert.ok(await start.isDisabled());
    assert.ok(await check.isDisabled());
    assert.equal(attempts,2);
    assert.equal(checks,2);
    await page.click('#refresh');
    await page.waitForTimeout(100);
    assert.doesNotMatch(await result.textContent(),/已确认新版/);
    mode = 'managed';
    await page.clock.fastForward(11000);
    await wait('已确认新版');
    assert.equal(await page.locator('#version').textContent(),'NAI Queue v1.1');
    release = '1.2';
    await check.click();
    await wait('立即更新');
    await start.click();
    await wait('GitHub 已接收');
    await page.click('#logout');
    const stopped = checks;
    await page.clock.fastForward(30000);
    assert.equal(checks,stopped);
    assert.equal(await result.textContent(),'');
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('nai-queue.admin-session')),null);
    await page.check('#remember');
    await login();
    assert.equal(await page.evaluate(()=>localStorage.getItem('nai-queue.admin-session')),'fixture-session-only');
    await page.reload();
    await page.locator('#team').waitFor();
    await page.click('#logout');
    assert.equal(await page.evaluate(()=>localStorage.getItem('nai-queue.admin-session')),null);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Admin mobile update checks passed');
}

async function checkAdminSessionRestore(browser) {
    const { build } = await import('esbuild');
    const bundle = await build({entryPoints:['../src/admin.ts'], bundle:true, format:'esm', write:false});
    const { adminPage } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const response = adminPage();
    const html = await response.text();
    assert.match(html, /<form id="login"[^>]* hidden>/);
    for (const outcome of ['success', 'denied', 'network', 'timeout', 'none']) {
        const context = await browser.newContext({locale:'zh-CN', viewport:{width:360,height:780}});
        try {
            const page = await context.newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            await page.addInitScript(({outcome}) => {
                if (outcome !== 'none') localStorage.setItem('nai-queue.admin-session', 'fixture-restore-session');
                window.loginFlashes = 0;
                new MutationObserver(() => {
                    const login = document.getElementById('login');
                    const loading = document.getElementById('sessionRestore');
                    if (login && !login.hidden && loading && !loading.hidden) window.loginFlashes++;
                }).observe(document, {childList:true, subtree:true, attributes:true, attributeFilter:['hidden']});
            }, {outcome});
            if (outcome === 'timeout') await page.clock.install();
            await page.route('**/*', async route => {
                if (route.request().url() !== 'https://restore.example/admin') return route.abort();
                if (route.request().method() === 'GET') return route.fulfill({headers:Object.fromEntries(response.headers),body:html});
                assert.equal(route.request().postDataJSON().action, 'list');
                await gate;
                if (outcome === 'network' || outcome === 'timeout') return route.abort();
                return outcome === 'denied' ? route.fulfill({status:403,json:{error:'DENIED'}})
                    : route.fulfill({json:{members:[],queue:{size:0,waiting:[]},version:'1.0',mode:'protect',daily:2,reserve:1}});
            });
            await page.goto('https://restore.example/admin');
            if (outcome !== 'none') {
                await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'true');
                assert.equal(await page.locator('#login').isVisible(), false);
                assert.equal(await page.locator('#team').isVisible(), false);
                assert.equal(await page.locator('#sessionRestore').isVisible(), true);
                if (outcome === 'timeout') {
                    await page.clock.fastForward(15001);
                    await page.locator('#login').waitFor();
                }
            }
            release();
            await page.locator(outcome === 'success' ? '#team' : '#login').waitFor();
            assert.equal(await page.locator('#sessionRestore').isVisible(), false);
            assert.equal(await page.evaluate(() => window.loginFlashes), 0);
            if (outcome === 'success') assert.equal(await page.locator('#login').isVisible(), false);
            if (outcome === 'denied') assert.equal(await page.evaluate(() => localStorage.getItem('nai-queue.admin-session')), null);
            if (outcome === 'network' || outcome === 'timeout') {
                assert.equal(await page.evaluate(() => localStorage.getItem('nai-queue.admin-session')), 'fixture-restore-session');
                assert.match(await page.locator('#status').textContent(), /网络异常/);
            }
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    }
    console.log('Admin session restore passed without login flashes, including denial, network failure and timeout.');
}


async function checkQueueBranding(browser) {
    const { build } = await import('esbuild');
    const bundle = await build({entryPoints:['../src/index.ts'],loader:{'.png':'binary'},bundle:true,format:'esm',write:false});
    const {default:queue} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    for (const colorScheme of ['light','dark']) {
        const context = await browser.newContext({viewport:{width:360,height:780},colorScheme});
        const requests = [];
        try {
            const page = await context.newPage();
            await page.route('**/*',async route=>{
                const request = route.request();
                const url = new URL(request.url());
                requests.push(url);
                if (url.origin !== 'https://branding.example') return route.abort();
                const response = await queue.fetch(new Request(url,{method:request.method()}),{QUEUE:{},ADMIN_TOKEN:'fixture-admin-password'});
                return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
            });
            for (const path of ['/','/help','/status','/admin']) {
                await page.goto('https://branding.example'+path);
                const logo = page.locator('.brand img');
                await logo.evaluate(img=>img.decode());
                assert.deepEqual(await logo.evaluate(img=>[img.naturalWidth,img.naturalHeight]),[512,512]);
                const box = await logo.boundingBox();
                assert.equal(box.width,24);
                assert.equal(box.height,24);
                assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
                assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'),'/logo.png');
                if (path === '/' || path === '/help') {
                    assert.equal(await page.locator('footer a').textContent(), '服务状态');
                    assert.equal(await page.locator('footer a').getAttribute('href'), '/status');
                    await page.locator('footer a').press('Enter');
                    await page.waitForURL('https://branding.example/status');
                }
                if (path !== '/admin') {
                    assert.equal(await page.locator('h1').textContent(), '服务状态');
                    assert.match(await page.locator('.status-list').textContent(), /基础配置.*已就绪/s);
                    assert.equal(await page.locator('footer a').textContent(), '返回首页');
                    assert.equal(await page.locator('a[href="/health"]').count(), 0);
                    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
                }
            }
            assert.ok(requests.some(url=>url.pathname==='/logo.png'));
            assert.ok(requests.every(url=>url.origin==='https://branding.example'));
        } finally {
            await context.close();
        }
    }
    console.log('Queue branding passed on mobile in light and dark themes without external requests.');
}
