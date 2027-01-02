const byId = id => document.getElementById(id);
const sessionKey = 'nai-queue.oauth';
const redirect = location.origin + '/trial';
const start = byId('start');
const review = byId('review');
const authorize = byId('authorize');
const status = byId('status');
const retryLive = byId('retryLive');
const liveCheckTimeout = 300000;
const liveCheckInterval = 3500;
const liveRequestTimeout = 4500;
const impacts = {
    check: ['确认检查', '读取测试服务的部署状态。'],
    create: ['确认创建', '在目标账户创建测试 Worker 并启用 workers.dev 地址。'],
    update: ['确认更新', '将覆盖测试服务的现有代码。'],
    reset: ['确认重设密码', '更新原服务的管理员密码，保留成员、邀请和队列数据。'],
};
const messages = {
    absent: '授权检查成功，尚未创建测试服务。', ready: '授权检查成功，已找到测试服务。',
    created: '已创建测试服务。请在该 Worker 的「设置 → 变量和机密」中添加 ADMIN_TOKEN，类型选「机密」，设置至少 15 个字符的独立管理员密码并部署。',
    updated: '已更新测试服务。',
    reset: '已重设管理员密码。',
    INVALID: '授权参数无效，请重新授权。', TOKEN: '授权失败，请核对客户端设置后重试。',
    ACCOUNT: '无法访问目标账户，请核对账户 ID 和授权范围。',
    OCCUPIED: '同名 Worker 已被占用，操作已停止。', MISSING: '请先创建测试服务。',
    ADMIN_REQUIRED: '创建需要 Workers → Admin。请在应用中将 Admin 设为可选，并在本次授权时勾选。',
    EXTRA_ADMIN: '本次授权包含多余的 Admin 权限，操作已停止。请取消勾选 Admin 后重试。',
    UPLOAD_DENIED: 'Cloudflare 拒绝上传，请核对目标账户和本次授权的权限。',
    UPLOAD: '未能确认上传结果，请先选择「仅检查状态」。',
    ROUTE: '请在 Cloudflare 检查测试服务的 workers.dev 地址和部署状态。',
    CONFIGURATION: '部署助手配置异常，请联系维护者修复后重新授权。',
    NETWORK: '部署助手暂时无法连接 Cloudflare，请稍后重新授权。',
    TIMEOUT: '部署助手等待 Cloudflare 超时，请先检查服务状态。',
    UNAVAILABLE: '部署助手暂时不可用，请稍后重试。',
    UPSTREAM: 'Cloudflare 返回异常响应，请稍后重试。',
    RATE_LIMITED: '请求过于频繁，请稍后重试。', LOOKUP: '未能读取部署状态，请核对权限后重试。',
};
const expired = '授权已失效，请重新授权。';
const storageError = '请允许浏览器使用会话存储并在同一标签页完成授权。';
let pending;
let expiry;
byId('redirect').textContent = redirect;
const operation = byId('action');
const guidedMessages = {
    created: '服务已创建。', updated: '服务已更新。', absent: '该账户尚未通过助手部署 nai-queue。',
    ready: '已找到服务。', OCCUPIED: '同名 Worker 已存在或配置已更改。未覆盖任何服务，请核对部署方式。',
    MISSING: '当前账户未找到 nai-queue，请确认使用了原账户。',
    WRONG_ACCOUNT: '该账户的服务地址与管理页不一致，已停止更新。',
    ACCOUNT: '无法读取 workers.dev 地址，请确认授权账户正确。',
    SUBDOMAIN_REQUIRED: '该账户尚未开通 workers.dev 地址。首次部署请重新授权并确认免费地址前缀；已有服务请先在 Cloudflare 核对账户。',
    SUBDOMAIN_INVALID: '地址前缀格式无效，请使用小写字母、数字和连字符，首尾须为字母或数字。',
    SUBDOMAIN: '未能确认免费地址注册结果，请先在 Cloudflare 检查 workers.dev 地址，再重新授权部署。',
    SUBDOMAIN_TAKEN: '该免费地址已被占用，请重新授权并更换地址前缀。',
    SUBDOMAIN_DENIED: 'Cloudflare 拒绝注册免费地址，请在 Workers & Pages 完成账户开通后重新授权部署。',
    ACCOUNTS: '无法自动识别账户，请填写 Cloudflare 账户 ID 后重新授权。',
    CHOOSE_ACCOUNT: '发现多个可用账户。请选择目标账户后重新授权。',
    CLIENT: '授权配置已变动，请刷新后重试。',
    PASSWORD: '密码格式不符合要求，请重新授权并设置密码。',
    ADMIN_REQUIRED: '首次部署需要勾选 Workers Admin，请重新授权。',
    ROUTE: '代码已上传，请在 Workers & Pages 中检查 nai-queue 的 workers.dev 地址是否启用。',
};
const client = document.body.dataset.client;
const servicePattern = /^https:\/\/nai-queue\.[a-z0-9-]{1,63}\.workers\.dev$/;
const account = byId('accountId');
const password = byId('password');
const repeat = byId('repeat');
const newSubdomain = byId('newSubdomain');
newSubdomain.addEventListener('input', () => newSubdomain.setCustomValidity(''));
let guided = false;
let expectedUrl;

function configure(action, url) {
    guided = true;
    expectedUrl = servicePattern.test(url) ? url : undefined;
    Object.assign(impacts, {
        create: ['确认部署', '创建 nai-queue 并启用 workers.dev 地址。若已有同名服务，部署将停止。'],
        update: ['确认更新', '替换原服务的代码，保留管理员密码、成员和队列。'],
        reset: ['确认重设密码', '更新原服务代码并重设管理员密码，保留成员、邀请和队列。'],
        check: ['确认检查', '只读取 nai-queue 的配置和上线状态。'],
    });
    Object.assign(messages, guidedMessages);
    byId('legacy').hidden = byId('setup').hidden = byId('manual').hidden = true;
    byId('intro').hidden = byId('options').hidden = byId('faq').hidden = false;
    byId('private').hidden = document.body.dataset.visibility === 'public';
    byId('advanced').append(account.parentElement);
    account.required = false;
    byId('clientId').value = client;
    byId('guide').textContent = '授权部署说明';
    byId('guide').href = '#faq';
    byId('guide').removeAttribute('target');
    byId('guide').onclick = event => {
        event.preventDefault();
        byId('faq').open = true;
        byId('faq').querySelector('summary').focus();
    };
    byId('service').textContent = '打开管理页 ↗';
    operation.options[1].textContent = '首次部署';
    operation.options[2].textContent = '更新已有服务';
    operation.options[3].textContent = '重设管理员密码';
    operation.options[3].hidden = operation.options[3].disabled = false;
    byId('buildNote').hidden = false;
    operation.value = action;
    if (expectedUrl) {
        byId('target').hidden = false;
        byId('target').textContent = '目标服务 ' + expectedUrl;
        operation.disabled = true;
    }
    showPermission();
}

function clearPassword() {
    password.value = repeat.value = byId('passwordError').textContent = '';
    password.required = repeat.required = newSubdomain.required = false;
    byId('subdomainSetup').hidden = true;
}

function chooseAccount(result) {
    const select = byId('accounts');
    select.replaceChildren(new Option('请选择账户', ''));
    for (const item of result.accounts) {
        if (!/^[a-f0-9]{32}$/.test(item.id)) continue;
        select.add(new Option(item.name + ' · ' + item.id.slice(-6), item.id));
    }
    byId('choices').hidden = false;
    select.required = true;
    select.onchange = () => { account.value = select.value; };
    byId('options').hidden = true;
}

async function verifyLive(result, key) {
    if (!/^[a-f0-9-]{36}$/.test(result.deployment || '')) throw Error('INVALID_RESPONSE');
    start.hidden = true;
    byId('service').hidden = byId('workers').hidden = retryLive.hidden = true;
    byId('connectionHint').hidden = key !== 'created';
    status.dataset.tone = '';
    status.textContent = messages[key] + '正在检查 HTTPS 访问，请保持页面打开…';
    const deadline = Date.now() + liveCheckTimeout;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(result.serviceUrl + '/health', {
                redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
                signal: AbortSignal.timeout(Math.min(liveRequestTimeout, Math.max(1, deadline - Date.now()))),
            });
            const live = await response.json();
            if (response.ok && live.ok === true && live.mode === 'managed' &&
                live.deployment === result.deployment &&
                /^\d+\.\d+(?:\.\d+)?$/.test(live.version)) {
                byId('connectionHint').hidden = true;
                finish(messages[key] + '已确认 v' + live.version + ' 上线，HTTPS 访问正常，可以登录管理页。', 'success');
                byId('service').hidden = false;
                return;
            }
        } catch {
            // Retry while the address and HTTPS endpoint become available.
        }
        const remaining = deadline - Date.now();
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.min(liveCheckInterval, remaining)));
    }
    byId('workers').hidden = false;
    finish(messages[key] + '当前浏览器暂未确认 HTTPS 访问，请稍后重新检查连接。');
    byId('service').hidden = retryLive.hidden = false;
    retryLive.onclick = () => verifyLive(result, key);
}

function showPermission() {
    if (guided) {
        byId('summary').textContent = {
            create: '授权后设置管理员密码，创建自己的排队服务。已有车队请选择更新。',
            update: '使用原账户更新通过本助手部署的 nai-queue。保留密码、成员和队列。',
            check: '查看通过本助手部署的 nai-queue 是否已上线。',
            reset: '使用原账户重设授权助手部署的 nai-queue 管理员密码，保留成员、邀请和队列。',
        }[operation.value];
        authorize.textContent = '登录 Cloudflare 并授权 ↗';
    }
    byId('permission').textContent = operation.value === 'create'
        ? '创建需勾选 Workers Admin，允许创建、修改和删除所选账户下的全部 Worker。'
        : '本次请求 Workers Edit，可读写所选账户下的全部 Worker。请勿勾选 Admin。';
}
operation.addEventListener('change', showPermission);
showPermission();
operation.options[3].hidden = true;
operation.options[3].disabled = true;

function encode(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

start.onsubmit = async event => {
    event.preventDefault();
    if (authorize.disabled) return;
    authorize.disabled = true;
    byId('service').hidden = byId('workers').hidden = retryLive.hidden = byId('connectionHint').hidden = true;
    retryLive.onclick = null;
    status.dataset.tone = '';
    status.textContent = '正在前往 Cloudflare…';
    try {
        const state = encode(crypto.getRandomValues(new Uint8Array(32)));
        const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
        const clientId = guided ? client : byId('clientId').value;
        const action = operation.value;
        const scope = action === 'create' ? 'workers-scripts.edit workers-scripts.admin' : 'workers-scripts.edit';
        const params = new URLSearchParams({
            response_type: 'code', client_id: clientId, redirect_uri: redirect, state,
            scope, code_challenge_method: 'S256',
            code_challenge: encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))),
        });
        sessionStorage.setItem(sessionKey, JSON.stringify({
            state, verifier, clientId, accountId: account.value.toLowerCase(), guided, expectedUrl,
            action, expiresAt: Date.now() + 600000,
        }));
        location.assign('https://dash.cloudflare.com/oauth2/auth?' + params);
    } catch {
        authorize.disabled = false;
        status.textContent = storageError;
    }
};

function finish(message, tone = '') {
    clearPassword();
    status.dataset.tone = tone;
    clearTimeout(expiry);
    pending = null;
    review.hidden = true;
    start.hidden = false;
    authorize.disabled = false;
    operation.value = expectedUrl ? (operation.value === 'reset' ? 'reset' : 'update') : 'check';
    showPermission();
    status.textContent = message;
}

// Only display known OAuth errors. The provider's description may contain private details.
const authorizationErrors = {
    invalid_scope: '请求的权限无效（invalid_scope）。请核对应用是否已选择 Workers → Edit。',
    access_denied: '授权被拒绝（access_denied）。请核对账户和应用访问权限。',
    invalid_request: '授权请求无效（invalid_request）。请核对回调地址和应用配置。',
    unauthorized_client: '应用不支持此授权方式（unauthorized_client）。请核对授权类型。',
    invalid_client: '应用验证失败（invalid_client）。请核对客户端 ID。',
    unsupported_response_type: '响应类型不受支持（unsupported_response_type）。请在应用中选择 code。',
    server_error: 'Cloudflare 授权服务出错（server_error）。请稍后重试。',
    temporarily_unavailable: 'Cloudflare 授权服务暂不可用（temporarily_unavailable）。请稍后重试。',
};

function callback() {
    const params = new URLSearchParams(location.search);
    history.replaceState(null, '', '/trial');
    let session;
    try {
        const raw = sessionStorage.getItem(sessionKey);
        sessionStorage.removeItem(sessionKey);
        session = JSON.parse(raw);
    } catch {
        return finish(storageError);
    }
    if (!session?.state || params.getAll('state').length !== 1 || params.get('state') !== session.state ||
        !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now() ||
        !Object.hasOwn(impacts, session.action)) return finish(expired);
    const { action, accountId, clientId, verifier, expiresAt } = session;
    if (session.guided) {
        if (!client || client !== clientId) return finish(expired);
        configure(action, session.expectedUrl);
    }
    byId('clientId').value = clientId;
    byId('accountId').value = accountId;
    if (params.has('error')) {
        const error = params.get('error');
        if (error === 'invalid_scope' && action === 'create') {
            return finish('权限配置无效（invalid_scope）。请保留 Workers → Edit，并将 Workers → Admin 设为可选。');
        }
        return finish(Object.hasOwn(authorizationErrors, error)
            ? authorizationErrors[error] : 'Cloudflare 返回了未知授权错误。请核对应用配置。');
    }
    if (params.getAll('code').length !== 1 || !params.get('code')) return finish(expired);
    pending = { action, accountId, clientId, verifier, code: params.get('code'), expiresAt };
    expiry = setTimeout(() => finish(expired), expiresAt - Date.now());
    start.hidden = true;
    review.hidden = false;
    byId('operation').textContent = byId('action').querySelector('[value="' + action + '"]').textContent;
    byId('account').textContent = accountId || '自动识别，发现多个账户时会请你选择';
    if (accountId && guided) byId('options').open = true;
    if (guided && (action === 'create' || action === 'reset')) {
        byId('credentials').hidden = false;
        password.required = repeat.required = true;
    }
    if (guided && action === 'create') {
        byId('subdomainSetup').hidden = false;
        newSubdomain.required = true;
        if (!newSubdomain.value) newSubdomain.value = 'nq-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12);
    }
    if (expectedUrl) byId('account').textContent += ' · ' + expectedUrl;
    [byId('confirm').textContent, byId('impact').textContent] = impacts[action];
}

byId('cancel').onclick = () => finish('已取消操作。');
review.onsubmit = async event => {
    event.preventDefault();
    if (!pending || pending.expiresAt <= Date.now()) return finish(expired);
    const { expiresAt, ...payload } = pending;
    if (guided && pending.action === 'create') {
        newSubdomain.setCustomValidity(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(newSubdomain.value)
            ? '' : messages.SUBDOMAIN_INVALID);
        if (!newSubdomain.reportValidity()) return;
        payload.newSubdomain = newSubdomain.value;
    }
    if (guided && (pending.action === 'create' || pending.action === 'reset')) {
        if (password.value !== password.value.trim() || Array.from(password.value).length < 15 ||
            /[\x00-\x1f\x7f]/.test(password.value)) {
            byId('passwordError').textContent = '请使用至少 15 个字符，首尾不留空格，且不含控制字符。';
            return password.focus();
        }
        if (password.value !== repeat.value) {
            byId('passwordError').textContent = '两次输入的密码不一致。';
            return repeat.focus();
        }
        payload.password = password.value;
        clearPassword();
    }
    if (expectedUrl) payload.expectedUrl = expectedUrl;
    pending = null;
    clearTimeout(expiry);
    review.hidden = true;
    status.textContent = '正在处理，请保持页面打开…';
    try {
        const response = await fetch(guided ? '/api/deploy' : '/api/trial', {
            method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
            cache: 'no-store', headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(90000), body: JSON.stringify({ accepted: true, ...payload }),
        });
        const result = await response.json().catch(() => { throw Error('INVALID_RESPONSE'); });
        byId('revoke').hidden = !result.revokeFailed;
        const key = result.error || (response.ok && result.status);
        if (!Object.hasOwn(messages, key)) throw Error('INVALID_RESPONSE');
        if (guided && key === 'CHOOSE_ACCOUNT') chooseAccount(result);
        if (guided && key === 'ACCOUNTS') {
            byId('options').open = true;
            account.required = true;
        }
        if (guided && ['ACCOUNT', 'UPLOAD', 'ROUTE', 'OCCUPIED', 'SUBDOMAIN', 'SUBDOMAIN_DENIED', 'SUBDOMAIN_REQUIRED'].includes(key)) byId('workers').hidden = false;
        if (guided && response.ok && !result.error && key !== 'absent') {
            if (!servicePattern.test(result.serviceUrl) || (expectedUrl && expectedUrl !== result.serviceUrl)) throw Error('INVALID_RESPONSE');
            byId('service').href = result.serviceUrl + '/admin';
            await verifyLive(result, key);
            return;
        }
        if (response.ok && !result.error && key !== 'absent' &&
            /^https:\/\/nai-queue-oauth-trial\.[a-z0-9-]+\.workers\.dev\/?$/.test(result.serviceUrl)) {
            byId('service').href = result.serviceUrl;
            byId('service').hidden = false;
        }
        const details = [];
        if (Number.isInteger(result.httpStatus)) details.push('HTTP ' + result.httpStatus);
        if (Number.isInteger(result.code)) details.push(result.code);
        finish(messages[key] + (details.length ? '（' + details.join(' / ') + '）' : ''), result.error ? 'error' : '');
        if (guided && ['CHOOSE_ACCOUNT', 'ACCOUNTS', 'ADMIN_REQUIRED', 'EXTRA_ADMIN', 'TOKEN', 'PASSWORD', 'SUBDOMAIN_INVALID', 'SUBDOMAIN_TAKEN', 'SUBDOMAIN_REQUIRED', 'SUBDOMAIN_DENIED'].includes(key)) {
            operation.value = payload.action;
            showPermission();
        }
    } catch (error) {
        byId('revoke').hidden = false;
        finish(error.message === 'INVALID_RESPONSE'
            ? '部署助手返回了无法识别的结果，请先选择「仅检查状态」。'
            : error.name === 'TimeoutError'
                ? '等待部署结果超时，请先选择「仅检查状态」。'
                : '无法连接部署助手，请恢复网络后选择「仅检查状态」。', 'error');
    }
};

window.addEventListener('pagehide', () => {
    if (pending) finish(expired);
});
window.addEventListener('pageshow', event => {
    if (event.persisted && !start.hidden) finish('');
});
window.addEventListener('hashchange', () => {
    if (!start.hidden && !authorize.disabled) location.reload();
});
if (location.search) {
    callback();
    if (client && !guided && !pending && !byId('clientId').value) configure('check');
}
else {
    const hash = location.hash;
    if (hash.startsWith('#update=') || hash.startsWith('#reset=')) {
        const action = hash.startsWith('#reset=') ? 'reset' : 'update';
        const url = new URLSearchParams(hash.slice(1)).get(action);
        if (client && servicePattern.test(url)) configure(action, url);
        else status.textContent = '服务地址无效，请从原服务的管理页重试。';
    } else if (client && hash !== '#test') {
        configure(hash === '#install' ? 'create' : hash === '#update' ? 'update' : 'check');
    }
    authorize.disabled = Boolean(status.textContent);
}
