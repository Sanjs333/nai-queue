import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import site from './.build/worker.mjs';

const origin = 'https://example.workers.dev';
const env = { PREVIEW_LIMIT: { limit: async () => ({success:true}) } };
const get = path => site.fetch(new Request(origin + path), env);
const post = (path, data, from = origin, bindings = env) => site.fetch(new Request(origin + '/api/' + path, {
    method:'POST', headers:{Origin:from,'Content-Type':'application/json'}, body:JSON.stringify(data),
}), bindings);

test('Public version, reachable UI, isolated provisioning endpoints', async () => {
    const response = await get('/api/version');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(await response.json(), JSON.parse(await readFile('release.json', 'utf8')));
    const html = await (await get('/')).text();
    for (const source of ['/navigation.js','/trial#install','github-option']) assert.ok(html.includes(source), source);
    for (const source of ['/claim.js','claim-install','claim-option']) assert.equal(html.includes(source), false, source);
    assert.equal((await get('/api/deploy')).status, 405);
    for (const path of ['/claim.js', '/compute.js', '/api/challenge', '/api/claim']) {
        assert.equal((await get(path)).status, 404);
    }
    assert.equal((await post('deploy', {accepted:false})).status, 400);
    assert.equal((await post('deploy', {accepted:true}, 'https://other.example')).status, 403);
    assert.equal((await post('deploy', {accepted:true}, origin, {PREVIEW_LIMIT:{limit:async()=>({success:false})}})).status, 429);
});

test('A missing rate limit binding fails before authorization or upload', async t => {
    const network = t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network');});
    const response = await post('deploy',{},origin,{});
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{error:'CONFIGURATION'});
    assert.equal(network.mock.callCount(),0);
});

test('OAuth trial checks the fixed target, preserves bindings and revokes temporary access', async t => {
    const accountId = 'a'.repeat(32);
    const payload = { accepted:true, clientId:'trial-client', accountId, code:'demo', verifier:'v'.repeat(43) };
    const invoke = (action, extra) => post('trial', { ...payload, action, ...extra });
    const path = 'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/workers';
    const script = path + '/scripts/nai-queue-oauth-trial';
    const ok = result => Response.json({ success:true, result });
    const missing = code => Response.json({success:false,errors:[{code}]}, {status:404});
    let settings, uploaded, grants = 0, revoked = 0, routes = 0, writes = 0;
    let failure = 10007, revokeStatus = 200, scope, denied = false;
    const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(options.redirect, 'manual');
        if (url === 'https://dash.cloudflare.com/oauth2/token') {
            const p = new URLSearchParams(options.body);
            assert.equal(p.get('redirect_uri'), origin + '/trial');
            assert.equal(p.get('code_verifier'),payload.verifier);
            if (p.get('code') === 'invalid') return new Response(null,{status:400});
            grants++;
            return Response.json({access_token:'test-only',scope});
        }
        if (url === 'https://dash.cloudflare.com/oauth2/revoke') {
            assert.equal(new URLSearchParams(options.body).get('token'),'test-only');
            revoked++;
            return new Response(null,{status:revokeStatus});
        }
        assert.equal(options.headers.Authorization, 'Bearer test-only');
        if (url === path + '/subdomain') return ok({subdomain:'demo'});
        if (url === script + '/settings') return settings ? ok(settings) : missing(failure);
        if (url === script + '/subdomain') {
            assert.equal(options.method, 'POST');
            routes++;
            return ok({enabled:true});
        }
        assert.equal(url,script);
        assert.equal(options.method,'PUT');
        if (denied) return Response.json({success:false,errors:[{message:'private-fixture'}]},{status:403});
        uploaded = JSON.parse(await options.body.get('metadata').text());
        writes++;
        return ok({});
    });
    assert.equal((await get('/trial')).headers.get('content-type'),'text/html; charset=utf-8');
    assert.equal((await invoke('delete')).status,400);
    assert.equal((await invoke('create',{accountId:'invalid'})).status,400);
    assert.equal((await post('trial',payload,'https://other.example')).status,403);
    assert.equal(requests.mock.callCount(),0);
    assert.equal((await invoke('check',{code:'invalid'})).status,502);
    assert.equal((await (await invoke('check')).json()).status,'absent');
    assert.equal((await invoke('update')).status,409);
    failure = 10090;
    assert.equal((await invoke('create')).status,502);
    assert.equal(writes,0);
    failure = 10007;
    scope = 'workers-scripts.edit';
    assert.deepEqual(await (await invoke('create')).json(), {error:'ADMIN_REQUIRED'});
    scope = 'workers-scripts.edit workers-scripts.admin';
    assert.deepEqual(await (await invoke('check')).json(), {error:'EXTRA_ADMIN'});
    assert.deepEqual(await (await invoke('update')).json(), {error:'EXTRA_ADMIN'});
    assert.equal(writes,0);
    denied = true;
    assert.deepEqual(await (await invoke('create')).json(), {error:'UPLOAD_DENIED',httpStatus:403});
    assert.equal(routes,0);
    denied = false;
    assert.equal((await (await invoke('create')).json()).status,'created');
    scope = 'workers-scripts.edit';
    assert.equal(uploaded.migrations.new_tag,'v1');
    settings = {bindings:uploaded.bindings,tags:[]};
    assert.equal((await invoke('update')).status,409);
    settings.tags = uploaded.tags;
    scope = 'workers-scripts.edit workers-scripts.admin';
    assert.equal((await invoke('create')).status,409);
    scope = 'workers-scripts.edit';
    settings.bindings.push({type:'secret_text',name:'ADMIN_TOKEN'});
    assert.equal((await (await invoke('check')).json()).status,'ready');
    revokeStatus = 500;
    const reply = await invoke('update');
    assert.deepEqual(await reply.json(), {status:'updated',revokeFailed:true,
        serviceUrl:'https://nai-queue-oauth-trial.demo.workers.dev'});
    assert.equal(uploaded.migrations,undefined);
    assert.deepEqual(uploaded.keep_bindings,['secret_text']);
    assert.equal(routes,1);
    assert.equal(writes,2);
    assert.equal(grants,revoked);
});


test('Updates require a local administrator and a direct fork, and never return the Actions token', async t => {
    const { build } = await import('esbuild');
    const bundle = await build({ entryPoints:['../src/index.ts'], loader:{'.png':'binary'}, bundle:true, format:'esm', write:false });
    const { default: queue } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const settings = { QUEUE:{}, ADMIN_TOKEN:'demo-password-for-admin', UPDATE_REPO:'demo/nai-queue', UPDATE_TOKEN:'demo-github-only' };
    const invoke = async (action, secret=settings.ADMIN_TOKEN, from=origin) => {
        const response = await queue.fetch(new Request(origin + '/admin', {
            method:'POST', headers:{'Content-Type':'application/json', Origin:from},
            body:JSON.stringify({secret, action, repo:'bad/repo', ref:'other'}),
        }),settings);
        const body = await response.json();
        assert.ok(!JSON.stringify(body).includes(settings.UPDATE_TOKEN));
        return [response.status, body];
    };
    const repo = { full_name:'demo/nai-queue', default_branch:'main', fork:true, parent:{full_name:'other/repo'} };
    const workflow = {name:'同步上游更新',path:'.github/workflows/sync-upstream.yml',state:'active'};
    const calls = [];
    let status = 204;
    t.mock.method(globalThis,'fetch',async (url,init)=>{
        calls.push({url,init});
        if (init.method !== 'POST') return Response.json(url.endsWith('.yml') ? workflow : repo);
        return new Response(null,{status});
    });
    assert.equal((await invoke('update_start','wrong'))[0],403);
    assert.equal((await invoke('update_start',settings.ADMIN_TOKEN,'https://elsewhere.example'))[0],403);
    assert.deepEqual(await invoke('update_info'),[200,{repo:settings.UPDATE_REPO,enabled:true}]);
    settings.UPDATE_REPO='Sanjs333/nai-queue';
    assert.equal((await invoke('update_start'))[0],409);
    assert.equal(calls.length,0);
    settings.UPDATE_REPO='demo/nai-queue';
    assert.deepEqual(await invoke('update_start'),[409,{error:'WRONG_FORK'}]);
    assert.equal(calls.length,1);
    repo.parent.full_name='Sanjs333/nai-queue';
    assert.deepEqual(await invoke('update_start'),[409,{error:'CHECK_WORKFLOW'}]);
    workflow.name='同步上游更新（仅快进）';
    workflow.state='disabled_fork';
    assert.deepEqual(await invoke('update_start'),[409,{error:'CHECK_GITHUB'}]);
    assert.ok(calls.every(call => call.init.method !== 'POST'));
    workflow.state='active';
    calls.length=0;
    assert.deepEqual(await invoke('update_start'),[202,{accepted:true}]);
    assert.equal(calls[0].url,'https://api.github.com/repos/demo/nai-queue');
    assert.equal(calls[1].url,calls[0].url+'/actions/workflows/sync-upstream.yml');
    assert.equal(calls[2].url,calls[1].url+'/dispatches');
    assert.equal(calls[2].init.redirect,'manual');
    assert.deepEqual(JSON.parse(calls[2].init.body),{ref:'main'});
    status=403;
    assert.deepEqual(await invoke('update_start'),[409,{error:'CHECK_GITHUB'}]);
    status=502;
    assert.deepEqual(await invoke('update_start'),[502,{error:'UNCONFIRMED'}]);
});

test('Guided install binds the secret on creation only, validates the target and preserves the queue on update', async t => {
    const id = 'a'.repeat(32);
    const account = { id, name: 'Example' };
    const base = { accepted: true, clientId: 'demo', accountId: '', code: 'fixture', verifier: 'v'.repeat(43) };
    const password = 'fixture-password-only';
    const serviceUrl = 'https://nai-queue.demo.workers.dev';
    const bindings = { ...env, OAUTH_CLIENT_ID: 'demo' };
    const invoke = async (action, extra) => {
        const res = await post('deploy', { ...base, action, ...extra }, origin, bindings);
        const data = await res.json();
        assert.doesNotMatch(JSON.stringify(data), /fixture-password|fixture-token/);
        return data;
    };
    const ok = result => Response.json({ success: true, result });
    const target = 'https://api.cloudflare.com/client/v4/accounts/' + id + '/workers';
    const script = target + '/scripts/nai-queue';
    let list = [account], settings, metadata, grants = 0, revoked = 0, uploads = 0, routes = 0;
    let scope = 'workers-scripts.edit workers-scripts.admin';
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(init.redirect, 'manual');
        if (url.endsWith('/oauth2/token')) {
            grants++;
            return Response.json({ access_token: 'fixture-token', scope });
        }
        if (url.endsWith('/oauth2/revoke')) {
            revoked++;
            return new Response(null, { status: 200 });
        }
        assert.equal(init.headers.Authorization, 'Bearer fixture-token');
        if (url.endsWith('/accounts?per_page=50')) return ok(list);
        if (url === target + '/subdomain') return ok({ subdomain: 'demo' });
        if (url === script + '/settings') return settings ? ok(settings)
            : Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });
        if (url === script + '/subdomain') {
            routes++;
            return ok({ enabled: true });
        }
        assert.equal(url, script);
        assert.equal(init.method, 'PUT');
        uploads++;
        metadata = JSON.parse(await init.body.get('metadata').text());
        const source = await init.body.get('queue.mjs').text();
        assert.ok(!source.includes(password));
        const { default: queue } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
        const env = { QUEUE: {}, ADMIN_TOKEN: password, QUEUE_DEPLOYMENT: metadata.bindings[1].text };
        const logo = await queue.fetch(new Request(serviceUrl + '/logo.png'), env);
        assert.equal(logo.status, 200);
        assert.deepEqual(Buffer.from(await logo.arrayBuffer()), await readFile('../src/logo.png'));
        const health = await (await queue.fetch(new Request(serviceUrl + '/health'), env)).json();
        assert.equal(health.mode, 'managed');
        assert.equal(health.deployment, env.QUEUE_DEPLOYMENT);
        const info = await queue.fetch(new Request(serviceUrl + '/admin', { method: 'POST',
            headers: { Origin: serviceUrl, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_info', secret: password }),
        }), env);
        assert.deepEqual(await info.json(), { oauth: true });
        return ok({});
    });
    assert.equal((await invoke('create', { password: '短'.repeat(14) })).error, 'PASSWORD');
    assert.equal((await invoke('update', { password })).error, 'INVALID');
    assert.equal((await invoke('check', { clientId: 'other' })).error, 'CLIENT');
    assert.equal(grants, 0);
    list = [account, { id: 'b'.repeat(32), name: 'Second' }];
    assert.deepEqual(await invoke('create', { password }), { error: 'CHOOSE_ACCOUNT', accounts: list });
    list = [];
    assert.equal((await invoke('create', { password })).error, 'ACCOUNTS');
    assert.equal(uploads, 0);
    const created = await invoke('create', { password, accountId: id });
    assert.equal(created.status, 'created');
    assert.equal(created.serviceUrl, serviceUrl);
    assert.equal(metadata.bindings[1].text, created.deployment);
    assert.deepEqual(metadata.bindings[2], { type: 'secret_text', name: 'ADMIN_TOKEN', text: password });
    assert.deepEqual(metadata.migrations.steps, [{ new_sqlite_classes: ['QueueDO'] }]);
    settings = { tags: metadata.tags, bindings: metadata.bindings };
    list = [account];
    assert.equal((await invoke('create', { password })).error, 'OCCUPIED');
    scope = 'workers-scripts.edit';
    assert.equal((await invoke('update', { expectedUrl: 'https://nai-queue.other.workers.dev' })).error, 'WRONG_ACCOUNT');
    settings.tags = ['unrelated'];
    assert.equal((await invoke('update')).error, 'OCCUPIED');
    settings.tags = metadata.tags;
    settings.bindings.push({ name: 'OTHER' });
    assert.equal((await invoke('update')).error, 'OCCUPIED');
    settings.bindings.pop();
    assert.deepEqual(await invoke('check'), { status: 'ready', serviceUrl, deployment: created.deployment });
    assert.equal(uploads, 1);
    const updated = await invoke('update', { expectedUrl: serviceUrl });
    assert.equal(updated.status, 'updated');
    assert.notEqual(updated.deployment, created.deployment);
    assert.equal(metadata.migrations, undefined);
    assert.deepEqual(metadata.keep_bindings, ['secret_text']);
    assert.equal(metadata.bindings.length, 2);
    assert.equal(uploads, 2);
    assert.equal(routes, 1);
    const reset = await invoke('reset', { password: 'new-fixture-password', expectedUrl: serviceUrl });
    assert.equal(reset.status, 'reset');
    assert.equal(metadata.migrations, undefined);
    assert.deepEqual(metadata.keep_bindings, ['secret_text']);
    assert.deepEqual(metadata.bindings[2], { type:'secret_text', name:'ADMIN_TOKEN', text:'new-fixture-password' });
    assert.equal(metadata.bindings[0].name, 'QUEUE');
    assert.equal(uploads, 3);
    assert.equal(routes, 1);
    assert.equal(grants, revoked);
});

test('The public logo is a PNG, guided entries stay off until enabled', async () => {
    const logo = await get('/logo.png');
    assert.equal(logo.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await logo.arrayBuffer()), await readFile('../src/logo.png'));
    for (const enabled of [true, false]) {
        const response = await site.fetch(new Request(origin), { OAUTH_CLIENT_ID: 'demo', OAUTH_PUBLIC: String(enabled) });
        assert.ok((await response.text()).includes('data-oauth="' + (enabled ? 'public' : 'private') + '"'));
    }
});


test('Admin sessions expire and changing the administrator password invalidates them', async t => {
    const { build } = await import('esbuild');
    const bundle = await build({entryPoints:['../src/index.ts'],loader:{'.png':'binary'},bundle:true,format:'esm',write:false});
    const {default:queue} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const settings={ADMIN_TOKEN:'fixture-admin-password',QUEUE:{},QUEUE_DEPLOYMENT:crypto.randomUUID()};
    const invoke=async fields=>queue.fetch(new Request(origin+'/admin',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(fields)}),settings);
    const page=await (await queue.fetch(new Request(origin+'/admin'),settings)).text();
    assert.ok(page.includes('id="forgotPassword"'));
    assert.ok(page.includes('id="remember"'));
    const login=await invoke({action:'login',secret:settings.ADMIN_TOKEN});
    assert.equal(login.status,200);
    const {session}=await login.json();
    assert.equal(typeof session,'string');
    assert.ok(!session.includes(settings.ADMIN_TOKEN));
    assert.equal((await invoke({action:'update_info',session})).status,200);
    settings.ADMIN_TOKEN='replacement-fixture-password';
    assert.equal((await invoke({action:'update_info',session})).status,403);
    settings.ADMIN_TOKEN='fixture-admin-password';
    const now=Date.now();
    t.mock.method(Date,'now',()=>now+9*60*60*1000);
    assert.equal((await invoke({action:'update_info',session})).status,403);
});


test('Queue pages serve the shared logo locally without accessing queue storage', async () => {
    const { build } = await import('esbuild');
    const bundle = await build({entryPoints:['../src/index.ts'],loader:{'.png':'binary'},bundle:true,format:'esm',write:false});
    const {default:queue} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const expected = await readFile('../src/logo.png');
    const storage = {get(){throw Error('Unexpected storage access');},idFromName(){throw Error('Unexpected storage access');}};
    for (const settings of [{},{QUEUE:storage},{QUEUE:storage,ADMIN_TOKEN:'fixture-admin-password'}]) {
        for (const path of ['/logo.png','/favicon.ico']) {
            const response = await queue.fetch(new Request(origin+path),settings);
            assert.equal(response.status,200);
            assert.equal(response.headers.get('content-type'),'image/png');
            assert.equal(response.headers.get('x-content-type-options'),'nosniff');
            assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected);
            const head = await queue.fetch(new Request(origin+path,{method:'HEAD'}),settings);
            assert.equal(head.status,200);
            assert.equal(await head.text(),'');
        }
        for (const path of ['/','/help','/status','/admin']) {
            const response = await queue.fetch(new Request(origin+path),settings);
            assert.match(response.headers.get('content-security-policy'),/img-src 'self'/);
            const html = await response.text();
            assert.match(html,/<link rel="icon"[^>]+href="\/logo.png"/);
            assert.match(html,/<link rel="apple-touch-icon" href="\/logo.png"/);
            assert.match(html,/<img src="\/logo.png" width="24" height="24" alt="">/);
            assert.doesNotMatch(html,/<img[^>]+https:/);
        }
    }
});


test('First deployment registers only a missing workers.dev address with explicit confirmation', async t => {
    const id='a'.repeat(32);
    const target='https://api.cloudflare.com/client/v4/accounts/'+id+'/workers';
    const base={accepted:true,clientId:'demo',accountId:id,code:'fixture',verifier:'v'.repeat(43),action:'create',password:'fixture-password-only',newSubdomain:'fixture-prefix'};
    const bindings={...env,OAUTH_CLIENT_ID:'demo'};
    let address, writes=0, uploads=0, grants=0, revoked=0, reads=0, scriptReads=0;
    let failure, existingWorker=false, race=false, readFailure;
    const ok=result=>Response.json({success:true,result});
    const missing=()=>Response.json({success:false,errors:[{code:10007}]},{status:404});
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        if(url.endsWith('/oauth2/token')){grants++;return Response.json({access_token:'fixture-token',scope:base.action==='create'?'workers-scripts.edit workers-scripts.admin':'workers-scripts.edit'});}
        if(url.endsWith('/oauth2/revoke')){revoked++;return new Response(null,{status:200});}
        assert.equal(init.headers.Authorization,'Bearer fixture-token');
        if(url===target+'/subdomain'){
            if(init.method==='GET'){
                reads++;
                if(readFailure)return Response.json({success:false,errors:[{code:readFailure.code}]},{status:readFailure.status});
                if(race&&reads===2)address='concurrent-prefix';
                return address?ok({subdomain:address}):missing();
            }
            assert.equal(init.method,'PUT');
            writes++;
            assert.deepEqual(JSON.parse(init.body),{subdomain:'fixture-prefix'});
            if(failure)return Response.json({success:false,errors:[{code:failure.code}]},{status:failure.status});
            address='fixture-prefix';
            return ok({subdomain:address});
        }
        if(url===target+'/scripts/nai-queue/settings'){
            scriptReads++;
            return existingWorker?ok({tags:[],bindings:[]}):missing();
        }
        if(url===target+'/scripts/nai-queue'){
            assert.equal(init.method,'PUT');uploads++;return ok({});
        }
        if(url===target+'/scripts/nai-queue/subdomain')return ok({enabled:true});
        throw Error('Unexpected request '+url);
    });
    const invoke=async extra=>{
        const response=await post('deploy',{...base,...extra},origin,bindings);
        const data=await response.json();
        assert.doesNotMatch(JSON.stringify(data),/fixture-token|fixture-password-only/);
        return data;
    };
    for(const invalid of ['', '-abc','abc-','ABC','a.b','https://example','a'.repeat(64)]){
        assert.equal((await invoke({newSubdomain:invalid})).error,'SUBDOMAIN_INVALID');
    }
    assert.equal(grants,0);
    assert.equal((await invoke({newSubdomain:undefined})).error,'SUBDOMAIN_REQUIRED');
    assert.equal(writes,0);assert.equal(uploads,0);
    base.action='update';delete base.password;delete base.newSubdomain;
    assert.equal((await invoke()).error,'SUBDOMAIN_REQUIRED');
    assert.equal((await invoke({newSubdomain:'fixture-prefix'})).error,'SUBDOMAIN_INVALID');
    base.action='reset';base.password='fixture-password-only';
    assert.equal((await invoke()).error,'SUBDOMAIN_REQUIRED');
    assert.equal(writes,0);assert.equal(uploads,0);
    base.action='create';base.newSubdomain='fixture-prefix';
    for(const status of [403,500]){
        readFailure={status,code:10000};
        assert.equal((await invoke()).error,'ACCOUNT');
        assert.equal(writes,0);assert.equal(uploads,0);
    }
    readFailure=undefined;existingWorker=true;
    assert.equal((await invoke()).error,'OCCUPIED');
    assert.equal(writes,0);assert.equal(uploads,0);
    existingWorker=false;
    failure={status:400,code:10031};
    assert.equal((await invoke()).error,'SUBDOMAIN_TAKEN');
    failure={status:403,code:10000};
    assert.equal((await invoke()).error,'SUBDOMAIN_DENIED');
    failure={status:500,code:12345};
    assert.equal((await invoke()).error,'SUBDOMAIN');
    assert.equal(uploads,0);failure=undefined;
    const previousWrites=writes;
    address='existing-prefix';
    let result=await invoke();
    assert.equal(result.status,'created');
    assert.equal(result.serviceUrl,'https://nai-queue.existing-prefix.workers.dev');
    assert.equal(writes,previousWrites);
    address=undefined;race=true;reads=0;
    result=await invoke();
    assert.equal(result.status,'created');
    assert.equal(result.serviceUrl,'https://nai-queue.concurrent-prefix.workers.dev');
    assert.equal(writes,previousWrites);
    race=false;address=undefined;
    result=await invoke();
    assert.equal(result.status,'created');
    assert.equal(result.serviceUrl,'https://nai-queue.fixture-prefix.workers.dev');
    assert.equal(writes,previousWrites+1);
    assert.equal(uploads,3);
    assert.ok(scriptReads>0);
    assert.equal(grants,revoked);
});


test('Human-readable service status preserves the JSON health API without reading queue data', async function humanStatusCheck() {
    const { build } = await import('esbuild');
    const bundle = await build({ entryPoints: ['../src/index.ts'], loader: { '.png': 'binary' }, bundle: true, format: 'esm', write: false });
    const { default: queue } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const storage = { get() { throw Error('Unexpected storage access'); }, idFromName() { throw Error('Unexpected storage access'); } };
    for (const [settings, mode, configured] of [
        [{}, 'invalid', false],
        [{ QUEUE: storage }, 'legacy', true],
        [{ QUEUE: storage, ADMIN_TOKEN: 'fixture-admin-password' }, 'managed', true],
        [{ QUEUE: storage, ADMIN_TOKEN: 'short' }, 'invalid', false],
    ]) {
        const response = await queue.fetch(new Request(origin + '/status'), settings);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /text\/html/);
        const html = await response.text();
        assert.ok(html.includes('<h1>服务状态</h1>'));
        assert.ok(html.includes('<dt>基础配置</dt><dd>' + (configured ? '已就绪' : '待修复') + '</dd>'));
        assert.ok(html.includes('<dt>服务版本</dt><dd>v1.0</dd>'));
        assert.ok(!html.includes('href="/health"'));
        assert.ok(!html.includes('fixture-admin-password'));
        const health = await queue.fetch(new Request(origin + '/health'), settings);
        assert.equal(health.status, configured ? 200 : 503);
        const data = await health.json();
        assert.equal(data.ok, configured);
        assert.equal(data.mode, mode);
        for (const path of ['/', '/help']) {
            const page = await (await queue.fetch(new Request(origin + path), settings)).text();
            assert.ok(page.includes('<a href="/status">服务状态</a>'));
            assert.ok(!page.includes('href="/health"'));
        }
    }
});


test('Invalid persisted queue is preserved and blocks new work', async function invalidQueuePreserved() {
    const { build } = await import('esbuild');
    const bundle = await build({ entryPoints: ['../src/index.ts'], loader: { '.png': 'binary' }, bundle: true, format: 'esm', write: false });
    const { QueueDO } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
    const stored = { version: 999, queue: [{ task_id: 'existing-task' }], lock_token: 'existing-lock', lock_expires: 123456789 };
    const original = structuredClone(stored);
    let startup, mutations = 0;
    const storage = {
        async get(key) { assert.equal(key, 'queue-v2'); return structuredClone(stored); },
        async delete() { mutations++; },
        async put() { mutations++; },
    };
    const queue = new QueueDO({ storage, blockConcurrencyWhile(callback) {
        startup = Promise.resolve().then(callback);
        startup.catch(() => {});
        return startup;
    } });
    await assert.rejects(startup, /Invalid persisted queue/);
    const response = await queue.fetch(new Request('https://queue.internal/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ protocol: 2, action: 'join', key_hash: 'a'.repeat(64), task_id: 'fixture-task' }),
    }));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'QUEUE_UNAVAILABLE');
    assert.equal(mutations, 0);
    assert.deepEqual(stored, original);
});
