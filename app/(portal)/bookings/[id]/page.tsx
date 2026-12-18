'use client';
import React, { useCallback, useEffect, useState } from 'react';
import { BookingBadge } from '@/components/booking-badge';
import { Dialog } from '@/components/dialog';
import { Avatar } from '@/components/studio';
import { clock, swatch } from '@/lib/calendar';
import Link from 'next/link';
import { ArrowLeft, Camera, Check, CreditCard, Globe, Mail, MapPin, MessageCircle, Phone, RotateCcw, Users } from 'lucide-react';
import './detail.css';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/AuthContext';

type BookingDetail = {
  id: string;
  reference: string;
  client_name: string;
  client_email: string;
  client_phone: string;
  client_country: string;
  special_requests: string;
  retouch_notes: string;
  date: string;
  start_minutes: number;
  end_minutes: number;
  extra_duration_minutes: number;
  group_size: number;
  status: string;
  payment_confirmed: boolean;
  payment_status: string;
  total_price?: number;
  refund_amount_cents?: number;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  stripe_refund_id?: string | null;
  plan: { name: string; duration_minutes: number } | null;
  location: { name: string } | null;
  assigned_member: { id: string; name: string; color: string } | null;
  booking_addons?: { price_snapshot: number; addon: { name: string } | null }[];
  addon_names?: string[];
};

async function authedFetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const headers = new Headers(init?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(input, { ...init, headers });
}

function formatDate(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export default function BookingDetail({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = React.use(params);
  const { member } = useAuth();
  const canViewFinances = member?.canViewFinances === true;
  const [b, setB] = useState<BookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundCancelBooking, setRefundCancelBooking] = useState(true);
  const [refundBusy, setRefundBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from(canViewFinances ? 'bookings' : 'staff_bookings')
      .select(`
        id, reference, client_name, client_email, client_phone, client_country,
        special_requests, retouch_notes, date, start_minutes, end_minutes,
        extra_duration_minutes, group_size, status, payment_confirmed, payment_status,
        plan:plans(name, duration_minutes),
        location:locations(name),
        assigned_member:members!bookings_assigned_member_id_fkey(id, name, color),
        ${canViewFinances
          ? 'total_price, refund_amount_cents, stripe_payment_intent_id, stripe_charge_id, stripe_refund_id, booking_addons(price_snapshot, addon:addons(name))'
          : 'addon_names'}
      `)
      .eq('id', resolvedParams.id)
      .maybeSingle();

    if (error) {
      setError(error.message);
      setB(null);
    } else if (!data) {
      setError('Booking not found.');
      setB(null);
    } else {
      setB(data as unknown as BookingDetail);
      setError(null);
    }
    setLoading(false);
  }, [canViewFinances, resolvedParams.id]);

  useEffect(() => { load(); }, [load]);

  const updateStatus = async (status: string) => {
    if (!b) return;
    setError(null);
    setSaving(true);
    const { error } = await supabase.from('staff_bookings').update({ status }).eq('id', b.id);
    if (error) setError(error.message);
    else { setCancelOpen(false); await load(); }
    setSaving(false);
  };

  const submitRefund = async () => {
    if (!b || !canViewFinances || refundBusy || saving) return;
    const amountCents = refundAmount ? Math.round(parseFloat(refundAmount) * 100) : undefined;
    if (refundAmount && (!/^\d*\.?\d{0,2}$/.test(refundAmount) || !amountCents || amountCents <= 0)) {
      setError('Enter a positive amount with up to two decimal places.');
      return;
    }
    if (amountCents && amountCents > Math.round(Number(remaining) * 100)) {
      setError('Enter an amount within the remaining balance.');
      return;
    }
    setRefundBusy(true);
    setError(null);
    try {
      const res = await authedFetch(`/api/admin/bookings/${b.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ amountCents, reason: refundReason, cancelBooking: refundCancelBooking }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({})) as { error?: string };
        setError(payload.error ?? 'Refund failed.');
        return;
      }
      setRefundOpen(false);
      setRefundAmount('');
      setRefundReason('');
      await load();
    } catch {
      setError('Could not verify the refund. Check the payment before trying again.');
    } finally {
      setRefundBusy(false);
    }
  };

  if (loading) {
    return <div className="max-w-4xl mx-auto"><p className="text-muted">Loading…</p></div>;
  }

  if (!b) {
    return (
      <div className="max-w-4xl mx-auto space-y-4">
        <Link href="/bookings" className="inline-flex items-center space-x-2 text-muted hover:text-ink">
          <ArrowLeft size={18} /><span>All bookings</span>
        </Link>
        <p className="notice">{error ?? 'Booking not found.'}</p>
      </div>
    );
  }

  const canEdit = member?.role === 'Leader' || member?.id === b.assigned_member?.id;
  const totalPrice = b.total_price;
  const refundedCents = b.refund_amount_cents ?? 0;
  const bookingAddons = b.booking_addons ?? [];
  const addonNames = b.addon_names ?? [];
  const durationMin = (b.plan?.duration_minutes ?? 0) + b.extra_duration_minutes || b.end_minutes - b.start_minutes;
  const durationLabel = durationMin < 60 ? `${durationMin}m` :
    `${Math.floor(durationMin / 60)}h${durationMin % 60 ? ` ${durationMin % 60}m` : ''}`;
  const whatsappHref = b.client_phone ? `https://wa.me/${b.client_phone.replace(/[^\d]/g, '')}` : '#';

  const active = b.status !== 'cancelled' && b.status !== 'completed';
  const rescheduled = b.status === 'pending_reschedule_confirmation';
  const remaining = ((totalPrice ?? 0) - refundedCents / 100).toFixed(2);
  const color = swatch(b.assigned_member?.color ?? '');
  const context = `${b.reference} · ${b.client_name}`;
  const canRefund = canViewFinances && totalPrice !== undefined && b.payment_status === 'paid' && b.status !== 'cancelled';

  function closeDialog() {
    setRefundOpen(false);
    setCancelOpen(false);
    setError(null);
  }

  return (
    <div className="booking-detail">
      <Link href="/bookings" className="inline-flex items-center gap-2 text-muted hover:text-ink">
        <ArrowLeft size={16}/> All bookings
      </Link>
      <div className="detail-columns">
        <div className="detail-group">
          <section className="panel shoot-detail">
            <header className="tile swatch-heading" style={{ '--swatch': color } as React.CSSProperties}>
              <div className="swatch-top">
                <Camera size={19} fill="currentColor"/><span>{b.reference}</span>
                <div className="flex flex-wrap gap-1">
                  <BookingBadge value={b.status}/>
                  <BookingBadge value={b.payment_status || (b.payment_confirmed ? 'paid' : null)}/>
                </div>
              </div>
              <div>
                <p>{formatDate(b.date)} · {clock(b.start_minutes)}–{clock(b.end_minutes)}</p>
                <h1 className="mt-1">{b.client_name}</h1>
              </div>
            </header>
            <div className="detail-body">
              <h2>{b.plan?.name || 'Shoot details'} <span className="muted text-sm font-normal tracking-normal">· {durationLabel}</span></h2>
              <div className="detail-lines">
                <p><MapPin size={16}/>{b.location?.name || 'Location pending'}</p>
                {b.group_size > 0 && <p><Users size={16}/>{b.group_size} {b.group_size === 1 ? 'person' : 'people'}</p>}
              </div>
              {addonNames.length > 0 && <p className="mt-3">Add-ons · {addonNames.join(', ')}</p>}
              <div className="detail-divider flex gap-3 items-center">
                <Avatar name={b.assigned_member?.name || '–'} color={b.assigned_member?.color}/>
                <div>
                  <p className="text-xs muted">Photographer</p>
                  <p className="font-medium">{b.assigned_member?.name ?? 'Unassigned'}</p>
                </div>
              </div>
              {canEdit && active && <div className="detail-divider space-y-3">
                {rescheduled && <p>Review the customer’s new date and time before confirming.</p>}
                <div className="flex flex-wrap gap-2">
                  {(b.status === 'pending_confirmation' || rescheduled || b.status === 'confirmed') &&
                    <button className="btn primary" disabled={saving || refundBusy}
                      onClick={() => updateStatus(b.status === 'confirmed' ? 'completed' : 'confirmed')}>
                      <Check size={15}/>{saving ? 'Saving…' : b.status === 'confirmed' ? 'Mark completed' : rescheduled ? 'Confirm reschedule' : 'Confirm booking'}
                    </button>}
                  {b.payment_status !== 'paid' &&
                    <button className="btn danger" disabled={saving || refundBusy} onClick={() => setCancelOpen(true)}>Cancel booking</button>}
                </div>
                {b.payment_status === 'paid' && !canViewFinances && <p className="text-xs muted">Contact Shion to cancel a paid booking.</p>}
              </div>}
              {error && !refundOpen && !cancelOpen && <p className="notice mt-4" role="alert">{error}</p>}
            </div>
          </section>

          {(b.special_requests || b.retouch_notes) && <section className="panel detail-body space-y-4">
            <h2>Client notes</h2>
            {b.special_requests && <div><h3>Special requests</h3><p className="whitespace-pre-wrap">{b.special_requests}</p></div>}
            {b.retouch_notes && <div><h3>Retouch notes</h3><p className="whitespace-pre-wrap">{b.retouch_notes}</p></div>}
          </section>}
        </div>

        <div className="detail-group">
          <section className="panel detail-body">
            <h2>Contact</h2>
            <div className="detail-lines">
              {b.client_email && <a href={`mailto:${b.client_email}`}><Mail size={16}/>{b.client_email}</a>}
              {b.client_phone && <a href={`tel:${b.client_phone}`}><Phone size={16}/>{b.client_phone}</a>}
              {b.client_country && <p><Globe size={16}/>{b.client_country}</p>}
              {!b.client_email && !b.client_phone && <p className="muted">No contact details provided.</p>}
            </div>
            {b.client_phone && <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="btn mt-4">
              <MessageCircle size={16}/>Open WhatsApp
            </a>}
          </section>
          {canViewFinances && totalPrice !== undefined && (
            <section className="panel detail-body">
              <h2 className="flex items-center justify-between mb-4">Payment<CreditCard size={17} className="muted"/></h2>
              <div className="flex items-center justify-between">
                <span className="muted">Total charged</span><span>${Number(totalPrice).toFixed(2)}</span>
              </div>
              {refundedCents > 0 && <div className="flex items-center justify-between mt-2">
                <span className="muted">Refunded</span><span>−${(refundedCents / 100).toFixed(2)}</span>
              </div>}
              <div className="flex items-center justify-between mt-3 pt-3 border-t border-line font-semibold">
                <span>Net</span><span className="text-lg">${remaining}</span>
              </div>

              {bookingAddons.length > 0 && (
                <div className="mt-4 pt-4 border-t border-line space-y-2">
                  <span className="block text-xs text-muted">Add-ons</span>
                  {bookingAddons.map((ba, i) => (
                    <div key={i} className="flex justify-between text-sm">
                      <span className="text-muted">{ba.addon?.name ?? 'Add-on'}</span>
                      <span className="text-ink">+${ba.price_snapshot}</span>
                    </div>
                  ))}
                </div>
              )}

              {(b.stripe_payment_intent_id || b.stripe_charge_id || b.stripe_refund_id) && (
                <details className="mt-4 pt-4 border-t border-line space-y-2 text-[11px] font-mono text-muted break-all">
                  <summary className="font-sans text-xs cursor-pointer">Stripe references</summary>
                  {b.stripe_payment_intent_id && (
                    <div><span className="block text-muted uppercase">Payment Intent</span>{b.stripe_payment_intent_id}</div>
                  )}
                  {b.stripe_charge_id && (
                    <div><span className="block text-muted uppercase">Charge</span>{b.stripe_charge_id}</div>
                  )}
                  {b.stripe_refund_id && (
                    <div><span className="block text-muted uppercase">Last Refund</span>{b.stripe_refund_id}</div>
                  )}
                </details>
              )}
              {canRefund && <div className="detail-divider">
                <button className="btn danger" disabled={saving} onClick={() => {
                  setRefundCancelBooking(true);
                  setRefundAmount('');
                  setRefundReason('');
                  setError(null);
                  setRefundOpen(true);
                }}><RotateCcw size={15}/>Issue refund</button>
                {canEdit && active && <p className="mt-3 text-xs muted">To cancel this paid booking, select “Also cancel this booking” when issuing the refund.</p>}
              </div>}
            </section>
          )}
        </div>
      </div>
      {canRefund && refundOpen && (
        <Dialog title="Issue refund" context={context} color="var(--peach)" icon={RotateCcw} busy={refundBusy} close={closeDialog}>
          <div className="space-y-4">
            <label className="block">Amount in USD
              <input type="text" inputMode="decimal" maxLength={12} placeholder={`$${remaining}`}
                value={refundAmount} onChange={e => setRefundAmount(e.target.value)} className="field"/>
            </label>
            <p className="muted text-xs">Leave blank to refund the remaining ${remaining} to the original payment method.</p>
            <label className="block">Reason (optional)
              <input type="text" value={refundReason} onChange={e => setRefundReason(e.target.value)} className="field"/>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={refundCancelBooking} onChange={e => setRefundCancelBooking(e.target.checked)}/>
              Also cancel this booking
            </label>
            {error && <p className="notice" role="alert">{error}</p>}
            <footer className="flex justify-end gap-2">
              <button disabled={refundBusy} onClick={closeDialog} className="btn">Go back</button>
              <button onClick={submitRefund} disabled={refundBusy} className="btn danger">
                {refundBusy ? 'Processing…' : `Refund $${refundAmount || remaining}`}
              </button>
            </footer>
          </div>
        </Dialog>
      )}
      {canEdit && cancelOpen && <Dialog title="Cancel booking?" icon={Camera} color="var(--berry)" context={context} close={closeDialog} busy={saving}>
        <p>This cancels the shoot on {formatDate(b.date)} at {clock(b.start_minutes)}.</p>
        {error && <p className="notice mt-3" role="alert">{error}</p>}
        <footer className="flex gap-2 justify-end mt-5">
          <button className="btn" disabled={saving} onClick={closeDialog}>Go back</button>
          <button className="btn danger" disabled={saving} onClick={() => updateStatus('cancelled')}>Cancel booking</button>
        </footer>
      </Dialog>}
    </div>
  );
}
