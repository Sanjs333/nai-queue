import { publicPage, VERSION } from './public';
import { adminPage } from './admin';
import { digest, identify, manage, membership, newTeam, TeamError, type Team } from './team';
import { check, createLedger, record, sample, type Ledger } from './ledger';

/** Per-key renewable leases. Protocol 3 rotates members, protocol 2 keeps anonymous FIFO tasks. */
const LOCK_TIMEOUT_MS = 60_000;
const WAITER_TIMEOUT_MS = 120_000;
const MAX_QUEUE_SIZE = 100;
const MAX_BODY_BYTES = 4096;
const MAX_RESPONSE_BYTES = 96 * 1024;
const ACTIONS = new Set(['join', 'my-turn', 'renew', 'complete', 'leave']);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MEMBER_ID = /^[a-f0-9]{64}$/;
const CONTROL_TEXT = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
type Protocol = 2 | 3;
interface Env { QUEUE: DurableObjectNamespace; ADMIN_TOKEN?: string }
interface Member { member_id: string; nickname: string; motto: string; number?: string }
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
async function readBody(request: Request) {
    if (request.method !== 'POST') throw new QueueError('METHOD_NOT_ALLOWED', 405);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) throw new QueueError('BAD_CONTENT_TYPE', 415);
    if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) throw new QueueError('BODY_TOO_LARGE', 413);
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
            if (bytes > MAX_BODY_BYTES) { void reader.cancel().catch(() => {}); throw new QueueError('BODY_TOO_LARGE', 413); }
            text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
    } finally { reader.releaseLock(); }
    let raw;
    try { raw = JSON.parse(text); } catch { throw new QueueError('BAD_JSON', 400); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new QueueError('BAD_REQUEST', 400);
    return raw;
}
function parse(raw: Awaited<ReturnType<typeof readBody>>, managed: boolean): Input {
    if (raw.protocol !== 2 && raw.protocol !== 3) throw new QueueError('UPGRADE_REQUIRED', 426);
    const fields = ['protocol', 'action', 'key_hash', 'task_id', 'lock_token'];
    if (raw.protocol === 3) {
        fields.push('member_id');
        if (managed && raw.action === 'join') {
            fields.push('cost', 'balance', 'rate');
            const percent = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
            if (!percent(raw.cost) || (raw.balance !== undefined && (!percent(raw.balance) || !percent(raw.rate)))) throw new QueueError('UPGRADE_REQUIRED', 426);
        }
        if (raw.action === 'join') fields.push('nickname', 'motto');
        if (raw.action === 'complete') fields.push('success');
        if (typeof raw.member_id !== 'string' || !MEMBER_ID.test(raw.member_id)
            || (raw.nickname !== undefined && !validText(raw.nickname, 24))
            || (raw.motto !== undefined && !validText(raw.motto, 80))
            || (raw.success !== undefined && typeof raw.success !== 'boolean')) throw new QueueError('BAD_REQUEST', 400, 3);
    }
    if (Object.keys(raw).some(key => !fields.includes(key))
        || !ACTIONS.has(raw.action) || typeof raw.key_hash !== 'string' || !/^[a-f0-9]{64}$/i.test(raw.key_hash)
        || typeof raw.task_id !== 'string' || !ID.test(raw.task_id)
        || (raw.lock_token !== undefined && (typeof raw.lock_token !== 'string' || !ID.test(raw.lock_token)))
        || (['renew', 'complete'].includes(raw.action) && !raw.lock_token)) throw new QueueError('BAD_REQUEST', 400, raw.protocol);
    return { protocol: raw.protocol, action: raw.action, key_hash: raw.key_hash.toLowerCase(), task_id: raw.task_id,
        ...(raw.protocol === 3 && { member_id: raw.member_id }),
        ...(raw.cost !== undefined && { cost: raw.cost }),
        ...(raw.balance !== undefined && { balance: raw.balance, rate: raw.rate }),
        ...(raw.nickname !== undefined && { nickname: raw.nickname.trim() }),
        ...(raw.motto !== undefined && { motto: raw.motto.trim() }),
        ...(raw.success !== undefined && { success: raw.success }),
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
            const managed = env.ADMIN_TOKEN !== undefined;
            const invalid = managed && (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.trim().length < 24);
            if (request.method === 'GET') {
                const mode = invalid || !env.QUEUE ? 'invalid' : managed ? 'managed' : 'legacy';
                if (path === '/health') return json({ ok: mode !== 'invalid', version: VERSION, mode,
                    protocols: mode === 'legacy' ? [2, 3] : mode === 'managed' ? [3] : [] }, mode === 'invalid' ? 503 : 200);
                if (path === '/' || path === '/help' || (path === '/admin' && mode !== 'managed')) {
                    return publicPage(mode, path !== '/');
                }
            }
            if (invalid) throw new QueueError('ADMIN_CONFIGURATION', 503);
            const admin = managed && path === '/admin';
            if (admin && request.method === 'GET') return adminPage();
            const raw = await readBody(request);
            const member = managed && ['profile', 'status', 'redeem', 'unbind'].includes(raw.action);
            let input, route = managed ? 'managed' : '';
            if (admin) {
                if (typeof raw.secret !== 'string' || await digest(raw.secret) !== await digest(env.ADMIN_TOKEN!)) throw new TeamError('DENIED');
                const { action, id, note, active, mode, daily, reserve } = raw;
                input = { action, id, note, active, mode, daily, reserve };
                route = 'admin';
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
    const member = input.member_id ? { member_id: input.member_id, nickname: input.nickname ?? '', motto: input.motto ?? '', number: input.number } : undefined;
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
        ...(member?.number && { number: member.number }) });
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
            const path = new URL(request.url).pathname;
            const raw = await readBody(request);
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
                    limited.headers.set('Retry-After', String(Math.ceil(decision.retryMs / 1000)));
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
