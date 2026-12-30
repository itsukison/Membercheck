'use client';

import Capacity, { type Forecast, type Hold } from './Capacity';
import TeamRules, { type Rule } from './TeamRules';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabase';
import { allRows } from '@/lib/reporting';

type Worker = { state: string | null; stale: boolean; last_success: string | null; last_attempt: string | null };
const workerLabel: Record<string,string> = {
  running: 'Checking calendar…', imported: 'Import only', blocked: 'Calendar blocked for setup',
  synced: 'Google Calendar checked', failed: 'Sync failed. Check Airbnb directly.',
  review: 'Check package approvals, holds, skipped events and calendar changes before opening more times.',
};
type Option = { id: string; name: string };
type Item = {
  id: string; version: number; starts_at: string; ends_at: string; status: string;
  assigned_member_id: string | null; location_id: string | null; guest_label: string | null;
  package: string | null; meeting_point: string | null; group_size: number | null;
  missing: boolean; shift_missing: boolean; date: string | null; start_minutes: number | null; end_minutes: number | null;
};

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tokyo', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const time = (n: number) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const field = 'mt-1 block w-full border border-[#ccc] bg-white px-3 py-2 text-base';
const button = 'bg-[#111] text-white px-4 py-2 hover:bg-[#333] disabled:opacity-50';
const labels: Record<string, string> = {
  pending_confirmation: 'Waiting for photographer', confirmed: 'Confirmed by photographer',
  review: 'Review', declined: 'Declined', dismissed: 'Dismissed',
};

export default function AirbnbInbox() {
  const { member } = useAuth();
  const owner = member?.canViewFinances === true;
  const [items, setItems] = useState<Item[]>([]);
  const [people, setPeople] = useState<Option[]>([]);
  const [places, setPlaces] = useState<Option[]>([]);
  const [rules,setRules] = useState<Rule[]>([]);
  const [schedule,setSchedule] = useState<Forecast[]>([]);
  const [holds,setHolds] = useState<Hold[]>([]);
  const [worker,setWorker] = useState<Worker | null>(null);
  const [last, setLast] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async (notice = '') => {
    if (!owner) return;
    setBusy(true);
    try {
      setSchedule([]);
      const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
      const [events, people, places, sync, approvals, reserved, automation] = await Promise.all([
        allRows<Item>((a,b) => supabase.from('airbnb_review').select('*').neq('status','completed')
          .order('starts_at').order('id').range(a,b).returns<Item[]>()),
        supabase.from('members').select('id,name').eq('status','Active').eq('role','Photographer').order('name'),
        supabase.from('locations').select('id,name').order('sort_order'),
        supabase.from('airbnb_sync_status').select('synced_at').maybeSingle(),
        allRows<Rule>((a,b) => supabase.from('airbnb_team_rules').select('*')
          .order('package').order('id').range(a,b).returns<Rule[]>()),
        allRows<Hold>((a,b) => supabase.from('airbnb_capacity').select('*').gte('date',today)
          .order('date').order('start_minutes').order('id').range(a,b).returns<Hold[]>()),
        supabase.from('airbnb_automation_status').select('*').maybeSingle(),
      ]);
      if (automation.error || people.error || places.error || sync.error) throw new Error();
      setWorker(automation.data);
      setItems(events);
      setRules(approvals);
      setHolds(reserved);
      setPeople(people.data);
      setPlaces(places.data);
      setLast(sync.data ? fmt.format(new Date(sync.data.synced_at)) : '');
      setMessage(notice);
      return true;
    } catch {
      setWorker(null);
      setItems([]);
      setRules([]);
      setHolds([]);
      setMessage('Could not load the Airbnb queue. Check the database setup and refresh.');
      return false;
    } finally {
      setBusy(false);
    }
  }, [owner]);
  useEffect(() => { void load(); }, [load]);

  async function sync() {
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error();
      const res = await fetch('/api/admin/airbnb/sync', {
        method: 'POST', headers: { Authorization: 'Bearer ' + data.session.access_token },
      });
      const result = await res.json();
      const preview = result.preview;
      const notice = !preview ? '' : preview.unconfigured ? ' Approve photographers to preview team availability.'
        : preview.unavailable ? ' Busy time preview failed. Check coverage.'
        : ` Manual preview only. Would add ${preview.create} busy blocks, remove ${preview.release} and keep ${preview.unchanged}. No calendar changes made.`;
      const loaded = await load(res.ok ? `Read ${result.count} timed events. Skipped ${result.skipped} all-day, free or tentative events.${notice}` : result.error);
      if (loaded && res.ok && preview?.schedule) setSchedule(preview.schedule);
    } catch {
      await load('Sync unavailable. Check Airbnb directly.');
    }
  }

  async function review(item: Item, form?: FormData) {
    if (!form && !window.confirm('Checked Airbnb? This removes the assignment and releases its time in Membercheck only.')) return;
    setBusy(true);
    const selection = form?.get('member');
    const team = selection === 'team';
    const args = { p_id: item.id, p_version: item.version };
    const { data, error } = form
      ? await supabase.rpc('route_airbnb_event', {
        ...args, p_details: { ...Object.fromEntries(form), choice: team ? 'team' : 'named', member: team ? null : selection },
      })
      : await supabase.rpc('dismiss_airbnb_event', args);
    const chosen = people.find(p => p.id === data)?.name ?? 'the photographer';
    const errors: Record<string,string> = {
      REFRESH_CALENDAR: 'Import the calendar again and check that the date is within the next 90 days.',
      NO_ELIGIBLE_PHOTOGRAPHER: 'No match. Check Team Overview shifts and package approvals, exact package, group size, buffers, declines and overlapping calendar events. No assignment changed.',
      NO_AVAILABILITY: 'This time overlaps another booking or hold.',
      STALE_EVENT: 'This event changed. Review the latest details.',
      INVALID_TIME: 'Check the time. Use a future, same-day shoot starting between 09:00 and 23:00 Tokyo time.',
    };
    await load(error ? errors[error.message] ?? 'Could not save. Verify the details and try again.'
      : form ? 'Sent to ' + chosen + ' for confirmation. Once confirmed, introduce them to the guest on Airbnb.' : 'Removed from the active queue.');
    top.current?.scrollIntoView({ block: 'start' });
  }

  if (!owner) return <p>Owner access required.</p>;
  const sections = [
    { title: 'Needs review', rows: items.filter(i => ['review','declined'].includes(i.status)) },
    { title: 'Assigned', rows: items.filter(i => ['confirmed','pending_confirmation'].includes(i.status)) },
    { title: 'Dismissed', rows: items.filter(i => i.status === 'dismissed' && !i.missing && Date.parse(i.ends_at) > Date.now()) },
  ];
  return (
    <div ref={top} className="mx-auto max-w-4xl space-y-7 scroll-mt-6">
      <Link href="/bookings" className="text-sm underline">Back to bookings</Link>
      <header className="space-y-3">
        <h1 className="font-serif text-4xl">Airbnb assignments</h1>
        <p className="text-sm text-[#555]">Check each time against Airbnb before assigning. Calendar events can include personal blocks. Guest messages, refunds and reservation changes stay on Airbnb.</p>
        <div className="flex flex-wrap gap-3 items-center">
          <button className={button} disabled={busy} onClick={sync}>Import calendar</button>
          <button className="underline text-sm" disabled={busy} onClick={() => load()}>Refresh queue</button>
          <a href="https://www.airbnb.com/calendar-router" target="_blank" rel="noopener noreferrer" className="underline text-sm">Open Airbnb</a>
        </div>
        <p className="text-sm">Tokyo time · {last ? 'Last imported ' + last : 'No import yet'} · 90 days ahead</p>
        <p className={worker?.stale || ['failed','review'].includes(worker?.state ?? '') ? 'text-sm text-red-700' : 'text-sm'}>
          Automatic sync · {worker?.state ? workerLabel[worker.state] : 'No scheduled check recorded'}
          {worker?.last_success && ' · Last completed check ' + fmt.format(new Date(worker.last_success))}
          {worker?.stale && ' · No recent successful check. Verify availability on Airbnb.'}
        </p>
      </header>
      {(busy || message) && <p role="status" className="bg-white p-4 border-l-4 border-[#ff4d94]">{busy ? 'Updating…' : message}</p>}
      {!busy && <TeamRules people={people} places={places} rules={rules} refresh={async message => { await load(message); }} />}
      {!busy && (rules.length>0 || holds.length>0) && <Capacity schedule={schedule} holds={holds} people={people}
        minimum={Math.max(0,...rules.map(r=>r.duration_minutes))} refresh={async message=>{await load(message);}} />}
      <datalist id="airbnb-packages">{[...new Set(rules.map(h => h.package))].map(name => <option key={name} value={name} />)}</datalist>
      {sections.map(({title,rows}) => <section key={title} className="space-y-3">
        <h2 className="font-serif text-2xl">{title} · {rows.length}</h2>
        {rows.map(i => <details key={i.id + ':' + i.version} className="border border-[#111] bg-white p-4 shadow-[3px_3px_0_#111]">
          <summary className="cursor-pointer">
            <span className="font-medium">{fmt.formatRange(new Date(i.starts_at),new Date(i.ends_at))}</span>
            <span className="ml-2 text-sm text-[#666]">{i.missing ? 'Missing from calendar' : labels[i.status]} · {i.guest_label || 'Unverified event'}</span>
            {i.shift_missing && <span className="block mt-1 text-red-700">Shift changed or removed. Check with the photographer. The booking is still held.</span>}
          </summary>
          {i.assigned_member_id && <p className="mt-4 text-sm">
            Held for {people.find(p => p.id === i.assigned_member_id)?.name ?? 'previous photographer'} · {i.date} {time(i.start_minutes!)}–{time(i.end_minutes!)}.
            Contact the photographer directly if plans change.
          </p>}
          {!i.missing && Date.parse(i.starts_at) > Date.now() && <form className="mt-5 grid gap-4 sm:grid-cols-2 text-sm" onSubmit={e => {
            e.preventDefault(); void review(i,new FormData(e.currentTarget));
          }}>
            <label>Photographer<select name="member" required className={field} defaultValue="">
              <option value="">Check guest preference</option>
              {['review','declined','dismissed'].includes(i.status) && <option value="team">Shared package · choose automatically</option>}
              <optgroup label="Specific photographer only">
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            </select></label>
            <label>Location<select name="location" required className={field} defaultValue={i.location_id ?? ''}>
              <option value="">Select location</option>
              {places.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
            <label>Guest first name or alias<input className={field} name="guest" required maxLength={60} defaultValue={i.guest_label ?? ''} /></label>
            <label>Guests<input type="number" min="1" max="99" className={field} name="size" required defaultValue={i.group_size ?? ''} /></label>
            <label>Exact package name<input list="airbnb-packages" name="package" required maxLength={80} className={field} defaultValue={i.package ?? ''} /></label>
            <label>Meeting point<input className={field} name="meeting" required maxLength={200} defaultValue={i.meeting_point ?? ''} /></label>
            <label className="sm:col-span-2 flex gap-2 items-start">
              <input type="checkbox" className="mt-1" name="verified" value="true" required />
              I checked the Airbnb reservation, package and guest messages. I selected any promised photographer by name. Automatic selection is only for shared packages with no promised photographer.
            </label>
            <button className={button} disabled={busy}>{i.assigned_member_id ? 'Send for confirmation again' : 'Assign shoot'}</button>
          </form>}
          {i.missing && <p className="text-sm mt-4">Check Airbnb for a cancellation or a new time. The previous hold remains until you release it.</p>}
          {i.status !== 'dismissed' && <button className="underline text-sm mt-5" disabled={busy} onClick={() => review(i)}>
            {i.assigned_member_id ? 'Remove assignment and release time' : 'Dismiss event'}
          </button>}
        </details>)}
      </section>)}
    </div>
  );
}
