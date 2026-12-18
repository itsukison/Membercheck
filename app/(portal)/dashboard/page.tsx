'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Camera, Check, ChevronRight } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { clock, dateKey, shiftDate } from '@/lib/calendar';
import { supabase } from '@/lib/supabase';
import { Dialog } from '@/components/dialog';
import './home.css';

type Booking = {
  id: string;
  client_name: string;
  date: string;
  start_minutes: number;
  end_minutes: number;
  status: string;
  location: { name: string } | null;
};

const columns = 'id, client_name, date, start_minutes, end_minutes, status, location:locations(name)';
const colors = ['blue', 'mint', 'lilac', 'peach', 'berry', 'lemon'];

function colorFor(booking: Booking, confirmed: Booking[]) {
  return { '--swatch': `var(--${colors[confirmed.indexOf(booking) % colors.length]})` } as React.CSSProperties;
}

function hours(booking: Booking) {
  return `${clock(booking.start_minutes)}–${clock(booking.end_minutes)}`;
}

function shortDate(date: string) {
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export default function Dashboard() {
  const { member } = useAuth();
  const [today, setToday] = useState(() => dateKey(new Date()));
  const [offset, setOffset] = useState(0);
  const [pending, setPending] = useState<Booking[]>([]);
  const [confirmed, setConfirmed] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reject, setReject] = useState<Booking>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setToday(dateKey(new Date())), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!member) return;
    const controller = new AbortController();
    const assigned = () => supabase.from('staff_bookings').select(columns).eq('assigned_member_id', member.id)
      .order('date').order('start_minutes');
    Promise.all([
      assigned().in('status', ['pending_confirmation', 'pending_reschedule_confirmation']).abortSignal(controller.signal),
      assigned().eq('status', 'confirmed').gte('date', today).abortSignal(controller.signal),
    ]).then(([requests, shoots]) => {
      if (controller.signal.aborted) return;
      setError(requests.error?.message || shoots.error?.message || '');
      setPending((requests.data ?? []) as unknown as Booking[]);
      setConfirmed((shoots.data ?? []) as unknown as Booking[]);
      setLoading(false);
      setBusy(false);
    });
    return () => controller.abort();
  }, [member, today, revision]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function respond(booking: Booking, status: 'confirmed' | 'cancelled') {
    if (!member || busy) return;
    setBusy(true);
    const { error } = await supabase.from('staff_bookings').update({ status })
      .eq('id', booking.id).eq('assigned_member_id', member.id).eq('status', booking.status).select('id').single();
    setReject(undefined);
    if (error) {
      setError(error.message);
      setBusy(false);
    } else {
      setNotice(status === 'confirmed' ? 'Booking confirmed' : 'Booking rejected');
      setRevision(previous => previous + 1);
    }
  }

  const dates = Array.from({ length: 7 }, (_, i) => shiftDate(new Date(today + 'T12:00:00'), i));
  const day = dateKey(dates[offset]);
  const bookings = confirmed.filter(b => b.date === day);
  const nextShoot = !bookings.length && confirmed.find(b => b.date > day);
  const dayTitle = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : dates[offset].toLocaleDateString('en-US', { weekday: 'long' });

  return <div className="home">
    <h1 className="sr-only">My schedule</h1>
    {error && <p role="alert" className="notice">{error}</p>}
    {loading ? <p className="muted">Loading your schedule…</p> : <>
      <div className="day-picker">
        {dates.map((date, i) => {
          const shoots = confirmed.filter(b => b.date === dateKey(date));
          return <button key={dateKey(date)} aria-pressed={i === offset} onClick={() => setOffset(i)}
            aria-current={i === 0 ? 'date' : undefined} aria-label={`${date.toDateString()}, ${shoots.length} confirmed`}>
            {date.toLocaleDateString('en-US', { weekday: 'short' })}
            <strong>{date.getDate()}</strong>
            <span>{shoots.slice(0, 4).map(b => <i key={b.id} style={colorFor(b, confirmed)}/>)}</span>
          </button>;
        })}
      </div>
      <div className="home-columns">
        <section className="day-schedule">
          <h2>{dayTitle}<span>{dates[offset].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></h2>
          {!!bookings.length && <div className="shoot-grid">
            {bookings.map(b => <Link key={b.id} href={`/bookings/${b.id}`} className="tile" style={colorFor(b, confirmed)}>
              <div className="shoot-head"><Camera size={17}/><ArrowUpRight size={16}/></div>
              <div>
                <p>{hours(b)} · {b.location?.name || 'Location pending'}</p>
                <h3>{b.client_name}</h3>
              </div>
            </Link>)}
          </div>}
          {!bookings.length && !error && <p className="muted">No shoots scheduled.</p>}
          {nextShoot && <Link href={`/bookings/${nextShoot.id}`} className="upcoming" style={colorFor(nextShoot, confirmed)}>
            <i/><span>Next shoot<small>{shortDate(nextShoot.date)} · {hours(nextShoot)}</small></span>
            <span>{nextShoot.client_name}<small>{nextShoot.location?.name}</small></span>
            <ChevronRight size={16} className="muted"/>
          </Link>}
        </section>
        {!!pending.length && <section className="requests">
          <h2>Needs confirmation</h2>
          {pending.map(b => <article key={b.id} className="panel">
            <Link href={`/bookings/${b.id}`}>
              <div className="request-heading"><h3>{b.client_name}</h3><ArrowUpRight size={16}/></div>
              <p>{shortDate(b.date)} · {hours(b)}</p>
              <p className="muted">{b.status === 'pending_reschedule_confirmation' && <strong>Rescheduled · </strong>}{b.location?.name || 'Location pending'}</p>
            </Link>
            <div className="request-actions">
              <button className="btn primary" disabled={busy} onClick={() => respond(b, 'confirmed')}><Check size={15}/>Confirm</button>
              <button className="btn" disabled={busy} onClick={() => setReject(b)}>Reject</button>
            </div>
          </article>)}
        </section>}
      </div>
    </>}
    {notice && <div className="home-message" role="status">{notice}</div>}
    {reject && <Dialog icon={Camera} color="var(--berry)" context={reject.client_name} title="Reject assignment?" close={() => setReject(undefined)} busy={busy}>
      <p>This cancels {reject.client_name}’s booking on {shortDate(reject.date)} at {clock(reject.start_minutes)}.</p>
      <footer className="flex gap-2 justify-end mt-6">
        <button className="btn" disabled={busy} onClick={() => setReject(undefined)}>Go back</button>
        <button className="btn danger" disabled={busy} onClick={() => respond(reject, 'cancelled')}>Reject booking</button>
      </footer>
    </Dialog>}
  </div>;
}
