'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  calendarConflicts,
  shiftMonth,
  stages,
  tokyoDay,
  type Ledger,
  type MonthlyReport,
} from '@/lib/reporting';

const panel = 'bg-white border border-[#e2e1db] rounded-sm shadow-[3px_3px_0_#1111] p-4 sm:p-6';
const hint = 'text-xs text-neutral-600 leading-relaxed';
const btn = 'p-2 border border-neutral-300 bg-white hover:border-black disabled:opacity-40';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const monthLabel = (m: string) =>
  new Date(m + '-01T00:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    year: 'numeric',
  });

function Card({ label, value, note }: { label: string; value: string | number; note: string }) {
  return (
    <div className="p-4 sm:p-5 bg-white">
      <p className="text-xs font-medium text-neutral-600">{label}</p>
      <p className="font-serif text-4xl tabular-nums my-2">{value}</p>
      <p className={hint}>{note}</p>
    </div>
  );
}

function Flow({ paths }: { paths: number[][] }) {
  const [start, setStart] = useState(1);
  const counts = paths[start - 1];
  const losses = counts.slice(1).map((n, i) => counts[i] - n);
  const worst = losses.indexOf(Math.max(...losses));
  return (
    <section className={panel}>
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div>
          <h2 className="font-serif text-2xl">Booking funnel</h2>
          <p className={hint}>
            Signed-in sessions that followed these steps in order during the selected month.
          </p>
        </div>
        <select
          aria-label="First step"
          className="border px-2 py-2 text-sm bg-white"
          value={start}
          onChange={(e) => setStart(Number(e.target.value))}
        >
          <option value="1">From plan</option>
          <option value="2">From location</option>
          <option value="3">From date &amp; time</option>
        </select>
      </div>
      {counts[0] ? (
        <>
          <div className="grid grid-cols-[5rem_1fr_3.5rem_5.5rem] sm:grid-cols-[8rem_1fr_5rem_8rem] gap-x-2 items-center text-xs sm:text-sm tabular-nums">
            <span className={hint}>Step</span>
            <span />
            <span className="text-right text-xs">Sessions</span>
            <span className="text-right text-xs">Lost from prior</span>
            {counts.map((n, i) => (
              <div key={i} className="contents">
                <span className="py-2">{stages[start - 1 + i]}</span>
                <div className="bg-neutral-100 h-3">
                  <div className="h-full bg-[#166558]" style={{ width: (n / counts[0]) * 100 + '%' }} />
                </div>
                <span className="text-right">{n}</span>
                <span
                  className={
                    'text-right ' +
                    (i === worst + 1 && losses[worst] ? 'text-rose-700 font-semibold' : 'text-neutral-600')
                  }
                >
                  {i && counts[i - 1]
                    ? losses[i - 1] + ' (' + Math.round((losses[i - 1] / counts[i - 1]) * 100) + '%)'
                    : '—'}
                </span>
              </div>
            ))}
          </div>
          {losses[worst] > 0 && (
            <p className="text-sm mt-4 font-medium">
              Largest loss · {losses[worst]} sessions between {stages[start - 1 + worst]} and{' '}
              {stages[start + worst]}.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm">No recorded sessions at this starting step.</p>
      )}
      <p className={hint + ' mt-3'}>
        Each session counts once. Change the starting step to include preselected plans or resumed visits.
        Missing events and month boundaries can look like exits. Checkout means payment was initiated. Fully
        paid requires a matching booking and customer, and reflects later refunds.
      </p>
    </section>
  );
}

function Payments({
  month,
  data,
  select,
}: {
  month: string;
  data: MonthlyReport;
  select: (m: string) => void;
}) {
  if (!data.finances) return null;
  const { months, unresolved, exclusions } = data.finances;
  const report = months[months.length - 1];
  const review = Object.entries(data.ledger?.payments ?? {}).filter(
    ([, p]) => p.day?.startsWith(month) && (p.mismatch || p.outcome !== 'paid'),
  );
  return (
    <section className={panel}>
      <h2 className="font-serif text-2xl">Payments &amp; refunds</h2>
      <p className={hint + ' mt-1'}>
        Stripe charges by original payment month. Later refunds revise that month. Select a month to inspect
        it.
      </p>
      <div className="overflow-x-auto mt-4">
        <table className="w-full whitespace-nowrap text-right tabular-nums text-sm">
          <thead>
            <tr className="text-xs text-neutral-600">
              {[
                'Month',
                'Captured',
                'Full refunds',
                'Partial',
                'Disputed',
                'Cancelled¹',
                'Fully paid',
                'Shoots',
              ].map((h, i) => (
                <th key={h} className={'py-3 px-2 ' + (!i ? 'text-left' : '')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr
                key={m.month}
                className={'border-t border-neutral-100 ' + (m.month === month ? 'bg-[#e7f2ed]' : '')}
              >
                <td className="text-left">
                  <button onClick={() => select(m.month)} className="py-3 px-2 underline underline-offset-4">
                    {monthLabel(m.month)}
                  </button>
                </td>
                {[m.gross, m.full, m.partial, m.disputes, m.cancelled, m.paid, m.shoots].map((v, i) => (
                  <td key={i} className={'px-2 ' + (i === 5 ? 'font-bold' : '')}>
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm mt-4">
        {monthLabel(month)} · {usd.format(report.captured / 100)} captured ·{' '}
        {usd.format(report.refunded / 100)} refunded · {usd.format((report.captured - report.refunded) / 100)}{' '}
        after refunds
      </p>
      <p className={hint + ' mt-2'}>
        Full refunds include reversals. ¹Cancelled with no refund. USD before fees and dispute adjustments.
        Shoots use the scheduled date of fully paid bookings.
      </p>
      <p className={hint}>
        Excluded · {report.unmatched} unmatched charges with a balance this month. Across all months ·{' '}
        {unresolved} unverified bookings and {exclusions} internal records.
      </p>
      {!!review.length && (
        <details className="text-sm mt-4">
          <summary className="cursor-pointer font-medium">
            Refunds and records to review ({review.length})
          </summary>
          {review.map(([id, p]) => (
            <Link
              key={id}
              href={'/bookings/' + id}
              className="flex flex-wrap gap-x-4 justify-between py-2 border-b border-neutral-100 hover:underline"
            >
              <span>
                {p.day} · Shoot {p.shoot}
              </span>
              <span>
                {p.outcome.replaceAll('_', ' ')} · {usd.format(p.refunded / 100)} refunded{' '}
                {p.mismatch ? '· Database differs' : ''} ↗
              </span>
            </Link>
          ))}
        </details>
      )}
    </section>
  );
}

export default function Monthly({
  children,
}: {
  children?: (ledger: Ledger | null | undefined, revision: number) => React.ReactNode;
}) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  const [month, setMonth] = useState(() => tokyoDay().slice(0, 7));
  const [report, setReport] = useState<{
    month: string;
    revision: number;
    data: (MonthlyReport & { problem?: string }) | null;
  }>();
  useEffect(() => {
    const control = new AbortController();
    async function fetchReport() {
      const { data } = await supabase.auth.getSession();
      if (!data.session || control.signal.aborted) throw new Error();
      const res = await fetch('/api/admin/analytics?month=' + encodeURIComponent(month), {
        signal: control.signal,
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + data.session.access_token },
      });
      if (!res.ok) throw new Error();
      return (await res.json()) as MonthlyReport;
    }
    fetchReport()
      .catch(() => null)
      .then((data) => {
        if (!control.signal.aborted) setReport({ month, revision, data });
      });
    return () => {
      control.abort();
    };
  }, [month, revision]);
  const data = report?.month === month && report.revision === revision ? report.data : undefined;
  const ledger = data?.ledger;
  const money = data?.finances?.months.at(-1);
  const slots = data?.slots;
  const conflicts = ledger ? calendarConflicts(ledger, month, tokyoDay()) : [];
  return (
    <div className="space-y-5 max-w-6xl">
      <header className="flex flex-wrap justify-between gap-4 items-end">
        <div>
          <h1 className="font-serif text-4xl">Analytics</h1>
          <p className={hint + ' mt-1'}>
            Tokyo time · {monthLabel(month)}
            {month === tokyoDay().slice(0, 7) ? ' to date' : ''}
          </p>
        </div>
        <div className="flex gap-1 items-stretch">
          <button aria-label="Previous month" className={btn} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ArrowLeft size={16} />
          </button>
          <input
            type="month"
            aria-label="Reporting month"
            className="min-w-0 w-40 text-sm bg-white border border-neutral-300 px-2"
            value={month}
            onChange={(e) => {
              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value);
            }}
          />
          <button aria-label="Next month" className={btn} onClick={() => setMonth(shiftMonth(month, 1))}>
            <ArrowRight size={16} />
          </button>
          <button aria-label="Refresh analytics" className={btn} onClick={refresh}>
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {data?.finances === null && (
        <p role="alert" className="text-rose-800 bg-white p-3">
          {data.problem ?? 'Stripe reconciliation unavailable.'} Payment totals are hidden. Refresh to retry.
        </p>
      )}
      {data === null && <p role="alert">Could not load the monthly report. Refresh to retry.</p>}
      {data === undefined && (
        <p role="status" className={hint}>
          Updating the report…
        </p>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-neutral-200 border border-neutral-200">
        <Card label="Fully paid bookings" value={money?.paid ?? '—'} note="By Stripe charge date" />
        <Card label="Scheduled shoots" value={money?.shoots ?? '—'} note="Fully paid, by shoot date" />
        <Card label="Open sessions" value={slots?.remaining ?? '—'} note="50 min · still bookable" />
        <Card label="Days before 6 pm" value={slots?.early ?? '—'} note="With an earlier start" />
      </div>
      {data && <Payments month={month} data={data} select={setMonth} />}
      {slots && (
        <section className={panel}>
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl">Shoot capacity</h2>
            <Link href="/overview" className="text-xs underline">
              Team calendar ↗
            </Link>
          </div>
          {conflicts.map(([id, p]) => (
            <p key={id} className="text-sm bg-amber-50 text-amber-950 p-3 mt-3">
              <Link className="underline" href={'/bookings/' + id}>
                Review the {p.shoot} shoot
              </Link>
              . It has a payment balance but is marked completed. The booking calendar can offer this time
              again.
            </p>
          ))}
          <p className="text-sm mt-3">
            {slots.staff} staff with shifts · {slots.hours} posted hours · {slots.occupiedHours} hours blocked
            in half-hour slots
          </p>
          <p className="text-sm my-2">
            {slots.maximum} possible 50-minute sessions before reservations. {slots.remaining} still open
            across {slots.days} {slots.days === 1 ? 'day' : 'days'}, or {slots.short} if all shoots take 30
            minutes.
          </p>
          <p className={hint}>
            Current Shibuya and Shinjuku shifts, counted once per photographer. Historical months reflect the
            schedule still on file. Open slots respect bookings, active holds and two days’ notice. Past dates
            cannot be sold. Estimates exclude travel, breaks and editing.
          </p>
        </section>
      )}
      {data && <Flow paths={data.paths} />}
      {children?.(ledger, revision)}
    </div>
  );
}
