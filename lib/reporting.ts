// All calendar dates in the portal refer to Tokyo. Stripe timestamps are seconds.
export function tokyoDay(ms = Date.now()) {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
}

export function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
}

export async function allRows<T>(
  read: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + 999);
    if (error || !data) throw new Error('Could not load the complete report.');
    if (!data.length) return rows;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

export type Booking = {
  id: string;
  tourist_id: string;
  client_email: string;
  date: string;
  status: string;
  created_at: string;
  payment_status: string;
  payment_confirmed: boolean;
  stripe_charge_id: string | null;
  stripe_payment_intent_id: string | null;
  refund_amount_cents: number | null;
};

export type Charge = {
  id: string;
  intent: string | null;
  created: number;
  amount_captured: number;
  amount_refunded: number;
  currency: string;
  disputed: boolean;
  kind?: string;
  bookingId?: string;
};

type Outcome = 'paid' | 'refunded' | 'partially_refunded' | 'disputed' | 'cancelled' | 'unverified';
export type Payment = {
  day: string | null;
  shoot: string;
  completed: boolean;
  customer: string;
  outcome: Outcome;
  captured: number;
  refunded: number;
  mismatch: boolean;
};

export type Ledger = {
  payments: Record<string, Payment>;
  unmatched: string[];
  exclusions: number;
};

export function reconcile(bookings: Booking[], charges: Charge[]): Ledger {
  const byId = new Map(charges.map((c) => [c.id, c]));
  const byIntent = new Map<string, Charge[]>();
  for (const c of charges) {
    if (c.intent) byIntent.set(c.intent, [...(byIntent.get(c.intent) ?? []), c]);
  }
  const used = new Set<string>();
  const matches = bookings.map((b) => {
    const direct = b.stripe_charge_id ? byId.get(b.stripe_charge_id) : undefined;
    const intents = b.stripe_payment_intent_id ? byIntent.get(b.stripe_payment_intent_id) : undefined;
    const c = direct ?? (intents?.length === 1 ? intents[0] : undefined);
    if (
      !c ||
      c.kind === 'reschedule_fee' ||
      (c.bookingId && c.bookingId !== b.id) ||
      (b.stripe_charge_id && b.stripe_charge_id !== c.id) ||
      (b.stripe_payment_intent_id && c.intent !== b.stripe_payment_intent_id)
    )
      return;
    return c;
  });
  const duplicates = new Set<string>();
  for (const c of matches) {
    if (!c) continue;
    if (used.has(c.id)) duplicates.add(c.id);
    used.add(c.id);
  }
  const payments: Record<string, Payment> = {};
  let exclusions = 0;
  bookings.forEach((b, i) => {
    if (b.client_email?.trim().toLowerCase() === 'studio.on.snap@gmail.com') {
      if (b.payment_confirmed || matches[i]) exclusions++;
      return;
    }
    const c = matches[i];
    if (
      !c &&
      !b.payment_confirmed &&
      !['paid', 'refunded', 'partially_refunded', 'disputed'].includes(b.payment_status)
    )
      return;
    const base = { shoot: b.date, completed: b.status === 'completed', customer: b.tourist_id };
    if (!c || duplicates.has(c.id) || c.currency !== 'usd' || c.amount_captured <= 0) {
      payments[b.id] = {
        ...base,
        outcome: 'unverified',
        day: null,
        captured: 0,
        refunded: 0,
        mismatch: true,
      };
      return;
    }
    // A completed shoot is neither evidence of payment nor evidence of a refund.
    const state =
      c.amount_refunded >= c.amount_captured
        ? 'refunded'
        : c.disputed
          ? 'disputed'
          : c.amount_refunded > 0
            ? 'partially_refunded'
            : 'paid';
    payments[b.id] = {
      ...base,
      day: tokyoDay(c.created * 1000),
      captured: c.amount_captured,
      refunded: c.amount_refunded,
      outcome: state === 'paid' && b.status === 'cancelled' ? 'cancelled' : state,
      mismatch:
        b.payment_status !== state ||
        (b.refund_amount_cents ?? 0) !== c.amount_refunded ||
        !b.payment_confirmed,
    };
  });
  const unmatched = charges
    .filter((c) => !used.has(c.id) && c.kind !== 'reschedule_fee' && c.amount_refunded < c.amount_captured)
    .map((c) => tokyoDay(c.created * 1000));
  return { payments, unmatched, exclusions };
}

export function calendarConflicts(ledger: Ledger, month: string, today: string) {
  return Object.entries(ledger.payments).filter(
    ([, p]) =>
      p.completed &&
      p.shoot > today &&
      p.shoot.startsWith(month) &&
      (p.outcome === 'paid' || p.outcome === 'partially_refunded'),
  );
}

export function summarize(ledger: Ledger, month: string) {
  const rows = Object.values(ledger.payments);
  const cohort = rows.filter((p) => p.day?.startsWith(month));
  const count = (outcome: Outcome) => cohort.filter((p) => p.outcome === outcome).length;
  return {
    month,
    gross: cohort.length,
    paid: count('paid'),
    full: count('refunded'),
    partial: count('partially_refunded'),
    disputes: count('disputed'),
    cancelled: count('cancelled'),
    shoots: rows.filter((p) => p.shoot.startsWith(month) && p.outcome === 'paid').length,
    captured: cohort.reduce((n, p) => n + p.captured, 0),
    refunded: cohort.reduce((n, p) => n + p.refunded, 0),
    unmatched: ledger.unmatched.filter((d) => d.startsWith(month)).length,
  };
}

type Interval = { date: string; start_minutes: number; end_minutes: number };
export type Shift = Interval & { member_id: string };
export type Reservation = Interval & {
  assigned_member_id: string | null;
  status: string;
  payment_expires_at: string | null;
};

export function capacity(shifts: Shift[], bookings: Reservation[], now: number) {
  const earliest = tokyoDay(now + 2 * 86400000);
  const busy = new Map<string, Reservation[]>();
  for (const b of bookings) {
    const held =
      b.status === 'pending_payment' && b.payment_expires_at && Date.parse(b.payment_expires_at) > now;
    if (!held && !['pending_confirmation', 'confirmed', 'pending_reschedule_confirmation'].includes(b.status))
      continue;
    const key = b.date + b.assigned_member_id;
    busy.set(key, [...(busy.get(key) ?? []), b]);
  }
  // Deduplicate overlapping shifts and locations, but never span two different shifts.
  const people = new Set<string>(),
    days = new Set<string>(),
    early = new Set<string>();
  const starts = new Map<string, { day: string; half: Set<number>; standard: Set<number> }>();
  for (const s of shifts) {
    const key = s.date + s.member_id;
    const block = starts.get(key) ?? { day: s.date, half: new Set<number>(), standard: new Set<number>() };
    for (let t = 540; t <= 1380 && t + 30 <= s.end_minutes; t += 30) {
      if (t < s.start_minutes) continue;
      block.half.add(t);
      people.add(s.member_id);
      if (t + 50 <= s.end_minutes) block.standard.add(t);
    }
    starts.set(key, block);
  }
  let hours = 0,
    maximum = 0,
    remaining = 0,
    short = 0,
    occupied = 0;
  for (const [key, block] of starts) {
    const schedule = busy.get(key) ?? [];
    const free = (t: number, size: number) =>
      !schedule.some((b) => b.start_minutes < t + size && b.end_minutes > t);
    hours += block.half.size / 2;
    for (const t of block.half) {
      if (!free(t, 30)) occupied++;
      else if (block.day >= earliest) short++;
    }
    // Earliest-finish packing is optimal for fixed-duration intervals.
    let next = 0,
      openNext = 0;
    for (const t of [...block.standard].sort((a, b) => a - b)) {
      if (t >= next) {
        maximum++;
        next = t + 50;
      }
      if (block.day < earliest || t < openNext || !free(t, 50)) continue;
      remaining++;
      openNext = t + 50;
      days.add(block.day);
      if (t < 1080) early.add(block.day);
    }
  }
  return {
    hours,
    maximum,
    remaining,
    short,
    occupiedHours: occupied / 2,
    staff: people.size,
    days: days.size,
    early: early.size,
  };
}

export type StepEvent = {
  session_id: string;
  tourist_id: string;
  event_type: string;
  created_at: string;
  properties: { step?: number; booking_id?: string } | null;
};
export const stages = [
  'Plan',
  'Location',
  'Date & time',
  'Group size',
  'Add-ons',
  'Client info',
  'Review',
  'Checkout',
  'Fully paid',
];

// Sorted input. Count one ordered path per user/session, including successful retries.
// Starting at date selection also covers visitors who resume a partially saved booking.
export function funnel(events: StepEvent[], ledger: Ledger | null, start = 1) {
  const counts = stages.map(() => 0);
  const progress = new Map<string, number>();
  for (const e of events) {
    if (!e.session_id || !e.tourist_id) continue;
    const key = JSON.stringify([e.tourist_id, e.session_id]);
    let step = progress.get(key) ?? start;
    if (e.event_type === 'booking_step_entered' && step <= 7 && e.properties?.step === step) {
      counts[step - 1]++;
      step++;
    } else if (e.event_type === 'payment_initiated' && step >= 8 && step <= 9) {
      if (step === 8) {
        counts[7]++;
        step++;
      }
      const p = ledger?.payments[e.properties?.booking_id ?? ''];
      if (p?.customer === e.tourist_id && p.outcome === 'paid') {
        counts[8]++;
        step++;
      }
    }
    progress.set(key, step);
  }
  return counts.slice(start - 1, ledger ? 9 : 8);
}

export function monthlyReport(
  month: string,
  slots: ReturnType<typeof capacity>,
  events: StepEvent[],
  ledger: Ledger | null,
  access: 'owner' | 'summary',
) {
  return {
    slots,
    paths: [1, 2, 3].map((start) => funnel(events, ledger, start)),
    finances: ledger && {
      months: Array.from({ length: 6 }, (_, i) => summarize(ledger, shiftMonth(month, i - 5))),
      unresolved: Object.values(ledger.payments).filter((p) => !p.day).length,
      exclusions: ledger.exclusions,
    },
    ...(access === 'owner' ? { ledger } : {}),
  };
}
export type MonthlyReport = ReturnType<typeof monthlyReport>;
