import Link from 'next/link';
import { ArrowUpRight, Sun, Moon } from 'lucide-react';
import { calendarConflicts, type MonthlyReport } from '@/lib/reporting';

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
  return (
    <section className="p-5 sm:p-6 flex flex-col gap-5 rounded-sm border border-[#dfdfd9] bg-white shadow-[2px_2px_0_#1111]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-2xl">Availability</h2>
        <Link href="/overview" className="inline-flex gap-1 items-center text-xs font-medium hover:underline">
          Team calendar <ArrowUpRight size={14} />
        </Link>
      </div>
      {conflicts.map(([id, p]) => (
        <p key={id} className="text-sm bg-amber-50 text-amber-950 p-3">
          <Link className="underline" href={'/bookings/' + id}>
            Review the {p.shoot} shoot
          </Link>
          . It has a payment balance but is marked completed. The calendar may offer this time again.
        </p>
      ))}
      <div>
        <p className="flex items-baseline gap-2 flex-wrap">
          <strong className="text-[2.5rem] leading-tight tracking-tight font-semibold">
            {past ? slots.hours : slots.remaining}
          </strong>
          <span className="text-sm font-medium">
            {past ? 'hours posted' : slots.remaining === 1 ? 'slot available' : 'slots available'}
          </span>
        </p>
        <p className="text-sm text-neutral-600 mt-1">
          {past
            ? 'This month has ended. Only saved shifts are shown.'
            : !slots.days
              ? 'For 50-minute shoots'
              : '50 minutes each across ' + slots.days + (slots.days === 1 ? ' day' : ' days')}
        </p>
      </div>
      {!past && slots.days > 0 && (
        <div>
          <p className="text-xs font-medium">Days with openings</p>
          <div aria-hidden className="flex h-2.5 bg-[#53658c] my-3 rounded-xs overflow-hidden">
            <div className="bg-[#e3a44a]" style={{ width: (slots.early / slots.days) * 100 + '%' }} />
          </div>
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-2 text-sm">
            <Sun size={16} className="text-[#a66408]" />
            <span>Before 6 pm</span>
            <strong>{slots.early}</strong>
            <Moon size={16} className="text-[#53658c]" />
            <span>6 pm or later only</span>
            <strong>{slots.days - slots.early}</strong>
          </div>
        </div>
      )}
      {!past && !slots.days && (
        <p className="text-sm text-neutral-600">
          {slots.hours
            ? 'No more 50-minute openings meet the two-day notice period.'
            : 'No bookable shifts are on file.'}
        </p>
      )}
      <div className="mt-auto border-t border-neutral-200 pt-3 text-xs text-neutral-600 leading-relaxed">
        <p>
          {slots.staff} staff with shifts · {slots.hours} hours posted
        </p>
        <details className="mt-1.5">
          <summary className="cursor-pointer text-neutral-800 font-medium">How we estimate capacity</summary>
          <p className="mt-2">
            Shibuya and Shinjuku shifts could fit up to {slots.maximum} shoots of 50 minutes before bookings.
            Reservations and active holds block {slots.occupiedHours} hours, counted in half-hour blocks.
          </p>
          {!past && (
            <p className="mt-2">
              With only 30-minute shoots, {slots.short} openings remain instead. We count each staff member
              once per time slot and require two days’ notice. Travel, breaks and editing may reduce
              availability.
            </p>
          )}
        </details>
      </div>
    </section>
  );
}
