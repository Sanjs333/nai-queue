const byId = id => document.getElementById(id);
const sessionKey = 'nai-queue.oauth';
const redirect = location.origin + '/trial';
const start = byId('start');
const review = byId('review');
const authorize = byId('authorize');
const status = byId('status');
const impacts = {
    check: ['确认检查', '读取测试服务的部署状态。'],
    create: ['确认创建', '在目标账户创建测试 Worker 并启用 workers.dev 地址。'],
    update: ['确认更新', '将覆盖测试服务的现有代码。'],
};
const messages = {
    absent: '授权检查成功，尚未创建测试服务。', ready: '授权检查成功，已找到测试服务。',
    created: '已创建测试服务。请在该 Worker 的「设置 → 变量和机密」中添加 ADMIN_TOKEN，类型选「机密」，设置至少 15 个字符的独立管理员密码并部署。',
    updated: '已更新测试服务。',
    INVALID: '授权参数无效，请重新授权。', TOKEN: '授权失败，请核对客户端设置后重试。',
    ACCOUNT: '无法访问目标账户，请核对账户 ID 和授权范围。',
    OCCUPIED: '同名 Worker 已被占用，操作已停止。', MISSING: '请先创建测试服务。',
    ADMIN_REQUIRED: '创建需要 Workers → Admin。请在应用中将 Admin 设为可选，并在本次授权时勾选。',
    EXTRA_ADMIN: '本次授权包含多余的 Admin 权限，操作已停止。请取消勾选 Admin 后重试。',
    UPLOAD_DENIED: 'Cloudflare 拒绝上传，请核对目标账户和本次授权的权限。',
    UPLOAD: '未能确认上传结果，请先选择「仅检查状态」。',
    ROUTE: '请在 Cloudflare 检查测试服务的 workers.dev 地址和部署状态。',
    RATE_LIMITED: '请求过于频繁，请稍后重试。', LOOKUP: '未能读取部署状态，请核对权限后重试。',
};
const expired = '授权已失效，请重新授权。';
const storageError = '请允许浏览器使用会话存储并在同一标签页完成授权。';
let pending;
let expiry;
byId('redirect').textContent = redirect;
const operation = byId('action');
function showPermission() {
    byId('permission').textContent = operation.value === 'create'
        ? '创建需勾选 Workers Admin，允许创建、修改和删除所选账户下的全部 Worker。'
        : '本次请求 Workers Edit，可读写所选账户下的全部 Worker。请勿勾选 Admin。';
}
operation.addEventListener('change', showPermission);
showPermission();

function encode(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

start.onsubmit = async event => {
    event.preventDefault();
    if (authorize.disabled) return;
    authorize.disabled = true;
    status.textContent = '正在前往 Cloudflare…';
    try {
        const state = encode(crypto.getRandomValues(new Uint8Array(32)));
        const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
        const clientId = byId('clientId').value;
        const action = operation.value;
        const scope = action === 'create' ? 'workers-scripts.edit workers-scripts.admin' : 'workers-scripts.edit';
        const params = new URLSearchParams({
            response_type: 'code', client_id: clientId, redirect_uri: redirect, state,
            scope, code_challenge_method: 'S256',
            code_challenge: encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))),
        });
        sessionStorage.setItem(sessionKey, JSON.stringify({
            state, verifier, clientId, accountId: byId('accountId').value.toLowerCase(),
            action, expiresAt: Date.now() + 600000,
        }));
        location.assign('https://dash.cloudflare.com/oauth2/auth?' + params);
    } catch {
        authorize.disabled = false;
        status.textContent = storageError;
    }
};

function finish(message) {
    clearTimeout(expiry);
    pending = null;
    review.hidden = true;
    start.hidden = false;
    authorize.disabled = false;
    operation.value = 'check';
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
    byId('account').textContent = accountId;
    [byId('confirm').textContent, byId('impact').textContent] = impacts[action];
}

byId('cancel').onclick = () => finish('已取消操作。');
byId('confirm').onclick = async () => {
    if (!pending || pending.expiresAt <= Date.now()) return finish(expired);
    const { expiresAt, ...payload } = pending;
    pending = null;
    clearTimeout(expiry);
    review.hidden = true;
    status.textContent = '正在处理，请保持页面打开…';
    try {
        const response = await fetch('/api/trial', {
            method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
            cache: 'no-store', headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(90000), body: JSON.stringify({ accepted: true, ...payload }),
        });
        const result = await response.json();
        byId('revoke').hidden = !result.revokeFailed;
        const key = result.error || (response.ok && result.status);
        if (!Object.hasOwn(messages, key)) throw Error('INVALID_RESPONSE');
        if (response.ok && !result.error && key !== 'absent' &&
            /^https:\/\/nai-queue-oauth-trial\.[a-z0-9-]+\.workers\.dev\/?$/.test(result.serviceUrl)) {
            byId('service').href = result.serviceUrl;
            byId('service').hidden = false;
        }
        const details = [];
        if (Number.isInteger(result.httpStatus)) details.push('HTTP ' + result.httpStatus);
        if (Number.isInteger(result.code)) details.push(result.code);
        finish(messages[key] + (details.length ? '（' + details.join(' / ') + '）' : ''));
    } catch {
        byId('revoke').hidden = false;
        finish('请求中断，请先在 Cloudflare 核对部署结果。');
    }
};

window.addEventListener('pagehide', () => {
    if (pending) finish(expired);
});
window.addEventListener('pageshow', event => {
    if (event.persisted && !start.hidden) finish('');
});
if (location.search || location.hash) callback();
else authorize.disabled = false;
