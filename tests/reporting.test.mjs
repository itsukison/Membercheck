import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsAccess } from '../lib/analytics-access.ts';
import {
  monthlyReport,
  allRows,
  calendarConflicts,
  capacity,
  funnel,
  reconcile,
  shiftMonth,
  summarize,
  tokyoDay,
} from '../lib/reporting.ts';

const now = Date.parse('2026-12-26T02:00Z');
const booking = (id, props = {}) => ({
  id,
  tourist_id: 'user',
  client_email: 'guest@example.org',
  date: '2027-01-02',
  status: 'confirmed',
  stripe_payment_intent_id: 'intent-' + id,
  payment_confirmed: true,
  payment_status: 'paid',
  ...props,
});
const charge = (id, props = {}) => ({
  id: 'charge-' + id,
  intent: 'intent-' + id,
  currency: 'usd',
  created: now / 1000,
  amount_captured: 7000,
  amount_refunded: 0,
  disputed: false,
  ...props,
});

test('Tokyo calendar cutoffs and year rollover', () => {
  assert.equal(tokyoDay(Date.parse('2026-11-30T14:59:59Z')), '2026-11-30');
  assert.equal(tokyoDay(Date.parse('2026-11-30T15:00:00Z')), '2026-12-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});

test('paginate through the Supabase cap, propagate later failures', async () => {
  for (const length of [0, 999, 1000, 1619, 2000, 15237]) {
    const rows = Array.from({ length }, (_, i) => i);
    assert.deepEqual(await allRows(async (a, b) => ({ data: rows.slice(a, b + 1) })), rows);
  }
  await assert.rejects(allRows(async (a) => (a ? { error: 'timeout' } : { data: Array(1000).fill('x') })));
});

test('December audit fixture separates 25 retained charges from 26 scheduled shoots', () => {
  const ids = Array.from({ length: 27 }, (_, i) => i);
  const rows = ids.map((id) =>
    booking(id, { date: '2026-12-29', status: id === 0 ? 'completed' : 'confirmed' }),
  );
  const charges = ids.map((id) =>
    charge(id, {
      amount_refunded: id === 0 ? 7000 : 0,
      created: id === 26 ? Date.parse('2026-11-09') / 1000 : now / 1000,
    }),
  );
  const ledger = reconcile(rows, charges);
  const dec = summarize(ledger, '2026-12');
  assert.equal(dec.gross, 26);
  assert.equal(dec.paid, 25);
  assert.equal(dec.full, 1);
  assert.equal(dec.shoots, 26);
  assert.equal(dec.refunded, 7000);
  assert.equal(ledger.payments[0].mismatch, true);
  assert.equal(summarize(ledger, '2026-11').paid, 1);
});

test('full, partial, dispute, cancelled, internal, missing, reschedule and unmatched', () => {
  const bookings = [
    booking(1, { status: 'completed' }),
    booking(2),
    booking(3),
    booking(4, { status: 'cancelled' }),
    booking(5, { client_email: ' Studio.On.Snap@gmail.com ' }),
    booking(6),
    booking(7),
    booking(8, { status: 'completed' }),
  ];
  const ledger = reconcile(bookings, [
    charge(1, { amount_refunded: 7000 }),
    charge(2, { amount_refunded: 2300 }),
    charge(3, { disputed: true }),
    charge(4),
    charge(5),
    charge(7, { kind: 'reschedule_fee' }),
    charge(8),
    charge(9),
  ]);
  assert.deepEqual(summarize(ledger, '2026-12'), {
    month: '2026-12',
    gross: 5,
    paid: 1,
    full: 1,
    partial: 1,
    disputes: 1,
    cancelled: 1,
    shoots: 0,
    captured: 35000,
    refunded: 9300,
    unmatched: 1,
  });
  assert.equal(ledger.exclusions, 1);
  assert.equal(ledger.payments[6].outcome, 'unverified');
  assert.equal(ledger.payments[8].outcome, 'paid');
  assert.equal(ledger.payments[2].mismatch, true);
  assert.doesNotMatch(JSON.stringify(ledger), /gmail|@|intent-|charge-/);
});

test('do not double-count charges or trust conflicting identifiers', () => {
  const rows = [
    booking(1),
    booking(2, { stripe_payment_intent_id: 'intent-1' }),
    booking(3),
    booking(4),
    booking(5, { stripe_payment_intent_id: null, stripe_charge_id: 'charge-5' }),
  ];
  const ledger = reconcile(rows, [
    charge(1),
    charge(3, { bookingId: 'other' }),
    charge(4, { currency: 'jpy' }),
    charge(5),
  ]);
  assert.equal(summarize(ledger, '2026-12').paid, 1);
  assert.equal(ledger.payments[5].outcome, 'paid');
});

const shift = { date: '2026-12-28', member_id: 'a', start_minutes: 960, end_minutes: 1140 };
const hold = {
  date: shift.date,
  assigned_member_id: 'a',
  start_minutes: 990,
  end_minutes: 1040,
  status: 'confirmed',
};
test('locations deduplicate, simultaneous staff add, half-hours never overlap, notice enforced', () => {
  const shifts = [shift, shift, { ...shift, member_id: 'b' }, { ...shift, date: '2026-12-27' }];
  const s = capacity(shifts, [hold], now);
  assert.deepEqual(s, {
    hours: 9,
    staff: 2,
    maximum: 9,
    remaining: 4,
    short: 10,
    days: 1,
    early: 1,
    occupiedHours: 1,
  });
  assert.deepEqual(
    capacity(
      shifts,
      [{ ...hold, status: 'pending_payment', payment_expires_at: new Date(now + 1).toISOString() }],
      now,
    ),
    s,
  );
  for (const status of ['completed', 'cancelled', 'pending_payment']) {
    assert.equal(
      capacity(shifts, [{ ...hold, status, payment_expires_at: new Date(now - 1).toISOString() }], now)
        .remaining,
      6,
    );
  }
});

test('two adjacent half-hour shifts cannot cover a longer session', () => {
  assert.equal(
    capacity(
      [
        { ...shift, end_minutes: 990 },
        { ...shift, start_minutes: 990, end_minutes: 1020 },
      ],
      [],
      now,
    ).maximum,
    0,
  );
});

test('ordered sessions, repeated steps, separate people, late entries, failed checkout and retries', () => {
  const ledger = reconcile([booking(1), booking(2)], [charge(1), charge(2, { amount_refunded: 7000 })]);
  const events = (id, steps, user = 'user') =>
    steps.map((n) => ({
      tourist_id: user,
      session_id: id,
      event_type: typeof n === 'number' ? 'booking_step_entered' : 'payment_initiated',
      properties: typeof n === 'number' ? { step: n } : { booking_id: n },
    }));
  const sequence = [1, 2, 3, 4, 5, 6, 7];
  const logs = [
    ...events('a', [1, 1, 3, ...sequence, '2', '1', '1']),
    ...events('a', [...sequence, '1'], 'someone-else'),
    ...events('b', [3, 4, 3]),
    ...events('c', [1, 2, 3, 5, 7, '1']),
  ];
  assert.deepEqual(funnel(logs, ledger), [3, 3, 3, 2, 2, 2, 2, 2, 1]);
  assert.deepEqual(funnel(logs, ledger, 3), [4, 3, 2, 2, 2, 2, 1]);
  assert.deepEqual(funnel(logs, null, 3), [4, 3, 2, 2, 2, 2]);
});

test('flag future completed shoots with a payment balance even when calendar allows resale', () => {
  const rows = [booking(1, { status: 'completed' }), booking(2, { status: 'completed' }), booking(3)];
  const ledger = reconcile(rows, [charge(1), charge(2, { amount_refunded: 7000 }), charge(3)]);
  assert.deepEqual(
    calendarConflicts(ledger, '2027-01', '2026-12-26').map(([id]) => id),
    ['1'],
  );
  assert.equal(calendarConflicts(ledger, '2027-01', '2027-01-03').length, 0);
});

test('only the two active leader accounts can open analytics', () => {
  const shion = { id: 'aca9e175-ca9f-4b1f-a9e6-42759a013be3', role: 'Leader', status: 'Active' };
  const itsuki = { ...shion, id: 'ebc39cab-b673-47d4-a869-b9813b3ff74a' };
  assert.equal(analyticsAccess(shion), 'owner');
  assert.equal(analyticsAccess(itsuki), 'summary');
  for (const member of [shion, itsuki]) {
    assert.equal(analyticsAccess({ ...member, role: 'Photographer' }), null);
    assert.equal(analyticsAccess({ ...member, status: 'Inactive' }), null);
    assert.equal(analyticsAccess({ ...member, status: 'On Leave' }), null);
  }
  assert.equal(analyticsAccess({ ...itsuki, id: 'other', name: 'Shion', canViewFinances: true }), null);
  assert.equal(analyticsAccess(null), null);
});

test('Itsuki gets the same monthly totals without any individual records', () => {
  const ledger = reconcile([booking('private-booking')], [charge('private-booking')]);
  const args = [
    '2026-12',
    capacity([], [], now),
    [
      {
        tourist_id: 'private-customer',
        session_id: 'private-session',
        event_type: 'booking_step_entered',
        properties: { step: 1 },
      },
    ],
    ledger,
  ];
  const summary = monthlyReport(...args, 'summary');
  const owner = monthlyReport(...args, 'owner');
  assert.deepEqual(owner.ledger, ledger);
  assert.equal('ledger' in summary, false);
  assert.equal(summary.finances.months.at(-1).paid, 1);
  assert.deepEqual(summary.finances, owner.finances);
  assert.doesNotMatch(JSON.stringify(summary), /private-|user|guest@/);
});
