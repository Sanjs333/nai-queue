import { runTrial } from './trial.mjs';
const files = SITE_FILES;
const api = 'https://api.cloudflare.com/client/v4';
const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const json = (value, status = 200) => Response.json(value, { status, headers });
const fail = (error, status) => json({ error }, status);

async function cloudflare(path, method, body, token) {
    const multipart = body instanceof FormData;
    const stage = path.endsWith('/subdomain') ? 'subdomain' : 'upload';
    const response = await fetch(api + path, {
        // Workers only supports manual or follow. Reject redirects before reading the body.
        method, redirect: 'manual', signal: AbortSignal.timeout(stage === 'upload' ? 30000 : 15000),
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

function queueUpload(trialTag, update = false, deployment, password) {
    const metadata = {
        main_module: 'queue.mjs', compatibility_date: COMPATIBILITY_DATE,
        bindings: [{ type: 'durable_object_namespace', name: 'QUEUE', class_name: 'QueueDO' }],
    };
    if (trialTag) metadata.tags = [trialTag];
    if (deployment) metadata.bindings.push({ type: 'plain_text', name: 'QUEUE_DEPLOYMENT', text: deployment });
    if (password) metadata.bindings.push({ type: 'secret_text', name: 'ADMIN_TOKEN', text: password });
    if (update) metadata.keep_bindings = ['secret_text'];
    else metadata.migrations = { new_tag: 'v1', steps: [{ new_sqlite_classes: ['QueueDO'] }] };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
    form.append('queue.mjs', new Blob([QUEUE_SOURCE], { type: 'application/javascript+module' }), 'queue.mjs');
    return form;
}

async function provision(request, env, url) {
    if (request.method !== 'POST') return fail('METHOD', 405);
    if (request.headers.get('Origin') !== url.origin || url.search ||
        request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return fail('ORIGIN', 403);
    if (typeof env.PREVIEW_LIMIT?.limit !== 'function') return fail('CONFIGURATION', 503);
    if (!(await env.PREVIEW_LIMIT.limit({ key: url.pathname })).success) return fail('RATE_LIMITED', 429);
    const guided = url.pathname === '/api/deploy';
    const max = 8192;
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
    if (guided && (!env.OAUTH_CLIENT_ID || data.clientId !== env.OAUTH_CLIENT_ID)) return fail('CLIENT', 400);
    const { body, status } = await runTrial(data, url.origin, cloudflare, queueUpload, guided);
    return json(body, status);
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;
        if (path === '/api/trial' || path === '/api/deploy') {
            try { return await provision(request, env, url); }
            catch (error) {
                if (error.message === 'LIMIT') return fail('RATE_LIMITED', 429);
                const stage = error.stage || 'account';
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
        if (path === '/logo.png') {
            const bytes = Uint8Array.from(atob(files[path]), c => c.charCodeAt(0));
            return new Response(request.method === 'HEAD' ? null : bytes, { headers: {
                ...headers, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600',
            } });
        }
        let body = files[path];
        const client = /^[\w.-]{1,128}$/.test(env.OAUTH_CLIENT_ID || '') ? env.OAUTH_CLIENT_ID : '';
        if (path === '/trial') body = body.replace('@@CLIENT@@', client).replaceAll('@@VERSION@@', RELEASE.version);
        if (path === '/' || path === '/trial') body = body.replaceAll('@@VISIBILITY@@',
            client && env.OAUTH_PUBLIC === 'true' ? 'public' : 'private');
        return new Response(request.method === 'HEAD' ? null : body, { headers: {
            ...headers, 'Content-Type': path === '/' || path === '/trial' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
            ...(path.startsWith('/trial') ? {
                'X-Robots-Tag': 'noindex, nofollow',
                'Content-Security-Policy': headers['Content-Security-Policy'].replace("connect-src 'self'", "connect-src 'self' https://*.workers.dev"),
            } : {}),
        } });
    },
};
