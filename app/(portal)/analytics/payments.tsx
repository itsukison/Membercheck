import Link from 'next/link';
import { type MonthlyReport } from '@/lib/reporting';
import { money, monthLabel } from './trends';

export default function Payments({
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
    <>
      <section className="panel">
        <div className="panel-heading">
          <h2>Payments &amp; refunds</h2>
          <span className="caption">{monthLabel(month)} · USD before fees and dispute adjustments</span>
        </div>
        <dl className="grid @lg:grid-cols-3 gap-4 p-5">
          {(
            [
              ['Collected', report.captured],
              ['Refunded', report.refunded],
              ['Revenue after refunds', report.captured - report.refunded],
            ] as const
          ).map(([title, cents]) => (
            <div key={title} className="flex justify-between gap-2 items-center @lg:block flex-wrap">
              <dt className="caption">{title}</dt>
              <dd className="number @lg:mt-1">{money(cents)}</dd>
            </div>
          ))}
        </dl>
        <dl className="grid grid-cols-2 @sm:grid-cols-3 gap-3 mx-5 py-4 border-t border-(--line) @[880px]:hidden">
          {(
            [
              ['Payments', report.gross],
              ['Fully paid', report.paid],
              ['Full refunds', report.full],
              ['Partial refunds', report.partial],
              ['Disputed', report.disputes],
              ['Cancelled without refund', report.cancelled],
            ] as const
          ).map(([label, count]) => (
            <div key={label}>
              <dt className="caption">{label}</dt>
              <dd className="text-lg font-medium">{count}</dd>
            </div>
          ))}
        </dl>
        <div className="px-5 pb-5">
          <p className="caption">
            Refunds count in the original payment month. Full refunds include reversals.
          </p>
        </div>
        {review.length > 0 && (
          <details className="border-t border-(--line) px-5 py-2">
            <summary>Refunds and payments to review ({review.length})</summary>
            {review.map(([id, p]) => (
              <Link
                key={id}
                href={'/bookings/' + id}
                className="flex flex-wrap gap-x-4 justify-between py-3 text-[13px] border-t border-(--line) hover:underline"
              >
                <span>
                  Payment {p.day} · Shoot {p.shoot}
                </span>
                <span className="text-(--accent)">
                  <span className="capitalize">{p.outcome.replaceAll('_', ' ')}</span> · {money(p.refunded)}{' '}
                  refunded {p.mismatch ? '· Booking and Stripe disagree' : ''} ↗
                </span>
              </Link>
            ))}
          </details>
        )}
      </section>
      <section className="panel overflow-hidden">
        <div className="panel-heading">
          <h2>Six-month breakdown</h2>
          <span className="caption">Select a month to open its report.</span>
        </div>
        <div className="overflow-x-auto">
          <table className="text-right">
            <thead>
              <tr>
                {[
                  'Month',
                  'Payments',
                  'Fully paid',
                  'Full refunds',
                  'Partial refunds',
                  'Disputed',
                  'Cancelled without refund',
                  'Scheduled shoots',
                ].map((heading, i) => (
                  <th key={heading} scope="col" className={i === 0 ? 'text-left sticky left-0' : ''}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className={m.month === month ? 'bg-(--accent-soft)' : ''}>
                  <td className="text-left whitespace-nowrap sticky left-0 bg-white">
                    <button
                      className="font-medium text-(--accent) hover:underline underline-offset-4 disabled:opacity-50"
                      disabled={m.month < '2000-01'}
                      aria-current={m.month === month ? 'date' : undefined}
                      onClick={() => select(m.month)}
                    >
                      {monthLabel(m.month)}
                    </button>
                  </td>
                  {[m.gross, m.paid, m.full, m.partial, m.disputes, m.cancelled, m.shoots].map((count, i) => (
                    <td key={i} className={i === 1 ? 'font-semibold' : ''}>
                      {count}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="caption px-5 py-4 border-t border-(--line)">
          Scheduled shoots use the shoot date. All other counts use the payment date.
          <details className="mt-1 -mb-2">
            <summary>What’s excluded</summary>
            <p className="mb-2">
              Charges with a balance that didn’t match a booking in {monthLabel(month)} — {report.unmatched}.
              Across all months we excluded {unresolved} unverified bookings and {exclusions} internal
              records.
            </p>
          </details>
        </div>
      </section>
    </>
  );
}
