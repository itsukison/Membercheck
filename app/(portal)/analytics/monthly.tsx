'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { shiftMonth, tokyoDay, type Ledger, type MonthlyReport } from '@/lib/reporting';

import Social from './social';
import type { SocialReport } from '@/lib/social';
import './analytics.css';
import Trends, { type Metric, money, monthLabel } from './trends';
import Capacity from './capacity';
import Funnel from './funnel';

const panel = 'bg-white border border-[#e2e1db] rounded-sm shadow-[3px_3px_0_#1111] p-4 sm:p-6';
const hint = 'text-xs text-neutral-600 leading-relaxed';
const btn = 'p-2 border border-neutral-300 bg-white hover:border-black disabled:opacity-40';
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
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-2xl">Payments &amp; refunds</h2>
        <p className={hint}>{monthLabel(month)} · USD before fees and dispute adjustments</p>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 my-5">
        {(
          [
            ['Paid by customers', report.captured],
            ['Refunded', report.refunded],
            ['After refunds', report.captured - report.refunded],
          ] as const
        ).map(([title, cents]) => (
          <div key={title} className="flex justify-between items-baseline sm:block">
            <dt className={hint}>{title}</dt>
            <dd className="font-semibold text-xl mt-1 tabular-nums">{money(cents)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        {report.gross} matched {report.gross === 1 ? 'payment' : 'payments'} · {report.paid} fully paid ·{' '}
        {report.full} full {report.full === 1 ? 'refund' : 'refunds'} · {report.partial} partial{' '}
        {report.partial === 1 ? 'refund' : 'refunds'} · {report.disputes} disputed · {report.cancelled}{' '}
        cancelled without a refund
      </p>
      <p className={hint + ' mt-2'}>
        Refunds count in the original payment month. Full refunds include reversals.
      </p>
      <details className="mt-4 border-t border-neutral-200 pt-4">
        <summary className="cursor-pointer font-medium text-sm">Six-month breakdown</summary>
        <div className="overflow-x-auto mt-4">
          <table className="w-full whitespace-nowrap text-right tabular-nums text-sm">
            <thead>
              <tr className="text-xs text-neutral-600">
                {[
                  'Month',
                  'Payments',
                  'Full refunds',
                  'Partial refunds',
                  'Disputed',
                  'Cancelled, no refund',
                  'Fully paid',
                  'Scheduled shoots',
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
                    <button
                      onClick={() => select(m.month)}
                      className="py-3 px-2 underline underline-offset-4"
                    >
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
        <p className={hint + ' mt-2'}>
          Select a month to open its report. Shoots use the scheduled date. All other columns use the payment
          date.
        </p>
      </details>
      <p className={hint + ' mt-4'}>
        Excluded this month · {report.unmatched} unmatched charges with a balance. Across all months ·{' '}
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
                {p.outcome.replaceAll('_', ' ')} · {money(p.refunded)} refunded{' '}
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
  const today = tokyoDay();
  const current = today.slice(0, 7);
  const [metric, setMetric] = useState<Metric>('paid');
  const [start, setStart] = useState(0);
  const [socialOpen, setSocialOpen] = useState(false);
  const social = !!children && socialOpen;
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  const [month, setMonth] = useState(current);
  const [report, setReport] = useState<{
    month: string;
    revision: number;
    data: (MonthlyReport & { problem?: string; social?: SocialReport | null }) | null;
  }>();
  useEffect(() => {
    const control = new AbortController();
    async function fetchReport() {
      const { data } = await supabase.auth.getSession();
      if (!data.session || control.signal.aborted) throw new Error();
      const res = await fetch('/api/admin/analytics?month=' + encodeURIComponent(month) + (social ? '&social=1' : ''), {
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
  }, [month, revision, social]);
  const data = report?.month === month && report.revision === revision ? report.data : undefined;
  const future = month > current;
  return (
    <div className="space-y-5 max-w-6xl text-[#171917]">
      <header className="flex flex-wrap justify-between gap-4 items-center">
        <div>
          <h1 className="font-serif text-4xl">Analytics</h1>
          <p className={hint + ' mt-1'}>
            {monthLabel(month)}
            {month === current ? ' so far' : future ? ' · Upcoming shoots' : ''} · Tokyo time
          </p>
        </div>
        <div className="flex flex-wrap gap-1 items-stretch max-w-full">
          {month !== current && (
            <button className={btn + ' text-xs'} onClick={() => setMonth(current)}>
              This month
            </button>
          )}
          <button
            aria-label="Previous month"
            disabled={month === '2000-01'}
            className={btn}
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <ArrowLeft size={16} />
          </button>
          <input
            type="month"
            min="2000-01"
            max="2099-12"
            aria-label="Reporting month"
            className="min-w-0 w-32 min-[380px]:w-40 text-sm bg-white border border-neutral-300 px-2"
            value={month}
            onChange={(e) => {
              if (/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value);
            }}
          />
          <button
            aria-label="Next month"
            disabled={month === '2099-12'}
            className={btn}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ArrowRight size={16} />
          </button>
          <button aria-label="Refresh analytics" className={btn} onClick={refresh}>
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {children && (
        <div role="group" aria-label="Analytics reports" className="flex gap-5 border-b border-neutral-200">
          {['Overview', 'Social'].map((item) => (
            <button key={item} aria-pressed={social === (item === 'Social')}
              className="py-2 text-sm border-b-2 border-transparent text-neutral-500 aria-pressed:text-black aria-pressed:border-black aria-pressed:font-semibold"
              onClick={() => setSocialOpen(item === 'Social')}>{item}</button>
          ))}
        </div>
      )}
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
      {social && (
        <div className="analytics">
          <Social month={month} report={report?.month === month ? report.data?.social : undefined}
            loading={!data || data.social === undefined} refresh={refresh} />
        </div>
      )}
      {data && !social && (
        <>
          <div
            className={
              data.finances ? 'grid gap-5 min-[1250px]:grid-cols-[minmax(0,2fr)_minmax(305px,1fr)]' : ''
            }
          >
            {data.finances && (
              <Trends
                months={data.finances.months}
                current={current}
                metric={future ? 'shoots' : metric}
                setMetric={setMetric}
                select={(selected) => {
                  if (future) setMetric('shoots');
                  setMonth(selected);
                }}
              />
            )}
            <Capacity month={month} today={today} data={data} />
          </div>
          {!future && <Funnel paths={data.paths} start={start} setStart={setStart} />}
          {!future && <Payments month={month} data={data} select={setMonth} />}
        </>
      )}
      {children && !social && (
        <details className={panel} onToggle={(event) => setAccountsOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer font-serif text-2xl">
            Customer accounts <span className="font-sans text-xs text-neutral-600 ml-1">All time</span>
          </summary>
          {accountsOpen && <div className="mt-5">{children(data?.ledger, revision)}</div>}
        </details>
      )}
    </div>
  );
}
