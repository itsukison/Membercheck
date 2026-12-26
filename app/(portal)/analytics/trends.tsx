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
    note: 'Fully paid bookings by payment date. Refunds are excluded.',
    value: (m: Row) => m.paid,
  },
  shoots: {
    label: 'Scheduled shoots',
    note: 'Fully paid bookings by shoot date, even if paid in another month.',
    value: (m: Row) => m.shoots,
  },
  full: {
    label: 'Full refunds',
    note: 'Full refunds and reversals by original payment date.',
    value: (m: Row) => m.full,
  },
  balance: {
    label: 'After refunds',
    note: 'USD by payment date, before fees and dispute adjustments.',
    value: (m: Row) => m.captured - m.refunded,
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
  const high = Math.max(1, ...months.map(active.value));
  const format = (n: number) => (metric === 'balance' ? money(n) : String(n));
  return (
    <section
      aria-label="Monthly trends"
      className="min-w-0 rounded-sm border border-[#dfdfd9] bg-white shadow-[2px_2px_0_#1111] @container"
    >
      {future ? (
        <div className="bg-[#eff7f4] text-[#105947] px-5 py-4 border-b border-neutral-200">
          <p className="text-xs font-medium">Scheduled shoots · {monthLabel(end.month)}</p>
          <p className="mt-1.5 font-semibold tracking-tight text-3xl tabular-nums">{end.shoots}</p>
        </div>
      ) : (
        <div
          className="grid grid-cols-2 @[540px]:grid-cols-4 gap-px bg-neutral-200 border-b border-neutral-200"
          role="group"
          aria-label="Chart metric"
        >
          {(Object.keys(metrics) as Metric[]).map((key) => {
            const item = metrics[key];
            return (
              <button
                key={key}
                aria-pressed={key === metric}
                onClick={() => setMetric(key)}
                className="bg-white px-3 @[640px]:px-5 py-4 text-left cursor-pointer hover:bg-neutral-50 aria-pressed:bg-[#eff7f4] aria-pressed:shadow-[inset_0_3px_0_#126653] aria-pressed:text-[#105947]"
              >
                <span className="block text-xs font-medium">{item.label}</span>
                <span
                  className={
                    'block mt-1.5 font-semibold tracking-tight tabular-nums ' +
                    (key === 'balance' && money(item.value(end)).length > 7
                      ? 'text-lg @[640px]:text-2xl'
                      : 'text-2xl @[640px]:text-3xl')
                  }
                >
                  {key === 'balance' ? money(item.value(end)) : item.value(end)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <figure className="p-4 @[540px]:p-5">
        <figcaption aria-live="polite" className="text-xs leading-5 text-neutral-600">
          {active.note}
        </figcaption>
        <div className="relative grid grid-cols-6 h-48 mt-2">
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-7 top-7 border-b border-neutral-300 flex flex-col justify-evenly pointer-events-none"
          >
            {[1, 2, 3].map((i) => (
              <div key={i} className="border-t border-dashed border-neutral-200" />
            ))}
          </div>
          {months.map((row) => {
            const n = active.value(row);
            const selected = row === end;
            const open = row.month >= current;
            const label = monthLabel(row.month);
            const value = format(n);
            return (
              <button
                key={row.month}
                onClick={() => select(row.month)}
                aria-label={label + ', ' + value + ' ' + active.label + (open ? ', so far' : '')}
                aria-current={selected ? 'date' : undefined}
                title={label + ' · ' + value + (open ? ' so far' : '')}
                className="relative group flex flex-col justify-end items-center cursor-pointer hover:bg-[#166558]/5 focus-visible:outline-2 focus-visible:outline-[#166558]"
              >
                <span className="text-[11px] @[540px]:text-sm font-semibold tabular-nums mb-1">
                  {metric === 'balance' && n >= 100000 ? (
                    <>
                      <span className="@[540px]:hidden">${+(n / 100000).toFixed(1)}k</span>
                      <span className="hidden @[540px]:inline">{value}</span>
                    </>
                  ) : (
                    value
                  )}
                </span>
                <span
                  aria-hidden
                  className={
                    'w-3/5 max-w-16 rounded-t-[3px] group-hover:bg-[#247966] ' +
                    (selected ? 'bg-[#146653]' : 'bg-[#9cc9bc]')
                  }
                  style={{
                    height: (n / high) * 70 + '%',
                    backgroundImage: open
                      ? 'repeating-linear-gradient(-45deg,transparent 0 4px,#fff4 4px 6px)'
                      : undefined,
                  }}
                />
                <span
                  className={
                    'text-xs h-7 pt-2 ' + (selected ? 'font-bold text-[#105947]' : 'text-neutral-600')
                  }
                >
                  {label.slice(0, 3)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-600">
          <span>
            {monthLabel(months[0].month)} – {monthLabel(end.month)}
          </span>
          {end.month >= current && (
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-3 rounded-xs bg-[repeating-linear-gradient(-45deg,#146653_0_2px,#b5d8ce_2px_4px)]"
              />
              {future ? 'Current and future months' : 'Month so far'}
            </span>
          )}
        </div>
      </figure>
    </section>
  );
}
