import { cleanQueueMember, cleanQueueRoster, normalizeQueueUrl, sha256Hex } from './utils.js';

/** @param {string} naiKey Shared key, used locally only. @returns {Promise<string>} */
export async function hashKey(naiKey) {
    if (typeof naiKey !== 'string' || !naiKey.trim()) throw new TypeError('Missing API key');
    return sha256Hex(naiKey.trim());
}
const abortError = () => new DOMException('任务已取消', 'AbortError');
const queueError = (message, code) => Object.assign(new Error(message), { code, retryable: false });
const now = () => performance.now();
function checkAbort(signal) { if (signal?.aborted) throw abortError(); }
function validateStatus(value, protocol) {
    if (value?.protocol !== protocol) throw queueError('排队服务版本过旧，请同步升级排队客户端和服务，未发送生图请求。', 'QUEUE_UPGRADE_REQUIRED');
    if (!Number.isInteger(value.queue_size) || value.queue_size < 0 || value.queue_size > 100
        || !Number.isInteger(value.position) || value.position < -1 || value.position >= value.queue_size
        || (value.position === 0 ? typeof value.lock_token !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.lock_token)
            || !Number.isFinite(value.lease_ms) || value.lease_ms < 100 || value.lease_ms > 600_000 : value.lock_token !== null)
        || !Number.isFinite(value.poll_after_ms) || value.poll_after_ms < 100 || value.poll_after_ms > 30_000) {
        throw queueError('排队服务返回无效状态，已停止本次任务。', 'QUEUE_BAD_RESPONSE');
    }
    const roster = protocol === 3 ? cleanQueueRoster(value.roster) : null;
    if (protocol === 3 && !roster) throw queueError('排队服务返回无效状态，已停止本次任务。', 'QUEUE_BAD_RESPONSE');
    return { ...value, roster };
}
const displayState = status => ({ position: status.position, queue_size: status.queue_size,
    ...(status.warning === true && { warning: true }),
    ...(status.roster && { roster: status.roster }) });
function waitFor(ms, signal) {
    return new Promise((resolve, reject) => {
        const finish = () => { signal?.removeEventListener('abort', stop); resolve(); };
        const timer = setTimeout(finish, ms);
        const stop = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); reject(abortError()); };
        signal?.addEventListener('abort', stop, { once: true });
        if (signal?.aborted) stop();
    });
}
/** Own timeout covers both response headers and body. Race also bounds faulty/mock transports. */
async function call(url, action, payload, { signal, timeoutMs, fetchImpl }) {
    checkAbort(signal);
    const controller = new AbortController();
    let rejectStop;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    const stop = reason => { controller.abort(); rejectStop(reason); };
    const cancel = () => stop(abortError());
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => stop(queueError('排队服务请求超时，已停止等待，请检查服务后重试。', 'QUEUE_TIMEOUT')), timeoutMs);
    const request = (async () => {
        const response = await fetchImpl(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
            cache: 'no-store', redirect: 'error', signal: controller.signal, referrerPolicy: 'no-referrer',
            body: JSON.stringify({ action, ...payload }),
        });
        if (!response.ok) {
            const t = String.raw;
            if (response.status === 403) throw queueError(t`请检查排队邀请和成员状态。`, 'QUEUE_MEMBER');
            if (response.status === 429) {
                const reason = response.headers.get('X-Team-Reason');
                const seconds = Number(response.headers.get('Retry-After'));
                const delay = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
                const wait = delay >= 3600 ? t`${Math.ceil(delay / 360) / 10} 小时` : t`${Math.ceil(delay / 60)} 分钟`;
                let message = t`排队请求过于频繁，请稍后再试。`;
                if (reason === 'reserve') message = t`扣除车队预留后，V5 余量不足，请稍后重试。`;
                if (reason === 'cooldown') message = delay
                    ? t`个人 V5 额度已冻结，预计 ${wait} 后解冻。` : t`个人 V5 额度已冻结，请等待额度恢复。`;
                if (reason === 'quota') message = delay
                    ? t`这张图预计超出个人 V5 可用额度，约 ${wait} 后可重试。` : t`这张图预计超出个人 V5 可用额度，请降低分辨率或步数。`;
                if (reason === 'pace') message = delay
                    ? t`V5 生成间隔未到，请在 ${delay} 秒后重试。` : t`V5 生成间隔未到，请稍后重试。`;
                throw Object.assign(queueError(message, 'QUEUE_PROTECTION'), { retryAfter: delay, pace: reason === 'pace' && delay <= 180 ? delay : 0 });
            }
            const messages = { 409: ['排队锁已失效，已停止本次生成，请检查结果后手动重试。', 'QUEUE_LEASE_LOST'],
                426: ['排队客户端与服务版本不兼容，请同步升级后再试。', 'QUEUE_UPGRADE_REQUIRED'],
                503: ['排队服务暂不可用或队列已满，请稍后重试。', 'QUEUE_UNAVAILABLE'] };
            const [message, code] = messages[response.status] || [`排队服务请求失败（HTTP ${Number(response.status) || 0}），未自动重试。`, 'QUEUE_HTTP_ERROR'];
            throw queueError(message, code);
        }
        // Read small status responses only; never echo server text into logs.
        const limit = payload.protocol === 3 ? 96 * 1024 : 4096;
        if (Number(response.headers?.get('content-length')) > limit) throw queueError('排队服务响应过大。', 'QUEUE_BAD_RESPONSE');
        if (response.body?.getReader) {
            const reader = response.body.getReader(), decoder = new TextDecoder();
            let text = '', size = 0;
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > limit) { void reader.cancel().catch(() => {}); throw queueError('排队服务响应过大。', 'QUEUE_BAD_RESPONSE'); }
                    text += decoder.decode(value, { stream: true });
                }
                return validateStatus(JSON.parse(text + decoder.decode()), payload.protocol);
            } finally { reader.releaseLock(); }
        }
        const value = await response.json();
        if (new TextEncoder().encode(JSON.stringify(value)).length > limit) throw queueError('排队服务响应过大。', 'QUEUE_BAD_RESPONSE');
        return validateStatus(value, payload.protocol);
    })();
    try { return await Promise.race([request, stopped]); }
    catch (error) {
        if (signal?.aborted) throw abortError();
        if (typeof error?.code === 'string' && error.code.startsWith('QUEUE_')) throw error;
        throw queueError('无法读取排队服务响应，已停止本次任务，请检查网络和服务。', 'QUEUE_NETWORK_ERROR');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); controller.abort(); }
}
function notify(callback, value) { try { Promise.resolve(callback?.(value)).catch(() => {}); } catch { /* display observers cannot break the lease */ } }

/**
 * @param {object} options See docs/SDK.md. Forward the effective AbortSignal from run to the image request.
 * @returns {Promise<unknown>} Resolved generation result.
 */
export async function withQueue({ queueUrl, apiKey, queueMember, run, signal, pollMs, onWait, onAcquired, onRoster,
    cost, balance, rate, background = false, onWarning, onCleanupError,
    requestTimeoutMs = 10_000, cleanupTimeoutMs = 1500, fetchImpl = globalThis.fetch }) {
    checkAbort(signal);
    const address = normalizeQueueUrl(queueUrl);
    if (!address) throw queueError('排队服务地址无效，请填写 http(s) 基础地址。', 'QUEUE_BAD_URL');
    const url = new URL(address);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw queueError('请使用 HTTPS 排队服务。', 'QUEUE_BAD_URL');
    }
    if (typeof run !== 'function') throw new TypeError('Missing generation callback');
    if (![requestTimeoutMs, cleanupTimeoutMs].every(n => Number.isFinite(n) && n > 0)
        || (pollMs !== undefined && (!Number.isFinite(pollMs) || pollMs <= 0))) throw new TypeError('Invalid queue timings');
    const member = cleanQueueMember(queueMember);
    if (queueMember !== undefined && !member) throw queueError('生图任务请求参数无效。', 'QUEUE_BAD_MEMBER');
    const percent = n => Number.isFinite(n) && n >= 0 && n <= 100;
    if (member?.managed && (!percent(cost) || ((balance !== undefined || rate !== undefined) && (!percent(balance) || !percent(rate))))) {
        throw new TypeError('Expected cost and optional balance/rate pair in percentage points');
    }
    const payload = { protocol: member ? 3 : 2, key_hash: await hashKey(apiKey), task_id: crypto.randomUUID() };
    if (member) {
        payload.member_id = await sha256Hex(JSON.stringify([url.href, payload.key_hash, member.id]));
        for (const field of ['nickname', 'motto']) {
            if (apiKey?.trim() && member[field].includes(apiKey.trim())) member[field] = '';
        }
    }
    checkAbort(signal);
    const request = (action, fields = {}, options = {}) => call(url.href, action, { ...payload, ...fields },
        { fetchImpl, timeoutMs: requestTimeoutMs, signal, ...options });
    async function cleanup(token) {
        const deadline = now() + cleanupTimeoutMs;
        const send = (action, fields) => {
            const timeoutMs = deadline - now();
            if (timeoutMs > 0) return request(action, fields, { signal: undefined, timeoutMs });
        };
        if (!token) {
            try { await send('leave'); return; }
            catch (error) {
                if (error?.code !== 'QUEUE_LEASE_LOST') throw error;
            }
            // A lost grant makes tokenless leave return 409. Poll this task once, never rejoin it.
            const current = await send('my-turn');
            if (current?.position !== 0) return;
            token = current.lock_token;
        }
        await send('complete', { lock_token: token, ...(member && successful && { success: true }) });
    }
    let status, startedAt, joined = false, startedRun = false, paced = false;
    let runController, heartbeatController, deadlineTimer, heartbeat;
    let failure, successful = false, safeToRelease = false;
    try {
        for (;;) {
            checkAbort(signal);
            // Mark before sending: a lost join response can still have enqueued the task.
            const action = !joined || status?.position === -1 ? 'join' : 'my-turn';
            joined = true;
            const fields = {};
            if (action === 'join' && member) {
                if (member.managed) {
                    Object.assign(fields, { cost, balance, rate });
                } else Object.assign(fields, { nickname: member.nickname, motto: member.motto });
            }
            startedAt = now();
            try {
                status = await request(action, fields);
            } catch (error) {
                // The managed Worker has removed this slot. A shared backend must not block other accounts.
                if (member?.managed && error.pace && !background && !paced) {
                    joined = false;
                    paced = true;
                    notify(onWarning);
                    await waitFor(error.pace * 1000, signal);
                    continue;
                }
                throw error;
            }
            if (member?.managed && status.managed !== true) throw queueError('请检查车队管理配置。', 'QUEUE_MEMBER');
            checkAbort(signal); // includes cancellation while an immediate grant is in flight
            if (status.position === 0) break;
            notify(onWait, displayState(status));
            await waitFor(pollMs ?? status.poll_after_ms, signal);
        }
        runController = new AbortController();
        heartbeatController = new AbortController();
        let rejectFailure;
        const failed = new Promise((_, reject) => { rejectFailure = reject; });
        // The lease deadline uses the request start, not local/server wall-clock agreement.
        let deadline = 0;
        const stop = error => {
            if (failure) return;
            failure = error; runController.abort(error); heartbeatController.abort(); rejectFailure(error);
        };
        const lost = () => stop(queueError('排队锁续租失败或已过期，已中止本次请求，NAI 可能仍在处理，请检查结果后手动重试。', 'QUEUE_LEASE_LOST'));
        const armDeadline = (value, start) => {
            const margin = Math.min(1000, value.lease_ms / 10);
            deadline = start + value.lease_ms - margin;
            if (now() >= deadline) { lost(); return false; }
            clearTimeout(deadlineTimer);
            deadlineTimer = setTimeout(lost, deadline - now());
            return true;
        };
        const onAbort = () => stop(abortError());
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            if (signal?.aborted) onAbort();
            if (!failure) armDeadline(status, startedAt);
            // Attach a rejection handler before any synchronous observer can cancel.
            void failed.catch(() => {});
            if (failure) throw failure;
            const token = status.lock_token;
            heartbeat = (async () => {
                try {
                    while (!heartbeatController.signal.aborted) {
                        await waitFor(Math.max(10, status.lease_ms / 4), heartbeatController.signal);
                        if (now() >= deadline) { lost(); return; }
                        const start = now();
                        const renewed = await request('renew', { lock_token: token }, {
                            signal: heartbeatController.signal, timeoutMs: Math.min(requestTimeoutMs, Math.max(1, deadline - start)),
                        });
                        if (heartbeatController.signal.aborted) return;
                        if (now() >= deadline || renewed.position !== 0 || renewed.lock_token !== token) { lost(); return; }
                        status = renewed;
                        if (!armDeadline(status, start)) return;
                        if (status.roster) notify(onRoster, status.roster);
                    }
                } catch { if (!heartbeatController.signal.aborted) lost(); }
            })();
            notify(onAcquired, displayState(status));
            if (status.warning === true) notify(onWarning);
            checkAbort(signal);
            const result = await Promise.race([Promise.resolve().then(() => {
                if (runController.signal.aborted || now() >= deadline) throw failure || queueError('排队锁已过期，未发送生图请求。', 'QUEUE_LEASE_LOST');
                startedRun = true;
                return run(runController.signal);
            }), failed]);
            if (failure || now() >= deadline) throw failure || queueError('排队锁已过期，请检查结果后手动重试。', 'QUEUE_LEASE_LOST');
            successful = true;
            return result;
        } finally { signal?.removeEventListener('abort', onAbort); }
    } catch (error) {
        safeToRelease = startedRun && !failure && (error?.code === 'NAI_HTTP_ERROR' || error?.queueReleaseSafe === true);
        if (startedRun && !safeToRelease && error?.name !== 'AbortError' && error?.retryable !== false) {
            throw Object.assign(new Error(error?.message || '生成请求未正常结束，请检查结果后手动重试。'), { code: error?.code || 'QUEUE_RUN_FAILED', retryable: false });
        }
        throw error;
    } finally {
        clearTimeout(deadlineTimer);
        heartbeatController?.abort();
        await heartbeat;
        // Let the lease expire if an aborted or uncertain upstream request may still run.
        if (joined && (!startedRun || successful || safeToRelease)) {
            await cleanup(status?.lock_token).catch(error => notify(onCleanupError, error));
        }
    }
}
