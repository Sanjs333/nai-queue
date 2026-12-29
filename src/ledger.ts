/** All amounts are percentage points of the shared V5 allowance. Times are server milliseconds. */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK_HOURS = 7 * 24;
const BUCKETS = 60 + WEEK_HOURS;
const EPSILON = 1e-9;
const NEAR_LIMIT = 0.95;

interface Account {
    credit: number;
    protected: number;
    funded: boolean;
    last: number;
    until: number;
    resumeCredit?: number;
    // Durable Object structured storage keeps these two rings at 1,368 bytes per member.
    counts: Uint16Array;
    costs: Uint32Array;
}

export interface Ledger {
    mode: 'observe' | 'protect' | 'fair';
    daily: number;
    reserve: number;
    rate: number;
    balance: number | null;
    asOf: number;
    measuredRate: number;
    measuredBalance: number | null;
    settled: number;
    active: string[];
    accounts: Record<string, Account>;
}

/** A new queue has no trusted recovery rate or shared balance yet. */
export function createLedger(): Ledger {
    return { mode: 'protect', daily: 0, reserve: 1, rate: 0, balance: null, asOf: 0,
        measuredRate: 0, measuredBalance: null, settled: 0, active: [], accounts: {} };
}

const share = (book: Ledger) => book.rate / Math.max(1, book.active.length);
const fresh = (book: Ledger, now: number) => book.rate > 0 && book.balance !== null && now - book.asOf < HOUR;

function allocate(book: Ledger, elapsed: number) {
    const daily = share(book);
    let total = 0;
    for (const id of book.active) {
        const person = book.accounts[id] ??= { credit: 0, protected: 0, funded: false, last: 0, until: 0,
            counts: new Uint16Array(BUCKETS), costs: new Uint32Array(BUCKETS) };
        if (!daily) continue;
        const refill = person.funded ? daily * elapsed / DAY : daily;
        person.funded = true;
        person.credit = Math.min(3 * daily, person.credit + refill);
        person.protected = Math.min(daily, Math.max(0, person.credit), person.protected + refill);
        total += person.protected;
    }
    // Save the allocation itself. Recomputing the proportions after every image would let
    // the first spender repeatedly take a fraction of the other members' remaining shares.
    const available = Math.max(0, (book.balance ?? 0) - book.reserve);
    if (fresh(book, book.settled) && total > available) {
        for (const id of book.active) book.accounts[id].protected *= available / total;
    }
}

/** Accrue at the old headcount, then change the divisor without refilling existing members. */
export function settle(book: Ledger, active: string[], now: number) {
    const elapsed = Math.max(0, now - book.settled);
    book.settled = Math.max(book.settled, now);
    if (book.balance !== null) book.balance = Math.min(100, book.balance + book.rate * elapsed / DAY);
    if (elapsed) allocate(book, elapsed);
    book.active = [...new Set(active)];
    allocate(book, 0);
    return limits(book);
}

/** Apply administrator settings. A reported recovery rate takes precedence over the fallback. */
export function configure(book: Ledger, mode: Ledger['mode'], daily: number, reserve: number, now: number): void {
    settle(book, book.active, now);
    book.mode = mode;
    book.daily = daily;
    book.rate = book.measuredRate || daily;
    book.reserve = reserve;
    allocate(book, 0);
    limits(book);
}

/** Accept a subscription observation, without repeatedly refunding spends on a rounded reading. */
export function sample(book: Ledger, balance: number, rate: number, now: number): void {
    if (now < book.asOf || !Number.isFinite(balance) || balance < 0 || balance > 100) return;
    settle(book, book.active, now);
    book.balance = balance === book.measuredBalance && fresh(book, now) ? Math.min(book.balance!, balance) : balance;
    book.measuredBalance = balance;
    book.asOf = now;
    book.measuredRate = Number.isFinite(rate) && rate > 0 ? rate : 0;
    book.rate = book.measuredRate || book.daily;
    allocate(book, 0);
    limits(book);
}

function windowTotals(person: Account | undefined, now: number, hours: number) {
    const [unit, size, offset] = hours === 1 ? [MINUTE, 60, 0] : [HOUR, WEEK_HOURS, 60];
    let count = 0, cost = 0;
    if (person) {
        const last = Math.floor(person.last / unit);
        const first = Math.max(last, Math.floor(now / unit)) - (hours === 1 ? 60 : hours) + 1;
        for (let bucket = first; bucket <= last; bucket++) {
            const index = offset + ((bucket % size) + size) % size;
            count += person.counts[index];
            cost += person.costs[index];
        }
    }
    return { count, cost: cost / 1000 };
}

/** One team-wide calculation per settlement, shared by all rows on the admin page. */
function limits(book: Ledger, spend?: { id: string; cost: number }) {
    const now = book.settled, daily = share(book);
    let teamDay = 0, teamWeek = 0;
    for (const member of Object.values(book.accounts)) {
        teamDay += windowTotals(member, now, 24).cost;
        teamWeek += windowTotals(member, now, WEEK_HOURS).cost;
    }
    const draining = teamDay > book.rate + EPSILON || teamWeek > 7 * book.rate + EPSILON;
    const balance = book.balance ?? 0;
    const tier = balance >= 70 ? 3 : balance >= 40 ? 2 : balance >= 20 ? 1 : 0;
    const factor = [0, 0.5, 1, 2][Math.max(0, tier - Number(draining))];
    const enabled = fresh(book, now) && book.mode !== 'observe';
    const borrowLimit = enabled ? (book.mode === 'fair' ? 0 : daily * factor) : null;
    for (const id of book.active) {
        const person = book.accounts[id];
        // Old time-only cooldowns have no recovery target. Re-evaluate the actual debt.
        person.until = 0;
        if (book.mode !== 'protect') {
            delete person.resumeCredit;
            continue;
        }
        if (borrowLimit === null) continue;
        // Discrete image costs rarely hit the limit exactly. Only a successful debit
        // can exhaust the last fraction of the allowance this way.
        const debt = -person.credit;
        const exhausted = debt >= borrowLimit - EPSILON || (id === spend?.id
            && debt >= NEAR_LIMIT * borrowLimit && debt + spend.cost > borrowLimit + EPSILON);
        if (person.resumeCredit !== undefined || (debt > EPSILON && exhausted)) {
            // A more generous tier cannot unwind an existing freeze early.
            const target = Math.max(person.resumeCredit ?? -Infinity, -borrowLimit / 2);
            if (person.credit + EPSILON >= target) {
                delete person.resumeCredit;
            } else {
                person.resumeCredit = target;
                person.until = now + recoveryTime(target - person.credit, daily);
            }
        }
    }
    return { daily, draining, borrowLimit };
}

function recoveryTime(deficit: number, daily: number) {
    const ms = Math.max(1, Math.round(deficit / daily * DAY));
    return Number.isSafeInteger(ms) && ms > 0 && ms <= 8e15 ? ms : 0;
}

/** Read rolling totals at minute resolution for the hour and hourly resolution for day/week. */
export function summary(book: Ledger, id: string, now: number, policy = settle(book, book.active, now)) {
    const person = book.accounts[id];
    const active = book.active.includes(id) && policy.borrowLimit !== null;
    return { hour: windowTotals(person, now, 1), day: windowTotals(person, now, 24),
        week: windowTotals(person, now, WEEK_HOURS), credit: person?.credit ?? 0,
        borrowLimit: policy.borrowLimit, draining: policy.draining,
        resumeCredit: active ? person?.resumeCredit ?? null : null, until: active ? person?.until ?? 0 : 0 };
}

/** Check the projected debit without treating a rejected image as actual debt. */
export function check(book: Ledger, id: string, cost: number, now: number) {
    const result = (reason: 'ok' | 'warn' | 'pace' | 'cooldown' | 'quota' | 'reserve', retryMs = 0) =>
        ({ allowed: reason === 'ok' || reason === 'warn', reason, retryMs: Math.ceil(retryMs) });
    const policy = settle(book, book.active, now);
    if (!fresh(book, now)) return result('warn');
    const { daily, draining, borrowLimit } = policy;
    const usage = summary(book, id, now, policy);
    const remaining = usage.credit - cost;
    const sustained = usage.day.cost > daily || usage.week.cost > daily * 7;
    const burst = usage.hour.cost >= daily * 2;
    const warn = remaining < daily / 5 || (draining && sustained);
    let available = book.balance! - book.reserve;
    for (const other of book.active) if (id !== other) available -= book.accounts[other].protected;
    if (borrowLimit === null) return result(warn || cost > available ? 'warn' : 'ok');
    if (cost > available + EPSILON) return result('reserve', MINUTE);
    if (usage.resumeCredit !== null) return result('cooldown', usage.until - now);
    if (remaining < -borrowLimit - EPSILON) {
        const possible = cost <= 3 * daily + borrowLimit + EPSILON;
        return result('quota', possible ? recoveryTime(-borrowLimit - remaining, daily) : 0);
    }
    if (usage.credit < -EPSILON) {
        const interval = burst || (sustained && draining) ? 3 * MINUTE : sustained ? MINUTE : MINUTE / 2;
        const wait = book.accounts[id].last + interval - now;
        if (wait > 0) return result('pace', wait);
    }
    return result(warn ? 'warn' : 'ok');
}

/** The lease owner calls this once per confirmed successful V5 image. */
export function record(book: Ledger, id: string, cost: number, now: number): void {
    settle(book, book.active, now);
    now = book.settled;
    const person = book.accounts[id];
    if (!person || !Number.isFinite(cost) || cost <= 0 || cost > 100) return;
    const amount = Math.max(1, Math.round(cost * 1000));
    for (const [unit, size, offset] of [[MINUTE, 60, 0], [HOUR, WEEK_HOURS, 60]]) {
        const current = Math.floor(now / unit);
        const start = Math.max(Math.floor(person.last / unit) + 1, current - size + 1);
        for (let bucket = start; bucket <= current; bucket++) {
            const index = offset + bucket % size;
            person.counts[index] = person.costs[index] = 0;
        }
        const index = offset + current % size;
        person.counts[index] = Math.min(65535, person.counts[index] + 1);
        person.costs[index] = Math.min(0xffffffff, person.costs[index] + amount);
    }
    person.last = now;
    person.credit -= cost;
    person.protected = Math.max(0, person.protected - cost);
    if (book.balance !== null) book.balance = Math.max(0, book.balance - cost);
    limits(book, { id, cost });
}
