const name = 'nai-queue-oauth-trial';
const tag = 'nai-queue-oauth-trial-v1';
const issue = (error, status) => ({ status, body: { error } });

function oauth(endpoint, fields) {
    return fetch('https://dash.cloudflare.com/oauth2/' + endpoint, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
    });
}

function isTrial(settings) {
    const { bindings, tags } = settings;
    if (!Array.isArray(tags) || tags.length !== 1 || tags[0] !== tag || !Array.isArray(bindings)) return false;
    const queue = b => b.type === 'durable_object_namespace' && b.name === 'QUEUE' &&
        b.class_name === 'QueueDO' && (!b.script_name || b.script_name === name) && !b.environment;
    return bindings.filter(queue).length === 1 && bindings.every(b =>
        queue(b) || (b.type === 'secret_text' && b.name === 'ADMIN_TOKEN'));
}

// Only a one-time PKCE code is accepted. The target, script and bindings are fixed here.
export async function runTrial({ clientId, accountId, code, verifier, action }, origin, cloudflare, queueUpload) {
    if (![clientId, accountId, code, verifier].every(s => typeof s === 'string') ||
        !/^[a-f0-9]{32}$/.test(accountId) || !/^[\w.-]{1,128}$/.test(clientId) ||
        !/^[\w.~-]{43,128}$/.test(verifier) || !/^[!-~]{1,4096}$/.test(code) ||
        !['check', 'create', 'update'].includes(action)) return issue('INVALID', 400);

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
        const request = (path, method = 'GET', body) =>
            cloudflare('/accounts/' + accountId + '/workers' + path, method, body, token);
        const script = '/scripts/' + name;
        stage = 'ACCOUNT';
        const { subdomain } = await request('/subdomain');
        if (typeof subdomain !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain)) throw Error(stage);
        const serviceUrl = 'https://' + name + '.' + subdomain + '.workers.dev';

        stage = 'LOOKUP';
        let settings;
        try {
            settings = await request(script + '/settings');
        } catch (error) {
            // Only Cloudflare's Worker-not-found response permits a new upload.
            if (error.httpStatus !== 404 || error.code !== 10007) throw error;
        }
        if (settings && (!isTrial(settings) || action === 'create')) {
            result = issue('OCCUPIED', 409);
        } else if (!settings && action === 'update') {
            result = issue('MISSING', 409);
        } else if (action === 'check') {
            result = { status: 200, body: { status: settings ? 'ready' : 'absent', serviceUrl } };
        } else {
            stage = 'UPLOAD';
            await request(script, 'PUT', queueUpload(tag, action === 'update'));
            if (action === 'create') {
                stage = 'ROUTE';
                await request(script + '/subdomain', 'POST', { enabled: true, previews_enabled: false });
            }
            result = { status: 200, body: { status: action === 'create' ? 'created' : 'updated', serviceUrl } };
        }
    } catch (error) {
        result = error.message === 'LIMIT' ? issue('RATE_LIMITED', 429) : issue(stage, 502);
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
