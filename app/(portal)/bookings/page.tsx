'use client';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import './bookings.css';
import { BookingBadge } from '@/components/booking-badge';
import { dateKey, clock } from '@/lib/calendar';
import { Search, ChevronRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/AuthContext';

type BookingRow = {
  id: string;
  reference: string;
  client_name: string;
  date: string;
  start_minutes: number;
  end_minutes: number;
  status: string;
  payment_status: string | null;
  refund_amount_cents?: number | null;
  location: { name: string } | null;
  assigned_member: { name: string } | null;
};

function formatDate(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export default function Bookings() {
  const { member } = useAuth();
  const canViewFinances = member?.canViewFinances === true;
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [range, setRange] = useState('Upcoming');
  const todayIso = dateKey(new Date());

  useEffect(() => {
    (async () => {
      setLoading(true);
      // Hide abandoned payment attempts: they're noise and get cleaned up by sweep_expired_pending_bookings.
      const { data, error } = await supabase
        .from(canViewFinances ? 'bookings' : 'staff_bookings')
        .select(`id, reference, client_name, date, start_minutes, end_minutes, status, payment_status,
          location:locations(name), assigned_member:members!bookings_assigned_member_id_fkey(name)
          ${canViewFinances ? ', refund_amount_cents' : ''}`)
        .neq('status', 'pending_payment')
        .order('date', { ascending: true })
        .order('start_minutes', { ascending: true });
      if (error) {
        setError(error.message);
      } else {
        setRows((data ?? []) as unknown as BookingRow[]);
        setError(null);
      }
      setLoading(false);
    })();
  }, [canViewFinances]);

  const groups = useMemo(() => {
    const dates = new Map<string, BookingRow[]>();
    const term = search.trim().toLowerCase();
    for (const row of rows) {
      if (term) {
        const values = [row.reference, row.client_name, row.assigned_member?.name, row.location?.name];
        if (!values.some(value => value?.toLowerCase().includes(term))) continue;
      } else if ((range === 'Upcoming') !== (row.date >= todayIso)) continue;
      const group = dates.get(row.date) ?? [];
      group.push(row);
      dates.set(row.date, group);
    }
    const entries = Array.from(dates);
    return !term && range === 'Past' ? entries.reverse() : entries;
  }, [rows, range, search, todayIso]);

  return <div className="max-w-5xl mx-auto space-y-6">
    <header className="booking-tools">
      <h1>Bookings</h1>
      <label className="booking-search panel">
        <Search size={16}/>
        <input type="search" placeholder="Search all bookings" aria-label="Search all bookings" value={search}
          onChange={e => setSearch(e.target.value)}/>
      </label>
      <div className="segmented">
        {['Upcoming', 'Past'].map(option => (
          <button key={option} aria-pressed={!search.trim() && option === range}
            onClick={() => { setRange(option); setSearch(''); }}>{option}</button>
        ))}
      </div>
    </header>
    {error && <p role="alert" className="notice">{error}</p>}
    {loading && <p className="muted">Loading bookings…</p>}
    {!loading && !error && !groups.length && <p className="panel p-8 muted text-center">
      {search.trim() ? 'No bookings match your search.' : `No ${range.toLowerCase()} bookings.`}
    </p>}
    {groups.map(([date, bookings]) => (
      <section key={date}>
        <h2 className="text-base mb-3">{date === todayIso ? 'Today' : formatDate(date)}</h2>
        <div className="panel overflow-hidden divide-y divide-line">
          {bookings.map(b => (
            <Link key={b.id} href={`/bookings/${b.id}`} className="booking-row">
              <time>{clock(b.start_minutes)}–{clock(b.end_minutes)}</time>
              <span className="client"><strong>{b.client_name}</strong>{search.trim() && b.reference.toLowerCase().includes(search.trim().toLowerCase()) && <small>{b.reference}</small>}</span>
              <span className="place">{b.location?.name ?? 'Location pending'}<small>{b.assigned_member?.name ?? 'Unassigned'}</small></span>
              <div className="badges">
                {b.status !== 'confirmed' && <BookingBadge value={b.status}/>}
                {b.payment_status !== 'paid' && <BookingBadge value={b.payment_status}/>}
                {canViewFinances && !!b.refund_amount_cents && b.refund_amount_cents > 0 &&
                  <small>−${(b.refund_amount_cents / 100).toFixed(2)}</small>}
              </div>
              <ChevronRight size={16} className="muted"/>
            </Link>
          ))}
        </div>
      </section>
    ))}
  </div>;
}
