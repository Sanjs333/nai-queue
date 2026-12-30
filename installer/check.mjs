import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
    for (const source of ['/claim.js','/navigation.js','claim-install']) assert.ok(html.includes(source), source);
    assert.equal((await get('/api/claim')).status, 405);
    assert.equal((await post('challenge', {accepted:false})).status, 400);
    assert.equal((await post('challenge', {accepted:true}, 'https://other.example')).status, 403);
    assert.equal((await post('claim', {accepted:true})).status, 400);
    assert.equal((await post('challenge', {accepted:true}, origin, {PREVIEW_LIMIT:{limit:async()=>({success:false})}})).status,429);
});

test('Worker uses manual redirects and rejects a redirected challenge without exposing its location', async t => {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.com/redirect', 307));
    const response = await post('challenge', { accepted: true });
    assert.equal(mock.mock.callCount(), 1);
    assert.equal(mock.mock.calls[0].arguments[1].redirect, 'manual');
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {error:'UPSTREAM', stage:'challenge', httpStatus:307, code:null});
});

test('Browser solver agrees with Node on a tiny fixture and rejects invalid limits', async () => {
    const messages = [];
    const self = {postMessage: m => messages.push(m)};
    new Function('self', await (await get('/compute.js')).text())(self);
    const bytes = Buffer.alloc(32, 255);
    const seed = bytes.toString('base64url');
    await self.onmessage({data:{seed,k:2,g:3}});
    const sha = x => createHash('sha256').update(x).digest();
    const a = sha(bytes), b = sha(sha(sha(a))), c = sha(sha(sha(b)));
    assert.equal(messages.at(-1).checkpoints, Buffer.concat([a,b,c]).toString('base64'));
    await self.onmessage({data:{seed,k:8000,g:8001}});
    assert.equal(messages.at(-1).error, true);
});

test('Mock Cloudflare accepts only the fixed Worker, with a closed queue until configured', async t => {
    const deadline = new Date(Date.now()+100000).toISOString();
    const claim = {url:'https://dash.cloudflare.com/claim-preview?claimToken=example',expiresAt:deadline};
    const account = {id:'a'.repeat(32),apiToken:'fixture-only',expiresAt:deadline};
    const ok = result => Response.json({success:true,result});
    let form;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        assert.equal(opts.redirect, 'manual');
        if (url.endsWith('/challenge')) return ok({seed:'a'.repeat(43), challengeToken:'demo', k:2, g:3});
        if (url.endsWith('/previews')) {
            assert.equal(JSON.parse(opts.body).acceptTermsOfService, 'yes');
            return ok({account,claim});
        }
        assert.equal(opts.headers.Authorization,'Bearer '+account.apiToken);
        if (url.endsWith('/scripts/nai-queue')) {form = opts.body;return ok({});}
        if (url.endsWith('/subdomain')) return ok({subdomain:'example'});
        throw Error('Unexpected call');
    });
    assert.equal((await post('challenge',{accepted:true})).status,200);
    const body = {accepted:true,challengeToken:'demo',checkpoints:Buffer.alloc(96).toString('base64')};
    const response = await post('claim',body);
    assert.deepEqual(await response.json(),{claimUrl:claim.url,expiresAt:deadline,serviceUrl:'https://nai-queue.example.workers.dev'});
    assert.equal(response.headers.get('cache-control'),'no-store');
    const config = JSON.parse(await form.get('metadata').text());
    assert.deepEqual(config.migrations.steps[0].new_sqlite_classes,['QueueDO']);
    assert.equal(config.bindings[0].name,'QUEUE');
    const entry = await form.get(config.main_module).text();
    const worker = await import('data:text/javascript;base64,'+Buffer.from(entry).toString('base64'));
    assert.equal(typeof worker.QueueDO,'function');
    const health = async config => (await worker.default.fetch(new Request(origin+'/health'),config)).json();
    assert.equal((await health({QUEUE:{}})).mode,'invalid');
    assert.equal((await health({QUEUE:{},ADMIN_TOKEN:'test-password-only'})).mode,'managed');
    claim.url = 'https://example.com/claim-preview?claimToken=foo';
    assert.equal((await post('claim',body)).status,502);
});

test('A missing preview address never discards a successful upload, and upload failures stay private', async t => {
    const expiresAt = new Date(Date.now()+60000).toISOString();
    const claim = {url:'https://dash.cloudflare.com/claim-preview?claimToken=example',expiresAt};
    const account = {id:'a'.repeat(32),apiToken:'fixture-only',expiresAt};
    const body = {accepted:true,challengeToken:'demo',checkpoints:Buffer.alloc(96).toString('base64')};
    const ok = result => Response.json({success:true,result});
    let upload = () => ok({});
    t.mock.method(globalThis,'fetch',async url => {
        if (url.endsWith('/previews')) return ok({account,claim});
        if (url.endsWith('/scripts/nai-queue')) return upload();
        return new Response(null,{status:403});
    });
    assert.deepEqual(await (await post('claim',body)).json(),{claimUrl:claim.url,expiresAt});
    upload = () => { throw new DOMException('fixture-only','TimeoutError'); };
    assert.deepEqual(await (await post('claim',body)).json(),{error:'TIMEOUT',stage:'upload'});
    upload = () => Response.json({success:false,errors:[{code:10021,message:account.apiToken}]},{status:400});
    assert.deepEqual(await (await post('claim',body)).json(),{error:'UPSTREAM',stage:'upload',httpStatus:400,code:10021});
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
    const bundle = await build({ entryPoints:['../src/index.ts'], bundle:true, format:'esm', write:false });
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
