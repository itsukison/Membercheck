import { type MonthlyReport } from '@/lib/reporting';

type Row = NonNullable<MonthlyReport['finances']>['months'][number];
export const monthLabel = (month: string) =>
  new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    year: 'numeric',
  });
export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 ? 2 : 0,
  });

const metrics = {
  paid: {
    label: 'Paid bookings',
    basis: 'By payment date',
    note: 'Bookings paid in full, excluding refunds, disputes and cancellations.',
    value: (m: Row) => m.paid,
  },
  shoots: {
    label: 'Scheduled shoots',
    basis: 'By shoot date',
    note: 'Fully paid shoots by scheduled date, regardless of when the customer paid.',
    value: (m: Row) => m.shoots,
  },
  balance: {
    label: 'Revenue',
    basis: 'After refunds · USD',
    note: 'Payments minus refunds, before fees and dispute adjustments. Refunds count in the original payment month.',
    value: (m: Row) => m.captured - m.refunded,
  },
  full: {
    label: 'Full refunds',
    basis: 'By payment date',
    note: 'Full refunds and reversals count in the month of the original payment.',
    value: (m: Row) => m.full,
  },
};
export type Metric = keyof typeof metrics;

export default function Trends({
  months,
  current,
  metric,
  setMetric,
  select,
}: {
  months: Row[];
  current: string;
  metric: Metric;
  setMetric: (key: Metric) => void;
  select: (month: string) => void;
}) {
  const end = months[months.length - 1];
  const future = end.month > current;
  const active = metrics[metric];
  const values = months.map(active.value);
  const high = Math.max(...values, 1);
  // Four grid intervals with rounded labels, including for small refund counts.
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(high / 4)));
  const increment = unit >= 10 ? unit / 2 : unit;
  const step = Math.ceil(high / 4 / increment) * increment;
  const format = (value: number) => (metric === 'balance' ? money(value) : value.toLocaleString('en-US'));
  const compact = (value: number) =>
    metric === 'balance' && value >= 100000 ? '$' + Number((value / 100000).toFixed(1)) + 'k' : format(value);
  const points = values.map((value, i) => ({ x: i * 100 + 50, y: 100 - (100 * value) / (step * 4) }));
  const keys: Metric[] = future ? ['shoots'] : (Object.keys(metrics) as Metric[]);
  return (
    <section aria-label="Monthly trends" className="panel overflow-hidden">
      <div
        className={
          future ? '' : 'grid grid-cols-2 @[660px]:grid-cols-4 gap-px bg-(--line) border-b border-(--line)'
        }
        role="group"
        aria-label="Chart metric"
      >
        {keys.map((key) => {
          const item = metrics[key];
          const value = key === 'balance' ? money(item.value(end)) : item.value(end).toLocaleString('en-US');
          const content = (
            <>
              <span className="block text-[13px] @[760px]:text-sm font-medium">{item.label}</span>
              <span
                className={
                  'number block my-1 text-neutral-950 ' +
                  (value.length > 8 ? 'text-[20px] @[880px]:text-[26px]' : '')
                }
              >
                {value}
              </span>
              <span className="caption block text-xs @[660px]:text-[13px]">{item.basis}</span>
            </>
          );
          return future ? (
            <div key={key} className="px-5 pt-5">
              {content}
            </div>
          ) : (
            <button
              key={key}
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
              className="relative bg-white text-left px-3 py-4 @[440px]:px-5 @[760px]:px-6 hover:bg-neutral-50 aria-pressed:bg-(--accent-soft) aria-pressed:text-(--accent) aria-pressed:shadow-[inset_0_3px_var(--accent)]"
            >
              {content}
            </button>
          );
        })}
      </div>
      <figure className="px-4 pt-4 pb-5 @sm:px-6">
        <figcaption
          aria-live="polite"
          className="flex items-center flex-wrap gap-x-3 gap-y-1 justify-between"
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2>{future ? 'Six-month trend' : active.label}</h2>
            <span className="caption">
              {monthLabel(months[0].month)} – {monthLabel(end.month)}
            </span>
          </div>
          {end.month >= current && (
            <span className="flex items-center gap-2 caption">
              <span aria-hidden className="w-5 border-t-2 border-dashed border-(--accent)" />
              {future ? 'Current and future months' : 'Month to date'}
            </span>
          )}
        </figcaption>
        <div
          className={
            'relative h-32 @sm:h-36 mt-9 mb-10 ' + (metric === 'balance' ? '@[440px]:ml-14' : '@[440px]:ml-8')
          }
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              aria-hidden
              key={i}
              className={'absolute w-full border-t border-(--line) ' + (i ? 'border-dashed' : '')}
              style={{ bottom: i * 25 + '%' }}
            >
              <span className="hidden @[440px]:block absolute top-0 -translate-y-1/2 right-full pr-3 text-xs text-(--muted)">
                {compact(i * step)}
              </span>
            </div>
          ))}
          <svg
            aria-hidden
            className="absolute inset-0 size-full text-(--accent)"
            viewBox="0 0 600 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="trend-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity=".16" />
                <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
              </linearGradient>
            </defs>
            <polygon
              points={'50,100 ' + points.map((p) => p.x + ',' + p.y).join(' ') + ' 550,100'}
              fill="url(#trend-fill)"
            />
            {points.slice(1).map((point, i) => (
              <line
                key={i}
                x1={points[i].x}
                x2={point.x}
                y1={points[i].y}
                y2={point.y}
                vectorEffect="non-scaling-stroke"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={months[i + 1].month >= current ? '5 6' : undefined}
              />
            ))}
          </svg>
          <div className="absolute inset-0 grid grid-cols-6">
            {months.map((row, i) => {
              const label = monthLabel(row.month);
              const value = format(values[i]);
              const selected = row === end;
              const status =
                row.month === current ? ', month to date' : row.month > current ? ', upcoming' : '';
              return (
                <button
                  key={row.month}
                  onClick={() => select(row.month)}
                  disabled={row.month < '2000-01'}
                  aria-label={label + ', ' + value + ' ' + active.label + status}
                  aria-current={selected ? 'date' : undefined}
                  title={'View ' + label + ' · ' + value + status}
                  className="relative group rounded-md hover:bg-blue-500/5"
                >
                  <span
                    className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2"
                    style={{ top: points[i].y + '%' }}
                  >
                    <span
                      className={
                        'block size-2.5 rounded-full border-2 border-(--accent) group-hover:scale-125 ' +
                        (selected ? 'bg-(--accent) ring-4 ring-blue-100' : 'bg-white')
                      }
                    />
                    <span
                      className={
                        'absolute bottom-full mb-1 left-1/2 -translate-x-1/2 bg-white/95 px-0.5 rounded text-[11px] @[440px]:text-[13px] font-semibold ' +
                        (selected ? 'text-(--accent)' : '')
                      }
                    >
                      <span className="@[660px]:hidden">{compact(values[i])}</span>
                      <span className="hidden @[660px]:inline">{value}</span>
                    </span>
                  </span>
                  <span
                    className={
                      'absolute top-full mt-3 inset-x-0 text-xs @sm:text-[13px] group-hover:underline underline-offset-4 ' +
                      (selected ? 'font-semibold text-(--accent)' : 'text-(--muted)')
                    }
                  >
                    {label.slice(0, 3)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <p className="caption">{active.note}</p>
      </figure>
    </section>
  );
}
