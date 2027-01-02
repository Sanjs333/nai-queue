import { ADMIN_TOKEN_MIN_LENGTH, publicPage, VERSION } from './public';
import { adminPage } from './admin';
import logo from './logo.png';
import { updateService, type UpdateEnv } from './update';
import { digest, identify, manage, membership, newTeam, parseAvatarDataUrl, TeamError, type Team } from './team';
import { check, createLedger, record, sample, type Ledger } from './ledger';

/** Per-key renewable leases. Protocol 3 rotates members, protocol 2 keeps anonymous FIFO tasks. */
const LOCK_TIMEOUT_MS = 60_000;
const WAITER_TIMEOUT_MS = 120_000;
const MAX_QUEUE_SIZE = 100;
const MAX_BODY_BYTES = 4096;
const MAX_AVATAR_BODY_BYTES = 28 * 1024;
const MAX_RESPONSE_BYTES = 96 * 1024;
const ACTIONS = new Set(['join', 'my-turn', 'renew', 'complete', 'leave']);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MEMBER_ID = /^[a-f0-9]{64}$/;
const CONTROL_TEXT = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ALGORITHM = { name: 'HMAC', hash: 'SHA-256' } as const;
type Protocol = 2 | 3;
interface Env extends UpdateEnv { QUEUE: DurableObjectNamespace; ADMIN_TOKEN?: string }
interface Member { member_id: string; nickname: string; motto: string; number?: string; avatar_ver?: number }
interface Input extends Partial<Member> {
    cost?: number; balance?: number; rate?: number;
    protocol: Protocol; action: string; key_hash: string; task_id: string; lock_token?: string; success?: boolean;
}
interface Slot { task_id: string; last_seen: number; member?: Member; round?: number; cost?: number; device?: string }
interface State {
    version: 2; queue: Slot[]; lock_token: string | null; lock_expires: number;
    served?: string[]; previous?: Member;
}
const emptyState = (): State => ({ version: 2, queue: [], lock_token: null, lock_expires: 0 });
const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
};
function json(value: unknown, status = 200): Response {
    const body = JSON.stringify(value);
    if (new TextEncoder().encode(body).byteLength > MAX_RESPONSE_BYTES) throw new QueueError('RESPONSE_TOO_LARGE', 503);
    return new Response(body, { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}
class QueueError extends Error {
    status: number;
    protocol?: Protocol;
    constructor(message: string, status: number, protocol?: Protocol) { super(message); this.status = status; this.protocol = protocol; }
}
function validText(value: unknown, limit: number): value is string {
    return typeof value === 'string' && value.length <= limit && !CONTROL_TEXT.test(value);
}
function base64Url(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function fromBase64Url(value: string): Uint8Array {
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function sessionKey(secret: string, usage: ('sign' | 'verify')[]): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), SESSION_ALGORITHM, false, usage);
}
async function issueAdminSession(secret: string, remember: boolean): Promise<string> {
    const expiresAt = Date.now() + (remember ? ADMIN_REMEMBER_TTL_MS : ADMIN_SESSION_TTL_MS);
    const payload = base64Url(new TextEncoder().encode(JSON.stringify({ expiresAt, nonce: base64Url(crypto.getRandomValues(new Uint8Array(18))) })));
    const signature = new Uint8Array(await crypto.subtle.sign(SESSION_ALGORITHM, await sessionKey(secret, ['sign']), new TextEncoder().encode(payload)));
    return payload + '.' + base64Url(signature);
}
async function verifyAdminSession(token: unknown, secret: string): Promise<boolean> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return false;
    const [payload, signature] = token.split('.');
    try {
        const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
        return Number.isSafeInteger(decoded?.expiresAt) && decoded.expiresAt > Date.now()
            && typeof decoded.nonce === 'string' && await crypto.subtle.verify(
                SESSION_ALGORITHM, await sessionKey(secret, ['verify']), fromBase64Url(signature), new TextEncoder().encode(payload));
    } catch { return false; }
}
async function readBody(request: Request, maxBytes = MAX_BODY_BYTES) {
    if (request.method !== 'POST') throw new QueueError('METHOD_NOT_ALLOWED', 405);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) throw new QueueError('BAD_CONTENT_TYPE', 415);
    if (Number(request.headers.get('Content-Length')) > maxBytes) throw new QueueError('BODY_TOO_LARGE', 413);
    // Bound even chunked request bodies. Never forward an already-consumed Request.
    const reader = request.body?.getReader();
    if (!reader) throw new QueueError('BAD_JSON', 400);
    let bytes = 0, text = '';
    const decoder = new TextDecoder();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) { void reader.cancel().catch(() => {}); throw new QueueError('BODY_TOO_LARGE', 413); }
            text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
    } finally { reader.releaseLock(); }
    let raw;
    try { raw = JSON.parse(text); } catch { throw new QueueError('BAD_JSON', 400); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new QueueError('BAD_REQUEST', 400);
    if (bytes > MAX_BODY_BYTES && raw.action !== 'avatar') throw new QueueError('BODY_TOO_LARGE', 413);
    return raw;
}
function parse(raw: Awaited<ReturnType<typeof readBody>>, managed: boolean): Input {
    if (raw.protocol !== 2 && raw.protocol !== 3) throw new QueueError('UPGRADE_REQUIRED', 426);
    const isManagedJoin = raw.protocol === 3 && managed && raw.action === 'join';
    if (raw.protocol === 3) {
        if (isManagedJoin) {
            if (raw.cost === undefined) throw new QueueError('UPGRADE_REQUIRED', 426, 3);
            const percent = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
            if (!percent(raw.cost) || (raw.balance !== undefined && (!percent(raw.balance) || !percent(raw.rate)))) throw new QueueError('BAD_REQUEST', 400, 3);
        }
        if (typeof raw.member_id !== 'string' || !MEMBER_ID.test(raw.member_id)
            || (raw.action === 'join' && raw.nickname !== undefined && !validText(raw.nickname, 24))
            || (raw.action === 'join' && raw.motto !== undefined && !validText(raw.motto, 80))
            || (raw.action === 'complete' && raw.success !== undefined && typeof raw.success !== 'boolean')) throw new QueueError('BAD_REQUEST', 400, 3);
    }
    if (!ACTIONS.has(raw.action) || typeof raw.key_hash !== 'string' || !/^[a-f0-9]{64}$/i.test(raw.key_hash)
        || typeof raw.task_id !== 'string' || !ID.test(raw.task_id)
        || (raw.lock_token !== undefined && (typeof raw.lock_token !== 'string' || !ID.test(raw.lock_token)))
        || (['renew', 'complete'].includes(raw.action) && !raw.lock_token)) throw new QueueError('BAD_REQUEST', 400, raw.protocol);
    return { protocol: raw.protocol, action: raw.action, key_hash: raw.key_hash.toLowerCase(), task_id: raw.task_id,
        ...(raw.protocol === 3 && { member_id: raw.member_id }),
        ...(isManagedJoin && { cost: raw.cost }),
        ...(isManagedJoin && raw.balance !== undefined && { balance: raw.balance, rate: raw.rate }),
        ...(raw.protocol === 3 && raw.action === 'join' && raw.nickname !== undefined && { nickname: raw.nickname.trim() }),
        ...(raw.protocol === 3 && raw.action === 'join' && raw.motto !== undefined && { motto: raw.motto.trim() }),
        ...(raw.protocol === 3 && raw.action === 'complete' && raw.success !== undefined && { success: raw.success }),
        ...(raw.lock_token ? { lock_token: raw.lock_token } : {}) };
}
function errorResponse(error: unknown, protocol: Protocol = 2): Response {
    if (error instanceof TeamError) return json({ error: error.message }, error.message === 'DENIED' ? 403 : 400);
    // Do not expose arbitrary upstream errors, inputs, stack traces or tokens.
    if (error instanceof QueueError) return json({ protocol: error.protocol ?? protocol, error: error.message }, error.status);
    return json({ protocol, error: 'QUEUE_UNAVAILABLE' }, 503);
}
export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
        let protocol: Protocol = 2;
        try {
            const path = new URL(request.url).pathname;
            if (['GET', 'HEAD'].includes(request.method) && (path === '/logo.png' || path === '/favicon.ico')) {
                return new Response(request.method === 'HEAD' ? null : logo, { headers: {
                    'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400',
                    'X-Content-Type-Options': 'nosniff',
                } });
            }
            const adminToken = env.ADMIN_TOKEN?.trim();
            const managed = env.ADMIN_TOKEN !== undefined;
            const invalid = managed && Array.from(adminToken!).length < ADMIN_TOKEN_MIN_LENGTH;
            if (request.method === 'GET') {
                const mode = invalid || !env.QUEUE ? 'invalid' : managed ? 'managed' : 'legacy';
                if (path === '/health') return json({ ok: mode !== 'invalid', version: VERSION, mode, deployment: env.QUEUE_DEPLOYMENT,
                    protocols: mode === 'legacy' ? [2, 3] : mode === 'managed' ? [3] : [] }, mode === 'invalid' ? 503 : 200);
                if (path === '/status') return publicPage(mode, false, { statusView: true });
                if (path === '/' || path === '/help' || (path === '/admin' && mode !== 'managed')) {
                    return publicPage(mode, path !== '/');
                }
                const avatarMatch = mode === 'managed' ? /^\/avatar\/(\d{3,12})$/.exec(path) : null;
                if (avatarMatch) {
                    const stub = env.QUEUE.get(env.QUEUE.idFromName('managed-team-v1'));
                    const v = new URL(request.url).searchParams.get('v');
                    return await stub.fetch(new Request('https://queue.internal/avatar/' + avatarMatch[1] + (v ? '?v=' + encodeURIComponent(v) : ''), { method: 'GET' }));
                }
            }
            if (invalid) throw new QueueError('ADMIN_CONFIGURATION', 503);
            const admin = managed && path === '/admin';
            if (admin && request.method === 'GET') return adminPage();
            const raw = await readBody(request, managed && !admin ? MAX_AVATAR_BODY_BYTES : MAX_BODY_BYTES);
            const member = managed && ['profile', 'status', 'redeem', 'unbind'].includes(raw.action);
            const avatarUpload = managed && !admin && raw.action === 'avatar';
            let input, route = managed ? 'managed' : '';
            if (admin) {
                if (request.headers.get('Origin') !== new URL(request.url).origin) throw new TeamError('DENIED');
                if (raw.action === 'login') {
                    if (typeof raw.secret !== 'string' || await digest(raw.secret) !== await digest(adminToken!)) throw new TeamError('DENIED');
                    return json({ session: await issueAdminSession(adminToken!, raw.remember === true) });
                }
                const direct = typeof raw.secret === 'string' && await digest(raw.secret) === await digest(adminToken!);
                if (!direct && !(await verifyAdminSession(raw.session, adminToken!))) throw new TeamError('DENIED');
                if (raw.action === 'update_info' || raw.action === 'update_start') {
                    const { body, status } = await updateService(env, raw.action === 'update_start');
                    return json(body, status);
                }
                const { action, id, note, active, mode, daily, reserve } = raw;
                input = { action, id, note, active, mode, daily, reserve };
                route = 'admin';
            } else if (avatarUpload) {
                const { action, member_id, key_hash, avatar } = raw;
                input = { action, member_id, key_hash, avatar };
                route = 'avatar';
            } else if (member) {
                const { action, member_id, key_hash, nickname, motto, invite } = raw;
                input = { action, member_id, key_hash, nickname, motto, invite };
                route = 'member';
            } else {
                if (managed && raw.protocol !== 3) throw new TeamError('DENIED');
                input = parse(raw, managed);
                protocol = input.protocol;
            }
            const stub = env.QUEUE.get(env.QUEUE.idFromName(managed ? 'managed-team-v1' : raw.key_hash.toLowerCase()));
            // Rebuild only the allowlisted payload; never forward auth/cookies or a spent stream.
            return await stub.fetch(new Request('https://queue.internal/' + route, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
            }));
        } catch (error) { return errorResponse(error, protocol); }
    },
};
function validMember(member: Member): boolean {
    return !!member && typeof member.member_id === 'string' && MEMBER_ID.test(member.member_id)
        && validText(member.nickname, 24) && validText(member.motto, 80);
}
// Slots written by protocol 2 have no member or round. They stay in the first round in FIFO order.
const roundOf = (slot: Slot) => slot.round ?? 0;
function validState(value: State): boolean {
    return !!value && value.version === 2 && Array.isArray(value.queue) && value.queue.length <= MAX_QUEUE_SIZE
        && (value.served === undefined || (Array.isArray(value.served) && value.served.length <= MAX_QUEUE_SIZE
            && value.served.every(id => typeof id === 'string' && MEMBER_ID.test(id))))
        && (value.previous === undefined || validMember(value.previous))
        && value.queue.every((slot, i) => slot && typeof slot.task_id === 'string' && ID.test(slot.task_id) && Number.isFinite(slot.last_seen)
            && (slot.member === undefined || validMember(slot.member))
            && Number.isSafeInteger(roundOf(slot)) && roundOf(slot) >= (i ? roundOf(value.queue[i - 1]) : 0))
        && new Set(value.queue.map(slot => slot.task_id)).size === value.queue.length
        && (value.lock_token === null || typeof value.lock_token === 'string' && ID.test(value.lock_token))
        && Number.isFinite(value.lock_expires)
        && (value.lock_token === null ? value.lock_expires === 0 : value.queue.length > 0 && value.lock_expires > 0);
}
function orderTurns(state: State) {
    // Keep each active member's place across rounds, even if B queues a second job before A does.
    // Each anonymous v2 slot is a distinct participant and retains its original FIFO order.
    const rank = new Map<string | Slot, number>();
    for (const id of state.served ?? []) rank.set(id, rank.size);
    const participant = (slot: Slot) => slot.member?.member_id ?? slot;
    for (const slot of state.queue) {
        const key = participant(slot);
        if (!rank.has(key)) rank.set(key, rank.size);
    }
    state.queue.sort((a, b) => roundOf(a) - roundOf(b) || rank.get(participant(a))! - rank.get(participant(b))!);
}
function enqueue(state: State, input: Input, now: number) {
    const member = input.member_id ? { member_id: input.member_id, nickname: input.nickname ?? '', motto: input.motto ?? '', number: input.number, ...(input.avatar_ver ? { avatar_ver: input.avatar_ver } : {}) } : undefined;
    let round = state.served ? 1 : 0;
    if (member) {
        for (const slot of state.queue) {
            if (slot.member?.member_id === member.member_id) round = Math.max(round, roundOf(slot) + 1);
        }
    }
    state.queue.push({ task_id: input.task_id, last_seen: now, round, member, cost: input.cost });
    orderTurns(state);
}
function removeSlot(state: State, index: number) {
    const [removed] = state.queue.splice(index, 1);
    if (index === 0 && state.lock_token) {
        // Close this round at its first handoff. Continuous arrivals cannot overtake the next round.
        state.served ??= [];
        if (removed.member) state.served.push(removed.member.member_id);
        state.lock_token = null;
        state.lock_expires = 0;
    } else if (removed.member) {
        // A waiting cancellation or timeout leaves its member's turn unused.
        for (const slot of state.queue) {
            if (slot.member?.member_id === removed.member.member_id && roundOf(slot) > roundOf(removed)) slot.round = roundOf(slot) - 1;
        }
        orderTurns(state);
    }
    if (!state.queue.length) {
        delete state.served;
        delete state.previous;
    } else {
        const first = roundOf(state.queue[0]);
        if (first > 0) {
            delete state.served;
            for (const slot of state.queue) slot.round = roundOf(slot) - first;
        }
    }
}
function pruneExpired(next: State, now: number) {
    if (next.lock_token && now >= next.lock_expires) removeSlot(next, 0);
    for (const slot of next.queue.slice(next.lock_token ? 1 : 0)) {
        if (now - slot.last_seen >= WAITER_TIMEOUT_MS) removeSlot(next, next.queue.indexOf(slot));
    }
}
function roster(state: State, viewer: string) {
    const person = (member?: Member) => ({ nickname: member?.nickname ?? '', motto: member?.motto ?? '', self: member?.member_id === viewer,
        ...(member?.number && { number: member.number }),
        ...(member?.avatar_ver && { avatar_ver: member.avatar_ver }) });
    const seen = new Set<string>();
    const waiting = [];
    for (const slot of state.queue.slice(state.lock_token ? 1 : 0)) {
        if (slot.member) {
            if (seen.has(slot.member.member_id)) continue;
            seen.add(slot.member.member_id);
        }
        waiting.push(person(slot.member));
    }
    return { current: state.lock_token ? person(state.queue[0].member) : null,
        previous: state.previous ? person(state.previous) : null, waiting };
}
export class QueueDO {
    private team?: Team;
    private book?: Ledger;
    private state: State = emptyState();
    private storage: DurableObjectStorage;
    private ready: Promise<void>;
    private tail: Promise<unknown> = Promise.resolve();
    constructor(ctx: DurableObjectState) {
        this.storage = ctx.storage;
        this.ready = ctx.blockConcurrencyWhile(async () => {
            const stored = await this.storage.get<State>('queue-v2');
            if (stored !== undefined) {
                if (!validState(stored)) throw new Error('Invalid persisted queue');
                this.state = stored;
            }
        });
    }
    async fetch(request: Request): Promise<Response> {
        let protocol: Protocol = 2;
        try {
            const url = new URL(request.url);
            const path = url.pathname;
            if (request.method === 'GET' && path.startsWith('/avatar/')) {
                const id = path.slice('/avatar/'.length);
                const stored = await this.storage.get<{ type: string; bytes: Uint8Array }>('avatar:' + id);
                if (!stored) return new Response(null, { status: 404, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
                return new Response(stored.bytes, { status: 200, headers: {
                    'Content-Type': stored.type,
                    'Access-Control-Allow-Origin': '*',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-store',
                } });
            }
            const raw = await readBody(request, path === '/avatar' ? MAX_AVATAR_BODY_BYTES : MAX_BODY_BYTES);
            protocol = raw.protocol === 3 ? 3 : 2;
            await this.ready;
            // Reads/writes cross await boundaries; explicitly serialize them, including storage commits.
            const operation = this.tail.then(() => this.dispatch(path, raw));
            this.tail = operation.catch(() => {});
            return await operation;
        } catch (error) { return errorResponse(error, protocol); }
    }
    private async dispatch(path: string, raw: Record<string, unknown>) {
        if (path === '/') return this.process(parse(raw, false));
        this.team ??= await this.storage.get<Team>('team') ?? newTeam();
        this.book ??= await this.storage.get<Ledger>('ledger') ?? createLedger();
        const book = structuredClone(this.book);
        if (path === '/avatar') {
            const { member_id, key_hash, avatar } = raw;
            if (typeof member_id !== 'string' || !/^[a-f0-9]{64}$/.test(member_id)
                || typeof key_hash !== 'string' || !/^[a-f0-9]{64}$/.test(key_hash)) throw new TeamError('INVALID');
            const team = structuredClone(this.team);
            const device = await digest(member_id);
            const person = identify(team, device, key_hash);
            if (!person.active) throw new TeamError('DENIED');
            const parsed = parseAvatarDataUrl(avatar);
            const key = 'avatar:' + person.id;
            const next = structuredClone(this.state);
            if (parsed === null) {
                delete person.avatar_ver;
                await this.storage.delete(key);
            } else {
                person.avatar_ver = (person.avatar_ver ?? 0) + 1;
                await this.storage.put(key, parsed);
            }
            for (const slot of next.queue) {
                if (slot.member?.number === person.id) {
                    if (person.avatar_ver) slot.member.avatar_ver = person.avatar_ver;
                    else delete slot.member.avatar_ver;
                }
            }
            if (next.previous?.number === person.id) {
                if (person.avatar_ver) next.previous.avatar_ver = person.avatar_ver;
                else delete next.previous.avatar_ver;
            }
            await this.storage.put({ team, 'queue-v2': next });
            this.team = team; this.state = next;
            return json({ number: person.id, avatar_ver: person.avatar_ver ?? 0 });
        }
        if (path === '/managed') {
            const input = parse(raw, true);
            const device = await digest(input.member_id!);
            const person = identify(this.team, device, input.key_hash);
            const current = this.state.queue[0];
            if (!person.active && !(current?.device === device && current.task_id === input.task_id && this.state.lock_token)) throw new TeamError('DENIED');
            input.member_id = person.id.padStart(64, '0');
            input.number = person.id;
            input.nickname = person.nickname;
            input.motto = person.motto;
            if (person.avatar_ver) input.avatar_ver = person.avatar_ver;
            return this.process(input, book, person.id, device);
        }
        const team = structuredClone(this.team);
        const now = Date.now();
        if (path === '/member' && raw.action === 'unbind' && this.state.lock_token && this.state.lock_expires > now
            && this.state.queue[0]?.device === await digest(String(raw.member_id))) throw new TeamError('DEVICE_BUSY');
        const result = await (path === '/admin' ? manage : membership)(team, book, raw, now);
        const write = raw.action !== 'list' && raw.action !== 'status';
        if (!write && path !== '/admin') return json(result);
        const next = structuredClone(this.state);
        pruneExpired(next, now);
        if (write) {
            if (path === '/admin' && (raw.action === 'clear_avatar' || raw.action === 'remove') && typeof raw.id === 'string') {
                await this.storage.delete('avatar:' + raw.id);
                for (const slot of next.queue) if (slot.member?.number === raw.id) delete slot.member.avatar_ver;
                if (next.previous?.number === raw.id) delete next.previous.avatar_ver;
            }
            for (const slot of next.queue.slice(next.lock_token ? 1 : 0)) {
                if (!team.members.some(p => p.active && p.devices.includes(slot.device!))) removeSlot(next, next.queue.indexOf(slot));
            }
        }
        // Serialize only display fields. A read-only view drops stale entries without a storage write.
        const response = path === '/admin' ? json({ ...result, version: VERSION, bound: Boolean(team.key),
            queue: { ...roster(next, ''), size: next.queue.length } }) : json(result);
        if (write) {
            await this.storage.put({ team, ledger: book, 'queue-v2': next });
            this.team = team; this.book = book; this.state = next;
        }
        return response;
    }
    private async process(input: Input, book?: Ledger, id?: string, device?: string): Promise<Response> {
        const next = structuredClone(this.state), now = Date.now();
        let changed = false, warning = false;
        pruneExpired(next, now);
        let index = next.queue.findIndex(slot => slot.task_id === input.task_id);
        const ownsLease = index === 0 && next.lock_token !== null && input.lock_token === next.lock_token;
        let error: QueueError | undefined;
        if (index >= 0 && (next.queue[index].member?.member_id !== input.member_id || next.queue[index].device !== device)) {
            error = new QueueError('LEASE_LOST', 409);
        } else if (input.action === 'join') {
            if (index < 0) {
                if (next.queue.length >= MAX_QUEUE_SIZE) error = new QueueError('QUEUE_FULL', 503);
                else {
                    enqueue(next, input, now);
                    if (book) {
                        next.queue.find(slot => slot.task_id === input.task_id)!.device = device;
                        if (input.balance !== undefined) {
                            sample(book, input.balance, input.rate!, now);
                            changed = true;
                        }
                    }
                }
            } else next.queue[index].last_seen = now;
        } else if (input.action === 'my-turn') {
            if (index >= 0) next.queue[index].last_seen = now;
        } else if (input.action === 'renew') {
            if (!ownsLease) error = new QueueError('LEASE_LOST', 409);
            else { next.lock_expires = now + LOCK_TIMEOUT_MS; next.queue[0].last_seen = now; }
        } else if (input.action === 'complete' || input.action === 'leave') {
            if (index === 0 && next.lock_token && !ownsLease) error = new QueueError('LEASE_LOST', 409);
            else if (input.action === 'complete' && !ownsLease) {
                // Already removed: idempotent acknowledgement, never affects a new holder.
                if (index >= 0) error = new QueueError('LEASE_LOST', 409);
            } else if (index >= 0) {
                if (input.action === 'complete' && input.success === true) {
                    next.previous = next.queue[index].member;
                    if (book && next.queue[index].cost) {
                        record(book, id!, next.queue[index].cost!, now);
                        changed = true;
                    }
                }
                removeSlot(next, index);
            }
        }
        index = next.queue.findIndex(slot => slot.task_id === input.task_id);
        if (!error && ['join', 'my-turn'].includes(input.action) && index === 0 && !next.lock_token) {
            if (book && next.queue[0].cost) {
                const decision = check(book, id!, next.queue[0].cost, now);
                if (!decision.allowed) {
                    removeSlot(next, 0);
                    await this.storage.put({ 'queue-v2': next, ledger: book });
                    this.state = next; this.book = book;
                    const limited = json({ error: decision.reason, retryMs: decision.retryMs }, 429);
                    limited.headers.set('Access-Control-Expose-Headers', 'Retry-After, X-Team-Reason');
                    if (decision.retryMs > 0) limited.headers.set('Retry-After', String(Math.ceil(decision.retryMs / 1000)));
                    limited.headers.set('X-Team-Reason', decision.reason);
                    return limited;
                }
                warning = decision.reason === 'warn';
            }
            next.lock_token = crypto.randomUUID(); next.lock_expires = now + LOCK_TIMEOUT_MS;
        }
        // Persist before granting/renewing a lease, so eviction/restart cannot grant it twice.
        if (book && changed) {
            await this.storage.put({ 'queue-v2': next, ledger: book });
            this.state = next; this.book = book;
        } else if (JSON.stringify(next) !== JSON.stringify(this.state)) {
            if (next.queue.length) await this.storage.put('queue-v2', next);
            else await this.storage.delete('queue-v2');
            this.state = next;
        }
        if (error) throw error;
        return json({ protocol: input.protocol, position: index, queue_size: next.queue.length,
            ...(book && { managed: true, warning }),
            ...(input.member_id && { roster: roster(next, input.member_id) }),
            lock_token: index === 0 ? next.lock_token : null,
            lease_ms: index === 0 && next.lock_token ? Math.max(0, next.lock_expires - now) : 0,
            poll_after_ms: 1500 });
    }
}
