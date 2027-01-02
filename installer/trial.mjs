import { ADMIN_TOKEN_MIN_LENGTH } from '../src/public.ts';

const accountPattern = /^[a-f0-9]{32}$/;
const subdomainPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const servicePattern = /^https:\/\/nai-queue\.[a-z0-9-]{1,63}\.workers\.dev$/;
const issue = (error, status) => ({ status, body: { error } });

function oauth(endpoint, fields) {
    return fetch('https://dash.cloudflare.com/oauth2/' + endpoint, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
    });
}

function matchesService(settings, name, tag, guided) {
    const { bindings, tags } = settings;
    if (!Array.isArray(tags) || tags.length !== 1 || tags[0] !== tag || !Array.isArray(bindings)) return false;
    const queue = b => b.type === 'durable_object_namespace' && b.name === 'QUEUE' &&
        b.class_name === 'QueueDO' && (!b.script_name || b.script_name === name) && !b.environment;
    const secret = b => b.type === 'secret_text' && b.name === 'ADMIN_TOKEN';
    const release = b => b.type === 'plain_text' && b.name === 'QUEUE_DEPLOYMENT' &&
        typeof b.text === 'string' && /^[a-f0-9-]{36}$/.test(b.text);
    if (guided) return bindings.length === 3 && bindings.some(queue) && bindings.some(secret) && bindings.some(release);
    return bindings.filter(queue).length === 1 && bindings.every(b =>
        queue(b) || secret(b));
}

// Only a one-time PKCE code is accepted. The target, script and bindings are fixed here.
export async function runTrial(data, origin, cloudflare, queueUpload, guided = false) {
    const { clientId, code, verifier, action, password, expectedUrl, newSubdomain } = data;
    let { accountId } = data;
    const name = guided ? 'nai-queue' : 'nai-queue-oauth-trial';
    const tag = guided ? 'nai-queue-installer-v1' : 'nai-queue-oauth-trial-v1';
    if (action === 'reset' && !guided) return issue('INVALID', 400);
    if (guided && (action === 'create' || action === 'reset')) {
        if (typeof password !== 'string' || password !== password.trim() || password.length > 256 ||
            /[\x00-\x1f\x7f]/.test(password) || Array.from(password).length < ADMIN_TOKEN_MIN_LENGTH) {
            return issue('PASSWORD', 400);
        }
    } else if (password !== undefined) return issue('INVALID', 400);
    if (expectedUrl !== undefined && (!guided || !['update', 'reset'].includes(action) ||
        typeof expectedUrl !== 'string' || !servicePattern.test(expectedUrl))) return issue('INVALID', 400);
    if (![clientId, accountId, code, verifier].every(s => typeof s === 'string') ||
        (!(guided && accountId === '') && !accountPattern.test(accountId)) || !/^[\w.-]{1,128}$/.test(clientId) ||
        !/^[\w.~-]{43,128}$/.test(verifier) || !/^[!-~]{1,4096}$/.test(code) ||
        !['check', 'create', 'update', 'reset'].includes(action)) return issue('INVALID', 400);

    if (newSubdomain !== undefined && (!guided || action !== 'create' ||
        typeof newSubdomain !== 'string' || !subdomainPattern.test(newSubdomain))) return issue('SUBDOMAIN_INVALID', 400);

    let token, stage = 'TOKEN';
    let result;
    try {
        const response = await oauth('token', {
            grant_type: 'authorization_code', client_id: clientId, redirect_uri: origin + '/trial',
            code, code_verifier: verifier,
        });
        if (response.status === 429) return issue('RATE_LIMITED', 429);
        if (!response.ok) return issue('TOKEN', 502);
        const grant = await response.json();
        if (typeof grant?.access_token !== 'string' || !grant.access_token) return issue('TOKEN', 502);
        token = grant.access_token;
        // OAuth may omit scope when the grant matches the request.
        if (typeof grant.scope === 'string') {
            const admin = grant.scope.split(/\s+/).includes('workers-scripts.admin');
            if (action === 'create' && !admin) {
                result = issue('ADMIN_REQUIRED', 403);
                return result;
            }
            if (action !== 'create' && admin) {
                result = issue('EXTRA_ADMIN', 403);
                return result;
            }
        }
        if (!accountId) {
            stage = 'ACCOUNTS';
            const list = await cloudflare('/accounts?per_page=50', 'GET', undefined, token);
            if (!Array.isArray(list) || !list.length || list.some(a => !accountPattern.test(a.id))) throw Error(stage);
            if (list.length !== 1) {
                result = issue('CHOOSE_ACCOUNT', 409);
                result.body.accounts = list.map(a => ({ id: a.id, name: String(a.name || '').slice(0, 120) }));
                return result;
            }
            accountId = list[0].id;
        }
        const request = (path, method = 'GET', body) =>
            cloudflare('/accounts/' + accountId + '/workers' + path, method, body, token);
        const script = '/scripts/' + name;
        stage = 'ACCOUNT';
        let subdomain;
        try {
            ({ subdomain } = await request('/subdomain'));
        } catch (error) {
            if (!guided || error.httpStatus !== 404 || error.code !== 10007) throw error;
            if (action !== 'create' || !newSubdomain) {
                result = issue('SUBDOMAIN_REQUIRED', 409);
                return result;
            }
            // An existing Worker may use a custom domain without workers.dev.
            try {
                await request(script + '/settings');
                result = issue('OCCUPIED', 409);
                return result;
            } catch (existing) {
                if (existing.httpStatus !== 404 || existing.code !== 10007) throw existing;
            }
            stage = 'SUBDOMAIN';
            // Recheck before registration to preserve an address created in another tab.
            try {
                ({ subdomain } = await request('/subdomain'));
            } catch (latest) {
                if (latest.httpStatus !== 404 || latest.code !== 10007) throw latest;
                ({ subdomain } = await request('/subdomain', 'PUT', { subdomain: newSubdomain }));
            }
        }
        if (typeof subdomain !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain)) throw Error(stage);
        const serviceUrl = 'https://' + name + '.' + subdomain + '.workers.dev';

        if (expectedUrl && expectedUrl !== serviceUrl) {
            result = issue('WRONG_ACCOUNT', 409);
            return result;
        }
        stage = 'LOOKUP';
        let settings;
        try {
            settings = await request(script + '/settings');
        } catch (error) {
            // Only Cloudflare's Worker-not-found response permits a new upload.
            if (error.httpStatus !== 404 || error.code !== 10007) throw error;
        }
        if (settings && (!matchesService(settings, name, tag, guided) || action === 'create')) {
            result = issue('OCCUPIED', 409);
        } else if (!settings && ['update', 'reset'].includes(action)) {
            result = issue('MISSING', 409);
        } else if (action === 'check') {
            const deployment = guided && settings ? settings.bindings.find(b => b.name === 'QUEUE_DEPLOYMENT').text : undefined;
            result = { status: 200, body: { status: settings ? 'ready' : 'absent', serviceUrl, deployment } };
        } else {
            stage = 'UPLOAD';
            const deployment = guided ? crypto.randomUUID() : undefined;
            await request(script, 'PUT', queueUpload(tag, ['update', 'reset'].includes(action), deployment, password));
            if (action === 'create') {
                stage = 'ROUTE';
                const route = await request(script + '/subdomain', 'POST', { enabled: true, previews_enabled: false });
                if (route.enabled === false) throw Error(stage);
            }
            result = { status: 200, body: { status: action === 'create' ? 'created' : action === 'reset' ? 'reset' : 'updated', serviceUrl, deployment } };
        }
    } catch (error) {
        result = error.message === 'LIMIT' ? issue('RATE_LIMITED', 429) : issue(stage, 502);
        if (stage === 'SUBDOMAIN' && error.code === 10031) result = issue('SUBDOMAIN_TAKEN', 409);
        if (stage === 'SUBDOMAIN' && error.httpStatus === 403) result = issue('SUBDOMAIN_DENIED', 403);
        if (stage === 'UPLOAD' && error.httpStatus === 403) result = issue('UPLOAD_DENIED', 403);
        if (Number.isInteger(error.httpStatus)) result.body.httpStatus = error.httpStatus;
        if (Number.isInteger(error.code)) result.body.code = error.code;
    } finally {
        if (token) {
            const revoked = await oauth('revoke', {
                client_id: clientId, token, token_type_hint: 'access_token',
            }).then(response => response.ok, () => false);
            if (!revoked) result.body.revokeFailed = true;
        }
    }
    return result;
}
