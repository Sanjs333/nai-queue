import { withQueue, hashKey } from './coordinator.js';
import { cleanQueueMember, sha256Hex, normalizeQueueUrl } from './utils.js';

export { withQueue, hashKey };

const t = String.raw;
const errors = {
    DENIED: t`请检查成员状态和当前 NAI 档案。`,
    DEVICE_BUSY: t`请等当前图片生成结束再退出车队。`,
    ALREADY_JOINED: t`此设备已加入车队。`,
    KEY_MISMATCH: t`请选择与车队一致的 NAI 档案。`,
    INVITE_INVALID: t`邀请链接已失效，请联系管理员补发。`,
    INVALID: t`请检查昵称和邀请链接。`,
};

/** @param {{width:number,height:number,steps:number}} parameters @returns {number} Estimated percentage points. */
export function estimateV5Cost({ width, height, steps }) {
    if (![width, height, steps].every(n => Number.isSafeInteger(n) && n > 0)) throw new TypeError('Invalid image parameters');
    const cost = Math.max(0.001, Math.round(1000 * width * height * steps / (832 * 1216 * 23 * 17)) / 1000);
    if (cost > 100) throw new RangeError('Estimate exceeds 100 percentage points');
    return cost;
}

/** @param {string} invitationLink @returns {string} Canonical service URL, safe to retain after enrollment. */
export function invitationService(invitationLink) {
    if (typeof invitationLink !== 'string' || !/^https:\/\/[^/?#@\s\\]+\/?#invite=[a-f0-9]{32}$/i.test(invitationLink.trim())) {
        throw new TypeError('Invalid invitation link');
    }
    const url = new URL(invitationLink);
    if (!/^#invite=[a-f0-9]{32}$/.test(url.hash)) throw new TypeError('Invalid invitation code');
    return url.origin + '/';
}

/**
 * @param {{queueUrl:string,apiKey:string,deviceId:string,fetchImpl?:typeof fetch}} options Persist deviceId before redeeming.
 * @returns {object} Client bound to exactly one service, shared key and device.
 */
export function createQueue({ queueUrl, apiKey, deviceId, fetchImpl = globalThis.fetch }) {
    const address = normalizeQueueUrl(queueUrl);
    if (!address || new URL(address).protocol !== 'https:' || new URL(address).pathname !== '/') throw new TypeError('Expected HTTPS service root');
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new TypeError('Missing API key');
    const key = apiKey.trim(), url = new URL(address).href;
    const queueMember = cleanQueueMember({ id: deviceId, nickname: '', motto: '', managed: true });
    if (!queueMember) throw new TypeError('Expected a stable UUID v4 device ID');
    async function request(action, fields = {}) {
        const key_hash = await hashKey(key);
        const member_id = await sha256Hex(JSON.stringify([url, key_hash, deviceId]));
        return sendTeamRequest(url, { action, key_hash, member_id, ...fields }, fetchImpl);
    }
    function labels(nickname, motto) {
        const member = cleanQueueMember({ ...queueMember, nickname, motto });
        if (!member?.nickname || nickname.includes(key) || motto.includes(key)) throw new TypeError('Invalid profile');
        return { nickname: member.nickname, motto: member.motto };
    }
    return {
        async redeem({ invitationLink, nickname, motto = '' }) {
            if (invitationService(invitationLink) !== url) throw new TypeError('Invitation belongs to another service');
            const invite = new URL(invitationLink).hash.slice('#invite='.length);
            if (invite === key) throw new TypeError('Invalid invitation code');
            try {
                return await request('redeem', { invite, ...labels(nickname, motto) });
            } catch (error) {
                // Recover a committed enrollment if the response was lost. Never rebind to a new device.
                if (!['INVITE_INVALID', 'ALREADY_JOINED', 'QUEUE_NETWORK_ERROR'].includes(error.code)) throw error;
                try { return await request('status'); }
                catch (retryError) { throw retryError.code === 'DENIED' ? error : retryError; }
            }
        },
        status: () => request('status'),
        async profile({ nickname, motto = '' }) { return request('profile', labels(nickname, motto)); },
        unbind: () => request('unbind'),
        run({ generate, cost, balance, rate, signal, onWait, onAcquired, onRoster, onWarning, onCleanupError }) {
            return withQueue({ queueUrl: url, apiKey: key, queueMember, fetchImpl, run: generate,
                cost, balance, rate, signal, onWait, onAcquired, onRoster, onWarning, onCleanupError });
        },
    };
}

async function sendTeamRequest(url, body, fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let response, result;
    try {
        response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let bytes = 0, text = '';
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.length;
            if (bytes > 4096) throw Error();
            text += decoder.decode(value, { stream: true });
        }
        result = JSON.parse(text + decoder.decode());
    } catch {
        throw Object.assign(new Error('无法确认车队状态，请重试。'), { code: 'QUEUE_NETWORK_ERROR' });
    } finally { clearTimeout(timer); controller.abort(); }
    if (!response.ok && Object.hasOwn(errors, result?.error)) throw Object.assign(new Error(errors[result.error]), { code: result.error });
    if (body.action === 'unbind') {
        if (response.ok && result?.unbound === true) return result;
        throw new Error(t`无法确认设备是否已退出，请刷新用量。`);
    }
    if (!response.ok || !/^\d{3,}$/.test(result?.number) || typeof result.nickname !== 'string'
        || !Number.isInteger(result.activeCount) || !['observe', 'protect', 'fair'].includes(result.mode)
        || !['hour', 'day', 'week'].every(k => Number.isInteger(result.usage?.[k]?.count) && Number.isFinite(result.usage[k].cost))) {
        throw new Error(t`无法读取车队用量，请确认排队服务已启用邀请制。`);
    }
    return result;
}
