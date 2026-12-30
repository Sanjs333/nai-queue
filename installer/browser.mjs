import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import site from './.build/worker.mjs';

const deadline = () => new Date(Date.now() + 4500).toISOString();
const env = {PREVIEW_LIMIT:{limit:async()=>({success:true})}};
let limited = false, submitted = false, denied = false, missingAddress = false;
const solution = [Buffer.alloc(32)];
for(let i=0;i<5;i++)solution.push(createHash('sha256').update(solution.at(-1)).digest());
globalThis.fetch = async (url, options) => {
    const ok = result => Response.json({success:true,result});
    if (url.endsWith('/challenge')) return limited ? new Response(null,{status:429}) :
        ok({seed:solution[0].toString('base64url'),k:2,g:2,challengeToken:'demo'});
    if (url.endsWith('/previews')) {
        if (denied) return Response.json({success:false,errors:[{code:1017,message:'private-fixture'}]},{status:403});
        const payload = JSON.parse(options.body);
        assert.equal(payload.solution.checkpoints,Buffer.concat([solution[1],solution[3],solution[5]]).toString('base64'));
        submitted = true;
        return ok({account:{apiToken:'fixture',id:'a'.repeat(32),expiresAt:deadline()},
            claim:{url:'https://dash.cloudflare.com/claim-preview?claimToken=fixture',expiresAt:deadline()}});
    }
    if (url.endsWith('/scripts/nai-queue')) return ok({});
    if (url.endsWith('/subdomain')) return missingAddress ? new Response(null,{status:403}) : ok({subdomain:'fixture'});
    throw Error('Unexpected network');
};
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
    const box=page.locator('#claim-install');
    assert.equal(await page.locator('#deployGit').getAttribute('href'),'https://github.com/Sanjs333/nai-queue/fork');
    assert.equal(await page.locator('#connectGit').getAttribute('href'),'https://dash.cloudflare.com/?to=/:account/workers-and-pages');
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('api.github.com'))),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360);
    await page.locator('#claim-option summary').click();
    assert.equal(await page.locator('#claim-install form').isVisible(),true);
    const start=box.locator('[type=submit]');
    assert.equal(await start.isDisabled(),true);
    await box.locator('input').check();
    await start.click();
    const link=box.locator('.claim-result a');
    try {await link.waitFor();}catch(e){ console.log(await box.locator('[role=status]').textContent());throw e; }
    assert.ok(submitted);
    assert.equal(await link.getAttribute('href'),'https://dash.cloudflare.com/claim-preview?claimToken=fixture');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360);
    await link.waitFor({state:'hidden'});
    assert.equal(await link.getAttribute('href'),null);
    limited=true;
    await box.locator('input').check();
    await start.click();
    await box.locator('.claim-error').waitFor();
    assert.match(await box.locator('.claim-error').textContent(),/频繁/);
    limited=false;
    denied=true;
    await box.locator('input').check();
    await start.click();
    const trial=box.locator('a[href="#deployGit"]');
    await trial.waitFor();
    assert.match(await box.locator('.claim-error').textContent(),/403 \/ 1017/);
    assert.equal(await link.getAttribute('href'),null);
    denied=false;
    missingAddress=true;
    await box.locator('input').check();
    await start.click();
    await link.waitFor();
    assert.ok(await trial.isHidden());
    assert.equal(await link.getAttribute('href'),'https://dash.cloudflare.com/claim-preview?claimToken=fixture');
    assert.equal(await box.locator('.claim-result p:last-child span').textContent(),'');
    await page.locator('nav [href="#updates"]').click();
    await page.locator('#notes li').first().waitFor();
    console.log('Browser integration passed');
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
    let enabled = false, confirm = false, attempts = 0, checks = 0, reject = true;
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
        const {action,secret} = request.postDataJSON();
        assert.equal(secret,'fixture-admin-password');
        if (action === 'list') return route.fulfill({json:{members:[],queue:{size:0,waiting:[]},version,mode:'protect',daily:2,reserve:1}});
        if (action === 'update_info') return route.fulfill({json:{enabled,repo:enabled?'demo/nai-queue':''}});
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
    await check.click();
    await page.waitForFunction(()=>document.querySelector('#updateResult').textContent.includes('已是最新'));
    assert.equal(await start.count(),0);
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
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Admin mobile update checks passed');
}
