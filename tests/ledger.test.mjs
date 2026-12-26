import test from 'node:test';
import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import { check, configure, createLedger, record, sample, settle, summary } from '../src/ledger.ts';

const minute = 60_000, hour = 60 * minute, day = 24 * hour, epoch = 20_000 * day;
const ids = ['a', 'b', 'c', 'd', 'e'];
function fixture(balance = 80, rate = 15, members = ids) {
    const book = createLedger();
    settle(book, members, epoch);
    sample(book, balance, rate, epoch);
    return book;
}

test('changes in membership settle the old share before changing the divisor', () => {
    const book = fixture(80, 12, ['a', 'b']);
    record(book, 'a', 4, epoch);
    settle(book, ['a', 'c', 'd'], epoch + day / 2);
    assert.equal(summary(book, 'a', epoch + day / 2).credit, 5);
    assert.equal(summary(book, 'c', epoch + day / 2).credit, 4);
    settle(book, ['a', 'b', 'c', 'd'], epoch + day);
    assert.equal(summary(book, 'a', epoch + day).credit, 7);
    assert.equal(summary(book, 'b', epoch + day).credit, 9);
    assert.equal(summary(book, 'c', epoch + day).credit, 6);
    settle(book, [], epoch + day);
    settle(book, ['a'], epoch + 10 * day);
    assert.equal(summary(book, 'a', epoch + 10 * day).credit, 7);
    assert.equal(summary(book, 'a', epoch + 20 * day).credit, 36);
});

test('unknown, stale and observe-only readings never deny access; a measured rate overrides the fallback', () => {
    const book = fixture(4, 0);
    assert.equal(check(book, 'a', 1, epoch).reason, 'warn');
    configure(book, 'observe', 12, 5, epoch);
    assert.equal(book.rate, 12);
    assert.equal(check(book, 'a', 1, epoch).reason, 'warn');
    sample(book, 4, 14, epoch);
    configure(book, 'protect', 10, 5, epoch);
    assert.equal(book.rate, 14);
    assert.equal(check(book, 'a', 1, epoch).reason, 'reserve');
    assert.equal(check(book, 'a', 1, epoch + hour).reason, 'warn');
    sample(book, 4, 0, epoch + hour);
    assert.equal(book.rate, 10);
});

test('a low balance is prorated once and repeated readings cannot refund the same spend', () => {
    const book = fixture(8, 12, ['a', 'b', 'c']);
    for (const id of ['a', 'b', 'c']) {
        assert.equal(check(book, id, 1.01, epoch).reason, 'reserve');
        assert.equal(check(book, id, 1, epoch).allowed, true);
        record(book, id, 1, epoch);
        sample(book, 8, 12, epoch);
        assert.equal(check(book, id, 0.01, epoch).reason, 'reserve');
    }
    assert.equal(book.balance, 5);
});

test('a burst gets a bounded cooldown and retries do not extend it or occupy other shares', () => {
    const book = fixture();
    record(book, 'a', 6, epoch);
    const first = check(book, 'a', 0.1, epoch);
    assert.equal(first.reason, 'cooldown');
    assert.equal(check(book, 'a', 0.1, epoch + minute).retryMs, first.retryMs - minute);
    assert.equal(check(book, 'b', 0.1, epoch + minute).reason, 'ok');
    assert.equal(check(book, 'a', 0.1, epoch + first.retryMs).allowed, true);
    assert.equal(summary(book, 'a', epoch + first.retryMs).day.count, 1);
});

test('deactivation releases a reserved share but reactivation never resets a spend', () => {
    const book = fixture(8, 12, ['a', 'b', 'c']);
    record(book, 'b', 0.5, epoch);
    assert.equal(check(book, 'a', 1.5, epoch).reason, 'reserve');
    settle(book, ['a', 'c'], epoch);
    assert.equal(check(book, 'a', 1.5, epoch).allowed, true);
    settle(book, ['a', 'b', 'c'], epoch);
    assert.equal(check(book, 'a', 1.5, epoch).reason, 'reserve');
    assert.equal(summary(book, 'b', epoch).credit, 3.5);
    assert.equal(summary(book, 'b', epoch).day.count, 1);
});

test('a high share of a small total and using saved credit do not independently trigger a pause', () => {
    const book = fixture();
    record(book, 'a', 1, epoch);
    assert.equal(check(book, 'a', 0.2, epoch).reason, 'ok');
    sample(book, 90, 15, epoch + 3 * day);
    record(book, 'a', 5, epoch + 3 * day);
    assert.equal(check(book, 'a', 0.2, epoch + 3 * day).reason, 'ok');
});

test('a steady hourly stream eventually reaches protection without any single burst', () => {
    const book = fixture();
    for (let i = 0; i < 8; i++) {
        const now = epoch + hour * i;
        sample(book, 80, 15, now);
        assert.equal(check(book, 'a', 1, now).allowed, true);
        record(book, 'a', 1, now);
        if (i === 3) assert.equal(check(book, 'a', 1, now).reason, 'pace');
    }
    const now = epoch + 7 * hour;
    assert.equal(summary(book, 'a', now).hour.cost, 1);
    assert.equal(check(book, 'a', 0.1, now).reason, 'cooldown');
    assert.equal(check(book, 'c', 0.1, now).reason, 'ok');
});

test('team depletion reduces borrowing without penalizing infrequent users', () => {
    const book = fixture();
    const later = epoch + 2 * hour;
    record(book, 'a', 4, epoch);
    sample(book, 77, 15, later);
    const busy = structuredClone(book);
    for (const id of ids.slice(1)) record(busy, id, 3, later);
    for (const current of [book, busy]) record(current, 'a', 1, later);
    assert.equal(check(book, 'a', 0.1, later).reason, 'pace');
    assert.equal(check(busy, 'a', 0.1, later).reason, 'cooldown');
    assert.equal(check(busy, 'b', 0.1, later).allowed, true);
});

test('rolling windows survive structured storage, evict old entries and stay within a single DO value', () => {
    const members = Array.from({ length: 64 }, (_, i) => String(i).padStart(64, '0'));
    const book = fixture(80, 15, members);
    const id = members[0];
    record(book, id, 0.023, epoch);
    record(book, id, 0.001, epoch + minute);
    const saved = structuredClone(book);
    assert.ok(serialize(saved).length < 128 * 1024);
    assert.deepEqual(summary(saved, id, epoch + hour).hour, { count: 1, cost: 0.001 });
    assert.deepEqual(summary(saved, id, epoch + day).day, { count: 0, cost: 0 });
    assert.deepEqual(summary(saved, id, epoch + day).week, { count: 2, cost: 0.024 });
    record(saved, id, 0.031, epoch + 7 * day);
    assert.deepEqual(summary(saved, id, epoch + 7 * day).week, { count: 1, cost: 0.031 });
    assert.equal(summary(saved, id, epoch + 14 * day).week.count, 0);
});
