const MAX_QUEUE_URL_LENGTH = 2048;

/**
 * @param {unknown} value Queue service address from settings or a saved task.
 * @returns {string | null} Empty for missing input, null for invalid input.
 */
export function normalizeQueueUrl(value = '') {
    if (typeof value !== 'string') return null;
    const address = value.trim();
    if (!address) return '';
    if (address.length > MAX_QUEUE_URL_LENGTH || /[\s\\\x00-\x1f\x7f?#]/.test(address)
        || !/^https?:\/\/[^/]/i.test(address)) return null;
    try {
        const url = new URL(address);
        if (url.username || url.password || url.href.length > MAX_QUEUE_URL_LENGTH) return null;
        return address;
    } catch { return null; }
}

const MEMBER_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validText = (value, limit) => typeof value === 'string' && value.length <= limit
    && !/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
const own = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.value;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function publicText(value) {
    if (!record(value)) return null;
    const nickname = own(value, 'nickname'), motto = own(value, 'motto');
    return validText(nickname, 24) && validText(motto, 80) ? { nickname: nickname.trim(), motto: motto.trim() } : null;
}

/** @param {unknown} value Local queue identity and public labels. */
export function cleanQueueMember(value) {
    const labels = publicText(value);
    if (!labels || Object.keys(value).some(key => !['id', 'nickname', 'motto', 'managed'].includes(key))
        || (Object.hasOwn(value, 'managed') && own(value, 'managed') !== true)) return null;
    const id = own(value, 'id');
    return typeof id === 'string' && MEMBER_ID.test(id) ? { id, ...labels, ...(own(value, 'managed') === true && { managed: true }) } : null;
}

/** @param {unknown} value Untrusted roster from the Worker or a background job. */
export function cleanQueueRoster(value) {
    if (!record(value)) return null;
    const person = item => {
        const labels = publicText(item);
        if (!labels) return null;
        const self = own(item, 'self');
        const number = own(item, 'number');
        const avatarVer = own(item, 'avatar_ver');
        return typeof self === 'boolean' ? { ...labels, self,
            ...(typeof number === 'string' && /^\d{3,12}$/.test(number) && { number }),
            ...(Number.isInteger(avatarVer) && avatarVer > 0 && { avatar_ver: avatarVer }) } : null;
    };
    const active = own(value, 'current'), last = own(value, 'previous'), list = own(value, 'waiting');
    const current = person(active), previous = person(last);
    if ((!current && active !== null) || (!previous && last !== null) || !Array.isArray(list) || list.length > 100) return null;
    const waiting = [];
    for (let i = 0; i < list.length; i++) {
        const member = person(own(list, i));
        if (!member) return null;
        waiting.push(member);
    }
    return { current, previous, waiting };
}

/** @param {string} value @returns {Promise<string>} */
export async function sha256Hex(value) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
