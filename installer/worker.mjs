import { runTrial } from './trial.mjs';
const files = SITE_FILES;
const api = 'https://api.cloudflare.com/client/v4';
const previews = '/provisioning/previews';
const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const json = (value, status = 200) => Response.json(value, { status, headers });
const fail = (error, status) => json({ error }, status);

async function cloudflare(path, method, body, token) {
    const multipart = body instanceof FormData;
    const stage = path.endsWith('/challenge') ? 'challenge' : path === previews ? 'account'
        : path.endsWith('/subdomain') ? 'subdomain' : 'upload';
    const response = await fetch(api + path, {
        // Workers only supports manual or follow. Reject redirects before reading the body.
        method, redirect: 'manual', signal: AbortSignal.timeout(stage === 'account' || stage === 'upload' ? 30000 : 15000),
        headers: {
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
            ...(!multipart && body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: multipart ? body : JSON.stringify(body),
    }).catch(error => { throw Object.assign(Error('FETCH'), { stage, name: error.name }); });
    if (response.status === 429) throw Error('LIMIT');
    const data = response.status >= 300 && response.status < 400 ? null : await response.json().catch(() => null);
    if (!response.ok || data?.success !== true || !data.result) {
        const code = data?.errors?.[0]?.code;
        throw Object.assign(Error('UPSTREAM'), { stage, httpStatus: response.status, code: Number.isInteger(code) ? code : null });
    }
    return data.result;
}

function queueUpload(trialTag, update = false) {
    const metadata = {
        main_module: 'queue.mjs', compatibility_date: COMPATIBILITY_DATE,
        bindings: [{ type: 'durable_object_namespace', name: 'QUEUE', class_name: 'QueueDO' }],
    };
    if (trialTag) metadata.tags = [trialTag];
    if (update) metadata.keep_bindings = ['secret_text'];
    else metadata.migrations = { new_tag: 'v1', steps: [{ new_sqlite_classes: ['QueueDO'] }] };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
    form.append('queue.mjs', new Blob([QUEUE_SOURCE], { type: 'application/javascript+module' }), 'queue.mjs');
    return form;
}

async function createQueue({ challengeToken, checkpoints }) {
    if (typeof challengeToken !== 'string' || !challengeToken || challengeToken.length > 8192 ||
        typeof checkpoints !== 'string' || checkpoints.length < 88 || checkpoints.length > 1024044 ||
        checkpoints.length % 4 || /[^A-Za-z0-9+/=]/.test(checkpoints)) return fail('INVALID', 400);
    const { account, claim } = await cloudflare(previews, 'POST', {
        challengeToken, solution: { checkpoints }, acceptTermsOfService: 'yes',
        termsOfService: 'https://www.cloudflare.com/terms/', privacyPolicy: 'https://www.cloudflare.com/privacypolicy/',
    });
    const end = Math.min(Date.parse(account.expiresAt), Date.parse(claim.expiresAt));
    const url = new URL(claim.url);
    if (!/^[a-f0-9]{32}$/i.test(account.id) || !account.apiToken || !(end > Date.now()) ||
        url.origin !== 'https://dash.cloudflare.com' || url.pathname !== '/claim-preview' ||
        url.username || url.password || !url.searchParams.get('claimToken')) throw Error('UPSTREAM');

    // Never accept a script, account, URL, binding or credential from the browser.
    const path = '/accounts/' + account.id + '/workers';
    await cloudflare(path + '/scripts/nai-queue', 'PUT', queueUpload(), account.apiToken);
    // A preview address is optional. A lookup failure must not discard a valid claim.
    const { subdomain } = await cloudflare(path + '/subdomain', 'GET', undefined, account.apiToken).catch(() => ({}));
    if (end <= Date.now()) return fail('EXPIRED', 410);
    const serviceUrl = typeof subdomain === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain)
        ? 'https://nai-queue.' + subdomain + '.workers.dev' : undefined;
    return json({ claimUrl: url.href, serviceUrl, expiresAt: new Date(end).toISOString() });
}

async function provision(request, env, url) {
    if (request.method !== 'POST') return fail('METHOD', 405);
    if (request.headers.get('Origin') !== url.origin || url.search ||
        request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return fail('ORIGIN', 403);
    if (!(await env.PREVIEW_LIMIT.limit({ key: url.pathname })).success) return fail('RATE_LIMITED', 429);
    const challenge = url.pathname === '/api/challenge';
    const trial = url.pathname === '/api/trial';
    const max = challenge ? 100 : trial ? 8192 : 1048576;
    if (!request.body || Number(request.headers.get('Content-Length')) > max) return fail('SIZE', 413);
    let size = 0, text = '';
    const decoder = new TextDecoder();
    for await (const chunk of request.body) {
        size += chunk.length;
        if (size > max) return fail('SIZE', 413);
        text += decoder.decode(chunk, { stream: true });
    }
    let data;
    try { data = JSON.parse(text + decoder.decode()); } catch { return fail('INVALID', 400); }
    if (data?.accepted !== true) return fail('CONSENT_REQUIRED', 400);
    if (trial) {
        const { body, status } = await runTrial(data, url.origin, cloudflare, queueUpload);
        return json(body, status);
    }
    if (!challenge) return createQueue(data);
    const { challengeToken, seed, k, g } = await cloudflare(previews + '/challenge', 'POST', {});
    if (!Number.isSafeInteger(k) || !Number.isSafeInteger(g) || k < 1 || g < 1 || k > 24000 ||
        k * g > 64000000 || !/^[\w-]{43}=?$/.test(seed) || typeof challengeToken !== 'string' ||
        !challengeToken || challengeToken.length > 8192) throw Error('UPSTREAM');
    return json({ challengeToken, seed, k, g });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;
        if (path === '/api/challenge' || path === '/api/claim' || path === '/api/trial') {
            try { return await provision(request, env, url); }
            catch (error) {
                if (error.message === 'LIMIT') return fail('RATE_LIMITED', 429);
                const stage = error.stage || (path === '/api/challenge' ? 'challenge' : 'account');
                const reason = error.name === 'TimeoutError' ? 'TIMEOUT' : error.name === 'TypeError' ? 'NETWORK'
                    : error.httpStatus ? 'UPSTREAM' : 'UNAVAILABLE';
                const denied = stage === 'account' && error.httpStatus === 403;
                return json({ error: denied ? 'PROVISIONING_DENIED' : reason, stage, httpStatus: error.httpStatus,
                    code: error.code }, denied ? 403 : 502);
            }
        }
        if (!['GET', 'HEAD'].includes(request.method)) return fail('METHOD', 405);
        if (path === '/api/version') {
            return new Response(request.method === 'HEAD' ? null : JSON.stringify(RELEASE), { headers: {
                ...headers, 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'public, max-age=300',
            } });
        }
        if (!Object.hasOwn(files, path)) return fail('NOT_FOUND', 404);
        return new Response(request.method === 'HEAD' ? null : files[path], { headers: {
            ...headers, 'Content-Type': path === '/' || path === '/trial' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
            ...(path.startsWith('/trial') ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
        } });
    },
};
