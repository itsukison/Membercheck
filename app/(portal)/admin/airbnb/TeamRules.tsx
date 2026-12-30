'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';

type Option = { id: string; name: string };
export type Rule = {
  id: string; member_id: string; location_id: string; package: string;
  duration_minutes: number; max_guests: number; buffer_minutes: number;
};
type Start = { start_minutes: number; photographers: number };

const field = 'block w-full min-w-0 mt-1 border border-[#ccc] bg-white px-3 py-2 text-base';
const button = 'bg-[#111] text-white px-4 py-2 disabled:opacity-50';
export const clock = (n: number) => [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':');
export default function TeamRules({ people, places, rules, refresh }: {
  people: Option[]; places: Option[]; rules: Rule[]; refresh: (message: string) => Promise<void>;
}) {
  const [working,setWorking] = useState(false);
  const [notice,setNotice] = useState('');
  const [preview,setPreview] = useState<{ title: string; starts: Start[] } | null>(null);

  async function change(form: FormData | string) {
    setWorking(true); setPreview(null); setNotice('');
    const remove = typeof form === 'string';
    try {
      const { error } = await supabase.rpc('change_airbnb_rule', {
        p_action: remove ? 'remove' : 'add',
        p_input: remove ? { id: form } : Object.fromEntries(form),
      });
      if (error) throw error;
      await refresh(remove ? 'Approval removed. Existing assignments stay in place.' : 'Approved. Membercheck will use matching Team Overview shifts.');
    } catch {
      setNotice('Could not save. Check for a duplicate photographer, location and package.');
    } finally { setWorking(false); }
  }

  async function check(data: FormData) {
    const row = rules.find(h => h.id === data.get('offer'));
    if (!row) return;
    setWorking(true); setPreview(null); setNotice('');
    try {
      const { data: starts, error } = await supabase.rpc('airbnb_team_starts', {
        p_date: data.get('date'), p_location: row.location_id, p_package: row.package,
        p_duration: row.duration_minutes, p_size: Number(data.get('size')),
      });
      if (error?.message === 'REFRESH_CALENDAR') {
        setNotice('Import the calendar again and choose a date within the next 90 days. Imports are valid for 15 minutes.');
        return;
      }
      if (error || !Array.isArray(starts)) throw new Error();
      setPreview({ title: data.get('date') + ' · ' + label(row) + ' · Guests ' + data.get('size'), starts });
    } catch {
      setNotice('Could not check availability. Refresh and try again.');
    } finally { setWorking(false); }
  }
  const label = (h: Rule) => [places.find(p => p.id === h.location_id)?.name, h.package, h.duration_minutes + ' min'].join(' · ');
  const offers = [...new Map(rules.map(h => [label(h),h])).values()];
  return <details className="border border-[#111] bg-white p-4 text-sm">
    <summary className="cursor-pointer font-medium">Team availability · {rules.length} package approvals</summary>
    <p className="my-3">Photographers enter shifts once in Team Overview. Approve each photographer for a package and location once. Coverage follows their shifts and excludes bookings, pending moves and travel time. All times are in Tokyo.</p>
    {notice && <p role="alert" className="mb-3 text-red-700">{notice}</p>}
    <form className="grid gap-3 sm:grid-cols-3" onSubmit={e => {
      e.preventDefault(); void change(new FormData(e.currentTarget));
    }}>
      <label>Photographer<select className={field} name="member" required>
        <option value="">Select person</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Location<select className={field} name="location" required>
        <option value="">Select location</option>{places.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Exact package name<input name="package" required maxLength={80} className={field} /></label>
      <label>Shoot minutes<input name="duration" type="number" min="1" max="360" required className={field} /></label>
      <label>Buffer each side (min)<input name="buffer" type="number" min="0" max="120" required className={field} /></label>
      <label>Maximum guests<input name="size" type="number" min="1" max="99" required className={field} /></label>
      <label className="sm:col-span-3 flex gap-2"><input type="checkbox" name="verified" value="true" required />
        I verified this photographer can host this package on Airbnb during matching Membercheck shifts.
      </label>
      <button className={button} disabled={working}>Approve photographer</button>
    </form>
    {rules.length > 0 && <>
      <div className="my-5 max-h-64 overflow-y-auto divide-y">
        {rules.map(h => <div key={h.id} className="flex justify-between items-center gap-3 py-3">
          <div><strong>{people.find(p => p.id === h.member_id)?.name ?? 'Inactive'}</strong> · {label(h)}
            <p className="text-[#555]">Up to {h.max_guests} guests · {h.buffer_minutes} min each side</p></div>
          <button className="underline" disabled={working} onClick={() => {
            if (window.confirm('Remove this approval? Existing assignments stay in place.')) void change(h.id);
          }}>Remove</button>
        </div>)}
      </div>
      <form className="flex flex-wrap items-end gap-3 border-t pt-4" onChange={() => setPreview(null)} onSubmit={e => {
        e.preventDefault(); void check(new FormData(e.currentTarget));
      }}>
        <label className="min-w-0 flex-auto">Check the whole team<select className={field} name="offer" required>
          {offers.map(h => <option key={h.id} value={h.id}>{label(h)}</option>)}
        </select></label>
        <label>Tokyo date<input className={field} name="date" type="date" required /></label>
        <label>Guests<input className={field} name="size" type="number" min="1" max="99" required /></label>
        <button disabled={working} className={button}>Check coverage</button>
      </form>
      {preview && <div role="status" className="mt-4 space-y-2">
        <p>{preview.title}</p>
        <p>Possible starts every 15 minutes and eligible photographers per start. Based on the last import. Only one reservation at a time.</p>
        <ul className="flex flex-wrap gap-2">{preview.starts.map(s => <li key={s.start_minutes} className="bg-[#f5f3f0] px-3 py-2">
          {clock(s.start_minutes)} · {s.photographers} available
        </li>)}</ul>
        {!preview.starts.length && <p>No covered start times.</p>}
      </div>}
    </>}
  </details>;
}
