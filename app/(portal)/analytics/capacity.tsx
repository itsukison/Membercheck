import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { calendarConflicts, tokyoDay, type MonthlyReport } from '@/lib/reporting';

export default function Capacity({
  data,
  month,
  today,
}: {
  data: MonthlyReport;
  month: string;
  today: string;
}) {
  const { slots, ledger } = data;
  const past = month < today.slice(0, 7);
  const conflicts = ledger ? calendarConflicts(ledger, month, today) : [];
  const nextDate = tokyoDay(Date.parse(today) + 2 * 86400000);
  return (
    <section className="panel @container">
      <div className="panel-heading">
        <h2>Availability</h2>
        <Link
          href="/overview"
          className="inline-flex gap-1 items-center text-[13px] font-medium text-(--accent) hover:underline"
        >
          Team calendar <ArrowUpRight size={14} />
        </Link>
      </div>
      <div className="p-4 @[310px]:p-5 space-y-5">
        {conflicts.map(([id, p]) => (
          <p key={id} className="notice">
            <Link className="underline font-medium" href={'/bookings/' + id}>
              Check the shoot on {p.shoot}
            </Link>
            . It has a payment balance and is marked complete. The calendar may offer this time again.
          </p>
        ))}
        <div className="grid gap-5 @[600px]:grid-cols-2">
          <div>
            <p className="flex items-baseline gap-2 flex-wrap">
              <strong className="number">{past ? slots.hours : slots.remaining}</strong>
              <span className="font-medium">
                {past ? 'hours posted' : slots.remaining === 1 ? 'open slot' : 'open slots'}
              </span>
            </p>
            <p className="caption mt-1">
              {past
                ? 'This month has ended. Only saved shifts are shown.'
                : slots.days
                  ? 'For 50-minute shoots across ' + slots.days + (slots.days === 1 ? ' day' : ' days')
                  : nextDate.slice(0, 7) > month
                    ? 'The two-day booking cutoff has passed for this month.'
                    : slots.hours
                      ? 'No 50-minute slots are available with two days’ notice.'
                      : 'The team has no bookable shifts this month.'}
            </p>
          </div>
          {!past && slots.days > 0 && (
            <div>
              <h3 className="text-[13px] font-medium">Days with openings</h3>
              <div aria-hidden className="flex h-2.5 bg-slate-300 my-3 rounded-sm overflow-hidden">
                <div className="bg-(--accent)" style={{ width: (slots.early / slots.days) * 100 + '%' }} />
              </div>
              <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 caption">
                <span className="size-2.5 bg-(--accent) rounded-sm" /> <span>Before 6 pm</span>
                <strong>{slots.early}</strong>
                <span className="size-2.5 bg-slate-300 rounded-sm" /> <span>6 pm or later only</span>
                <strong>{slots.days - slots.early}</strong>
              </div>
            </div>
          )}
        </div>
        <dl className="space-y-2.5 border-t border-(--line) pt-4">
          {(
            [
              ['Staff with shifts', slots.staff],
              ['Hours posted', slots.hours],
              ['Hours booked or held', slots.occupiedHours],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="caption">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <details className="caption border-t border-(--line) pt-2 -mb-2">
          <summary>How we estimate availability</summary>
          <p>
            Before bookings, shifts in Shibuya and Shinjuku could fit up to {slots.maximum} shoots of 50
            minutes. Bookings and active holds block time in half-hour increments.
          </p>
          {!past && (
            <p className="mt-2">
              If every shoot lasted 30 minutes, up to {slots.short} more would fit instead. We count each
              photographer once per slot and require two days’ notice. Travel, breaks and editing may reduce
              availability.
            </p>
          )}
        </details>
      </div>
    </section>
  );
}
