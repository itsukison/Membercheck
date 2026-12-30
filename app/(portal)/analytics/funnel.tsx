import { ArrowDownRight } from 'lucide-react';
import { stages } from '@/lib/reporting';

const percent = (part: number, base: number) =>
  ((100 * part) / base).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';

export default function Funnel({
  paths,
  start,
  setStart,
}: {
  paths: number[][];
  start: number;
  setStart: (start: number) => void;
}) {
  const counts = paths[start];
  const first = counts[0];
  const last = counts[counts.length - 1];
  const verified = counts.length + start === stages.length;
  const losses = counts.slice(1).map((next, i) => counts[i] - next);
  const biggest = Math.max(...losses);
  const worst = losses.indexOf(biggest);
  const row = 'grid grid-cols-[1fr_auto_6rem] @[450px]:grid-cols-[6rem_1fr_4rem_6.5rem] items-center gap-x-2';
  return (
    <section className="panel @container">
      <div className="panel-heading">
        <h2>Booking steps</h2>
        <label className="flex items-center gap-2 caption">
          Start at
          <select className="control" value={start} onChange={(e) => setStart(Number(e.target.value))}>
            {stages.slice(0, 3).map((step, i) => (
              <option key={step} value={i}>
                {step}
              </option>
            ))}
          </select>
        </label>
      </div>
      {first ? (
        <div className="p-4 @sm:p-5">
          <div aria-live="polite" className="grid gap-4 @[530px]:grid-cols-[2fr_3fr] items-center mb-5">
            <div>
              <div className="number">{percent(last, first)}</div>
              <p className="caption mt-1">
                {last} of {first} signed-in sessions {verified ? 'led to a full payment' : 'reached checkout'}
                .
              </p>
            </div>
            {biggest > 0 && (
              <div className="notice">
                <p className="flex gap-1 items-center font-semibold">
                  <ArrowDownRight size={16} /> Biggest drop-off
                </p>
                <p className="mt-1">
                  {biggest} of {counts[worst]} sessions went as far as{' '}
                  <strong>{stages[start + worst]}</strong> but didn’t reach{' '}
                  <strong>{stages[start + worst + 1]}</strong>.
                </p>
              </div>
            )}
          </div>
          <div className={row + ' caption pb-2 border-b border-(--line)'}>
            <span className="@[450px]:col-span-2">Step</span>
            <span className="text-right">Sessions</span>
            <span className="text-right">Stopped here</span>
          </div>
          {counts.map((count, i) => {
            const lost = losses[i];
            const highlight = biggest > 0 && i === worst;
            return (
              <div key={i} className={row + ' text-[13px] py-2'}>
                <span>{stages[start + i]}</span>
                <div
                  aria-hidden
                  className="bg-neutral-100 h-2 rounded-sm mt-1 col-span-full row-start-2 @[450px]:col-auto @[450px]:row-auto @[450px]:mt-0 @[450px]:h-2.5"
                >
                  <div
                    className="h-full rounded-sm bg-(--accent)"
                    style={{ width: (count / first) * 100 + '%' }}
                  />
                </div>
                <span className="font-medium text-right">{count}</span>
                <span
                  className={
                    'text-right ' + (highlight ? 'text-(--warning) font-semibold' : 'text-(--muted)')
                  }
                >
                  {lost !== undefined && count ? (
                    <>
                      {lost} ({Math.round((100 * lost) / count)}%)
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
            );
          })}
          <details className="border-t border-(--line) mt-2 pt-2 -mb-2 caption">
            <summary>How we count sessions</summary>
            <p>
              Each signed-in visit counts once. We follow the steps in order within one Tokyo calendar month.
              Choose a later start to include people who skipped earlier steps.
            </p>
            <p className="mt-2">
              “Stopped here” means we didn’t see the next step. Missing events or a new month can also cause a
              drop-off. The percentage uses the sessions at that step.
            </p>
            <p className="my-2">
              Checkout starts when a customer tries to pay. We count a payment only if the booking is still
              fully paid. People can book through other paths, so this count may differ from total paid
              bookings.
            </p>
          </details>
        </div>
      ) : (
        <p className="p-5 caption">
          No signed-in sessions reached {stages[start]} this month. Try a different starting step.
        </p>
      )}
    </section>
  );
}
