'use client';

import { useRef, useState } from 'react';
import { SlidersHorizontal, ArrowDown, X } from 'lucide-react';
import { accounts, labels, ages, tokyoMonth, type Metric, type Row, type SocialReport } from '@/lib/social';
import { money, monthLabel } from './trends';
import TrackingLinks, { date, live, shortName } from './social-links';
import { measures, totals, socialScope, groupSources, type Group, type Measure } from './social-report';

const number = (n: number) => n.toLocaleString('en-US');
const metrics = Object.keys(labels) as Metric[];
const summary = ['paid', 'net', 'visits', 'checkouts'] as const;
const columns = ['visits', 'checkouts', 'paid', 'net', 'shoots'] as const;
const display = (key: Measure, value: number, available: boolean) =>
  !available && key !== 'visits' && key !== 'checkouts' ? '—' : key === 'net' ? money(value) : number(value);

function Sources({
  rows,
  group,
  setGroup,
  measure,
  available,
  select,
}: {
  rows: Row[];
  group: Group;
  setGroup: (group: Group) => void;
  measure: Measure;
  available: boolean;
  select: (code: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const groups = groupSources(rows, group, measure);
  const high = groups[0]?.counts[measure] ?? 0;
  const active = measures[measure][0];
  return (
    <>
      <div className="panel-heading">
        <h2>Booking sources</h2>
        <select
          className="control"
          aria-label="Group rows"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value as Group);
            setExpanded(false);
          }}
        >
          <option value="account">By account</option>
          <option value="format">By format</option>
          <option value="link">By Reel or link</option>
        </select>
      </div>
      {groups.length ? (
        <>
          <div className="flex @[840px]:hidden justify-between items-center px-4 gap-2 caption bg-neutral-50">
            <span>{active} · Highest first</span>
            <button
              className="font-medium py-3 text-(--accent)"
              aria-pressed={showAll}
              onClick={() => setShowAll(!showAll)}
            >
              {showAll ? 'Show less' : 'All metrics'}
            </button>
          </div>
          <table
            className={'social-table text-right ' + (showAll ? '' : 'social-compact')}
            aria-label={'Sources ranked by ' + active}
          >
            <thead>
              <tr>
                <th className="text-left">
                  {group === 'account' ? 'Account' : group === 'format' ? 'Format' : 'Reel or link'}
                </th>
                {columns.map((k) => (
                  <th key={k} aria-sort={measure === k ? 'descending' : undefined}>
                    {measure === k && <ArrowDown size={14} className="inline mr-1" />}
                    {measures[k][0]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.slice(0, expanded ? undefined : 8).map(({ key, source, counts }) => {
                const [platform, handle] = accounts[source.account].split(' · ');
                return (
                  <tr key={key}>
                    <td className="text-left">
                      <div className="wrap-anywhere font-medium">
                        {group === 'account' ? (
                          <>
                            {platform} <span className="font-normal text-(--muted)">{handle}</span>
                          </>
                        ) : group === 'format' ? (
                          source.format ||
                          (source.route === 'reel' ? 'No format set' : 'Profile and shared links')
                        ) : (
                          <button
                            className="text-left hover:underline text-(--accent)"
                            onClick={() => select(source.code)}
                          >
                            {source.title}{' '}
                            <span className="text-(--muted) font-normal">· {shortName(source)}</span>
                          </button>
                        )}
                      </div>
                      {high > 0 && (
                        <div aria-hidden className="mt-2 h-1.5 rounded-sm bg-neutral-100 overflow-hidden">
                          <div
                            className="h-full rounded-sm bg-(--accent)"
                            style={{ width: Math.max(0, (100 * counts[measure]) / high) + '%' }}
                          />
                        </div>
                      )}
                    </td>
                    {columns.map((k) => (
                      <td
                        key={k}
                        data-label={measures[k][0]}
                        data-active={k === measure}
                        className={k === measure ? 'font-semibold text-(--accent)' : ''}
                      >
                        {display(k, counts[k], available)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {groups.length > 8 && (
            <button
              className="text-[13px] text-(--accent) font-medium py-3 w-full border-t border-(--line)"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? 'Show fewer sources' : 'Show all ' + number(groups.length) + ' sources'}
            </button>
          )}
        </>
      ) : (
        <p className="caption p-5">No links match these filters. Try another account or format.</p>
      )}
    </>
  );
}

function LinkResults({
  row,
  month,
  available,
  clear,
}: {
  row: Row;
  month: string;
  available: boolean;
  clear: () => void;
}) {
  const { visitors, buyers, conversions, shoots } = row.counts;
  return (
    <section>
      <div className="panel-heading">
        <div className="min-w-0">
          <h2 className="wrap-anywhere">{row.title}</h2>
          <p className="caption">
            {accounts[row.account]}
            {row.format && ' · ' + row.format}
          </p>
        </div>
        <button className="control" onClick={clear}>
          All links
        </button>
      </div>
      <div className="p-4 @sm:p-5">
        <h3 className="font-medium">Visitors from {monthLabel(month)}</h3>
        <p className="mt-2">
          {available && visitors > 0 ? (
            <>
              <strong className="text-xl mr-2">{((100 * buyers) / visitors).toFixed(1)}%</strong>
              {number(buyers)} of {number(visitors)} tracked visitors paid for {number(conversions)}{' '}
              {conversions === 1 ? 'booking' : 'bookings'}.
            </>
          ) : visitors ? (
            number(visitors) + ' tracked visitors. Payment details are unavailable.'
          ) : (
            'No tracked visitors this month.'
          )}
        </p>
        <p className="caption mt-1">
          Includes later payments from these visitors. A visitor using multiple browsers may count more than
          once.
        </p>
        {available && (
          <p className="caption">
            {number(shoots)} paid {shoots === 1 ? 'shoot' : 'shoots'} scheduled in {monthLabel(month)}.
          </p>
        )}
      </div>
      {row.route !== 'bio' && (
        <div className="border-t border-(--line) p-4 @sm:p-5">
          <h3 className="font-medium mb-3">Latest totals since launch</h3>
          <dl className="grid grid-cols-2 @[760px]:grid-cols-5 gap-4">
            {metrics
              .filter((k) => k !== 'views' || row.route === 'reel')
              .map((k) => {
                const t = row.latest[k];
                return (
                  <div key={k}>
                    <dt className="caption">{labels[k]}</dt>
                    <dd className="font-semibold text-xl">{t ? number(t.value) : '—'}</dd>
                    <dd className="caption text-xs">
                      {t ? (
                        <>
                          {t.origin === 'manual' ? 'Manual' : 'Zernio'}
                          <br />
                          {date(t.observed_at)} JST
                        </>
                      ) : (
                        'No reading'
                      )}
                    </dd>
                  </div>
                );
              })}
          </dl>
        </div>
      )}
    </section>
  );
}

function Comparison({ rows, available, month }: { rows: Row[]; available: boolean; month: string }) {
  const [age, setAge] = useState(7);
  const [detail, setDetail] = useState(false);
  const stages = metrics.filter((k) => k !== 'views');
  const groups = new Map<
    string,
    {
      count: number;
      views: number;
      paid: number;
      net: number;
      visits: number;
      starts: number;
      stage: Map<Metric, number | null>;
    }
  >();
  for (const r of rows) {
    const sample = r.comparison[age];
    if (!sample?.views || !r.format) continue;
    const item = groups.get(r.format) ?? {
      count: 0,
      views: 0,
      paid: 0,
      net: 0,
      visits: 0,
      starts: 0,
      stage: new Map<Metric, number | null>(),
    };
    item.count++;
    item.views += sample.views;
    item.paid += sample.conversions;
    item.net += sample.net;
    item.visits += sample.visits;
    item.starts += sample.starts;
    for (const k of stages) {
      const n = sample.social[k]?.value;
      const old = item.stage.get(k);
      item.stage.set(k, n === undefined || old === null ? null : (old ?? 0) + n);
    }
    groups.set(r.format, item);
  }
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Reel formats</h2>
          <p className="caption">
            Published in {monthLabel(month)} · Results after {age} days
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {groups.size > 0 && (
            <button className="control" aria-expanded={detail} onClick={() => setDetail(!detail)}>
              {detail ? 'Hide steps' : 'Show all steps'}
            </button>
          )}
          <select
            className="control"
            aria-label="Reel age"
            value={age}
            onChange={(e) => setAge(Number(e.target.value))}
          >
            {ages.map((n) => (
              <option key={n} value={n}>
                Day {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      {groups.size ? (
        <table className="social-table text-right" aria-label="Reels by format">
          <thead>
            <tr>
              <th className="text-left">Format</th>
              <th>Reels</th>
              <th>Views</th>
              <th>Paid bookings</th>
              <th>Paid per 1k views</th>
              <th>Revenue per 1k views</th>
            </tr>
          </thead>
          {[...groups].map(([key, g]) => (
            <tbody key={key}>
              <tr>
                <td className="wrap-anywhere font-medium text-left">{key}</td>
                <td data-label="Reels">{number(g.count)}</td>
                <td data-label="Views">{number(g.views)}</td>
                <td data-label="Paid bookings">{available ? number(g.paid) : '—'}</td>
                <td data-label="Paid per 1k views">
                  {available ? ((g.paid * 1000) / g.views).toFixed(2) : '—'}
                </td>
                <td data-label="Revenue per 1k views" className="font-semibold">
                  {available ? money((g.net * 1000) / g.views) : '—'}
                </td>
              </tr>
              {detail && (
                <tr className="social-steps">
                  <td colSpan={6}>
                    <dl className="grid text-left grid-cols-2 @[440px]:grid-cols-3 @[840px]:grid-cols-6 gap-3">
                      {[
                        ...stages.map((k) => [labels[k], g.stage.get(k)] as const),
                        ['Site visits', g.visits] as const,
                        ['Checkout starts', g.starts] as const,
                      ].map(([label, n]) => (
                        <div key={label}>
                          <dt className="caption">{label}</dt>
                          <dd className="font-medium">{n == null ? '—' : number(n)}</dd>
                        </div>
                      ))}
                    </dl>
                  </td>
                </tr>
              )}
            </tbody>
          ))}
        </table>
      ) : (
        <div className="p-4 @sm:p-5">
          <p className="font-medium">
            {rows.length
              ? 'No Reels ready to compare on day ' + age + '.'
              : 'No Reels published in ' + monthLabel(month) + ' match this selection.'}
          </p>
          <p className="caption mt-1">
            {rows.length
              ? 'Check that each Reel has a format, a post ID and a day ' + age + ' view count.'
              : 'Choose another month or change the filters above.'}
          </p>
        </div>
      )}
      <details className="caption border-t border-(--line) px-4 @sm:px-5 py-1">
        <summary>How we compare Reels</summary>
        <p>
          We compare Reels with a post ID, a format and a link verified from publication. We use the first
          view count recorded on day {age} and count visits up to that time.
        </p>
        <p className="mt-2 mb-3">
          Rates are per 1,000 views. Later payments from those visits count, so results can change for 90 days
          and while payments are pending. A dash means at least one reading is missing or payments are
          unavailable.
        </p>
      </details>
    </section>
  );
}

export default function Social({
  month,
  report,
  refresh,
  loading,
}: {
  month: string;
  report?: SocialReport | null;
  refresh: () => void;
  loading: boolean;
}) {
  const results = useRef<HTMLElement>(null);
  const [model, setModel] = useState<'first' | 'last'>('first');
  const [account, setAccount] = useState('');
  const [format, setFormat] = useState('');
  const [code, setCode] = useState('');
  const [filters, setFilters] = useState(false);
  const [group, setGroup] = useState<Group>('account');
  const [metric, setMetric] = useState<(typeof summary)[number]>('paid');
  if (report === null)
    return (
      <p role="alert" className="notice">
        Couldn’t load social results.{' '}
        <button className="underline" onClick={refresh}>
          Try again
        </button>
      </p>
    );
  if (!report) return null;
  const all = report[model];
  const { links, unknown, formats, options, selected, rows } = socialScope(all, account, format, code);
  const filtered = !!(account || format || code);
  const available = report.available;
  const measure = !available && (metric === 'paid' || metric === 'net') ? 'visits' : metric;
  const counts = totals(rows);
  const total = totals(all);
  const cards = month > tokyoMonth(new Date().toISOString()) ? (['shoots'] as const) : summary;
  const active = cards.length === 1 ? 'shoots' : measure;
  const basis = active === 'shoots' ? 'shoots' : 'paid';

  const reset = () => {
    setAccount('');
    setFormat('');
    setCode('');
  };
  return (
    <div className="space-y-5">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div role="group" aria-label="Attribution" className="flex rounded-lg p-1 bg-neutral-100">
          {(['first', 'last'] as const).map((m) => (
            <button
              key={m}
              aria-pressed={model === m}
              className="px-3 py-1.5 text-[13px] text-(--muted) font-medium rounded-md aria-pressed:bg-white aria-pressed:text-black aria-pressed:shadow-sm"
              onClick={() => setModel(m)}
            >
              {m === 'first' ? 'First click' : 'Last click'}
            </button>
          ))}
        </div>
        <p className="caption order-last w-full @[760px]:order-none @[760px]:w-auto @[760px]:mr-auto">
          Credit goes to the {model} tracked link in the 90 days before checkout.
        </p>
        <button
          className="control aria-expanded:bg-neutral-50"
          aria-expanded={filters}
          onClick={() => setFilters(!filters)}
        >
          <SlidersHorizontal size={14} /> Filters
        </button>
      </div>
      {filters && (
        <div className="grid gap-2 @[700px]:grid-cols-[1.15fr_.8fr_1.25fr]">
          <select
            aria-label="Account"
            className="control min-w-0"
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
              setFormat('');
              setCode('');
            }}
          >
            <option value="">All accounts</option>
            {Object.entries(accounts).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="Format"
            className="control min-w-0"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value);
              setCode('');
            }}
          >
            <option value="">All formats</option>
            {formats.map((v) => (
              <option key={v}>{v}</option>
            ))}
            {format && !formats.includes(format) && <option>{format}</option>}
          </select>
          <select
            aria-label="Reel or link"
            className="control min-w-0"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          >
            <option value="">All Reels and links</option>
            {options.map((r) => (
              <option key={r.code} value={r.code}>
                {r.title} · {shortName(r)}
                {live(r) ? '' : ' · Needs setup'}
              </option>
            ))}
            {code && !selected && <option value={code}>Link unavailable</option>}
          </select>
        </div>
      )}
      {filtered && (
        <div className="flex flex-wrap items-center justify-between gap-2 caption">
          <span className="wrap-anywhere">
            {[accounts[account as keyof typeof accounts], format, selected?.title]
              .filter(Boolean)
              .join(' · ') || 'Link unavailable'}
          </span>
          <button className="flex gap-1 items-center text-(--accent)" onClick={reset}>
            <X size={14} />
            Clear filters
          </button>
        </div>
      )}
      <section
        ref={results}
        tabIndex={-1}
        className="panel overflow-hidden scroll-mt-20"
        aria-label="Tracked social activity"
        aria-busy={loading}
      >
        <div
          role="group"
          aria-label={selected || active === 'shoots' ? 'Social totals' : 'Rank sources by'}
          className={
            'grid gap-px bg-(--line) border-b border-(--line) ' +
            (cards.length > 1 ? 'grid-cols-2 @[660px]:grid-cols-4' : '')
          }
        >
          {cards.map((k) => {
            const value = display(k, counts[k], available);
            const content = (
              <>
                <span className="block text-[13px] @[760px]:text-sm font-medium">{measures[k][0]}</span>
                <span
                  className={
                    'number block my-1 text-neutral-950 wrap-anywhere ' +
                    (value.length > 8 ? 'text-[19px] @[880px]:text-[25px]' : '')
                  }
                >
                  {value}
                </span>
                <span className="caption block text-xs @[660px]:text-[13px]">
                  {value === '—' ? 'Unavailable' : measures[k][1]}
                </span>
              </>
            );
            const base = 'bg-white text-left px-3 py-4 @[440px]:px-5 @[760px]:px-6';
            if (selected || k === 'shoots' || value === '—')
              return (
                <div key={k} className={base}>
                  {content}
                </div>
              );
            return (
              <button
                key={k}
                aria-pressed={active === k}
                onClick={() => setMetric(k)}
                className={
                  base +
                  ' hover:bg-neutral-50 aria-pressed:bg-(--accent-soft) aria-pressed:text-(--accent) aria-pressed:shadow-[inset_0_3px_var(--accent)]'
                }
              >
                {content}
              </button>
            );
          })}
        </div>
        {selected ? (
          <LinkResults row={selected} month={month} available={available} clear={() => setCode('')} />
        ) : (
          <Sources
            rows={rows}
            group={group}
            setGroup={setGroup}
            measure={active}
            available={available}
            select={(value) => {
              setCode(value);
              results.current?.focus({ preventScroll: true });
              results.current?.scrollIntoView({ block: 'start' });
            }}
          />
        )}
        {unknown && !filtered && (
          <details className="border-t border-(--line) px-4 @sm:px-5 py-2 caption">
            <summary>
              {available && total[basis] > 0 ? (
                <span>
                  <strong>
                    {number(counts[basis])} of {number(total[basis])}
                  </strong>{' '}
                  {measures[basis][0].toLowerCase()} came through tracked links.{' '}
                  {number(unknown.counts[basis])} ({Math.round((100 * unknown.counts[basis]) / total[basis])}
                  %) had no known source.
                </span>
              ) : (
                'What’s excluded from social totals?'
              )}
            </summary>
            <p>
              Bookings without a tracked link may come from other channels or visitors who block tracking. We
              exclude them from social totals.
            </p>
            <h3 className="font-medium text-neutral-900 mt-3">Unknown source</h3>
            <dl className="grid grid-cols-2 @[660px]:grid-cols-4 gap-4 py-3">
              {(['checkouts', 'paid', 'net', 'shoots'] as const).map((k) => (
                <div key={k}>
                  <dt>{measures[k][0]}</dt>
                  <dd className="font-semibold text-neutral-900">
                    {display(k, unknown.counts[k], available)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mb-2">
              Each step uses its own date. Revenue counts in the payment month, after refunds and before fees
              and dispute adjustments.
            </p>
          </details>
        )}
      </section>
      {(!selected || selected.route === 'reel') && (
        <Comparison
          month={month}
          rows={rows.filter((r) => r.published_at && tokyoMonth(r.published_at) === month)}
          available={available}
        />
      )}
      <TrackingLinks links={links} loading={loading} report={report} refresh={refresh} />
    </div>
  );
}
