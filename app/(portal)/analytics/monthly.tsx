'use client';

import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ChartNoAxesCombined,
  CreditCard,
  Users,
  Share2,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { shiftMonth, tokyoDay, type Ledger, type MonthlyReport } from '@/lib/reporting';

import Trends, { type Metric } from './trends';
import Capacity from './capacity';
import Funnel from './funnel';
import Social from './social';
import type { SocialReport } from '@/lib/social';
import Payments from './payments';
import './analytics.css';

const views = [
  { label: 'Overview', icon: ChartNoAxesCombined },
  { label: 'Payments', icon: CreditCard },
  { label: 'Social', icon: Share2 },
  { label: 'Customers', icon: Users },
] as const;

export default function Monthly({
  children,
}: {
  children?: (ledger: Ledger | null | undefined, revision: number) => React.ReactNode;
}) {
  const today = tokyoDay();
  const current = today.slice(0, 7);
  const [metric, setMetric] = useState<Metric>('paid');
  const [start, setStart] = useState(0);
  const [view, setView] = useState<(typeof views)[number]['label']>('Overview');
  const social = view === 'Social' && !!children;
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  const [month, setMonth] = useState(current);
  const [report, setReport] = useState<{
    month: string;
    revision: number;
    social: boolean;
    data: (MonthlyReport & { problem?: string; social?: SocialReport | null }) | null;
  }>();
  useEffect(() => {
    const control = new AbortController();
    async function fetchReport() {
      const { data } = await supabase.auth.getSession();
      if (!data.session || control.signal.aborted) throw new Error();
      const res = await fetch(
        '/api/admin/analytics?month=' + encodeURIComponent(month) + (social ? '&social=1' : ''),
        {
          signal: control.signal,
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + data.session.access_token },
        },
      );
      if (!res.ok) throw new Error();
      return (await res.json()) as MonthlyReport;
    }
    fetchReport()
      .catch(() => null)
      .then((data) => {
        if (!control.signal.aborted) setReport({ month, revision, social, data });
      });
    return () => {
      control.abort();
    };
  }, [month, revision, social]);
  const matchingReport = report?.month === month ? report : undefined;
  const data =
    matchingReport?.revision === revision && (!social || matchingReport.social)
      ? matchingReport.data
      : undefined;
  const future = month > current;
  const customers = view === 'Customers';
  const select = (next: string) => {
    if (next > current && !social) setView('Overview');
    setMonth(next);
  };
  return (
    <div className="analytics max-w-6xl mx-auto space-y-5">
      <header className="grid grid-cols-[1fr_auto] @[620px]:flex items-center gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-.04em] leading-tight">Analytics</h1>
          <p className="caption mt-1">
            {customers
              ? 'All time'
              : month === current
                ? 'Month to date'
                : future
                  ? 'Upcoming shoots'
                  : 'Full month'}{' '}
            · Tokyo time
          </p>
        </div>
        {!customers && month !== current && (
          <button className="control @[620px]:hidden" onClick={() => select(current)}>
            This month
          </button>
        )}
        <div className={'flex items-center gap-2 @[620px]:ml-auto ' + (customers ? '' : 'col-span-full')}>
          {!customers && (
            <>
              {month !== current && (
                <button className="control hidden @[620px]:inline-flex" onClick={() => select(current)}>
                  This month
                </button>
              )}
              <div className="flex flex-1 @[620px]:flex-none items-stretch rounded-lg border border-[#d8d8dc] bg-white overflow-hidden">
                <button
                  aria-label="Previous month"
                  disabled={month === '2000-01'}
                  className="control border-none rounded-none"
                  onClick={() => select(shiftMonth(month, -1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <input
                  type="month"
                  min="2000-01"
                  max="2099-12"
                  aria-label="Reporting month"
                  className="flex-1 @[620px]:flex-none w-39 min-w-0 border-x border-(--line) px-2.5 font-medium text-[13px]"
                  value={month}
                  onChange={(e) => {
                    if (/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) select(e.target.value);
                  }}
                />
                <button
                  aria-label="Next month"
                  disabled={month === '2099-12'}
                  className="control border-none rounded-none"
                  onClick={() => select(shiftMonth(month, 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </>
          )}
          <button
            aria-label="Refresh analytics"
            title="Refresh analytics"
            className="control"
            onClick={refresh}
            disabled={data === undefined}
          >
            <RefreshCw size={16} className={data === undefined ? 'motion-safe:animate-spin' : ''} />
          </button>
        </div>
      </header>
      <div
        role="group"
        aria-label="Analytics reports"
        className="flex flex-wrap gap-x-3 @sm:gap-x-7 border-b border-(--line)"
      >
        {views.map(({ label, icon: Icon }) => {
          if ((label === 'Customers' || label === 'Social') && !children) return null;
          return (
            <button
              key={label}
              aria-pressed={view === label}
              onClick={() => {
                if (label === 'Payments' && future) setMonth(current);
                setView(label);
              }}
              className="flex items-center gap-2 pb-3 pt-1 -mb-px text-[13px] @sm:text-sm font-medium border-b-2 border-transparent text-(--muted) hover:text-black aria-pressed:text-black aria-pressed:border-black"
            >
              <Icon size={16} className="hidden @sm:block" />
              {label}
            </button>
          );
        })}
      </div>
      {data?.finances === null && (
        <div role="alert" className="notice">
          <p className="font-medium">We couldn’t verify payments. Payment totals are hidden.</p>
          {data.problem && <p>{data.problem}</p>}
          <button className="underline underline-offset-2" onClick={refresh}>
            Try again
          </button>
        </div>
      )}
      {data === null && (
        <p role="alert" className="notice">
          Couldn’t load this month’s report.{' '}
          <button className="underline" onClick={refresh}>
            Try again
          </button>
        </p>
      )}
      {data === undefined && !customers && !(social && matchingReport?.data?.social) && (
        <div role="status" className="panel p-6">
          <p className="caption">Updating the report…</p>
          <div className="mt-5 h-56 bg-neutral-50 rounded-md motion-safe:animate-pulse" />
        </div>
      )}
      {data && view === 'Overview' && (
        <>
          {data.finances && (
            <Trends
              months={data.finances.months}
              current={current}
              metric={future ? 'shoots' : metric}
              setMetric={setMetric}
              select={(selected) => {
                if (future) setMetric('shoots');
                select(selected);
              }}
            />
          )}
          <div
            className={
              future ? '' : 'grid items-start gap-5 @[860px]:grid-cols-[minmax(0,1fr)_minmax(288px,32%)]'
            }
          >
            {!future && <Funnel paths={data.paths} start={start} setStart={setStart} />}
            <Capacity month={month} today={today} data={data} />
          </div>
        </>
      )}
      {view === 'Payments' && data?.finances && <Payments month={month} data={data} select={select} />}
      {social && (
        <Social
          month={month}
          report={
            matchingReport?.social && matchingReport.data ? (matchingReport.data.social ?? null) : undefined
          }
          loading={!data}
          refresh={refresh}
        />
      )}
      {customers && children && children(data?.ledger, revision)}
    </div>
  );
}
