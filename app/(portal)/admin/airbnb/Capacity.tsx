'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { clock } from './TeamRules';

type Span = [number,number];
export type Forecast = { date: string; potential: Span[]; open: Span[] };
export type Hold = {
  id: string; member_id: string; date: string; start_minutes: number; end_minutes: number;
  buffer_minutes: number; closing_at: string | null;
};
const time = ([s,e]: Span) => clock(s) + '–' + clock(e);
const messages: Record<string,string> = {
  SYNC_IN_PROGRESS: 'Calendar sync is running. Refresh after it finishes and verify closure again.',
  NO_AVAILABILITY: 'This time overlaps a hold or booking. Import again to check availability.',
  NO_COMMON_PHOTOGRAPHER: 'One photographer must cover every package for the entire interval. Try a shorter window.',
  REFRESH_CALENDAR: 'Import the calendar again to check current availability.',
  VERIFY_CLOSURE: 'Close this time on Airbnb, then import again before releasing it.',
  REVIEW_RESERVATION: 'An Airbnb event or hold still needs review. Website protection remains in place.',
};

export default function Capacity({ schedule, holds, people, minimum, refresh }: {
  schedule: Forecast[]; holds: Hold[]; people: {id: string; name: string}[]; minimum: number;
  refresh: (message: string) => Promise<void>;
}) {
  const [saving,setSaving] = useState(false);
  const [notice,setNotice] = useState('');
  async function change(action: 'protect'|'close'|'release', payload: Record<string,unknown>) {
    const prompt = {
      protect: 'Set aside one photographer and their travel time? Check that Airbnb is closed for this window and every offered package is configured.',
      close: 'Start closing this window? You must also close it on Airbnb. Website protection will remain in place.',
      release: 'Have you verified directly on Airbnb that guests cannot book this window and there are no outstanding reservations? This returns time to the website.',
    };
    if (!window.confirm(prompt[action])) return;
    setSaving(true);
    setNotice('');
    try {
      const {error} = action==='protect'
        ? await supabase.rpc('protect_airbnb_time',payload)
        : await supabase.rpc('close_airbnb_time',{...payload,p_closed_and_empty:action==='release'});
      if (error) {
        setNotice(messages[error.message] ?? 'Could not verify the change. Refresh the queue before continuing.');
        return;
      }
      await refresh({
        protect: 'Photographer reserved. Import again to preview protected openings. An enabled scheduler can export it on its next check.',
        close: 'Close the time on Airbnb and import the calendar again. Keep the hold until you confirm the time is closed and empty.',
        release: 'Website protection released. Existing bookings remain in place.',
      }[action]);
    } catch {
      setNotice('Could not verify the change. Refresh the queue before continuing.');
    } finally { setSaving(false); }
  }
  return <section className="bg-white border border-[#111] p-4 text-sm space-y-3">
    <h2 className="font-medium">Airbnb capacity · Tokyo</h2>
    <p>These holds protect one photographer and travel time. With automatic exports enabled, the next sync can open one protected window per date. Verify closure on Airbnb before releasing a hold.</p>
    {notice && <p role="alert" className="text-red-700">{notice}</p>}
    {holds.map(h => <div key={h.id} className="bg-[#f5f3f0] p-3 space-y-1">
      <strong>{h.date} · {time([h.start_minutes,h.end_minutes])}</strong>
      <p>{people.find(p=>p.id===h.member_id)?.name ?? 'Check inactive photographer'} · {h.buffer_minutes} min each side · {h.closing_at?'Closing, still protected':'Reserved for Airbnb'}</p>
      {h.closing_at && <p>Close on Airbnb, import again and verify there are no bookings before releasing.</p>}
      <button className="underline" disabled={saving} onClick={()=>void change(h.closing_at?'release':'close',{p_id:h.id})}>
        {h.closing_at?'Verify closure and release':'Start closing'}
      </button>
    </div>)}
    {!schedule.length && <p>Import the calendar to see the next seven days.</p>}
    {schedule.length>0 && <p>This preview shows shift coverage. Automatic exports also check the package list, existing reservations and the daily limit. Verify guest availability on Airbnb.</p>}
    {schedule.map(day => <div key={day.date} className="border-t py-2 space-y-2">
      <p><strong>{day.date}</strong> · {day.open.length ? 'Protected openings '+day.open.map(time).join(', ') : 'No protected opening'}</p>
      {day.potential.map(([s,e])=>{
        const step = 15;
        const length = Math.ceil(minimum/step)*step;
        if (!length) return null;
        const starts = Array.from({length:Math.floor((e-s-length)/step)+1},(_,i)=>s+i*step)
          .filter(t=>!holds.some(h=>h.date===day.date && h.start_minutes<t+length && t<h.end_minutes));
        if (!starts.length) return null;
        return <form key={s} className="flex gap-2 flex-wrap items-center" onSubmit={ev=>{
          ev.preventDefault();
          const start = Number(new FormData(ev.currentTarget).get('start'));
          void change('protect',{p_date:day.date,p_start:start,p_end:start+length});
        }}>
          <label>Potential time <select className="border p-2" name="start" disabled={saving}>
            {starts.map(t=><option key={t} value={t}>{time([t,t+length])}</option>)}
          </select></label>
          <button className="bg-[#111] text-white px-4 py-2" disabled={saving}>Reserve for Airbnb</button>
        </form>;
      })}
    </div>)}
  </section>;
}
