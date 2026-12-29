import { configure, settle, summary, type Ledger } from './ledger';

export interface Person {
    id: string; note: string; nickname: string; motto: string; active: boolean;
    devices: string[]; invitation?: { hash: string; expires: number };
    avatar_ver?: number;
}
export interface Team { next: number; members: Person[]; key?: string }
export const newTeam = (): Team => ({ next: 1, members: [] });
export const activeIds = (team: Team) => team.members.filter(p => p.active && p.devices.length).map(p => p.id);
export class TeamError extends Error {}
const valid = (value: unknown, length: number): value is string => typeof value === 'string' && value.length <= length
    && !/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
const within = (n: unknown, max: number): n is number => typeof n === 'number' && n >= 0 && n <= max;
export const MAX_AVATAR_BYTES = 16 * 1024;
const AVATAR_DATA_URL = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/;

export function parseAvatarDataUrl(value: unknown): { type: string; bytes: Uint8Array } | null {
    if (value === '') return null;
    if (typeof value !== 'string') throw new TeamError('INVALID');
    const match = AVATAR_DATA_URL.exec(value);
    if (!match) throw new TeamError('INVALID');
    let raw: string;
    try { raw = atob(match[2]); } catch { throw new TeamError('INVALID'); }
    if (!raw.length || raw.length > MAX_AVATAR_BYTES) throw new TeamError('INVALID');
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return { type: match[1], bytes };
}

export async function digest(value: string) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
export function identify(team: Team, device: string, key: string) {
    const person = team.members.find(p => p.devices.includes(device));
    if (!person || key !== team.key) throw new TeamError('DENIED');
    return person;
}
const shared = ({ mode, daily, reserve, rate, balance, asOf }: Ledger) => ({ mode, daily, reserve, rate, balance, asOf });
type Fields = Record<string, unknown>;

/** Mutations run on copies, serialized with generation leases by the same Durable Object. */
export async function manage(team: Team, book: Ledger, data: Fields, now: number) {
    let invite: string | undefined;
    const { action, id, note, active, mode, daily, reserve } = data;
    let person = team.members.find(p => p.id === id);
    if (action === 'policy') {
        if ((mode !== 'observe' && mode !== 'protect' && mode !== 'fair') || !within(daily, 100) || !within(reserve, 50)) throw new TeamError('INVALID');
        configure(book, mode, daily, reserve, now);
    } else if (action === 'invite') {
        if (id === undefined) {
            if (team.members.length >= 64) throw new TeamError('LIMIT');
            if (!valid(note ?? '', 40)) throw new TeamError('INVALID');
            person = { id: String(team.next++).padStart(3, '0'), note: String(note ?? '').trim(), active: true, nickname: '', motto: '', devices: [] };
            team.members.push(person);
        }
        if (!person) throw new TeamError('NOT_FOUND');
        if (person.devices.length >= 6) throw new TeamError('LIMIT');
        invite = crypto.randomUUID().replaceAll('-', '');
        person.invitation = { hash: await digest(invite), expires: now + 86400000 };
    } else if (action !== 'list') {
        if (!person) throw new TeamError('NOT_FOUND');
        if (action === 'update' && typeof active === 'boolean' && valid(note, 40)) {
            person.note = note.trim();
            person.active = active;
        } else if (action === 'clear_avatar') {
            delete person.avatar_ver;
        } else if (action === 'revoke') {
            person.active = false;
            person.devices = [];
            delete person.invitation;
        } else if (action === 'remove') {
            team.members.splice(team.members.indexOf(person), 1);
        } else throw new TeamError('INVALID');
    }
    const policy = settle(book, activeIds(team), now);
    return { ...shared(book), invite, members: team.members.map(p => ({ id: p.id, note: p.note, nickname: p.nickname,
        active: p.active, devices: p.devices.length, pending: (p.invitation?.expires ?? 0) > now,
        ...(p.avatar_ver ? { avatar_ver: p.avatar_ver } : {}), usage: summary(book, p.id, now, policy) })) };
}

/** A device authenticates with a locally derived secret, never with the nickname or public number. */
export async function membership(team: Team, book: Ledger, data: Fields, now: number) {
    const { action, invite, nickname, motto, member_id, key_hash } = data;
    if (typeof member_id !== 'string' || !/^[a-f0-9]{64}$/.test(member_id)
        || typeof key_hash !== 'string' || !/^[a-f0-9]{64}$/.test(key_hash)) throw new TeamError('INVALID');
    const device = await digest(member_id);
    if (action === 'unbind') {
        const person = identify(team, device, key_hash);
        person.devices = person.devices.filter(id => id !== device);
        settle(book, activeIds(team), now);
        return { unbound: true };
    }
    if (action === 'redeem') {
        if (typeof invite !== 'string' || !/^[a-f0-9]{32}$/.test(invite)) throw new TeamError('INVALID');
        const hash = await digest(invite);
        const invited = team.members.find(p => p.invitation?.hash === hash);
        if (!invited?.active || !invited.invitation || invited.invitation.expires <= now) throw new TeamError('INVITE_INVALID');
        if (team.key && team.key !== key_hash) throw new TeamError('KEY_MISMATCH');
        if (team.members.some(p => p.devices.includes(device))) throw new TeamError('ALREADY_JOINED');
        team.key = key_hash;
        invited.devices.push(device);
        delete invited.invitation;
    } else if (action !== 'status' && action !== 'profile') throw new TeamError('INVALID');
    const person = identify(team, device, key_hash);
    if (!person.active) throw new TeamError('DENIED');
    if (action === 'profile' || !person.nickname) {
        if (!valid(nickname, 24) || !nickname.trim() || !valid(motto, 80)) throw new TeamError('INVALID');
        person.nickname = nickname.trim();
        person.motto = motto.trim();
    }
    const policy = settle(book, activeIds(team), now);
    return { ...shared(book), activeCount: book.active.length, number: person.id,
        nickname: person.nickname, motto: person.motto,
        ...(person.avatar_ver ? { avatar_ver: person.avatar_ver } : {}),
        usage: summary(book, person.id, now, policy) };
}
