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
  const row =
    'grid grid-cols-[1fr_3.25rem_5.25rem] @[410px]:grid-cols-[6.5rem_1fr_4rem_6.5rem] gap-x-1 items-center';
  const counts = paths[start];
  const first = counts[0];
  const last = counts[counts.length - 1];
  const verified = counts.length + start === stages.length;
  const losses = counts.slice(1).map((next, i) => counts[i] - next);
  const biggest = Math.max(...losses);
  const worst = losses.indexOf(biggest);
  return (
    <section className="bg-white border border-[#dfdfd9] rounded-sm shadow-[2px_2px_0_#1111] @container">
      <div className="flex flex-wrap gap-3 justify-between items-center border-b border-neutral-200 p-4 sm:px-6">
        <h2 className="font-serif text-2xl">Booking steps</h2>
        <label className="flex items-center gap-2 text-xs text-neutral-600">
          Start at
          <select
            className="text-sm text-neutral-900 border border-neutral-300 rounded-sm p-2 bg-white"
            value={start}
            onChange={(e) => setStart(Number(e.target.value))}
          >
            {stages.slice(0, 3).map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {first ? (
        <div className="grid @[760px]:grid-cols-[minmax(230px,30%)_1fr] gap-6 @[950px]:gap-10 p-4 sm:p-6">
          <div aria-live="polite" className="flex flex-col gap-5">
            <div>
              <div className="text-sm font-medium">{verified ? 'Paid in full' : 'Reached checkout'}</div>
              <p className="text-[2.5rem] leading-tight font-semibold tracking-tight text-[#105947] my-1">
                {percent(last, first)}
              </p>
              <p className="text-sm text-neutral-600">
                {last} of {first} signed-in sessions followed this path from {stages[start]}.
              </p>
            </div>
            {biggest > 0 && (
              <div className="border-l-[3px] border-[#cc612c] pl-3">
                <p className="text-xs font-semibold text-[#9c431a] mb-1">Biggest drop-off</p>
                <p className="font-semibold text-sm">
                  {stages[start + worst]} → {stages[start + worst + 1]}
                </p>
                <p className="text-sm text-neutral-700 mt-1">
                  {biggest} of {counts[worst]} sessions ({Math.round((100 * biggest) / counts[worst])}%)
                  didn’t reach the next step.
                </p>
              </div>
            )}
            <details className="text-xs leading-relaxed text-neutral-600">
              <summary className="cursor-pointer font-medium text-neutral-800">
                How sessions are counted
              </summary>
              <p className="mt-2">
                Each signed-in session counts once if it follows the steps in order within this month.
                Changing the start includes visits that skipped earlier steps. A missing event or a new month
                can look like a drop-off.
              </p>
              <p className="mt-2">
                Checkout means payment started. Fully paid requires a matching booking that remains paid.
                Other paths can still lead to paid bookings, so this total can differ from the monthly chart.
              </p>
            </details>
          </div>
          <div className="min-w-0 @container">
            <div className="space-y-3 @[410px]:space-y-0 tabular-nums text-sm">
              <div className={row + ' text-neutral-600 text-xs @[410px]:pb-2'}>
                <span className="@[410px]:col-span-2">Step</span>
                <span className="text-right">Sessions</span>
                <span className="text-right">Lost here</span>
              </div>
              {counts.map((count, i) => {
                const lost = losses[i];
                const highlight = biggest > 0 && i === worst;
                return (
                  <div key={i} className={row + ' ' + (highlight ? 'text-[#9c431a] font-semibold' : '')}>
                    <span className="@[410px]:py-1.5">{stages[start + i]}</span>
                    <div
                      className="bg-neutral-100 rounded-xs h-2 mt-1 col-span-full row-start-2 @[410px]:col-auto @[410px]:row-auto @[410px]:h-3.5 @[410px]:mt-0 overflow-hidden"
                      aria-hidden
                    >
                      <div
                        className={'h-full rounded-xs ' + (highlight ? 'bg-[#cd632f]' : 'bg-[#267966]')}
                        style={{ width: (count / first) * 100 + '%' }}
                      />
                    </div>
                    <span className="text-right font-medium">{count}</span>
                    <span className={'text-right ' + (highlight ? '' : 'text-neutral-600')}>
                      {lost !== undefined && count ? (
                        <>
                          {lost} <span className="text-xs">({Math.round((lost / count) * 100)}%)</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-neutral-600">
              “Lost here” counts sessions that reached this step but didn’t continue to the next one.
            </p>
          </div>
        </div>
      ) : (
        <p className="p-6 text-sm">
          No signed-in sessions reached {stages[start]} this month. Try another starting step.
        </p>
      )}
    </section>
  );
}
